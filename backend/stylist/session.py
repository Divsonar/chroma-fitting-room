"""One WebSocket's ephemeral references, brief and styling tool dispatch."""

import asyncio
import hashlib
import re
import secrets
from dataclasses import dataclass, field
from typing import Any

from . import decisions
from .samples import MAX_JPEG_BYTES, observed_palette
from .studio import CATALOG

ToolResult = tuple[dict[str, Any], dict[str, Any] | None]
MIN_DECISION_CONFIDENCE = 0.70
CLARIFICATION = "Would you prefer a bolder contrast or a quieter match?"

@dataclass
class DecisionBudget:
    """Short-lived ticket state. A keyed digest lets an identical brief reuse its score."""

    remaining: int = 6
    salt: bytes = field(default_factory=lambda: secrets.token_bytes(16), repr=False)
    last_pair: bytes | None = field(default=None, repr=False)
    last_decision: decisions.Decision | None = None


def _text(value: Any, limit: int, label: str, *, empty: bool = False) -> str:
    if not isinstance(value, str) or len(value) > limit:
        raise ValueError(f"Invalid {label}.")
    cleaned = " ".join(value.split())
    if not cleaned and not empty:
        raise ValueError(f"Provide {label}.")
    return cleaned


def _palette(args: dict, *, allow_empty: bool = False) -> dict:
    colors = args.get("colors")
    minimum = 0 if allow_empty else 1
    if not isinstance(colors, list) or not minimum <= len(colors) <= 5:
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
        self.comparison_criteria = ""
        self._looks: dict[str, bytes] = {}
        self._look_context = {}
        self.catalog = CATALOG
        self.saved_labels = {}
        self._revision = 0
        self._scored_revision = -1
        self._score: decisions.Decision | None = None
        self._budget = decision_budget if decision_budget is not None else DecisionBudget()
        self._decision_lock = asyncio.Lock()

    @property
    def looks(self) -> dict[str, bytes]:
        return self._looks.copy()

    @property
    def revision(self) -> int:
        return self._revision

    def sampled_palette(self) -> dict | None:
        return observed_palette(self._looks)

    def look_context(self, slot):
        return self._look_context.get(slot, ("physical", ()))

    def look_label(self, slot):
        mode, items = self.look_context(slot)
        if mode == "physical":
            return "Physical camera photograph; visible clothes and accessories are physically present."
        if mode == "generated":
            return "AI-generated fitting preview. Compare the pictured styling; physical fit and material behavior are unverified."
        names = self.saved_labels.get(slot, (None, ""))[1] or "virtual studio pieces"
        return ("AR composite of a camera photograph and virtual overlays: " + names +
                ". Compare the visual styling only. Physical fit, fabric behavior and measurements are unknown.")

    def set_look(self, slot: str, jpeg: bytes | None, mode="physical", items=()) -> None:
        """Only call after browser confirmation, including accepted references on resume."""
        if slot not in ("A", "B"):
            raise ValueError("Expected look A or B.")
        if jpeg is not None:
            if not isinstance(jpeg, bytes) or len(jpeg) > MAX_JPEG_BYTES:
                raise ValueError("Invalid snapshot size.")
            if not jpeg.startswith(b"\xff\xd8\xff") or not jpeg.endswith(b"\xff\xd9"):
                raise ValueError("Expected a JPEG snapshot.")
        meta = (mode, tuple(items))
        if self._looks.get(slot) == jpeg and (jpeg is None or self._look_context.get(slot) == meta):
            return
        self.comparison_criteria = ""
        if jpeg is None:
            self._looks.pop(slot, None)
            self._look_context.pop(slot, None)
            self.saved_labels.pop(slot, None)
            self._budget.last_pair = self._budget.last_decision = None
        else:
            self._looks[slot] = jpeg
            self._look_context[slot] = meta
            sig = (hashlib.blake2b(jpeg, key=self._budget.salt, digest_size=16).digest(), meta)
            if mode == "composite" and self.saved_labels.get(slot, (None,))[0] != sig:
                description = []
                for item_id in items:
                    item = self.catalog[item_id]
                    if "origin" in item:
                        if item["origin"] == "glb" and item["color"] == "Original":
                            description.append(f"imported {item['slot']} with its device-local material; use the photo for visible color")
                        else:
                            shades = item["hex"] + (" with " + item["secondaryHex"] if "secondaryHex" in item else "")
                            description.append(f"imported {item['slot']} ({shades}, {item['pattern']}, {item['finish']}, {item['silhouette']})")
                    else:
                        description.append(item["name"])
                self.saved_labels[slot] = (sig, ", ".join(description))
        self._revision += 1

    def set_preferences(self, occasion: str, preference: str) -> None:
        occasion = _text(occasion, 160, "occasion", empty=True)
        preference = _text(preference, 300, "preference", empty=True)
        if (self.occasion, self.preference) != (occasion, preference):
            self.occasion, self.preference = occasion, preference
            self.comparison_criteria = ""
            self._revision += 1

    def set_comparison_criteria(self, criteria: str) -> None:
        criteria = _text(criteria, 360, "comparison criteria", empty=True)
        if self.comparison_criteria != criteria:
            self.comparison_criteria = criteria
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
        response = {"status": "displayed"}
        if name == "show_palette":
            response["displayed_colors"] = event["colors"]
            recommendation = self.decision_palette()
            if recommendation:
                response["decisions_palette"] = recommendation["colors"]
        return response, event

    async def comparison_guidance(self) -> str:
        """Seed the current decision before native speech or tool proposals begin."""
        if len(self._looks) != 2:
            return ""
        revision = self._revision
        score = await self._decision(revision)
        if revision != self._revision:
            return "The wearer changed the references or styling brief. Wait for the updated comparison."
        action = (
            " Call compare_looks first with a reason, proposed swatches and a lighting note. "
            "Say nothing about a winner until its result and follow the returned voice_instruction."
        )
        if score is None:
            return "Evaluate both pinned references for the current styling brief." + action
        if score.palette:
            named = ", ".join(f"{c.role} {c.name} ({c.hex})" for c in score.palette)
            action += (
                f" The displayed Gemini Decisions palette recommends {named}. These hexes are "
                "representative color samples. Describe how the named colors relate to the clothes "
                "and accessories. Refine the palette only when the images support a better choice."
            )
            if len(score.palette) == 1:
                action += " Only this color role is confirmed. You may explain it as a single coordinating color."
        if score.confidence < MIN_DECISION_CONFIDENCE or score.choice == "insufficient":
            return (
                "The current reference evaluation is INSUFFICIENT. There is no recommendation for A or B. "
                f"Use choice insufficient. Ask the wearer: {CLARIFICATION}"
            ) + action
        return f"The bounded evaluation for this styling brief selected {score.choice}. Inspect its visual basis." + action

    def _current_score(self) -> decisions.Decision | None:
        if self._scored_revision != self._revision:
            self._restore_decision()
        return self._score if self._scored_revision == self._revision else None

    def decision_palette(self) -> dict | None:
        """Current provider-selected color roles from the same call as the A/B decision."""
        score = self._current_score()
        if not score or not score.palette:
            return None
        if score.scheme_name:
            provenance = f"Gemini Decisions recommends the {score.scheme_name.lower()} palette."
        elif len(score.palette) == 1:
            color = score.palette[0]
            provenance = f"Gemini Decisions recommends {color.name.lower()} as a coordinating {color.role}. Other colors are unresolved."
        else:
            provenance = "Gemini Decisions recommends these coordinating colors."
        event = {
            "type": "palette", "source": "Gemini Decisions",
            "colors": [
                {"name": c.name, "hex": c.hex, "role": c.role,
                 **({"confidence": c.confidence} if c.confidence is not None else {})}
                for c in score.palette
            ],
            "lighting": provenance + " The swatches are representative and can look different in your lighting.",
        }
        if score.scheme_name:
            event.update(scheme=score.scheme_name, schemeConfidence=score.scheme_confidence)
        return event

    def decision_preview(self) -> dict | None:
        """Publish only the actual bound answer before Gemini Live explains its visual basis."""
        score = self._current_score()
        if score is None:
            return None
        event = {"type": "comparison_preview", "source": "Gemini Decisions", "confidence": score.confidence}
        if score.confidence < MIN_DECISION_CONFIDENCE:
            event.update(choice="insufficient", reason=CLARIFICATION, evaluatedChoice=score.choice)
        elif score.choice == "insufficient":
            event.update(choice="insufficient", reason=CLARIFICATION)
        else:
            event.update(choice=score.choice, reason="Chroma is preparing the visual explanation.")
        return event

    def _pair_digest(self) -> bytes:
        digest = hashlib.blake2b(key=self._budget.salt, digest_size=24)
        for data in (self._looks["A"], self._looks["B"], self.look_label("A").encode(), self.look_label("B").encode(),
                     self.occasion.encode(), self.preference.encode(), self.comparison_criteria.encode()):
            digest.update(len(data).to_bytes(4, "big"))
            digest.update(data)
        return digest.digest()

    def _restore_decision(self) -> None:
        if len(self._looks) == 2 and self._budget.last_pair is not None:
            if self._pair_digest() == self._budget.last_pair:
                self._score = self._budget.last_decision
                self._scored_revision = self._revision

    async def _compare(self, args: dict) -> ToolResult:
        if set(self._looks) != {"A", "B"}:
            return {"error": "Both consented snapshots are needed. Ask for the missing look."}, None
        choice = args.get("choice")
        if not isinstance(choice, str) or choice not in decisions.CRITERIA:
            raise ValueError("Choose A, B, both, or insufficient.")
        reason = _text(args.get("reason"), 440, "a short visual explanation")
        palette = _palette(args, allow_empty=True)
        event = {
            "type": "comparison", "choice": choice, "reason": reason, "source": "Gemini Live",
            "colors": palette["colors"], "lighting": palette["lighting"],
        }
        revision = self._revision
        score = await self._decision(revision)
        if self._revision != revision:
            return {"status": "changed", "instruction": "Review the updated look references and brief."}, None
        recommendation = self.decision_palette()
        if recommendation and not event["colors"]:
            event.update(colors=recommendation["colors"], lighting=recommendation["lighting"],
                         palette_source=recommendation["source"])
        elif event["colors"]:
            event["palette_source"] = "Gemini Live"
        if score is not None:
            if score.confidence < MIN_DECISION_CONFIDENCE:
                event.update(choice="insufficient", reason=CLARIFICATION, source="Gemini Decisions",
                             evaluatedChoice=score.choice, confidence=score.confidence)
            elif choice == score.choice:
                event.update(source="Gemini Decisions", confidence=score.confidence)
            elif choice != "insufficient":
                # Get a rationale grounded in the actual choice before showing it.
                return {
                    "status": "revise",
                    "choice": score.choice,
                    **({"decisions_palette": recommendation["colors"]} if recommendation else {}),
                    "instruction": (
                        "Review the images and call compare_looks with this choice and its visual reason. "
                        "If it cannot be supported, use insufficient and ask a specific clarifying question."
                    ),
                }, None
        if event["choice"] == "insufficient":
            voice = "There is no winner. Ask this clarification and stop: " + event["reason"]
        else:
            voice = f"Give the displayed choice ({event['choice']}) and this reason: {event['reason']}"
        # Do not expose a rejected candidate to the voice model when asking for clarification.
        response = {"status": "displayed", "choice": event["choice"], "voice_instruction": voice}
        if recommendation:
            response["decisions_palette"] = recommendation["colors"]
        if event["colors"]:
            response["displayed_colors"] = event["colors"]
        return response, event

    async def _decision(self, revision: int) -> decisions.Decision | None:
        key = decisions.configured_key()
        if not key:
            return None
        async with self._decision_lock:
            if self._revision != revision:
                return None
            if self._scored_revision != revision:
                self._restore_decision()
            if self._scored_revision == revision:
                return self._score
            if self._budget.remaining <= 0:
                return None
            self._budget.remaining -= 1
            self._score = None
            try:
                self._score = await asyncio.wait_for(
                    decisions.decide(key, self.looks, self.occasion, self.preference,
                                     {slot: self.look_label(slot) for slot in self._looks}, self.comparison_criteria), timeout=5
                )
            except Exception:
                # Provider errors may include submitted image data. Never echo or log their bodies.
                pass
            self._scored_revision = revision
            if self._score is not None and self._revision == revision:
                self._budget.last_pair = self._pair_digest()
                self._budget.last_decision = self._score
            return self._score
