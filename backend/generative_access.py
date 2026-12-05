"""Short-lived browser capabilities for the single-instance Live relay."""

import os
import secrets
import time
from collections import deque
from dataclasses import dataclass

from fastapi import HTTPException


@dataclass
class ImageBudget:
    used: int = 0
    busy: bool = False


# Each reconnect receives a new bearer, while the Live ticket owns its budget.
# Only synchronous mutations run here, on the service's single asyncio loop.
_tokens: dict[str, tuple[float, ImageBudget]] = {}
_starts: deque[float] = deque()
_session_limit = max(1, min(12, int(os.getenv("MIRROR_IMAGES_PER_SESSION", "6"))))
_hour_limit = max(1, min(80, int(os.getenv("MIRROR_IMAGES_PER_HOUR", "24"))))


def start_access(budget: ImageBudget | None = None) -> str:
    token = secrets.token_urlsafe(32)
    _tokens[token] = (time.monotonic() + 900, budget or ImageBudget())
    return token


def end_access(token: str) -> None:
    _tokens.pop(token, None)


def check_access(token: str) -> ImageBudget:
    now = time.monotonic()
    entry = _tokens.get(token)
    if not entry or now >= entry[0]:
        end_access(token)
        raise HTTPException(401, "Start or reconnect your live mirror to generate a look.")
    budget = entry[1]
    if budget.busy:
        raise HTTPException(409, "The previous image is still processing. Please try again shortly.")
    while _starts and _starts[0] <= now - 3600:
        _starts.popleft()
    if budget.used >= _session_limit:
        raise HTTPException(429, "This live session has used its image allowance.")
    if len(_starts) >= _hour_limit:
        raise HTTPException(429, "The studio has reached its hourly image allowance. Please return later.")
    return budget


def acquire_access(token: str) -> ImageBudget:
    budget = check_access(token)
    budget.busy = True
    budget.used += 1
    _starts.append(time.monotonic())
    return budget


def release_access(lease: ImageBudget) -> None:
    lease.busy = False
