import request from 'supertest';
import { ADMIN_AUTH, INTERNAL_KEY, prismaMock, resetPrismaMock } from './helpers';

jest.mock('../src/lib/prisma', () => ({ __esModule: true, default: prismaMock }));

import app from '../src/index';
import { resetEmailBudget, sendEmail } from '../src/lib/email';
import { reportError, resetAlerts } from '../src/services/AlertService';

const fetchMock = jest.fn();
const realFetch = global.fetch;
const flush = () => new Promise((resolve) => setImmediate(resolve));
const sentEmails = () =>
  fetchMock.mock.calls
    .filter(([url]) => url === 'https://api.resend.com/emails')
    .map(([, init]) => JSON.parse(init.body));

beforeEach(() => {
  resetPrismaMock();
  resetAlerts();
  resetEmailBudget();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response('{"id":"e1"}', { status: 200 }));
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.RESEND_API_KEY = 're_test_key_123456';
  process.env.ERROR_ALERTS = 'on';
  process.env.ALERT_EMAIL_TO = 'owner@example.com';
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  global.fetch = realFetch;
  delete process.env.RESEND_API_KEY;
  delete process.env.ERROR_ALERTS;
  delete process.env.ALERT_EMAIL_TO;
  jest.restoreAllMocks();
});

describe('error alerts', () => {
  it('emails what, where, when and why, with the stack trace', async () => {
    await reportError({
      source: 'api',
      title: 'Something broke',
      error: new Error('database is down'),
      context: { request: 'GET /api/x' },
    });
    const [email] = sentEmails();
    expect(email.to).toEqual(['owner@example.com']);
    expect(email.subject).toBe('[Portfolio error] api: Something broke');
    expect(email.text).toContain('What:  Something broke');
    expect(email.text).toContain('Where: api');
    expect(email.text).toMatch(/When: {2}.+\(\d{4}-\d\d-\d\dT/);
    expect(email.text).toContain('Why:   Error: database is down');
    expect(email.text).toContain('request: GET /api/x');
    expect(email.text).toContain('Stack trace:');
  });

  it('emails the same error once per window, then counts the skipped repeats', async () => {
    const report = { source: 'api', title: 'Flaky thing', error: 'boom' };
    await reportError(report);
    await reportError(report);
    await reportError(report);
    expect(sentEmails()).toHaveLength(1);

    process.env.ALERT_REPEAT_MINUTES = '0.0000001';
    await new Promise((resolve) => setTimeout(resolve, 5));
    await reportError(report);
    delete process.env.ALERT_REPEAT_MINUTES;
    expect(sentEmails()).toHaveLength(2);
    expect(sentEmails()[1].text).toContain('happened 2 more time(s)');
  });

  it('stops at the hourly limit', async () => {
    process.env.ALERT_MAX_PER_HOUR = '2';
    for (const title of ['a', 'b', 'c', 'd']) await reportError({ source: 'api', title });
    delete process.env.ALERT_MAX_PER_HOUR;
    expect(sentEmails()).toHaveLength(2);
  });

  it('never mails secrets found in an error message', async () => {
    await reportError({
      source: 'api',
      title: 'Prisma failed',
      error: new Error('cannot reach postgresql://admin:hunter2@db:5432/x with Bearer abc.def key re_live_secret_123'),
    });
    const [email] = sentEmails();
    expect(email.text).not.toContain('hunter2');
    expect(email.text).not.toContain('abc.def');
    expect(email.text).not.toContain('re_live_secret_123');
  });

  it('sends nothing when alerts are off', async () => {
    process.env.ERROR_ALERTS = 'off';
    await reportError({ source: 'api', title: 'x' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports an unhandled route error, and the visitor still gets a plain 500', async () => {
    prismaMock.contactMessage.findMany.mockRejectedValue(new Error('connection refused'));
    const res = await request(app).get('/api/admin/messages').set(ADMIN_AUTH);
    await flush();
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Internal server error' });
    const [email] = sentEmails();
    expect(email.subject).toBe('[Portfolio error] api: Unhandled error on GET /api/admin/messages');
    expect(email.text).toContain('connection refused');
  });

  it('reports a chat that fails because the ai-service is down', async () => {
    fetchMock.mockImplementation((url: string) =>
      url.startsWith('http://ai-service.test')
        ? Promise.reject(new TypeError('fetch failed'))
        : Promise.resolve(new Response('{}', { status: 200 }))
    );
    prismaMock.chatLog.create.mockResolvedValue({});
    const res = await request(app)
      .post('/api/chat')
      .send({ messages: [{ role: 'user', content: 'hi' }] });
    await flush();
    expect(res.status).toBe(502);
    expect(sentEmails()[0].subject).toContain('the ai-service is unreachable');
  });
});

describe('POST /internal/alerts', () => {
  it('needs the internal service key', async () => {
    const res = await request(app).post('/internal/alerts').send({ title: 'x' });
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('validates the body', async () => {
    const res = await request(app).post('/internal/alerts').set(INTERNAL_KEY).send({ title: '' });
    expect(res.status).toBe(400);
  });

  it('emails an ai-service error with its traceback', async () => {
    const res = await request(app)
      .post('/internal/alerts')
      .set(INTERNAL_KEY)
      .send({
        title: 'LLM unreachable',
        message: 'APIConnectionError: Connection error.',
        details: 'Traceback (most recent call last):\n  File "agent_service.py", line 270',
        context: { logger: 'app.services.agent_service', line: 270 },
      });
    await flush();
    expect(res.status).toBe(202);
    const [email] = sentEmails();
    expect(email.subject).toBe('[Portfolio error] ai-service: LLM unreachable');
    expect(email.text).toContain('Why:   APIConnectionError: Connection error.');
    expect(email.text).toContain('Traceback (most recent call last)');
    expect(email.text).toContain('logs --since 1h ai-service');
  });
});

describe('daily email budget', () => {
  it('stops message emails first and keeps a reserve for alerts', async () => {
    process.env.EMAIL_MAX_PER_DAY = '3';
    process.env.EMAIL_ALERT_RESERVE = '1';
    const email = { to: 'owner@example.com', subject: 's', text: 't' };
    expect(await sendEmail('m', email)).toBe(true);
    expect(await sendEmail('m', email)).toBe(true);
    expect(await sendEmail('m', email)).toBe(false); // the last one is kept for alerts
    expect(await sendEmail('a', email, 'alert')).toBe(true);
    expect(await sendEmail('a', email, 'alert')).toBe(false);
    expect(sentEmails()).toHaveLength(3);
    delete process.env.EMAIL_MAX_PER_DAY;
    delete process.env.EMAIL_ALERT_RESERVE;
  });
});
