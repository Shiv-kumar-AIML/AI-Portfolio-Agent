"""Cross-encoder reranking with fastembed (ONNX on CPU) — the last step of retrieval.

BM25 and the embeddings score the query and a passage separately; a cross-encoder reads them
together, so it judges "does this passage answer this question" much better. It is too slow to
run over the whole corpus, so it only reorders the fused top candidates.
"""

from typing import Protocol

RERANK_BATCH_SIZE = 8


class Reranker(Protocol):
    def score(self, query: str, texts: list[str]) -> list[float]: ...


class FastEmbedReranker:
    def __init__(self, model_name: str, cache_dir: str | None = None) -> None:
        from fastembed.rerank.cross_encoder import TextCrossEncoder  # heavy import (onnxruntime)

        self._model = TextCrossEncoder(model_name=model_name, cache_dir=cache_dir)

    def score(self, query: str, texts: list[str]) -> list[float]:
        return [float(s) for s in self._model.rerank(query, texts, batch_size=RERANK_BATCH_SIZE)]
