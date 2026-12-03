import fs from 'fs';
import path from 'path';
import pool, { getClient } from './database';

function resolveMigrationsDir(): string {
  const candidates = [
    path.resolve(__dirname, '../../database/migrations'),
    path.resolve(process.cwd(), 'database/migrations'),
    path.resolve(process.cwd(), 'backend/database/migrations'),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error('Could not locate backend/database/migrations directory');
  }
  return found;
}

export async function runMigrations(): Promise<string[]> {
  const migrationsDir = resolveMigrationsDir();
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const client = await getClient();
  const applied: string[] = [];

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const existingRes = await client.query<{ version: string }>('SELECT version FROM schema_migrations');
    const appliedSet = new Set(existingRes.rows.map((r) => r.version));

    for (const file of files) {
      if (appliedSet.has(file)) {
        continue;
      }

      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
      console.log(`Applying migration: ${file}`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
        console.log(`Applied migration: ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    return applied;
  } finally {
    client.release();
  }
}

if (require.main === module) {
  runMigrations()
    .then(async (applied) => {
      if (applied.length === 0) {
        console.log('Database schema is up to date.');
      } else {
        console.log(`Database migration complete (${applied.length} applied).`);
      }
      await pool.end();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('Migration failed:', err);
      await pool.end().catch(() => {});
      process.exit(1);
    });
}
