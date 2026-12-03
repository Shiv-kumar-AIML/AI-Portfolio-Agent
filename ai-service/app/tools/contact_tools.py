"""The one write tool: deliver a visitor's message to the owner."""

from typing import Any, ClassVar

from pydantic import BaseModel, EmailStr, Field

from app.core.logging import get_logger
from app.services.gateway_client import GatewayError
from app.tools.base import BaseTool, ToolResult
from app.tools.context import ToolContext

logger = get_logger(__name__)


class SendMessageArgs(BaseModel):
    name: str = Field(
        description="The visitor's name, exactly as they typed it.", min_length=1, max_length=100
    )
    email: EmailStr = Field(description="The visitor's email address, exactly as they typed it.")
    message: str = Field(
        description="The message to deliver, in the visitor's own words.",
        min_length=5,
        max_length=2000,
    )


class SendMessageTool(BaseTool):
    name = "send_message"
    description = (
        "Send a message from the visitor to the owner's inbox. ONLY call this after the visitor has "
        "typed their name, their email and what they want to say in this conversation, and has "
        "asked you to send it. Never invent or guess any of the three."
    )
    args_schema: ClassVar[type[BaseModel]] = SendMessageArgs
    is_write = True
    ui_card = "message_sent"

    def __init__(self, ctx: ToolContext) -> None:
        self.ctx = ctx

    def label(self, args: dict[str, Any]) -> str:
        return "Sending your message…"

    def _typed_by_visitor(self, value: str) -> bool:
        needle = " ".join(value.lower().split())
        return any(needle in " ".join(text.lower().split()) for text in self.ctx.user_texts)

    async def run(self, name: str, email: str, message: str) -> ToolResult:
        # Enforced in code, not only in the prompt: a prompt injection can't make the agent send a
        # message under a name or address the visitor never typed.
        missing = [
            f for f, v in (("name", name), ("email", email)) if not self._typed_by_visitor(v)
        ]
        if missing:
            return ToolResult(
                data={
                    "error": (
                        f"Not sent: the visitor hasn't typed their {' and '.join(missing)} in this "
                        "chat. Ask them for it; never guess."
                    )
                },
                ok=False,
            )
        try:
            await self.ctx.gateway.send_message(
                name=name, email=email, message=message, session_id=self.ctx.session_id
            )
        except GatewayError as exc:
            if exc.status == 429:
                return ToolResult(
                    data={"error": "Not sent: too many messages from this chat. Try again later."},
                    ok=False,
                )
            logger.warning("send_message failed: %s", exc)
            return ToolResult(data={"error": "The message could not be sent right now."}, ok=False)
        receipt = {"name": name, "email": email, "status": "delivered"}
        return ToolResult(data=receipt, ui=receipt)
