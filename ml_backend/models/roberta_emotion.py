"""RoBERTa / XLM-RoBERTa transcript-embedding emotion, sentiment & intent classifier."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence
from ml_backend.models.checkpoints import checkpoint_available, load_checkpoint, model_device, report_load_failure, report_inference_failure


@dataclass
class TextEmotionPrediction:
    label: str
    probabilities: Dict[str, float]
    sentiment_score: float  # -1..1
    sentiment_label: str  # positive | neutral | negative | distressed
    stress_score: float  # 0..100
    confidence: float
    backend: str  # roberta_torch | lexicon_fallback


def _softmax(logits: Sequence[float]) -> List[float]:
    m = max(logits)
    exps = [math.exp(v - m) for v in logits]
    s = sum(exps) or 1.0
    return [e / s for e in exps]


CALM_TERMS = {"thank", "thanks", "appreciate", "helpful", "great", "understood", "clear", "resolved", "relief", "okay", "sure", "good", "fine"}
ANXIOUS_TERMS = {"worried", "nervous", "scared", "hospital", "emergency", "accident", "injured", "surgery", "ambulance", "shaking", "panic", "help", "urgent", "immediately", "asap"}
FRUSTRATED_TERMS = {"frustrated", "angry", "upset", "unacceptable", "ridiculous", "denied", "delay", "waiting", "again", "nobody", "lawyer", "sue", "complaint", "escalate", "manager", "supervisor", "terrible", "worst"}
DISTRESSED_TERMS = {"devastated", "destroyed", "death", "deceased", "died", "passed away", "funeral", "fire", "flood", "homeless", "lost everything", "cannot believe", "crying", "bleeding", "critical"}


def build_roberta_classifier(
    model_name: str = "xlm-roberta-base",
    num_classes: int = 5,
    dropout: float = 0.2,
):
    """
    Build a PyTorch RoBERTa / XLM-RoBERTa transcript emotion classifier.

    Mean-pools masked token hidden states and classifies into emotion labels.
    """
    import torch
    import torch.nn as nn
    from transformers import AutoModel

    class RoBERTaEmotionClassifier(nn.Module):
        def __init__(self) -> None:
            super().__init__()
            self.encoder = AutoModel.from_pretrained(model_name)
            hidden = self.encoder.config.hidden_size
            self.classifier = nn.Sequential(
                nn.LayerNorm(hidden),
                nn.Dropout(dropout),
                nn.Linear(hidden, 256),
                nn.GELU(),
                nn.Dropout(dropout),
                nn.Linear(256, num_classes),
            )

        def forward(self, input_ids, attention_mask):
            out = self.encoder(input_ids=input_ids, attention_mask=attention_mask)
            h = out.last_hidden_state
            mask = attention_mask.unsqueeze(-1).float()
            pooled = (h * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1e-6)
            logits = self.classifier(pooled)
            return logits, pooled

    return RoBERTaEmotionClassifier()


class RoBERTaEmotionService:
    """Inference wrapper for (XLM-)RoBERTa transcript emotion classifier."""

    def __init__(
        self,
        model_name: str = "xlm-roberta-base",
        checkpoint_path: Optional[str] = None,
        labels: Sequence[str] = ("calm", "neutral", "anxious", "frustrated", "distressed"),
        enable_hf_load: bool = False,
    ) -> None:
        self.model_name = model_name
        self.checkpoint_path = checkpoint_path
        self.labels = tuple(labels)
        self._model = None
        self._tokenizer = None
        self._device = None
        self.backend = "lexicon_fallback"
        self.load_status = "checkpoint_missing"
        if checkpoint_available(checkpoint_path):
            self._try_load()

    def _try_load(self) -> None:
        try:
            from transformers import AutoTokenizer

            weights = load_checkpoint(self.checkpoint_path, self.model_name, self.labels)
            device = model_device()
            self._tokenizer = AutoTokenizer.from_pretrained(self.model_name)
            model = build_roberta_classifier(self.model_name, num_classes=len(self.labels))
            model.load_state_dict(weights, strict=True)
            model.to(device).eval()
            self._device = device
            self._model = model
            self.backend = "roberta_torch"
            self.load_status = "loaded"
        except Exception as exc:
            self._model = None
            self.backend = "lexicon_fallback"
            self.load_status = report_load_failure("RoBERTa", exc)

    def predict(self, text: str) -> TextEmotionPrediction:
        if self._model is not None and self._tokenizer is not None and text.strip():
            try:
                import torch
                enc = self._tokenizer(text, return_tensors="pt", truncation=True, max_length=256, padding=True)
                with torch.no_grad():
                    logits, _ = self._model(input_ids=enc["input_ids"].to(self._device),
                                            attention_mask=enc["attention_mask"].to(self._device))
                    probs = torch.softmax(logits, dim=-1)[0].cpu().tolist()
                return self._pack(probs, "roberta_torch")
            except Exception as exc:
                report_inference_failure("RoBERTa", exc)

        lower = text.lower()
        calm_hits = sum(1 for t in CALM_TERMS if t in lower)
        anx_hits = sum(1 for t in ANXIOUS_TERMS if t in lower)
        fru_hits = sum(1 for t in FRUSTRATED_TERMS if t in lower)
        dis_hits = sum(1 for t in DISTRESSED_TERMS if t in lower)
        excl = min(text.count("!"), 4) * 0.25
        caps_ratio = sum(1 for c in text if c.isupper()) / max(len(text), 1)
        caps_boost = 0.45 if caps_ratio > 0.35 and len(text) > 10 else 0.0

        logits = [
            0.7 + 0.9 * calm_hits - 0.6 * (anx_hits + fru_hits + dis_hits),
            1.1 - 0.35 * (anx_hits + fru_hits + dis_hits + calm_hits),
            -0.3 + 1.0 * anx_hits + 0.3 * dis_hits + 0.3 * excl,
            -0.4 + 1.1 * fru_hits + 0.5 * excl + caps_boost,
            -0.9 + 1.5 * dis_hits + 0.35 * anx_hits + 0.25 * fru_hits,
        ]
        probs = _softmax(logits)
        return self._pack(probs, "lexicon_fallback")

    def _pack(self, probs: List[float], backend: str) -> TextEmotionPrediction:
        prob_map = {lbl: round(float(p), 4) for lbl, p in zip(self.labels, probs)}
        best_idx = max(range(len(probs)), key=lambda i: probs[i])
        label = self.labels[best_idx]
        # Sentiment polarity in [-1, 1]
        sentiment = probs[0] * 0.85 + probs[1] * 0.05 - probs[2] * 0.35 - probs[3] * 0.65 - probs[4] * 0.95
        sentiment = max(-1.0, min(1.0, sentiment))
        if label == "distressed" or sentiment <= -0.65:
            sent_label = "distressed"
        elif sentiment <= -0.2:
            sent_label = "negative"
        elif sentiment >= 0.2:
            sent_label = "positive"
        else:
            sent_label = "neutral"
        stress_weights = [10.0, 26.0, 62.0, 78.0, 96.0]
        stress_score = sum(p * w for p, w in zip(probs, stress_weights))
        confidence = max(0.45, min(0.96, max(probs) * 0.65 + 0.35))
        return TextEmotionPrediction(
            label=label,
            probabilities=prob_map,
            sentiment_score=round(sentiment, 3),
            sentiment_label=sent_label,
            stress_score=round(max(0.0, min(100.0, stress_score)), 1),
            confidence=round(confidence, 3),
            backend=backend,
        )
