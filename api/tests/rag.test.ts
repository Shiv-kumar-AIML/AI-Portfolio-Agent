import request from 'supertest';
import { jsonResponse, prismaMock } from './helpers';

jest.mock('../src/lib/prisma', () => ({ __esModule: true, default: prismaMock }));

import app from '../src/index';

const fetchMock = jest.fn();
const realFetch = global.fetch;

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterAll(() => {
  global.fetch = realFetch;
});

describe('POST /api/rag/explain', () => {
  it('forwards the trimmed query to the ai-service with the internal key', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ query: 'rag', top: [] }));
    const res = await request(app).post('/api/rag/explain').send({ query: '  rag  ' });
    expect(res.status).toBe(200);
    expect(res.body.query).toBe('rag');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/internal\/rag\/explain$/);
    expect(JSON.parse(init.body)).toEqual({ query: 'rag' });
    expect(init.headers['X-Internal-Service-Key']).toBeTruthy();
  });

  it('rejects an empty or overlong query without calling the ai-service', async () => {
    expect((await request(app).post('/api/rag/explain').send({ query: ' ' })).status).toBe(400);
    expect((await request(app).post('/api/rag/explain').send({ query: 'x'.repeat(201) })).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is a 503 when the ai-service is unreachable', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    const res = await request(app).post('/api/rag/explain').send({ query: 'rag' });
    expect(res.status).toBe(503);
  });
});
