import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

process.env.AI_MODE = 'mock';
process.env.NODE_ENV = 'test';
process.env.ALLOW_TEST_AUTH = 'true';
if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-key-for-testing-only-32chars';
process.env.GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || 'test-google-client-id.apps.googleusercontent.com';
