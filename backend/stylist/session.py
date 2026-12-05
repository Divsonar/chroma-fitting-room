"""One WebSocket's ephemeral references, brief and styling tool dispatch."""

import asyncio
import re
from dataclasses import dataclass
from typing import Any

from . import decisions

ToolResult = tuple[dict[str, Any], dict[str, Any] | None]
MAX_JPEG_BYTES = 512 * 1024
MIN_DECISION_CONFIDENCE = 0.70

@dataclass
class DecisionBudget:
    """Small counter that can survive a socket reconnect without retaining photos."""

    remaining: int = 6


def _text(value: Any, limit: int, label: str, *, empty: bool = False) -> str:
    if not isinstance(value, str) or len(value) > limit:
        raise ValueError(f"Invalid {label}.")
    cleaned = " ".join(value.split())
    if not cleaned and not empty:
        raise ValueError(f"Provide {label}.")
    return cleaned


def _palette(args: dict) -> dict:
    colors = args.get("colors")
    if not isinstance(colors, list) or not 1 <= len(colors) <= 5:
        raise ValueError("Provide one to five swatches.")
    swatches = []
    for color in colors:
        if not isinstance(color, dict):
            raise ValueError("Each swatch needs a name and hex value.")
        name = _text(color.get("name"), 40, "a swatch name")
        hex_value = _text(color.get("hex"), 7, "a six-digit hex color")
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", hex_value):
            raise ValueError("Expected a color such as #49392D.")
        swatches.append({"name": name, "hex": hex_value.upper()})
    lighting = _text(args.get("lighting"), 200, "a lighting observation")
    return {"type": "palette", "colors": swatches, "lighting": lighting}


class StylistSession:
    def __init__(self, decision_budget: DecisionBudget | None = None) -> None:
        self.occasion = ""
        self.preference = ""
        self._looks: dict[str, bytes] = {}
        self._revision = 0
        self._scored_revision = -1
        self._score: decisions.Decision | None = None
        self._budget = decision_budget if decision_budget is not None else DecisionBudget()
        self._decision_lock = asyncio.Lock()

    @property
    def looks(self) -> dict[str, bytes]:
        return self._looks.copy()

    def set_look(self, slot: str, jpeg: bytes | None) -> None:
        """Only call after browser confirmation, including accepted references on resume."""
        if slot not in ("A", "B"):
            raise ValueError("Expected look A or B.")
        if jpeg is not None:
            if not isinstance(jpeg, bytes) or len(jpeg) > MAX_JPEG_BYTES:
                raise ValueError("Invalid snapshot size.")
            if not jpeg.startswith(b"\xff\xd8\xff") or not jpeg.endswith(b"\xff\xd9"):
                raise ValueError("Expected a JPEG snapshot.")
        if self._looks.get(slot) == jpeg:
            return
        if jpeg is None:
            self._looks.pop(slot, None)
        else:
            self._looks[slot] = jpeg
        self._revision += 1

    def set_preferences(self, occasion: str, preference: str) -> None:
        occasion = _text(occasion, 160, "occasion", empty=True)
        preference = _text(preference, 300, "preference", empty=True)
        if (self.occasion, self.preference) != (occasion, preference):
            self.occasion, self.preference = occasion, preference
            self._revision += 1

    async def handle_tool(self, name: str, args: dict) -> ToolResult:
        if not isinstance(args, dict):
            return {"error": "Expected a tool arguments object."}, None
        try:
            if name == "capture_look":
                slot = args.get("slot")
                if slot not in ("A", "B"):
                    raise ValueError("Choose A or B.")
                return {"status": "awaiting_browser"}, {"type": "capture_request", "slot": slot}
            if name == "show_palette":
                event = _palette(args)
            elif name == "remember_preferences":
                if not ("occasion" in args or "preference" in args):
                    raise ValueError("Provide the wearer's stated occasion or preference.")
                self.set_preferences(args.get("occasion", self.occasion), args.get("preference", self.preference))
                event = {"type": "preferences", "occasion": self.occasion, "preference": self.preference}
            elif name == "compare_looks":
                return await self._compare(args)
            else:
                raise ValueError("Unknown stylist tool.")
        except ValueError as exc:
            return {"error": str(exc)}, None
        return {"status": "displayed"}, event

    async def _compare(self, args: dict) -> ToolResult:
        if set(self._looks) != {"A", "B"}:
            return {"error": "Both consented snapshots are needed. Ask for the missing look."}, None
        choice = args.get("choice")
        if not isinstance(choice, str) or choice not in decisions.CRITERIA:
            raise ValueError("Choose A, B, both, or insufficient.")
        reason = _text(args.get("reason"), 440, "a short visual explanation")
        event = {"type": "comparison", "choice": choice, "reason": reason, "source": "Gemini Live"}
        revision = self._revision
        score = await self._decision(revision)
        if self._revision != revision:
            return {"status": "changed", "instruction": "Review the updated look references and brief."}, None
        if score is not None:
            if score.confidence < MIN_DECISION_CONFIDENCE:
                event = {
                    "type": "comparison",
                    "choice": "insufficient",
                    "reason": "Could you show both looks in the same light, or say which detail matters most?",
                    "source": "Gemini Decisions",
                    "evaluatedChoice": score.choice,
                    "confidence": score.confidence,
                }
            elif choice == score.choice:
                event.update(source="Gemini Decisions", confidence=score.confidence)
            elif choice != "insufficient":
                # Get a rationale grounded in the actual choice before showing it.
                return {
                    "status": "revise",
                    "choice": score.choice,
                    "instruction": (
                        "Review the images and call compare_looks with this choice and its visual reason. "
                        "If it cannot be supported, use insufficient and ask a specific clarifying question."
                    ),
                }, None
        return {"status": "displayed", **event}, event

    async def _decision(self, revision: int) -> decisions.Decision | None:
        key = decisions.configured_key()
        if not key:
            return None
        async with self._decision_lock:
            if self._scored_revision == revision:
                return self._score
            if self._revision != revision or self._budget.remaining <= 0:
                return None
            self._budget.remaining -= 1
            self._score = None
            try:
                self._score = await asyncio.wait_for(
                    decisions.decide(key, self.looks, self.occasion, self.preference), timeout=5
                )
            except Exception:
                # Provider errors may include submitted image data. Never echo or log their bodies.
                pass
            self._scored_revision = revision
            return self._score
