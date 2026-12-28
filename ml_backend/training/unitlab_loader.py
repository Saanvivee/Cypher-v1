"""UnitLab annotated call-segment dataset loader (JSONL / JSON / CSV) and stratified splitter."""

from __future__ import annotations

import csv
import json
import random
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Tuple

EMOTION_TO_ID: Dict[str, int] = {
    "calm": 0,
    "neutral": 1,
    "anxious": 2,
    "frustrated": 3,
    "distressed": 4,
}
ID_TO_EMOTION: Dict[int, str] = {v: k for k, v in EMOTION_TO_ID.items()}


@dataclass
class AnnotatedSegment:
    segment_id: str
    call_id: str
    audio_path: str
    transcript: str
    reference_transcript: str
    language: str
    emotion: str
    emotion_id: int
    stress_label: float  # 0..100 human-annotated triage label (NOT fraud label)
    speaker: str
    claim_type: str
    duration_seconds: float


def load_unitlab_segments(manifest_path: Path) -> List[AnnotatedSegment]:
    """
    Load UnitLab-exported annotated call segments (supports JSONL, JSON array, or CSV).

    Expected fields per record:
      segment_id, call_id, audio_path, transcript, reference_transcript (optional),
      language, emotion (calm|neutral|anxious|frustrated|distressed),
      stress_label (0..100), speaker (caller|agent), claim_type, duration_seconds.
    """
    path = Path(manifest_path)
    if not path.exists():
        raise FileNotFoundError(f"UnitLab manifest not found: {path}")

    raw_rows: List[Dict[str, object]] = []
    suffix = path.suffix.lower()
    if suffix == ".jsonl":
        with path.open("r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    raw_rows.append(json.loads(line))
    elif suffix == ".json":
        data = json.loads(path.read_text(encoding="utf-8"))
        raw_rows = data["segments"] if isinstance(data, dict) and "segments" in data else list(data)
    elif suffix == ".csv":
        with path.open("r", encoding="utf-8", newline="") as f:
            raw_rows = list(csv.DictReader(f))
    else:
        raise ValueError(f"Unsupported manifest format: {suffix}. Use .jsonl, .json, or .csv")

    segments: List[AnnotatedSegment] = []
    for idx, row in enumerate(raw_rows):
        emo = str(row.get("emotion", "neutral")).strip().lower()
        if emo not in EMOTION_TO_ID:
            raise ValueError(f"Row {idx}: invalid emotion '{emo}'. Expected one of {list(EMOTION_TO_ID)}")
        transcript = str(row.get("transcript", "")).strip()
        ref = str(row.get("reference_transcript") or transcript).strip()
        segments.append(
            AnnotatedSegment(
                segment_id=str(row.get("segment_id", f"seg_{idx:05d}")),
                call_id=str(row.get("call_id", f"call_{idx // 6:04d}")),
                audio_path=str(row.get("audio_path", "")),
                transcript=transcript,
                reference_transcript=ref,
                language=str(row.get("language", "en")),
                emotion=emo,
                emotion_id=EMOTION_TO_ID[emo],
                stress_label=float(row.get("stress_label", 25.0)),
                speaker=str(row.get("speaker", "caller")),
                claim_type=str(row.get("claim_type", "auto")),
                duration_seconds=float(row.get("duration_seconds", 4.0)),
            )
        )
    return segments


def stratified_call_split(
    segments: List[AnnotatedSegment],
    train_ratio: float = 0.70,
    val_ratio: float = 0.15,
    seed: int = 42,
) -> Tuple[List[AnnotatedSegment], List[AnnotatedSegment], List[AnnotatedSegment]]:
    """
    Leakage-free split grouped by call_id and stratified by dominant emotion label
    so segments from the same phone call never appear in both train and test.
    """
    rng = random.Random(seed)
    by_call: Dict[str, List[AnnotatedSegment]] = {}
    for seg in segments:
        by_call.setdefault(seg.call_id, []).append(seg)

    by_emotion: Dict[str, List[str]] = {}
    for cid, segs in by_call.items():
        freq: Dict[str, int] = {}
        for s in segs:
            freq[s.emotion] = freq.get(s.emotion, 0) + 1
        dom = max(freq.items(), key=lambda kv: kv[1])[0]
        by_emotion.setdefault(dom, []).append(cid)

    train_calls, val_calls, test_calls = set(), set(), set()
    for cids in by_emotion.values():
        rng.shuffle(cids)
        n = len(cids)
        n_train = max(1, int(round(n * train_ratio))) if n >= 3 else max(1, n - 1)
        n_val = max(1, int(round(n * val_ratio))) if n >= 3 else 0
        train_calls.update(cids[:n_train])
        val_calls.update(cids[n_train : n_train + n_val])
        test_calls.update(cids[n_train + n_val :])

    train = [s for s in segments if s.call_id in train_calls]
    val = [s for s in segments if s.call_id in val_calls]
    test = [s for s in segments if s.call_id in test_calls]
    return train, val, test


def write_synthetic_schema_sample(output_path: Path, num_segments: int = 50, seed: int = 42) -> Path:
    """
    Create a small SYNTHETIC UnitLab-format JSONL file strictly for pipeline smoke-testing.
    Do NOT report benchmark metrics from synthetic data as real model performance.
    """
    templates = {
        "calm": [
            "Thank you for your help, I have my policy number POL-AUTO-1001 ready.",
            "That makes complete sense, I appreciate the clear timeline.",
        ],
        "neutral": [
            "I am calling to check the status of my claim filed on 12/10/2025.",
            "Could you tell me which documents are required for reimbursement?",
        ],
        "anxious": [
            "There was an accident on the highway and I am worried about injuries.",
            "We are at the hospital right now and need urgent help with coverage.",
        ],
        "frustrated": [
            "This is unacceptable! I have been waiting weeks and nobody updates me!",
            "My claim was denied again without explanation, I want to speak to a supervisor.",
        ],
        "distressed": [
            "There was a terrible fire in our kitchen and everything is destroyed!",
            "My father passed away last night and I am devastated, please help with the life claim.",
        ],
    }
    stress_map = {"calm": 14.0, "neutral": 30.0, "anxious": 62.0, "frustrated": 79.0, "distressed": 94.0}
    claim_types = ["auto", "home", "health", "life", "commercial"]
    rng = random.Random(seed)
    emotions = list(EMOTION_TO_ID.keys())
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", encoding="utf-8") as f:
        for i in range(num_segments):
            emo = emotions[i % len(emotions)]
            txt = rng.choice(templates[emo])
            row = {
                "segment_id": f"synth_{i:05d}",
                "call_id": f"synth_call_{i // 5:04d}",
                "audio_path": "",
                "transcript": txt,
                "reference_transcript": txt,
                "language": "en",
                "emotion": emo,
                "stress_label": stress_map[emo],
                "speaker": "caller",
                "claim_type": claim_types[i % len(claim_types)],
                "duration_seconds": round(rng.uniform(2.5, 9.0), 2),
                "synthetic_schema_sample": True,
            }
            f.write(json.dumps(row) + "\n")
    return output_path
