"""Hybrid retriever: BM25 + dense cosine similarity, merged with reciprocal-rank fusion, then reranked.

RRF uses only each list's ranks, never raw scores, so the two very differently scaled signals combine
without any tuning: score(d) = Σ 1 / (RRF_K + rank_in_list(d)). A chunk ranked well by both wins;
a chunk found by only one still surfaces. A cross-encoder then rereads the fused top candidates
together with the query and picks the final top k.

Every step degrades instead of failing: without embeddings it is BM25 alone, without the reranker
the fused order stands.

`trace()` runs the same pipeline and keeps every intermediate list — the landing page's RAG explorer
shows it, so what visitors see is exactly what the chat's search tool does.
"""

import time
from dataclasses import dataclass, field

import numpy as np

from app.core.logging import get_logger
from app.rag.bm25 import BM25, tokenize
from app.rag.chunker import Chunk
from app.rag.embedder import Embedder, Matrix
from app.rag.reranker import Reranker

logger = get_logger(__name__)

RRF_K = 60
CANDIDATES_PER_LIST = 20
RERANK_CANDIDATES = 20


@dataclass(frozen=True)
class SearchHit:
    chunk: Chunk
    score: float  # fused RRF score
    lexical_rank: int | None
    dense_rank: int | None
    fused_rank: int = 0
    rerank_score: float | None = None


@dataclass
class Trace:
    """Every intermediate result of one search: (chunk index, score) lists, best first."""

    terms: list[str]
    query_vector: Matrix | None = None
    lexical: list[tuple[int, float]] = field(default_factory=list)
    dense: list[tuple[int, float]] = field(default_factory=list)
    fused: list[tuple[int, float]] = field(default_factory=list)
    hits: list[SearchHit] = field(default_factory=list)
    reranked: bool = False
    timings_ms: dict[str, float] = field(default_factory=dict)


class _Clock:
    def __init__(self, timings: dict[str, float]) -> None:
        self._timings = timings
        self._start = time.perf_counter()

    def lap(self, name: str) -> None:
        now = time.perf_counter()
        self._timings[name] = round((now - self._start) * 1000, 1)
        self._start = now


class HybridRetriever:
    def __init__(
        self,
        chunks: list[Chunk],
        embedder: Embedder | None = None,
        reranker: Reranker | None = None,
    ) -> None:
        self.chunks = chunks
        self._bm25 = BM25([c.text for c in chunks])
        self._embedder = embedder
        self._reranker = reranker
        self._vectors: Matrix | None = None
        if embedder is not None and chunks:
            try:
                self._vectors = embedder.embed_documents([c.text for c in chunks])
            except Exception:
                logger.exception("Embedding the corpus failed — falling back to BM25 only")
                self._embedder = None

    @property
    def dense_enabled(self) -> bool:
        return self._vectors is not None

    @property
    def rerank_enabled(self) -> bool:
        return self._reranker is not None

    def _lexical_ranking(self, query: str, allowed: list[int]) -> list[tuple[int, float]]:
        scores = self._bm25.scores(query)
        ranked = sorted((i for i in allowed if scores[i] > 0), key=lambda i: -scores[i])
        return [(i, scores[i]) for i in ranked[:CANDIDATES_PER_LIST]]

    def _embed_query(self, query: str) -> Matrix | None:
        if self._vectors is None or self._embedder is None:
            return None
        try:
            return self._embedder.embed_query(query)
        except Exception:
            logger.exception("Query embedding failed — using BM25 only for this query")
            return None

    def _dense_ranking(self, query_vector: Matrix, allowed: list[int]) -> list[tuple[int, float]]:
        assert self._vectors is not None
        similarities = self._vectors[allowed] @ query_vector
        order = np.argsort(-similarities)[:CANDIDATES_PER_LIST]
        return [(allowed[int(i)], float(similarities[int(i)])) for i in order]

    def _rerank(self, query: str, candidates: list[int]) -> list[tuple[int, float]] | None:
        if self._reranker is None or not candidates:
            return None
        try:
            scores = self._reranker.score(query, [self.chunks[i].text for i in candidates])
        except Exception:
            logger.exception("Reranking failed — keeping the fused order for this query")
            return None
        return sorted(zip(candidates, scores, strict=True), key=lambda pair: -pair[1])

    def trace(self, query: str, top_k: int = 5, project: str | None = None) -> Trace:
        out = Trace(terms=tokenize(query))
        allowed = [i for i, c in enumerate(self.chunks) if project is None or c.project == project]
        if not allowed or not query.strip():
            return out
        clock = _Clock(out.timings_ms)

        out.lexical = self._lexical_ranking(query, allowed)
        clock.lap("bm25")
        out.query_vector = self._embed_query(query)
        clock.lap("embed")
        if out.query_vector is not None:
            out.dense = self._dense_ranking(out.query_vector, allowed)
        clock.lap("dense")

        fused: dict[int, float] = {}
        lexical_rank: dict[int, int] = {}
        dense_rank: dict[int, int] = {}
        for rank, (idx, _) in enumerate(out.lexical, start=1):
            fused[idx] = fused.get(idx, 0.0) + 1.0 / (RRF_K + rank)
            lexical_rank[idx] = rank
        for rank, (idx, _) in enumerate(out.dense, start=1):
            fused[idx] = fused.get(idx, 0.0) + 1.0 / (RRF_K + rank)
            dense_rank[idx] = rank
        order = sorted(fused, key=lambda i: -fused[i])
        fused_rank = {idx: rank for rank, idx in enumerate(order, start=1)}
        out.fused = [(i, fused[i]) for i in order[:RERANK_CANDIDATES]]
        clock.lap("fuse")

        reranked = self._rerank(query, [i for i, _ in out.fused])
        clock.lap("rerank")
        out.reranked = reranked is not None
        final: list[tuple[int, float | None]] = (
            list(reranked) if reranked is not None else [(i, None) for i, _ in out.fused]
        )
        out.hits = [
            SearchHit(
                chunk=self.chunks[i],
                score=fused[i],
                lexical_rank=lexical_rank.get(i),
                dense_rank=dense_rank.get(i),
                fused_rank=fused_rank[i],
                rerank_score=score,
            )
            for i, score in final[:top_k]
        ]
        return out

    def search(self, query: str, top_k: int = 5, project: str | None = None) -> list[SearchHit]:
        return self.trace(query, top_k=top_k, project=project).hits
