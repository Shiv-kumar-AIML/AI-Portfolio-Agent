import { Router } from 'express';
import { ragExplainLimiter } from '../middleware/rateLimiters';
import { callAiService } from '../services/AiServiceClient';
import { ragExplainSchema, validationError } from '../utils/validation';
import { reportError } from '../services/AlertService';

const router = Router();

/**
 * @openapi
 * /api/rag/explain:
 *   post:
 *     tags: [Public]
 *     summary: Run one knowledge-base search and return every stage (the landing page's RAG explorer)
 *     description: |
 *       The same retrieval the chat agent uses, with the intermediate results kept: the query's
 *       BM25 terms, its embedding, BM25 and dense top 20, the reciprocal-rank fusion, the
 *       cross-encoder's top 5, and per-stage timings. No LLM is called.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [query]
 *             properties:
 *               query: { type: string, maxLength: 200 }
 *     responses:
 *       200:
 *         description: query, terms, embedding, bm25, dense, fused, top, reranker, timings_ms
 *       400:
 *         description: Invalid query
 *       429:
 *         description: Rate limited
 *       503:
 *         description: The knowledge base is loading or the ai-service is unreachable
 */
router.post('/explain', ragExplainLimiter, async (req, res) => {
  const body = ragExplainSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json(validationError(body.error));
  try {
    const { status, data } = await callAiService('/internal/rag/explain', body.data, 20_000);
    if (status >= 500 && status !== 503) {
      void reportError({
        source: 'api',
        title: `RAG explorer failed: the ai-service answered ${status}`,
        details: JSON.stringify(data).slice(0, 2000),
        context: { request: 'POST /api/rag/explain', query: body.data.query },
      });
    }
    res.status(status).json(data);
  } catch (error) {
    void reportError({
      source: 'api',
      title: 'RAG explorer failed: the ai-service is unreachable',
      error,
      context: { request: 'POST /api/rag/explain', query: body.data.query },
    });
    res.status(503).json({ message: 'Search is unavailable right now — please try again soon.' });
  }
});

export default router;
