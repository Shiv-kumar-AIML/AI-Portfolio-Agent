"""Internal routes, called only by the api gateway with X-Internal-Service-Key."""

import asyncio
import json
import re
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.agent.followups import grounded_questions
from app.core.config import get_settings
from app.core.logging import get_logger
from app.core.security import verify_internal_key
from app.rag.chunker import Chunk
from app.rag.knowledge_base import knowledge_base
from app.schemas.chat import ChatRequest
from app.services.agent_service import AgentService
from app.services.gateway_client import GatewayClient
from app.services.llm_client import LLMNotConfiguredError, describe_routes, get_llm_routes
from app.tools import ToolContext, build_tools

logger = get_logger(__name__)

router = APIRouter(
    prefix="/internal", tags=["Internal"], dependencies=[Depends(verify_internal_key)]
)


# Restrict the shortcut to questions explicitly about this site. A model question
# about a portfolio project such as Dexter still needs that project's evidence.
_SITE_MODEL_QUESTION = re.compile(
    r"(?:what|which) (?:ai |chat |language )?(?:model|llm)s? "
    r"(?:(?:do |did |are )?you (?:use|using) (?:in|on|for) "
    r"|(?:is |are |was |were )(?:used (?:in|on|for) |powering )"
    r"|(?:does |powers? ))(?:this |your |the )(?:portfolio(?: project)?|website|site)"
    r"(?: use)?"
)


def _sse(frame: dict[str, Any]) -> str:
    return f"data: {json.dumps(frame, ensure_ascii=False)}\n\n"


def build_agent(session_id: str | None, user_texts: tuple[str, ...] = ()) -> AgentService:
    if not knowledge_base.ready:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Knowledge base is still loading")
    try:
        routes = get_llm_routes()
    except LLMNotConfiguredError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from exc
    ctx = ToolContext(
        kb=knowledge_base, gateway=GatewayClient(), session_id=session_id, user_texts=user_texts
    )
    return AgentService(
        routes=routes,
        tools=build_tools(ctx),
        profile=knowledge_base.content.profile,
        chunks=knowledge_base.retriever.chunks,
    )


def _routes_text() -> str:
    try:
        return describe_routes(get_llm_routes())
    except LLMNotConfiguredError:
        s = get_settings()
        return f"{s.LLM_MODEL} as its primary language model"


@router.post("/chat/stream")
async def chat_stream(body: ChatRequest) -> StreamingResponse:
    if body.messages[-1].role != "user":
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "The last message must be from the user"
        )
    question = " ".join(body.messages[-1].content.lower().split()).rstrip("?.! ")
    local_answer = _SITE_MODEL_QUESTION.fullmatch(question)
    user_texts = tuple(m.content for m in body.messages if m.role == "user")
    agent = None if local_answer else build_agent(body.session_id, user_texts)

    async def frames() -> AsyncIterator[str]:
        if agent is None:
            s = get_settings()
            yield _sse(
                {
                    "type": "content",
                    "delta": (
                        f"This portfolio's chat uses {_routes_text()}. "
                        f"The embedding model configured for document search is **{s.EMBEDDING_MODEL}**."
                    ),
                }
            )
            if knowledge_base.ready:
                snapshot = knowledge_base.snapshot
                items = grounded_questions(
                    snapshot.content.profile,
                    snapshot.retriever.chunks,
                    ["profile#project-ai-portfolio-agent"],
                    [m.content for m in body.messages if m.role == "user"],
                )
                if items:
                    yield _sse({"type": "suggestions", "items": items})
            yield _sse(
                {
                    "type": "done",
                    "model": "local",
                    "steps": 0,
                    "usage": {"prompt_tokens": 0, "completion_tokens": 0},
                }
            )
            return
        try:
            async for frame in agent.run(body.messages):
                yield _sse(frame)
        except Exception:
            logger.exception(
                "Agent turn crashed",
                extra={"alert_context": {"question": body.messages[-1].content[:500]}},
            )
            yield _sse({"type": "error", "message": "Something went wrong generating a reply."})

    return StreamingResponse(
        frames(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/reindex")
async def reindex() -> dict[str, Any]:
    """Reload content/ and rebuild the hybrid index (after editing profile.json or knowledge/)."""
    await knowledge_base.build()
    return knowledge_base.status()


class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=300)
    top_k: int = Field(5, ge=1, le=20)


@router.post("/search")
async def search(body: SearchRequest) -> dict[str, Any]:
    """Debug endpoint: raw hybrid-retrieval results for a query (used by the api's admin route)."""
    query = body.query.strip()
    if not query:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "query is required")
    if not knowledge_base.ready:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Knowledge base is still loading")
    # Embedding + reranking are CPU-bound: run them off the event loop so other requests continue.
    hits = await asyncio.to_thread(knowledge_base.retriever.search, query, top_k=body.top_k)
    return {
        "dense_retrieval": knowledge_base.retriever.dense_enabled,
        "hits": [
            {
                "id": h.chunk.id,
                "section": h.chunk.section,
                "score": round(h.score, 5),
                "lexical_rank": h.lexical_rank,
                "dense_rank": h.dense_rank,
                "text": h.chunk.body,
            }
            for h in hits
        ],
    }


class ExplainRequest(BaseModel):
    query: str = Field(min_length=1, max_length=200)


_SNIPPET_CHARS = 320


def _label(chunk: Chunk) -> dict[str, str]:
    return {"id": chunk.id, "title": chunk.title, "section": chunk.section}


@router.post("/rag/explain")
async def rag_explain(body: ExplainRequest) -> dict[str, Any]:
    """One search, with every stage kept: query terms, the query embedding, BM25 and dense top
    candidates, the RRF fusion and the reranked top 5. Powers the landing page's RAG explorer."""
    query = body.query.strip()
    if not query:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "query is required")
    if not knowledge_base.ready:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Knowledge base is still loading")
    settings = get_settings()
    retriever = knowledge_base.retriever
    # CPU work (embedding + cross-encoder): keep it off the event loop.
    trace = await asyncio.to_thread(retriever.trace, query, settings.RAG_TOP_K)
    chunks = retriever.chunks
    vector = trace.query_vector
    bm25_rank = {i: r for r, (i, _) in enumerate(trace.lexical, start=1)}
    dense_rank = {i: r for r, (i, _) in enumerate(trace.dense, start=1)}
    return {
        "query": query,
        "corpus_chunks": len(chunks),
        "terms": trace.terms,
        "embedding": None
        if vector is None
        else {
            "model": settings.EMBEDDING_MODEL,
            "dims": int(vector.shape[0]),
            "vector": [round(float(v), 3) for v in vector],
        },
        "reranker": settings.RERANKER_MODEL if trace.reranked else None,
        "bm25": [{**_label(chunks[i]), "score": round(s, 3)} for i, s in trace.lexical],
        "dense": [{**_label(chunks[i]), "score": round(s, 3)} for i, s in trace.dense],
        "fused": [
            {
                **_label(chunks[i]),
                "score": round(s, 5),
                "bm25_rank": bm25_rank.get(i),
                "dense_rank": dense_rank.get(i),
            }
            for i, s in trace.fused
        ],
        "top": [
            {
                **_label(h.chunk),
                "snippet": h.chunk.body[:_SNIPPET_CHARS],
                "fused_rank": h.fused_rank,
                "rerank_score": None if h.rerank_score is None else round(h.rerank_score, 3),
            }
            for h in trace.hits
        ],
        "timings_ms": trace.timings_ms,
    }
