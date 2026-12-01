"""Live GitHub activity, fetched (and cached) by the api gateway."""

from typing import Any, ClassVar

from pydantic import BaseModel, Field

from app.services.gateway_client import GatewayError
from app.tools.base import BaseTool, ToolResult
from app.tools.context import ToolContext


class GithubActivityArgs(BaseModel):
    show_overview: bool = Field(
        default=False, description="True only for a requested account-wide GitHub overview."
    )


class GetGithubActivityTool(BaseTool):
    name = "get_github_activity"
    description = (
        "Get the owner's live GitHub stats: public repos, followers, total stars, top languages and "
        "recently updated repositories. Use for account-wide GitHub questions only."
    )
    args_schema: ClassVar[type[BaseModel]] = GithubActivityArgs
    ui_card = "github"

    def __init__(self, ctx: ToolContext) -> None:
        self.ctx = ctx

    def label(self, args: dict[str, Any]) -> str:
        return "Checking my GitHub…"

    async def run(self, show_overview: bool = False) -> ToolResult:
        try:
            stats = await self.ctx.gateway.github_activity()
        except GatewayError as exc:
            return ToolResult(
                data={"error": f"GitHub stats are unavailable right now ({exc})."}, ok=False
            )
        return ToolResult(data=stats, ui=stats if show_overview else None)
