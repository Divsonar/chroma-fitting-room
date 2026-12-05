"""Build an official Gen AI SDK client without exposing credentials to browsers."""

import os

from google import genai
from google.genai import types

from backend.stylist import SYSTEM_INSTRUCTION, TOOL_DECLARATIONS, UNCERTAIN_INSTRUCTION
from backend.stylist.studio import CATALOG, STUDIO_INSTRUCTION, STUDIO_TOOLS
from backend.stylist.wardrobe import import_tool
from backend.stylist import generative


MODEL = "gemini-4-live"


class ConfigurationError(Exception):
    pass


def create_client() -> genai.Client:
    provider = os.getenv("GEMINI_PROVIDER", "developer").strip().lower()
    if provider == "vertex":
        project = os.getenv("GOOGLE_CLOUD_PROJECT")
        location = os.getenv("GOOGLE_CLOUD_LOCATION")
        if not project or not location:
            raise ConfigurationError("The mirror needs its Google Cloud project and model location configured.")
        return genai.Client(vertexai=True, project=project, location=location)
    if provider != "developer":
        raise ConfigurationError("The mirror's Gemini provider needs configuration.")
    key = os.getenv("GEMINI_API_KEY")
    if not key:
        raise ConfigurationError("Gemini Live is waiting for the host to connect its Google API key.")
    # The SDK appends "/ws/..." to this base verbatim. Keep the published
    # Developer Live endpoint and version explicit across SDK default changes.
    options = types.HttpOptions(api_version="v1beta", base_url="https://generativelanguage.googleapis.com")
    return genai.Client(vertexai=False, api_key=key, http_options=options)


def session_instruction(studio: bool, uncertain: bool = False, *, digital: bool = False) -> str:
    sections = [generative.INSTRUCTION if digital else SYSTEM_INSTRUCTION]
    if studio:
        sections.append(STUDIO_INSTRUCTION)
        sections.append("Studio catalog: " + ", ".join(f"{key} ({item['slot']})" for key, item in CATALOG.items()) + ".")
    if uncertain:
        sections.append(UNCERTAIN_INSTRUCTION)
    return "\n".join(sections)


def live_config(handle: str | None = None, *, studio: bool = False, digital: bool = False) -> types.LiveConnectConfig:
    declarations = ([t for t in TOOL_DECLARATIONS if t["name"] in {"remember_preferences","compare_looks","show_palette"}] + generative.TOOLS
                    if digital else TOOL_DECLARATIONS + (STUDIO_TOOLS + [import_tool()] if studio else []))
    return types.LiveConnectConfig(
        response_modalities=["AUDIO"],
        system_instruction=session_instruction(studio, digital=digital),
        tools=[{"function_declarations": declarations}],
        input_audio_transcription={},
        output_audio_transcription={},
        context_window_compression={"sliding_window": {}},
        session_resumption={"handle": handle},
    )
