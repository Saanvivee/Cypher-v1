"""HuBERT speech-feature + acoustic DSP emotion/stress classifier."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence

from ml_backend.audio.features import AcousticFeatures
from ml_backend.models.checkpoints import checkpoint_available, load_checkpoint, model_device, report_load_failure, report_inference_failure

EMOTION_LABELS: tuple[str, ...] = ("calm", "neutral", "anxious", "frustrated", "distressed")


@dataclass
class SpeechEmotionPrediction:
    label: str
    probabilities: Dict[str, float]
    stress_score: float  # 0..100
    confidence: float
    embedding: List[float]
    backend: str  # hubert_torch | prosodic_fallback


def _softmax(logits: Sequence[float]) -> List[float]:
    m = max(logits)
    exps = [math.exp(v - m) for v in logits]
    s = sum(exps) or 1.0
    return [e / s for e in exps]


def build_hubert_classifier(
    model_name: str = "facebook/hubert-base-ls960",
    num_classes: int = 5,
    acoustic_dim: int = 12,
    dropout: float = 0.25,
    freeze_feature_extractor: bool = True,
):
    """
    Build a PyTorch HuBERT + prosodic DSP late-fusion emotion classifier.

    Architecture:
      HuBERT encoder -> learnable attention pooling (768-d)
      12-d acoustic DSP features (pitch, jitter, shimmer, SNR, pause, tone delta) -> MLP (64-d)
      Concat [768 + 64] -> LayerNorm -> Dropout -> Linear(256) -> GELU -> Linear(num_classes)
    """
    import torch
    import torch.nn as nn
    from transformers import AutoModel

    class HuBERTEmotionClassifier(nn.Module):
        def __init__(self) -> None:
            super().__init__()
            self.encoder = AutoModel.from_pretrained(model_name)
            if freeze_feature_extractor and hasattr(self.encoder, "feature_extractor"):
                for p in self.encoder.feature_extractor.parameters():
                    p.requires_grad = False
            hidden = self.encoder.config.hidden_size
            self.attn = nn.Sequential(
                nn.Linear(hidden, 128),
                nn.Tanh(),
                nn.Linear(128, 1),
            )
            self.acoustic_proj = nn.Sequential(
                nn.Linear(acoustic_dim, 64),
                nn.LayerNorm(64),
                nn.GELU(),
                nn.Dropout(dropout),
            )
            self.head = nn.Sequential(
                nn.LayerNorm(hidden + 64),
                nn.Dropout(dropout),
                nn.Linear(hidden + 64, 256),
                nn.GELU(),
                nn.Dropout(dropout),
                nn.Linear(256, num_classes),
            )

        def forward(self, input_values, acoustic_features, attention_mask=None):
            out = self.encoder(input_values=input_values, attention_mask=attention_mask)
            h = out.last_hidden_state  # [B, T, H]
            scores = self.attn(h).squeeze(-1)  # [B, T]
            if attention_mask is not None and scores.shape[1] == attention_mask.shape[1]:
                scores = scores.masked_fill(attention_mask == 0, -1e4)
            weights = torch.softmax(scores, dim=-1).unsqueeze(-1)
            pooled = torch.sum(h * weights, dim=1)  # [B, H]
            ac = self.acoustic_proj(acoustic_features)  # [B, 64]
            fused = torch.cat([pooled, ac], dim=-1)
            logits = self.head(fused)
            return logits, pooled

    return HuBERTEmotionClassifier()


class HuBERTEmotionService:
    """Inference wrapper for HuBERT emotion classifier with graceful prosodic fallback."""

    def __init__(
        self,
        model_name: str = "facebook/hubert-base-ls960",
        checkpoint_path: Optional[str] = None,
        labels: Sequence[str] = ("calm", "neutral", "anxious", "frustrated", "distressed"),
        enable_hf_load: bool = False,
    ) -> None:
        self.model_name = model_name
        self.checkpoint_path = checkpoint_path
        self.labels = tuple(labels)
        self._model = None
        self._processor = None
        self._device = None
        self.backend = "prosodic_fallback"
        self.load_status = "checkpoint_missing"
        # A pretrained encoder alone leaves the emotion head randomly initialized.
        if checkpoint_available(checkpoint_path):
            self._try_load()

    def _try_load(self) -> None:
        try:
            from transformers import AutoFeatureExtractor

            weights = load_checkpoint(self.checkpoint_path, self.model_name, self.labels)
            device = model_device()
            self._processor = AutoFeatureExtractor.from_pretrained(self.model_name)
            model = build_hubert_classifier(self.model_name, num_classes=len(self.labels))
            model.load_state_dict(weights, strict=True)
            model.to(device).eval()
            self._device = device
            self._model = model
            self.backend = "hubert_torch"
            self.load_status = "loaded"
        except Exception as exc:
            self._model = None
            self.backend = "prosodic_fallback"
            self.load_status = report_load_failure("HuBERT", exc)

    def predict(
        self,
        acoustic: AcousticFeatures,
        waveform: Optional[Sequence[float]] = None,
        sample_rate: int = 16000,
    ) -> SpeechEmotionPrediction:
        if self._model is not None and self._processor is not None and waveform is not None and len(waveform) > 0:
            try:
                return self._predict_torch(acoustic, waveform, sample_rate)
            except Exception as exc:
                report_inference_failure("HuBERT", exc)

        # Deterministic prosodic-DSP baseline scorer (no random noise).
        jitter_z = min(acoustic.jitter_local / 0.035, 1.5)
        shimmer_z = min(acoustic.shimmer_local / 0.16, 1.5)
        pitch_z = acoustic.pitch_variance
        rate_z = max(0.0, (acoustic.speech_rate_wpm - 145.0) / 80.0)
        pause_z = min(acoustic.pause_ratio / 0.45, 1.2)
        vol_z = acoustic.volume_variance
        tone_z = min(acoustic.tone_change_delta, 1.5)
        noise_penalty = 0.25 if acoustic.ambient_noise_level == "high" else (0.10 if acoustic.ambient_noise_level == "moderate" else 0.0)

        agitation = 0.24 * jitter_z + 0.16 * shimmer_z + 0.20 * pitch_z + 0.16 * rate_z + 0.12 * vol_z + 0.12 * tone_z
        logits = [
            1.4 - 2.1 * agitation - 0.5 * pause_z,
            1.2 - 1.1 * abs(agitation - 0.25),
            -0.2 + 1.5 * agitation + 0.7 * pause_z,
            -0.5 + 1.8 * agitation + 0.4 * vol_z,
            -1.0 + 2.4 * agitation + 0.5 * tone_z + noise_penalty * 0.3,
        ]
        probs = _softmax(logits)
        emb = acoustic.feature_vector[:12] + [0.0, 0.0, 0.0, 0.0]
        return self._pack(probs, emb, "prosodic_fallback", acoustic)

    def _predict_torch(self, acoustic: AcousticFeatures, waveform: Sequence[float], sample_rate: int):
        import torch

        if sample_rate != 16000:
            import numpy as np
            samples = np.asarray(waveform, dtype=np.float32)
            count = max(1, round(len(samples) * 16000 / sample_rate))
            waveform = np.interp(np.linspace(0, len(samples) - 1, count), np.arange(len(samples)), samples).tolist()
        inputs = self._processor(list(waveform), sampling_rate=16000, return_tensors="pt", padding=True)
        ac_tensor = torch.tensor([acoustic.feature_vector], dtype=torch.float32, device=self._device)
        with torch.no_grad():
            logits, pooled = self._model(
                input_values=inputs["input_values"].to(self._device),
                acoustic_features=ac_tensor,
                attention_mask=inputs["attention_mask"].to(self._device) if "attention_mask" in inputs else None,
            )
            probs = torch.softmax(logits, dim=-1)[0].cpu().tolist()
            emb = pooled[0][:16].cpu().tolist()
        return self._pack(probs, emb, "hubert_torch", acoustic)

    def _pack(self, probs: List[float], emb: List[float], backend: str, acoustic: AcousticFeatures) -> SpeechEmotionPrediction:
        prob_map = {lbl: round(float(p), 4) for lbl, p in zip(self.labels, probs)}
        best_idx = max(range(len(probs)), key=lambda i: probs[i])
        label = self.labels[best_idx]
        # Stress weights mapped across emotion distribution.
        stress_weights = [10.0, 28.0, 62.0, 78.0, 96.0]
        stress_score = sum(p * w for p, w in zip(probs, stress_weights))
        # Modulate slightly with ambient noise uncertainty for confidence calibration.
        snr_factor = max(0.55, min(1.0, (acoustic.snr_db + 5.0) / 30.0))
        base_conf = max(probs) * 0.65 + 0.35
        confidence = max(0.35, min(0.98, base_conf * snr_factor))
        return SpeechEmotionPrediction(
            label=label,
            probabilities=prob_map,
            stress_score=round(max(0.0, min(100.0, stress_score)), 1),
            confidence=round(confidence, 3),
            embedding=[round(float(x), 4) for x in emb],
            backend=backend,
        )
