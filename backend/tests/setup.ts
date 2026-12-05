const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

process.env.AI_MODE = 'mock';
process.env.NODE_ENV = 'test';
process.env.ALLOW_TEST_AUTH = 'true';
if (testDatabaseUrl) {
  const databaseName = new URL(testDatabaseUrl).pathname.replace(/^\//, '').toLowerCase();
  if (!databaseName.includes('test')) {
    throw new Error('TEST_DATABASE_URL must point to a database with "test" in its name.');
  }
  process.env.DATABASE_URL = testDatabaseUrl;
  const testDatabaseHost = new URL(testDatabaseUrl).hostname;
  if (!process.env.DATABASE_SSL && !['localhost', '127.0.0.1', '::1'].includes(testDatabaseHost)) {
    process.env.DATABASE_SSL = 'require';
  }
} else {
  process.env.DATABASE_URL = 'postgres://postgres:postgres@127.0.0.1:1/reusex_test';
}
process.env.SESSION_SECRET = 'test-secret-key-for-testing-only-32chars';
process.env.GOOGLE_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';
