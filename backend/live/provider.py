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


def configuration_error() -> str | None:
    """Describe settings locally. Checking the archive must never contact Google."""
    provider = os.getenv("GEMINI_PROVIDER", "developer").strip().lower()
    if provider == "vertex":
        if not os.getenv("GOOGLE_CLOUD_PROJECT") or not os.getenv("GOOGLE_CLOUD_LOCATION"):
            return "Set GOOGLE_CLOUD_PROJECT and GOOGLE_CLOUD_LOCATION and configure Application Default Credentials to use Vertex AI."
        return None
    if provider != "developer":
        return "Set GEMINI_PROVIDER to developer or vertex on the server."
    if not os.getenv("GEMINI_API_KEY", "").strip():
        return "Set GEMINI_API_KEY on the server to enable Gemini Live, or open the offline demo."
    return None


def create_client() -> genai.Client:
    error = configuration_error()
    if error:
        raise ConfigurationError(error)
    if os.getenv("GEMINI_PROVIDER", "developer").strip().lower() == "vertex":
        return genai.Client(vertexai=True, project=os.environ["GOOGLE_CLOUD_PROJECT"],
                            location=os.environ["GOOGLE_CLOUD_LOCATION"])
    # The SDK appends "/ws/..." to this base verbatim. Keep the published
    # Developer Live endpoint and version explicit across SDK default changes.
    options = types.HttpOptions(api_version="v1beta", base_url="https://generativelanguage.googleapis.com")
    return genai.Client(vertexai=False, api_key=os.environ["GEMINI_API_KEY"], http_options=options)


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
