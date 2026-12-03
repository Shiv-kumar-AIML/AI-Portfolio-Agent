import asyncio
import logging
from typing import Any

import pytest

from app.core import alerts
from app.services.gateway_client import GatewayClient


@pytest.fixture
def forwarded(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    sent: list[dict[str, Any]] = []

    async def fake_report(self: GatewayClient, alert: dict[str, Any]) -> None:
        sent.append(alert)

    monkeypatch.setattr(GatewayClient, "report_alert", fake_report)
    return sent


@pytest.fixture
async def installed() -> Any:
    alerts.install_alert_handler()
    yield
    alerts.remove_alert_handler()


async def _settle() -> None:
    for _ in range(5):
        await asyncio.sleep(0)


async def test_an_error_with_a_traceback_is_forwarded(
    forwarded: list[dict[str, Any]], installed: None
) -> None:
    try:
        raise ConnectionError("LLM host refused the connection")
    except ConnectionError:
        logging.getLogger("app.services.agent_service").exception("LLM unreachable")
    await _settle()

    assert len(forwarded) == 1
    alert = forwarded[0]
    assert alert["title"] == "LLM unreachable"
    assert alert["message"] == "ConnectionError: LLM host refused the connection"
    assert "Traceback (most recent call last)" in alert["details"]
    assert alert["context"]["logger"] == "app.services.agent_service"
    assert "test_alerts.py" in alert["context"]["where"]


async def test_an_error_without_an_exception_is_forwarded(
    forwarded: list[dict[str, Any]], installed: None
) -> None:
    logging.getLogger("app.x").error("Rate-limited on both LLM models")
    await _settle()
    assert forwarded[0]["message"] == "Rate-limited on both LLM models"
    assert "details" not in forwarded[0]


async def test_warnings_and_info_are_not_forwarded(
    forwarded: list[dict[str, Any]], installed: None
) -> None:
    logging.getLogger("app.x").warning("Rate-limited on one model, falling back")
    logging.getLogger("app.x").info("hello")
    await _settle()
    assert forwarded == []


async def test_errors_from_worker_threads_are_forwarded(
    forwarded: list[dict[str, Any]], installed: None
) -> None:
    await asyncio.to_thread(logging.getLogger("app.rag").error, "Reranking failed")
    await _settle()
    assert [a["title"] for a in forwarded] == ["Reranking failed"]


async def test_a_failed_forward_is_only_a_warning(
    monkeypatch: pytest.MonkeyPatch, installed: None, caplog: pytest.LogCaptureFixture
) -> None:
    calls = 0

    async def broken(self: GatewayClient, alert: dict[str, Any]) -> None:
        nonlocal calls
        calls += 1
        raise RuntimeError("api down")

    monkeypatch.setattr(GatewayClient, "report_alert", broken)
    logging.getLogger("app.x").error("first")
    await _settle()
    assert calls == 1  # the forwarding failure itself didn't trigger another alert
    assert any(
        "Could not forward" in r.message and r.levelname == "WARNING" for r in caplog.records
    )


async def test_alert_context_from_extra_is_added(
    forwarded: list[dict[str, Any]], installed: None
) -> None:
    logging.getLogger("app.x").error(
        "No answer: the turn took longer than %ss", 45, extra={"alert_context": {"question": "hi"}}
    )
    await _settle()
    assert forwarded[0]["title"] == "No answer: the turn took longer than 45s"
    assert forwarded[0]["context"]["question"] == "hi"
    assert forwarded[0]["context"]["logger"] == "app.x"
