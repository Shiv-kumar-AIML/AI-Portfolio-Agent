"""FastAPI application entry point."""

import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.routes import health, internal
from app.core.alerts import install_alert_handler, remove_alert_handler
from app.core.config import get_settings
from app.core.logging import get_logger, setup_logging
from app.rag.knowledge_base import knowledge_base
from app.services.gateway_client import close_gateway_client

logger = get_logger(__name__)


async def _build_knowledge_base() -> None:
    try:
        await knowledge_base.build()
    except Exception:
        logger.exception("Dense index build failed; keeping the keyword index")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    settings = get_settings()
    if settings.ENVIRONMENT != "test":
        install_alert_handler()  # ERROR logs → api → email (the api decides whether to send)
    logger.info(
        "Starting portfolio ai-service (env=%s, host=%s, port=%d, model=%s)",
        settings.ENVIRONMENT,
        settings.HOST,
        settings.PORT,
        settings.LLM_MODEL,
    )
    if not settings.GROQ_API_KEY.get_secret_value():
        logger.warning("GROQ_API_KEY is not set — chat requests will return 503")
    # Make all portfolio content searchable before accepting the first chat.
    await knowledge_base.build(lexical_only=True)
    build_task = (
        asyncio.create_task(_build_knowledge_base()) if settings.EMBEDDINGS_ENABLED else None
    )
    try:
        yield
    finally:
        if build_task:
            build_task.cancel()
            await asyncio.gather(build_task, return_exceptions=True)
        remove_alert_handler()
        await close_gateway_client()


def create_app() -> FastAPI:
    settings = get_settings()
    setup_logging(settings.LOG_LEVEL)
    docs = settings.is_development  # internal-only service: no public schema outside dev
    application = FastAPI(
        title="Portfolio AI Service",
        description="Internal tool-calling agent + hybrid RAG for the portfolio",
        version="0.1.0",
        lifespan=lifespan,
        docs_url="/docs" if docs else None,
        redoc_url=None,
        openapi_url="/openapi.json" if docs else None,
    )
    application.include_router(health.router)
    application.include_router(internal.router)
    return application


app = create_app()

if __name__ == "__main__":
    import uvicorn

    settings = get_settings()
    uvicorn.run(
        "app.main:app",
        host=settings.HOST,
        port=settings.PORT,
        reload=settings.is_development,
        reload_dirs=["app"] if settings.is_development else None,
    )
