import json

import pytest
from fastapi.testclient import TestClient

from app.api.routes import internal
from app.main import app
from app.rag.knowledge_base import knowledge_base
from app.services.llm_client import LLMRoute
from tests.conftest import FakeLLM, text_chunks

KEY = {"X-Internal-Service-Key": "test-internal-key-0123456789abcdef"}


@pytest.fixture
def client():  # type: ignore[no-untyped-def]
    with TestClient(app) as c:
        assert knowledge_base.ready
        yield c


def test_health_is_open(client) -> None:  # type: ignore[no-untyped-def]
    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/health/ready").json()["knowledge_base"]["ready"] is True


def test_internal_routes_need_the_service_key(client) -> None:  # type: ignore[no-untyped-def]
    body = {"messages": [{"role": "user", "content": "hi"}]}
    assert client.post("/internal/chat/stream", json=body).status_code == 401
    assert (
        client.post(
            "/internal/chat/stream", json=body, headers={"X-Internal-Service-Key": "wrong"}
        ).status_code
        == 401
    )


def test_chat_stream_returns_sse_frames(client, monkeypatch) -> None:  # type: ignore[no-untyped-def]
    llm = FakeLLM([text_chunks("Hello!")])
    monkeypatch.setattr(internal, "get_llm_routes", lambda: (LLMRoute("groq", "m", llm),))
    body = {"messages": [{"role": "user", "content": "hi"}], "session_id": "abc"}
    with client.stream("POST", "/internal/chat/stream", json=body, headers=KEY) as res:
        assert res.status_code == 200
        assert res.headers["content-type"].startswith("text/event-stream")
        frames = [json.loads(line[6:]) for line in res.iter_lines() if line.startswith("data: ")]
    assert "".join(f.get("delta", "") for f in frames) == "Hello!"
    assert frames[-1]["type"] == "done"


def test_last_message_must_be_from_the_user(client) -> None:  # type: ignore[no-untyped-def]
    body = {"messages": [{"role": "assistant", "content": "hi"}]}
    assert client.post("/internal/chat/stream", json=body, headers=KEY).status_code == 422


def test_search_debug_endpoint(client) -> None:  # type: ignore[no-untyped-def]
    res = client.post("/internal/search", json={"query": "demand forecasting"}, headers=KEY)
    assert res.status_code == 200
    assert res.json()["hits"][0]["id"].startswith(("profile#project-demand", "projects/demand"))


def test_model_answer_during_index_warmup(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setattr(knowledge_base, "_snapshot", None)
    client = TestClient(app)
    body = {
        "messages": [{"role": "user", "content": "which model  you use in this portfolio project"}]
    }
    response = client.post("/internal/chat/stream", headers=KEY, json=body)
    assert response.status_code == 200
    frames = [
        json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")
    ]
    assert internal.get_settings().LLM_MODEL in frames[0]["delta"]
    assert frames[-1]["steps"] == 0


def test_rag_explain_returns_every_stage(client) -> None:  # type: ignore[no-untyped-def]
    res = client.post("/internal/rag/explain", json={"query": "demand forecasting"}, headers=KEY)
    assert res.status_code == 200
    data = res.json()
    assert data["terms"] == ["demand", "forecast"]
    assert data["embedding"] is None and data["reranker"] is None  # both off in tests
    assert data["bm25"] and data["fused"] and len(data["top"]) <= 5
    assert data["top"][0]["id"].startswith(("profile#project-demand", "projects/demand"))
    assert client.post("/internal/rag/explain", json={"query": ""}, headers=KEY).status_code == 422
    assert client.post("/internal/rag/explain", json={"query": "x"}).status_code == 401
