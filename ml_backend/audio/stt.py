"""Streaming Speech-to-Text wrapper (faster-whisper / whisper / mock) and WER/CER evaluation."""

from __future__ import annotations

import re
import time
from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence, Tuple


@dataclass
class STTResult:
    text: str
    language: str
    confidence: float
    latency_ms: float
    backend: str
    word_count: int
    segments: List[Dict[str, object]]


def _normalize_text(text: str) -> str:
    text = text.lower().strip()
    text = re.sub(r"[^\w\s]", "", text)
    return re.sub(r"\s+", " ", text).strip()


def _levenshtein(ref: Sequence[str], hyp: Sequence[str]) -> Tuple[int, int, int, int]:
    """Return (distance, substitutions, deletions, insertions)."""
    n, m = len(ref), len(hyp)
    dp = [[(0, 0, 0, 0) for _ in range(m + 1)] for _ in range(n + 1)]
    for i in range(1, n + 1):
        dp[i][0] = (i, 0, i, 0)
    for j in range(1, m + 1):
        dp[0][j] = (j, 0, 0, j)
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            if ref[i - 1] == hyp[j - 1]:
                dp[i][j] = dp[i - 1][j - 1]
            else:
                sub = dp[i - 1][j - 1]
                dele = dp[i - 1][j]
                ins = dp[i][j - 1]
                cand_sub = (sub[0] + 1, sub[1] + 1, sub[2], sub[3])
                cand_del = (dele[0] + 1, dele[1], dele[2] + 1, dele[3])
                cand_ins = (ins[0] + 1, ins[1], ins[2], ins[3] + 1)
                dp[i][j] = min(cand_sub, cand_del, cand_ins, key=lambda t: t[0])
    return dp[n][m]


def compute_wer(reference: str, hypothesis: str) -> Dict[str, float]:
    """Compute Word Error Rate (WER) with S/D/I breakdown (compatible with jiwer definition)."""
    ref_words = _normalize_text(reference).split()
    hyp_words = _normalize_text(hypothesis).split()
    if not ref_words:
        return {"wer": 0.0 if not hyp_words else 1.0, "substitutions": 0, "deletions": 0, "insertions": len(hyp_words), "ref_words": 0}
    dist, sub, dele, ins = _levenshtein(ref_words, hyp_words)
    return {
        "wer": dist / len(ref_words),
        "substitutions": sub,
        "deletions": dele,
        "insertions": ins,
        "ref_words": len(ref_words),
    }


def compute_corpus_wer(pairs: List[Tuple[str, str]]) -> Dict[str, float]:
    """Compute micro-averaged corpus WER across (reference, hypothesis) pairs."""
    total_err = 0
    total_words = 0
    total_sub = 0
    total_del = 0
    total_ins = 0
    for ref, hyp in pairs:
        res = compute_wer(ref, hyp)
        total_err += int(res["substitutions"] + res["deletions"] + res["insertions"])
        total_sub += int(res["substitutions"])
        total_del += int(res["deletions"])
        total_ins += int(res["insertions"])
        total_words += int(res["ref_words"])
    return {
        "corpus_wer": round(total_err / max(total_words, 1), 4),
        "corpus_wer_pct": round(100.0 * total_err / max(total_words, 1), 2),
        "total_words": total_words,
        "substitutions": total_sub,
        "deletions": total_del,
        "insertions": total_ins,
        "num_segments": len(pairs),
    }


def compute_cer(reference: str, hypothesis: str) -> float:
    """Compute Character Error Rate (CER)."""
    ref_chars = list(_normalize_text(reference))
    hyp_chars = list(_normalize_text(hypothesis))
    if not ref_chars:
        return 0.0 if not hyp_chars else 1.0
    dist, _, _, _ = _levenshtein(ref_chars, hyp_chars)
    return dist / len(ref_chars)


class StreamingSTT:
    """
    Production wrapper supporting faster-whisper (preferred for <1.8s latency SLO),
    openai-whisper, or explicit pass-through fallback when weights aren't installed.
    """

    def __init__(self, backend: str = "faster_whisper", model_size: str = "base", device: str = "auto") -> None:
        self.requested_backend = backend
        self.model_size = model_size
        self.device = device
        self._model = None
        self.active_backend = "unavailable"
        self._load_backend()

    def _load_backend(self) -> None:
        if self.requested_backend == "mock":
            self.active_backend = "mock"
            return
        if self.requested_backend == "faster_whisper":
            try:
                from faster_whisper import WhisperModel  # type: ignore

                compute_type = "int8" if self.device in ("cpu", "auto") else "float16"
                dev = "cpu" if self.device == "auto" else self.device
                self._model = WhisperModel(self.model_size, device=dev, compute_type=compute_type)
                self.active_backend = "faster_whisper"
                return
            except Exception:
                pass
        if self.requested_backend in ("faster_whisper", "whisper"):
            try:
                import whisper  # type: ignore

                self._model = whisper.load_model(self.model_size)
                self.active_backend = "whisper"
                return
            except Exception:
                pass
        self.active_backend = "mock"

    def transcribe(
        self,
        waveform_or_path,
        language_hint: Optional[str] = None,
        fallback_text: str = "",
        sample_rate: int = 16000,
    ) -> STTResult:
        t0 = time.perf_counter()
        if self.active_backend in ("faster_whisper", "whisper") and not isinstance(waveform_or_path, (str, bytes)):
            import numpy as np
            audio = np.asarray(waveform_or_path, dtype=np.float32)
            if sample_rate <= 0:
                raise ValueError("Sample rate must be positive")
            if sample_rate != 16000 and len(audio):
                size = max(1, round(len(audio) * 16000 / sample_rate))
                audio = np.interp(np.arange(size) * sample_rate / 16000, np.arange(len(audio)), audio).astype(np.float32)
            waveform_or_path = audio
        if self.active_backend == "faster_whisper" and self._model is not None:
            segments_iter, info = self._model.transcribe(
                waveform_or_path,
                language=language_hint,
                vad_filter=True,
                beam_size=3,
                condition_on_previous_text=False,
            )
            segs = []
            parts = []
            for s in segments_iter:
                parts.append(s.text.strip())
                segs.append({"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip()})
            text = " ".join(parts).strip()
            latency_ms = (time.perf_counter() - t0) * 1000.0
            return STTResult(
                text=text,
                language=getattr(info, "language", language_hint or "en"),
                confidence=round(float(getattr(info, "language_probability", 0.9)), 3),
                latency_ms=round(latency_ms, 2),
                backend="faster_whisper",
                word_count=len(text.split()),
                segments=segs,
            )

        if self.active_backend == "whisper" and self._model is not None:
            out = self._model.transcribe(waveform_or_path, language=language_hint, fp16=False)
            text = out.get("text", "").strip()
            segs = [{"start": round(s["start"], 2), "end": round(s["end"], 2), "text": s["text"].strip()} for s in out.get("segments", [])]
            latency_ms = (time.perf_counter() - t0) * 1000.0
            return STTResult(
                text=text,
                language=out.get("language", language_hint or "en"),
                confidence=0.88,
                latency_ms=round(latency_ms, 2),
                backend="whisper",
                word_count=len(text.split()),
                segments=segs,
            )

        latency_ms = (time.perf_counter() - t0) * 1000.0
        text = fallback_text.strip()
        return STTResult(
            text=text,
            language=language_hint or "en",
            confidence=0.0 if not text else 0.75,
            latency_ms=round(latency_ms, 2),
            backend="mock_passthrough",
            word_count=len(text.split()),
            segments=[{"start": 0.0, "end": 0.0, "text": text}] if text else [],
        )
