"""Read one of the owner's GitHub repositories in depth (README, file list, languages)."""

from typing import Any, ClassVar

from pydantic import BaseModel, Field

from app.core.logging import get_logger
from app.services.gateway_client import GatewayError
from app.tools.base import BaseTool, ToolResult
from app.tools.context import ToolContext

logger = get_logger(__name__)


class GetRepoDetailsArgs(BaseModel):
    repo: str = Field(
        description=(
            "Exact repository name from the requested public project link "
            "(e.g. the name of a repo, not a URL)."
        ),
        min_length=1,
        max_length=100,
    )


class GetRepoDetailsTool(BaseTool):
    name = "get_repo_details"
    description = (
        "Read one of the owner's public GitHub repositories: its README, file structure, languages, "
        "topics and dates. Use when a visitor asks how a specific project works, what it is built "
        "with, or about code in its linked public repository. Never guess a private project's repo."
    )
    args_schema: ClassVar[type[BaseModel]] = GetRepoDetailsArgs

    def __init__(self, ctx: ToolContext) -> None:
        self.ctx = ctx

    def label(self, args: dict[str, Any]) -> str:
        repo = str(args.get("repo") or "").strip()
        return f"Reading the {repo} repo on GitHub…" if repo else "Reading a repo on GitHub…"

    async def run(self, repo: str) -> ToolResult:
        try:
            details = await self.ctx.gateway.github_repo(repo.strip())
        except GatewayError as exc:
            if exc.status == 404:
                return ToolResult(
                    data={
                        "error": f"There is no public repo named '{repo}'.",
                    },
                    ok=False,
                )
            logger.warning("github_repo failed: %s", exc)
            return ToolResult(data={"error": "GitHub is unavailable right now."}, ok=False)
        readme = details.get("readme") or ""
        return ToolResult(
            data=details,
            sources=[
                {
                    "id": f"github:{details.get('name', repo)}",
                    "title": f"GitHub · {details.get('name', repo)}",
                    "section": "README" if readme else "Repository",
                    "snippet": (readme or details.get("description") or "")[:240],
                }
            ],
        )
