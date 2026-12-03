import { Router } from 'express';
import prisma from '../lib/prisma';
import { requireInternalService } from '../middleware/auth';
import {
  getGithubActivity,
  getRepoDetails,
  GithubUnavailableError,
  RepoNotFoundError,
} from '../services/GithubService';
import { reportError } from '../services/AlertService';
import { createMessage } from '../services/MessageService';
import { internalAlertSchema, internalMessageSchema, validationError } from '../utils/validation';

// Routes the ai-service's tools call. Never routed by nginx — reachable only on the Docker network.
const router = Router();
router.use(requireInternalService);

router.get('/github', async (_req, res) => {
  try {
    res.json(await getGithubActivity());
  } catch (error) {
    if (error instanceof GithubUnavailableError) {
      return res.status(503).json({ message: error.message });
    }
    throw error;
  }
});

// GitHub repo names: letters, digits, '.', '-', '_' (max 100). Validated before it goes anywhere.
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;

router.get('/github/repos/:name', async (req, res) => {
  const { name } = req.params;
  if (!REPO_NAME.test(name)) return res.status(400).json({ message: 'Invalid repository name' });
  try {
    res.json(await getRepoDetails(name));
  } catch (error) {
    if (error instanceof RepoNotFoundError) {
      return res.status(404).json({ message: error.message, available: error.available });
    }
    if (error instanceof GithubUnavailableError) {
      return res.status(503).json({ message: error.message });
    }
    throw error;
  }
});

// Messages the chat agent sends. The contact form has its own per-IP limit; these are capped per
// chat session and per day, so a scripted chat can't flood the inbox or the email quota.
const AGENT_MESSAGES_PER_SESSION_PER_HOUR = 2;
const AGENT_MESSAGES_PER_DAY = Number(process.env.AGENT_MESSAGES_PER_DAY) || 30;

router.post('/messages', async (req, res) => {
  const parsed = internalMessageSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationError(parsed.error));
  const now = Date.now();
  const { sessionId } = parsed.data;
  const [inSession, today] = await Promise.all([
    sessionId
      ? prisma.contactMessage.count({
          where: { source: 'AGENT', sessionId, createdAt: { gte: new Date(now - 3_600_000) } },
        })
      : 0,
    prisma.contactMessage.count({
      where: { source: 'AGENT', createdAt: { gte: new Date(now - 86_400_000) } },
    }),
  ]);
  if (inSession >= AGENT_MESSAGES_PER_SESSION_PER_HOUR || today >= AGENT_MESSAGES_PER_DAY) {
    return res.status(429).json({ message: 'Too many messages — please try again later.' });
  }
  const saved = await createMessage({ ...parsed.data, source: 'AGENT' });
  res.status(201).json(saved);
});

// The ai-service forwards its errors here; the api emails them (grouped and rate-limited).
router.post('/alerts', (req, res) => {
  const parsed = internalAlertSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(validationError(parsed.error));
  const { title, message, details, context } = parsed.data;
  void reportError({ source: 'ai-service', title, error: message, details, context });
  res.status(202).json({ status: 'accepted' });
});

export default router;
