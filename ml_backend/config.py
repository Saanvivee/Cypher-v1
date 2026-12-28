"""Central configuration for the Cypher real-time insurance ML backend."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
POLICIES_DIR = DATA_DIR / "policies"
ARTIFACTS_DIR = BASE_DIR / "artifacts"
AUDIT_LOG_PATH = Path(os.getenv("CYPHER_AUDIT_LOG_PATH", str(BASE_DIR / "logs" / "audit.jsonl")))


@dataclass(frozen=True)
class ModelConfig:
    stt_backend: str = os.getenv("CYPHER_STT_BACKEND", "faster_whisper")  # faster_whisper | whisper | mock
    stt_model_size: str = os.getenv("CYPHER_STT_MODEL_SIZE", "base")
    hubert_model_name: str = os.getenv("CYPHER_HUBERT_MODEL", "facebook/hubert-base-ls960")
    hubert_checkpoint: str = os.getenv("CYPHER_HUBERT_CKPT", str(ARTIFACTS_DIR / "hubert_emotion.pt"))
    roberta_model_name: str = os.getenv("CYPHER_ROBERTA_MODEL", "xlm-roberta-base")
    roberta_checkpoint: str = os.getenv("CYPHER_ROBERTA_CKPT", str(ARTIFACTS_DIR / "roberta_emotion.pt"))
    fusion_checkpoint: str = os.getenv("CYPHER_FUSION_CKPT", str(ARTIFACTS_DIR / "fusion_head.pt"))
    embedding_model_name: str = os.getenv("CYPHER_EMBED_MODEL", "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2")
    translation_model_name: str = os.getenv("CYPHER_TRANSLATION_MODEL", "Helsinki-NLP/opus-mt-mul-en")
    sample_rate: int = int(os.getenv("CYPHER_SAMPLE_RATE", "16000"))
    max_audio_seconds: float = float(os.getenv("CYPHER_MAX_AUDIO_SECONDS", "30.0"))
    emotion_labels: tuple[str, ...] = ("calm", "neutral", "anxious", "frustrated", "distressed")


@dataclass(frozen=True)
class StreamingConfig:
    kafka_enabled: bool = os.getenv("CYPHER_KAFKA_ENABLED", "false").lower() == "true"
    kafka_bootstrap_servers: str = os.getenv("CYPHER_KAFKA_SERVERS", "localhost:9092")
    kafka_topic_calls: str = os.getenv("CYPHER_KAFKA_TOPIC_CALLS", "cypher.calls.segments")
    kafka_topic_alerts: str = os.getenv("CYPHER_KAFKA_TOPIC_ALERTS", "cypher.triage.alerts")
    kafka_topic_audit: str = os.getenv("CYPHER_KAFKA_TOPIC_AUDIT", "cypher.governance.audit")
    redis_enabled: bool = os.getenv("CYPHER_REDIS_ENABLED", "false").lower() == "true"
    redis_url: str = os.getenv("CYPHER_REDIS_URL", "redis://localhost:6379/0")
    redis_queue_key: str = os.getenv("CYPHER_REDIS_QUEUE_KEY", "cypher:triage:priority")
    latency_slo_ms: float = float(os.getenv("CYPHER_LATENCY_SLO_MS", "1800.0"))


@dataclass(frozen=True)
class GovernanceConfig:
    """DPDP Act 2023 compliance & human-in-the-loop safety invariants."""

    require_explicit_consent: bool = os.getenv("CYPHER_REQUIRE_CONSENT", "true").lower() == "true"
    redact_pii_before_logging: bool = os.getenv("CYPHER_REDACT_PII", "true").lower() == "true"
    retention_days: int = int(os.getenv("CYPHER_RETENTION_DAYS", "180"))
    data_fiduciary_name: str = os.getenv("CYPHER_FIDUCIARY", "Cypher Insurance Triage Platform")
    # Hard safety invariants: stress/emotion signals are triage aids ONLY.
    human_review_only: bool = True
    automated_fraud_decisions: bool = False
    stress_review_threshold: float = float(os.getenv("CYPHER_STRESS_REVIEW_THRESHOLD", "65.0"))
    critical_stress_threshold: float = float(os.getenv("CYPHER_CRITICAL_STRESS_THRESHOLD", "80.0"))
    supported_languages: tuple[str, ...] = ("en", "hi", "ta", "te", "bn", "mr", "kn", "gu")


@dataclass(frozen=True)
class AppConfig:
    model: ModelConfig = field(default_factory=ModelConfig)
    streaming: StreamingConfig = field(default_factory=StreamingConfig)
    governance: GovernanceConfig = field(default_factory=GovernanceConfig)
    allowed_origins: tuple[str, ...] = tuple(
        o.strip() for o in os.getenv("CYPHER_CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",") if o.strip()
    )


def get_config() -> AppConfig:
    return AppConfig()
