"""Whether a model declined to answer, read off the message it sent.

A refusal is not an exception: the provider answers 200 with a stop reason
and little or no text, so a loop that only looks for text ends the turn on an
empty bubble, and a helper comes back with "finished without a report". Each
provider says it its own way, so this is the one place that knows them.

Framework-free: it reads attributes every LangChain message has and imports
nothing, so a runner, a helper and a test can all ask the same question.
"""

from __future__ import annotations

from typing import Any

#: Stop reasons that mean "the model would not", lower-cased. Anthropic says
#: ``refusal``; OpenAI ``content_filter``; Gemini the rest.
REFUSAL_REASONS = frozenset({
    "refusal", "content_filter", "safety", "prohibited_content", "blocklist", "recitation", "spii", "image_safety",
})


def refusal_of(message: Any) -> str:
    """The reason a model refused, as the provider named it, or '' when the
    message is an ordinary one. A message that calls a tool is never a
    refusal, whatever else it says."""
    if getattr(message, "tool_calls", None):
        return ""
    meta = getattr(message, "response_metadata", None) or {}
    reason = str(meta.get("stop_reason") or meta.get("finish_reason") or "").strip().lower()
    if reason in REFUSAL_REASONS:
        return reason
    if (getattr(message, "additional_kwargs", None) or {}).get("refusal"):
        return "refusal"
    content = getattr(message, "content", None)
    if isinstance(content, list) and any(isinstance(b, dict) and b.get("type") == "refusal" for b in content):
        return "refusal"
    return ""


__all__ = ["REFUSAL_REASONS", "refusal_of"]
