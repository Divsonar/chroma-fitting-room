"""Keep an unresolved verdict authoritative on later native audio turns."""

import re

from backend.stylist import SYSTEM_INSTRUCTION, UNCERTAIN_INSTRUCTION


CHOICE_REQUEST = re.compile(
    r"\b(?:your (?:choice|pick|favorite|favourite|verdict)|(?:pick|choose|compare) (?:one|between|the two|them|these|a look)|"
    r"which (?:one|look|option|pair|glasses|frames)|(?:which|what).{0,45}\b(?:better|choose|pick|prefer|winner)|"
    r"(?:publish|give|make|name).{0,25}(?:choice|decision|winner|favorite|favourite)|a or b|a versus b)\b"
    r"|选哪|选哪个|哪个更|哪副更|哪一个更|哪款更|哪套更|哪个比较|哪個更|哪一個更|哪個比較",
    re.IGNORECASE,
)
ENDORSEMENT = re.compile(
    r"\b(?:(?:i(?:'d| would)?\s+(?:choose|pick|recommend|prefer|go with|lean (?:towards?|to))|"
    r"(?:my (?:choice|pick|favorite|favourite|recommendation)|the winner) is)\s+"
    r"(?:(?:look|option|pair) [ab]|(?:the )?(?:first|second) (?:pair|option|one|look)|(?-i:[AB])(?=[.,!?]|$))|"
    r"(?:look|option|pair) [ab] (?:wins|is (?:my|the better|the best|perfect)))\b",
    re.IGNORECASE,
)


class EvidenceGuard:
    def __init__(self, stream):
        self.stream = stream
        self.locked = False
        self.retries = 0
        self.drop_turn = False
        self.reset()

    def reset(self):
        self.input = ""
        self.input_finished = False
        self.audio = []
        self.buffer_size = 0
        self.transcript = ""

    async def set_locked(self, locked):
        if self.locked != locked:
            self.locked = locked
            self.retries = 0
            self.drop_turn = False
            self.reset()
            instructions = SYSTEM_INSTRUCTION + ("\n" + UNCERTAIN_INSTRUCTION if locked else "")
            await self.stream.session.send_context_update(system_instruction=instructions)

    def hear(self, transcription):
        if self.locked and transcription:
            if transcription.text and not self.input:
                self.retries = 0
                self.drop_turn = False
            self.input = (self.input + (transcription.text or ""))[-1200:]
            self.input_finished |= bool(transcription.finished)

    async def output(self, content):
        if self.drop_turn:
            return
        text = content.output_transcription.text if content.output_transcription else None
        chunks = []
        for part in (content.model_turn.parts or []) if content.model_turn else ():
            blob = part.inline_data
            if blob and (blob.mime_type or "").startswith("audio/pcm") and blob.data:
                chunks.append(blob.data)
        if self.locked and (chunks or text or content.turn_complete):
            if CHOICE_REQUEST.search(self.input):
                self.reset()
                self.retries += 1
                await self.stream.comparison.request(
                    "The wearer asked to choose again. Use the current published evaluation. "
                    "Record any genuinely new brief before reconsidering; asking again is not new evidence."
                )
                return
            # Google can deliver final input/output transcriptions after the first
            # PCM packet. Hold only uncertain turns until their purpose is known.
            self.audio.extend(chunks)
            self.buffer_size += sum(map(len, chunks))
            self.transcript += text or ""
            if ENDORSEMENT.search(self.transcript) or self.buffer_size > 960_000:
                self.reset()
                if self.retries >= 2:
                    self.drop_turn = True
                    return
                self.retries += 1
                await self.stream.comparison.request("The published evaluation is unresolved. Ask for clarification.")
                return
            if not (self.input_finished and self.input.strip()) and not content.turn_complete:
                return
            chunks, text = self.audio, self.transcript
            self.audio, self.transcript, self.buffer_size = [], "", 0
        if text:
            await self.stream.ws.send_json({"type": "caption", "speaker": "Chroma", "text": text})
        for chunk in chunks:
            await self.stream.ws.send_bytes(chunk)
        if content.turn_complete:
            self.reset()
