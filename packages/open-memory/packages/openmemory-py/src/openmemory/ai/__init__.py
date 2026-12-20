from .adapter import AIAdapter
from .synthetic import SyntheticAdapter

_LAZY_EXPORTS = {
    "OpenAIAdapter": ".openai",
    "OllamaAdapter": ".ollama",
    "GeminiAdapter": ".gemini",
    "AwsAdapter": ".aws",
    "SirayAdapter": ".siray",
    "MiniMaxAdapter": ".minimax",
}


def __getattr__(name: str):
    if name in _LAZY_EXPORTS:
        import importlib
        mod = importlib.import_module(_LAZY_EXPORTS[name], __name__)
        return getattr(mod, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


__all__ = ["AIAdapter", "OpenAIAdapter", "OllamaAdapter", "GeminiAdapter", "AwsAdapter", "SyntheticAdapter", "SirayAdapter", "MiniMaxAdapter"]
