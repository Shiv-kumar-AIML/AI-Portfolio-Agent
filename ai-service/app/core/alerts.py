"""Error alerts: every ERROR log is forwarded to the api, which emails it to the owner.

The api groups repeats and limits how many emails go out, so this side only forwards. Records are
handed to the event loop thread-safely, so errors logged from worker threads (embedding, reranking)
are reported too. Forwarding failures are logged at WARNING, below the handler's level, so the
handler never reports its own problems.
"""

import asyncio
import logging
import traceback
from typing import Any

from app.core.config import get_settings

_logger = logging.getLogger(__name__)


class AlertHandler(logging.Handler):
    def __init__(self, loop: asyncio.AbstractEventLoop) -> None:
        super().__init__(level=logging.ERROR)
        self._loop = loop
        self._tasks: set[asyncio.Task[None]] = set()

    def emit(self, record: logging.LogRecord) -> None:
        try:
            if self._loop.is_closed():
                return
            self._loop.call_soon_threadsafe(self._schedule, _alert_from(record))
        except Exception:  # a logging handler must never raise
            self.handleError(record)

    def _schedule(self, alert: dict[str, Any]) -> None:
        task = self._loop.create_task(_forward(alert))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)


def _alert_from(record: logging.LogRecord) -> dict[str, Any]:
    message = record.getMessage()
    exc_type, exc, tb = record.exc_info or (None, None, None)
    alert: dict[str, Any] = {
        "title": message[:300],
        "context": {
            "logger": record.name,
            "where": f"{record.pathname}:{record.lineno} in {record.funcName}()",
            "environment": get_settings().ENVIRONMENT,
        },
    }
    # logger.error(..., extra={"alert_context": {...}}) adds details without changing the title,
    # so repeats still group together.
    extra = getattr(record, "alert_context", None)
    if isinstance(extra, dict):
        alert["context"].update({str(k): v for k, v in extra.items()})
    if exc is not None:
        alert["message"] = f"{type(exc).__name__}: {exc}"[:4000]
        alert["details"] = "".join(traceback.format_exception(exc_type, exc, tb))[-10000:]
    else:
        alert["message"] = message[:4000]
    return alert


async def _forward(alert: dict[str, Any]) -> None:
    # Imported here: gateway_client imports settings, and this module is loaded during startup.
    from app.services.gateway_client import GatewayClient

    try:
        await GatewayClient().report_alert(alert)
    except Exception as exc:
        _logger.warning("Could not forward an error alert to the api: %s", exc)


_handler: AlertHandler | None = None
# uvicorn's error logger doesn't propagate to the root logger, so it gets the handler too.
_LOGGERS = ("", "uvicorn.error")


def install_alert_handler() -> None:
    global _handler
    if _handler is not None:
        return
    _handler = AlertHandler(asyncio.get_running_loop())
    for name in _LOGGERS:
        logging.getLogger(name).addHandler(_handler)


def remove_alert_handler() -> None:
    global _handler
    if _handler is None:
        return
    for name in _LOGGERS:
        logging.getLogger(name).removeHandler(_handler)
    _handler = None
