import path from 'path';

// Set before any app module is imported (rate limiters and services read env at import time).
process.env.NODE_ENV = 'test';
process.env.INTERNAL_SERVICE_KEY = 'test-internal-key-0123456789abcdef';
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.AI_SERVICE_URL = 'http://ai-service.test';
// A fixed copy of the content, so editing the real profile never breaks the tests.
process.env.CONTENT_DIR = path.resolve(__dirname, 'fixtures/content');
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.CHAT_RATE_LIMIT_PER_MINUTE = '1000';
process.env.CHAT_RATE_LIMIT_PER_DAY = '1000';
process.env.CHAT_RATE_LIMIT_SITE_PER_MINUTE = '1000';
process.env.CONTACT_RATE_LIMIT_PER_HOUR = '1000';
// Empty, not deleted: the app loads api/.env (dotenv), which fills in missing variables but never
// overrides set ones — so a real key or address in a developer's .env can't leak into the tests.
for (const name of [
  'NOTIFY_WEBHOOK_URL',
  'RESEND_API_KEY',
  'NOTIFY_EMAIL_TO',
  'NOTIFY_EMAIL_FROM',
  'ERROR_ALERTS',
  'ALERT_EMAIL_TO',
  'ALERT_REPEAT_MINUTES',
  'ALERT_MAX_PER_HOUR',
  'GITHUB_TOKEN',
]) {
  process.env[name] = '';
}
