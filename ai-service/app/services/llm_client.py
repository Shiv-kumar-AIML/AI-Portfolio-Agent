"""The LLM providers the agent can use, in the order it tries them.

NVIDIA's catalog comes first: no daily cap, so it carries the traffic. Groq follows as the fallback
(its free tier runs out after a turn or two, but it is fast and has its own separate quota per
model). A route is one (provider, model): the agent tries them in order and moves on when one is
rate-limited, down or failing, as long as the visitor hasn't seen any of the answer yet.
"""

import time
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any

import openai

from app.core.config import Settings, get_settings


class LLMNotConfiguredError(RuntimeError):
    pass


@dataclass
class LLMRoute:
    provider: str
    model: str
    client: openai.AsyncOpenAI
    # Extra request fields for this provider (e.g. NVIDIA's chat_template_kwargs).
    extra: dict[str, Any] = field(default_factory=dict)

    @property
    def name(self) -> str:
        return f"{self.provider}:{self.model}"


def _client(api_key: str, base_url: str, settings: Settings) -> openai.AsyncOpenAI:
    return openai.AsyncOpenAI(
        api_key=api_key,
        base_url=base_url,
        timeout=settings.LLM_TIMEOUT_SECONDS,
        # No client retries: on a 429 the SDK sleeps for the provider's Retry-After (17-25 s seen
        # in production), which used up the whole agent turn. The agent moves to the next route.
        max_retries=0,
    )


@lru_cache
def get_llm_routes() -> tuple[LLMRoute, ...]:
    s = get_settings()
    groq_key = s.GROQ_API_KEY.get_secret_value()
    nvidia_key = s.NVIDIA_API_KEY.get_secret_value()
    routes: list[LLMRoute] = []
    groq = _client(groq_key, s.LLM_BASE_URL, s) if groq_key else None
    if nvidia_key:
        routes.append(
            LLMRoute(
                "nvidia",
                s.NVIDIA_MODEL,
                _client(nvidia_key, s.NVIDIA_BASE_URL, s),
                {
                    "extra_body": {
                        "chat_template_kwargs": {"enable_thinking": s.NVIDIA_ENABLE_THINKING}
                    },
                    "stream_options": {"include_usage": True},
                },
            )
        )
    if groq:
        routes.append(LLMRoute("groq", s.LLM_MODEL, groq))
        if s.LLM_FALLBACK_MODEL != s.LLM_MODEL:
            routes.append(LLMRoute("groq", s.LLM_FALLBACK_MODEL, groq))
    if not routes:
        raise LLMNotConfiguredError("No LLM API key: set GROQ_API_KEY and/or NVIDIA_API_KEY")
    return tuple(routes)


def describe_routes(routes: "list[LLMRoute] | tuple[LLMRoute, ...]") -> str:
    """For the prompt and the "which model?" answer: the main model, then the fallbacks."""
    models = list(dict.fromkeys(r.model for r in routes))
    if len(models) == 1:
        return f"{models[0]} as its language model"
    return (
        f"{models[0]} as its primary language model, falling back to "
        + " and then ".join(models[1:])
        + " when it is rate-limited"
    )


# Route name → monotonic time until which it is skipped (after a rate limit). Process-wide, so one
# visitor's 429 spares the next visitors the wait.
_cooldown_until: dict[str, float] = {}


def cool_down(route: LLMRoute, seconds: float) -> None:
    _cooldown_until[route.name] = time.monotonic() + seconds


def is_cooling_down(route: LLMRoute) -> bool:
    return _cooldown_until.get(route.name, 0.0) > time.monotonic()


def reset_cooldowns() -> None:
    _cooldown_until.clear()
