"""Multilingual language detection, translation (Helsinki-NLP / IndicTrans2-compatible), and insurance NLP."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from ml_backend.governance.dpdp import redact_pii

# Unicode script ranges for fast zero-latency Indian & English language detection.
SCRIPT_RANGES: Tuple[Tuple[str, int, int], ...] = (
    ("hi", 0x0900, 0x097F),  # Devanagari (Hindi / Marathi)
    ("bn", 0x0980, 0x09FF),  # Bengali
    ("gu", 0x0A80, 0x0AFF),  # Gujarati
    ("ta", 0x0B80, 0x0BFF),  # Tamil
    ("te", 0x0C00, 0x0C7F),  # Telugu
    ("kn", 0x0C80, 0x0CFF),  # Kannada
)

MARATHI_MARKERS = ("आहे", "नाही", "माझ्या", "गाडी", "विमा", "झाला")

# Lightweight glossary for offline multilingual translation demo of common insurance phrases.
OFFLINE_PHRASE_GLOSSARY: Dict[str, str] = {
    "मेरा एक्सीडेंट हो गया है": "I had an accident",
    "मेरी गाड़ी": "my car",
    "क्लेम": "claim",
    "पॉलिसी नंबर": "policy number",
    "अस्पताल": "hospital",
    "आपातकालीन": "emergency",
    "आग लग गई": "there was a fire",
    "चोरी हो गई": "it was stolen",
    "चोट": "injury",
    "मदद": "help",
    "तुरंत": "immediately",
}

URGENCY_KEYWORDS = (
    "emergency", "urgent", "immediately", "asap", "right now", "critical",
    "hospital", "injured", "injury", "accident", "totaled", "fire", "flood",
    "theft", "stolen", "death", "deceased", "funeral", "medical", "surgery",
    "ambulance", "homeless", "bleeding", "uninhabitable", "crash",
)

STOP_WORDS = frozenset(
    {
        "the", "a", "an", "is", "it", "in", "on", "at", "to", "for", "of", "and", "or",
        "but", "with", "my", "your", "our", "this", "that", "was", "have", "been", "will",
        "would", "could", "should", "i", "we", "they", "you", "he", "she", "had", "has",
        "are", "were", "from", "about", "just", "very", "really", "also", "some", "can",
    }
)

ENTITY_PATTERNS: Tuple[Tuple[str, re.Pattern[str]], ...] = (
    ("POLICY", re.compile(r"(?:policy\s*(?:number|no\.?|#)\s*:?\s*)([A-Z]{2,5}[-A-Z0-9]{3,})", re.I)),
    ("CLAIM", re.compile(r"(?:claim\s*(?:number|no\.?|#)\s*:?\s*)([A-Z]{2,5}[-A-Z0-9]{3,})", re.I)),
    ("AMOUNT", re.compile(r"(?:[$₹]|rs\.?|inr)\s?[\d,]+(?:\.\d{1,2})?", re.I)),
    ("DATE", re.compile(r"\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{2,4})\b", re.I)),
    ("VEHICLE", re.compile(r"\b[A-Z]{2}\s?\d{2}\s?[A-Z]{1,2}\s?\d{4}\b")),
)


@dataclass
class MultilingualNLPResult:
    original_text: str
    translated_text: str
    redacted_text: str
    detected_language: str
    translation_backend: str
    pii_redacted_counts: Dict[str, int]
    keywords: List[str]
    entities: List[Dict[str, str]]
    intent: str
    claim_type_hint: Optional[str]
    urgency_indicators: List[str]
    missing_fields: List[str] = field(default_factory=list)


def detect_language(text: str) -> str:
    """Detect script/language across English and major Indian languages."""
    if not text.strip():
        return "en"
    counts: Dict[str, int] = {}
    for ch in text:
        cp = ord(ch)
        for lang, lo, hi in SCRIPT_RANGES:
            if lo <= cp <= hi:
                counts[lang] = counts.get(lang, 0) + 1
                break
    if not counts:
        return "en"
    top_lang = max(counts.items(), key=lambda kv: kv[1])[0]
    if top_lang == "hi" and any(m in text for m in MARATHI_MARKERS):
        return "mr"
    return top_lang


class MultilingualTranslator:
    """
    Translates regional language transcripts to English for unified RAG/NLP.
    Supports HuggingFace MarianMT / NLLB / IndicTrans2 pipelines when installed,
    with an offline glossary fallback so local development never crashes.
    """

    def __init__(self, model_name: str = "Helsinki-NLP/opus-mt-mul-en", enable_hf_load: bool = False) -> None:
        self.model_name = model_name
        self._pipe = None
        self.backend = "passthrough_glossary"
        if enable_hf_load:
            self._try_load()

    def _try_load(self) -> None:
        try:
            from transformers import pipeline  # type: ignore

            self._pipe = pipeline("translation", model=self.model_name)
            self.backend = "hf_translation"
        except Exception:
            self._pipe = None
            self.backend = "passthrough_glossary"

    def translate_to_english(self, text: str, source_lang: str) -> Tuple[str, str]:
        if source_lang == "en" or not text.strip():
            return text, "none_needed"
        if self._pipe is not None:
            try:
                out = self._pipe(text, max_length=256)
                return str(out[0]["translation_text"]), "hf_translation"
            except Exception:
                pass
        translated = text
        for src, tgt in OFFLINE_PHRASE_GLOSSARY.items():
            if src in translated:
                translated = translated.replace(src, tgt)
        return translated, "offline_glossary_fallback"


def extract_keywords(text: str, limit: int = 8) -> List[str]:
    words = re.findall(r"\b[a-zA-Z]{3,}\b", text.lower())
    freq: Dict[str, int] = {}
    for w in words:
        if w not in STOP_WORDS:
            freq[w] = freq.get(w, 0) + 1
    return [w for w, _ in sorted(freq.items(), key=lambda kv: (-kv[1], kv[0]))[:limit]]


def extract_entities(text: str) -> List[Dict[str, str]]:
    entities: List[Dict[str, str]] = []
    for etype, pat in ENTITY_PATTERNS:
        for m in pat.finditer(text):
            entities.append({"text": m.group(0), "type": etype, "value": m.group(1) if m.lastindex else m.group(0)})
    return entities


def detect_intent(text: str) -> str:
    lower = text.lower()
    if any(p in lower for p in ("speak to a manager", "speak with a supervisor", "supervisor", "escalate", "manager")):
        return "escalation_request"
    if any(p in lower for p in ("appeal", "denied", "rejected claim")):
        return "appeal_denial"
    if ("file" in lower or "register" in lower or "report" in lower or "start" in lower) and "claim" in lower:
        return "file_claim"
    if "status" in lower or "update" in lower or "progress" in lower:
        return "check_status"
    if "cancel" in lower:
        return "cancel_policy"
    if any(p in lower for p in ("coverage", "covered", "deductible", "copay", "limit", "exclusion")):
        return "coverage_inquiry"
    if any(p in lower for p in ("document", "form", "receipt", "certificate", "police report", "fir")):
        return "document_request"
    if any(p in lower for p in ("payment", "reimburse", "payout", "settlement")):
        return "payment_inquiry"
    return "general_inquiry"


def infer_claim_type(text: str) -> Optional[str]:
    lower = text.lower()
    if any(w in lower for w in ("car", "vehicle", "collision", "crash", "accident", "auto", "bumper", "rear-end", "highway", "driver", "theft", "stolen")):
        return "auto"
    if any(w in lower for w in ("house", "home", "roof", "kitchen", "fire", "hail", "leak", "pipe", "flood", "property", "basement")):
        return "home"
    if any(w in lower for w in ("hospital", "surgery", "doctor", "medical", "health", "prescription", "appendectomy", "ambulance", "ward")):
        return "health"
    if any(w in lower for w in ("passed away", "death", "deceased", "beneficiary", "funeral", "life policy")):
        return "life"
    if any(w in lower for w in ("business", "office", "warehouse", "commercial", "revenue", "employees", "inventory")):
        return "commercial"
    if any(w in lower for w in ("liability", "lawsuit", "sue", "third party", "slip and fall")):
        return "liability"
    return None


def analyze_transcript_multilingual(
    text: str,
    translator: Optional[MultilingualTranslator] = None,
    existing_entities: Optional[List[Dict[str, str]]] = None,
    redact_pii_flag: bool = True,
) -> MultilingualNLPResult:
    """Run language detection -> English translation -> PII redaction -> entity/intent/urgency NLP."""
    lang = detect_language(text)
    if translator is None:
        translator = MultilingualTranslator()
    translated, t_backend = translator.translate_to_english(text, lang)
    redacted, pii_counts = redact_pii(translated) if redact_pii_flag else (translated, {})
    entities = extract_entities(translated)
    all_types = {e["type"] for e in (existing_entities or [])} | {e["type"] for e in entities}
    missing = [req for req in ("POLICY", "DATE") if req not in all_types]
    lower = translated.lower()
    urgency = [kw for kw in URGENCY_KEYWORDS if kw in lower]

    return MultilingualNLPResult(
        original_text=text,
        translated_text=translated,
        redacted_text=redacted,
        detected_language=lang,
        translation_backend=t_backend,
        pii_redacted_counts=pii_counts,
        keywords=extract_keywords(redacted),
        entities=entities,
        intent=detect_intent(translated),
        claim_type_hint=infer_claim_type(translated),
        urgency_indicators=urgency,
        missing_fields=missing,
    )
