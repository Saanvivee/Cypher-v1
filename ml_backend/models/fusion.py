"""Multimodal late-fusion stress & emotion scorer (HuBERT + Acoustic DSP + RoBERTa)."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Dict, List, Optional

from ml_backend.audio.features import AcousticFeatures
from ml_backend.governance.dpdp import enforce_human_review_guardrail
from ml_backend.models.hubert_emotion import SpeechEmotionPrediction
from ml_backend.models.roberta_emotion import TextEmotionPrediction


@dataclass
class FusedStressAssessment:
    score: float  # 0..100
    confidence: float  # 0..1
    level: str  # low | moderate | high | critical
    emotion_label: str
    emotion_probabilities: Dict[str, float]
    contributing_factors: List[str]
    pitch_variance: float
    speech_rate: float
    pause_frequency: float
    volume_variance: float
    shakiness_score: float
    tone_change_delta: float
    ambient_noise_level: str
    snr_db: float
    recommendation: str
    model_backends: Dict[str, str]
    decision_mode: str = "human_review_only"
    automated_fraud_decision: bool = False
    requires_human_review: bool = False
    governance_notice: str = ""

    def to_dict(self) -> Dict[str, object]:
        return asdict(self)


class MultimodalStressFusion:
    """
    Combines HuBERT speech-emotion probabilities, acoustic DSP indicators
    (shakiness, tone change, ambient noise), and RoBERTa transcript-emotion
    probabilities using reliability-weighted late fusion.

    STRICT INVARIANT: Output is strictly for human triage/review only.
    No automated fraud determinations are ever produced.
    """

    def __init__(
        self,
        speech_weight: float = 0.45,
        text_weight: float = 0.40,
        context_weight: float = 0.15,
        review_threshold: float = 65.0,
        critical_threshold: float = 80.0,
    ) -> None:
        self.speech_weight = speech_weight
        self.text_weight = text_weight
        self.context_weight = context_weight
        self.review_threshold = review_threshold
        self.critical_threshold = critical_threshold

    def fuse(
        self,
        speech_pred: Optional[SpeechEmotionPrediction],
        text_pred: TextEmotionPrediction,
        acoustic: Optional[AcousticFeatures],
        call_duration_seconds: int = 0,
        previous_stress_score: Optional[float] = None,
        urgency_indicators: Optional[List[str]] = None,
    ) -> FusedStressAssessment:
        urgency_indicators = urgency_indicators or []
        factors: List[str] = []

        # Reliability adjustment: down-weight speech if ambient noise is high (low SNR).
        w_speech = self.speech_weight if speech_pred is not None else 0.0
        w_text = self.text_weight
        w_ctx = self.context_weight
        if acoustic is not None and speech_pred is not None:
            if acoustic.ambient_noise_level == "high":
                w_speech *= 0.6
                factors.append(f"High ambient noise detected (SNR {acoustic.snr_db:.1f} dB) — acoustic weight reduced")
            elif acoustic.ambient_noise_level == "moderate":
                w_speech *= 0.85

        total_w = w_speech + w_text + w_ctx
        w_speech /= total_w
        w_text /= total_w
        w_ctx /= total_w

        # Context stress component (duration, urgency keywords, rapid escalation).
        ctx_score = 25.0
        if urgency_indicators:
            ctx_score += min(45.0, len(urgency_indicators) * 14.0)
            factors.append(f"Urgency indicators: {', '.join(urgency_indicators[:3])}")
        if call_duration_seconds > 600:
            ctx_score += 20.0
            factors.append("Extended call duration (>10 min)")
        elif call_duration_seconds > 300:
            ctx_score += 10.0
            factors.append("Long call duration (>5 min)")
        ctx_score = min(100.0, ctx_score)

        speech_score = speech_pred.stress_score if speech_pred is not None else text_pred.stress_score
        raw_score = w_speech * speech_score + w_text * text_pred.stress_score + w_ctx * ctx_score

        # Rapid escalation smoothing (flag when stress jumps sharply vs prior turn).
        if previous_stress_score is not None:
            delta = raw_score - previous_stress_score
            if delta >= 15.0:
                factors.append(f"Stress escalating rapidly (+{delta:.1f} pts)")
            raw_score = 0.72 * raw_score + 0.28 * previous_stress_score

        # Acoustic contributing factors for agent explainability.
        if acoustic is not None:
            if acoustic.shakiness_score >= 55.0:
                factors.append(f"Elevated voice shakiness/tremor (score {acoustic.shakiness_score:.0f}, jitter {acoustic.jitter_local:.3f})")
            if acoustic.tone_change_delta >= 0.30:
                factors.append(f"Noticeable tone shift from caller baseline (Δ={acoustic.tone_change_delta:.2f})")
            if acoustic.speech_rate_wpm >= 175.0:
                factors.append(f"Rapid speech rate ({acoustic.speech_rate_wpm:.0f} WPM)")
            if acoustic.pause_ratio >= 0.42:
                factors.append(f"Frequent hesitation pauses ({acoustic.pause_ratio * 100:.0f}% silence)")

        if text_pred.sentiment_label in ("negative", "distressed"):
            factors.append(f"Transcript sentiment: {text_pred.sentiment_label} ({text_pred.sentiment_score:+.2f})")

        # Fuse emotion probability distributions.
        fused_probs: Dict[str, float] = {}
        labels = list(text_pred.probabilities.keys())
        sp_w = w_speech / max(w_speech + w_text, 1e-6)
        tx_w = 1.0 - sp_w
        for lbl in labels:
            p_sp = speech_pred.probabilities.get(lbl, 0.0) if speech_pred is not None else text_pred.probabilities[lbl]
            p_tx = text_pred.probabilities[lbl]
            fused_probs[lbl] = round(sp_w * p_sp + tx_w * p_tx, 4)
        top_emotion = max(fused_probs.items(), key=lambda kv: kv[1])[0]

        score = round(max(0.0, min(100.0, raw_score)), 1)
        if speech_pred is not None:
            conf = round(max(0.35, min(0.98, 0.55 * speech_pred.confidence + 0.45 * text_pred.confidence)), 3)
        else:
            conf = round(max(0.35, min(0.95, text_pred.confidence * 0.9)), 3)

        if score >= self.critical_threshold:
            level = "critical"
            recommendation = (
                "Critical stress flagged for human review. Acknowledge emotion immediately, offer supervisor "
                "support, and avoid rapid-fire questioning."
            )
        elif score >= self.review_threshold:
            level = "high"
            recommendation = (
                "High stress flagged for human review. Use active listening, slow pacing, and provide "
                "concrete next steps with clear timelines."
            )
        elif score >= 35.0:
            level = "moderate"
            recommendation = "Monitor caller tone and confirm understanding at each intake step."
        else:
            level = "low"
            recommendation = "Call proceeding calmly. Continue standard guided intake."

        payload = FusedStressAssessment(
            score=score,
            confidence=conf,
            level=level,
            emotion_label=top_emotion,
            emotion_probabilities=fused_probs,
            contributing_factors=factors if factors else ["Baseline calm call indicators"],
            pitch_variance=acoustic.pitch_variance if acoustic else round(0.25 + (score / 100.0) * 0.5, 3),
            speech_rate=acoustic.speech_rate_wpm if acoustic else round(125.0 + (score / 100.0) * 55.0, 1),
            pause_frequency=acoustic.pause_frequency if acoustic else round(0.12 + (score / 100.0) * 0.3, 3),
            volume_variance=acoustic.volume_variance if acoustic else round(0.18 + (score / 100.0) * 0.45, 3),
            shakiness_score=acoustic.shakiness_score if acoustic else 0.0,
            tone_change_delta=acoustic.tone_change_delta if acoustic else 0.0,
            ambient_noise_level=acoustic.ambient_noise_level if acoustic else "unknown",
            snr_db=acoustic.snr_db if acoustic else 0.0,
            recommendation=recommendation,
            model_backends={
                "speech": speech_pred.backend if speech_pred else "not_provided",
                "text": text_pred.backend,
                "fusion": "reliability_weighted_late_fusion",
            },
        ).to_dict()
        guarded = enforce_human_review_guardrail(payload, stress_threshold=self.review_threshold)
        return FusedStressAssessment(**guarded)
