import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

function resolveSslConfig(): false | { rejectUnauthorized: boolean; ca?: string } {
  const mode = (process.env.DATABASE_SSL || '').toLowerCase();
  const dbUrl = process.env.DATABASE_URL || '';
  const ca = process.env.DATABASE_SSL_CA;

  if (mode === 'disable' || mode === 'false') {
    return false;
  }
  if (ca) {
    return { rejectUnauthorized: true, ca: ca.replace(/\\n/g, '\n') };
  }
  if (mode === 'verify-full' || mode === 'verify-ca') {
    return { rejectUnauthorized: true };
  }
  if (mode === 'require' || mode === 'true') {
    return { rejectUnauthorized: true };
  }
  // If production connecting to a remote DB with sslmode=require, verify by default
  if (process.env.NODE_ENV === 'production' && dbUrl && !dbUrl.includes('localhost') && !dbUrl.includes('127.0.0.1') && !dbUrl.includes('@postgres:')) {
    return { rejectUnauthorized: true };
  }
  return false;
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: resolveSslConfig(),
  max: parseInt(process.env.DB_POOL_MAX || '20', 10) || 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err.message);
});

export const query = async <T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> => {
  const start = Date.now();
  const res = await pool.query<T>(text, params);
  const duration = Date.now() - start;
  if (duration > 1000 && process.env.NODE_ENV !== 'test') {
    console.warn('Slow query detected:', { durationMs: duration, preview: text.slice(0, 80) });
  }
  return res;
};

export const getClient = (): Promise<PoolClient> => pool.connect();

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function checkDatabaseReadiness(): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
}

export default pool;
