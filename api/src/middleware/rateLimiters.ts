import rateLimit from 'express-rate-limit';

// Every chat turn costs LLM tokens (Groq free tier has per-minute and per-day caps shared by ALL
// visitors), so chat carries both a burst limit and a daily cap per IP. Limits are env-tunable.
const num = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const limiter = (windowMs: number, limit: number, message: string) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { message },
  });

// Real conversations are 2-3 messages a minute; 10 leaves room for fast clickers and stops scripts.
export const chatBurstLimiter = limiter(
  60 * 1000,
  num(process.env.CHAT_RATE_LIMIT_PER_MINUTE, 10),
  'You are sending messages too quickly — please wait a moment.'
);

export const chatDailyLimiter = limiter(
  24 * 60 * 60 * 1000,
  num(process.env.CHAT_RATE_LIMIT_PER_DAY, 80),
  'Daily chat limit reached — please come back tomorrow, or use the contact form.'
);

// The whole site together: one answer is 1-3 LLM calls, and NVIDIA's free API allows about 40
// calls a minute per model, so ~20 answers a minute keeps every visitor inside it. Above that,
// visitors are asked to retry in a few seconds instead of getting a slow failure.
export const chatSiteLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: num(process.env.CHAT_RATE_LIMIT_SITE_PER_MINUTE, 20),
  keyGenerator: () => 'site',
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'A lot of people are chatting right now — please try again in a few seconds.' },
});

export const contactLimiter = limiter(
  60 * 60 * 1000,
  num(process.env.CONTACT_RATE_LIMIT_PER_HOUR, 5),
  'Too many messages — please try again later.'
);

// The RAG explorer runs embedding + a cross-encoder on the ai-service's CPU (no LLM tokens).
export const ragExplainLimiter = limiter(
  60 * 1000,
  num(process.env.RAG_EXPLAIN_RATE_LIMIT_PER_MINUTE, 10),
  'Too many searches — please wait a moment.'
);

export const publicReadLimiter = limiter(60 * 1000, 120, 'Too many requests.');

// The admin token can't be guessed, but nothing should get unlimited tries at it.
export const adminLimiter = limiter(60 * 1000, 30, 'Too many requests.');
