"""Multilingual NLP module."""

from .multilingual import (
    MultilingualNLPResult,
    MultilingualTranslator,
    analyze_transcript_multilingual,
    detect_intent,
    detect_language,
    extract_entities,
    extract_keywords,
    infer_claim_type,
)

__all__ = [
    "MultilingualNLPResult",
    "MultilingualTranslator",
    "analyze_transcript_multilingual",
    "detect_intent",
    "detect_language",
    "extract_entities",
    "extract_keywords",
    "infer_claim_type",
]
