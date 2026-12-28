"""Classification metrics (macro-F1, per-class F1, confusion matrix), WER & latency benchmark harness."""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path
from typing import Dict, List, Sequence, Tuple

from ml_backend.audio.stt import compute_corpus_wer
from ml_backend.pipeline import CypherPipeline
from ml_backend.training.unitlab_loader import EMOTION_TO_ID, ID_TO_EMOTION, load_unitlab_segments, write_synthetic_schema_sample


def compute_classification_metrics(y_true: Sequence[int], y_pred: Sequence[int], num_classes: int = 5) -> Dict[str, object]:
    """Dependency-free macro-F1, weighted-F1, accuracy, per-class P/R/F1, and confusion matrix."""
    if len(y_true) != len(y_pred) or not y_true:
        raise ValueError("y_true and y_pred must be non-empty sequences of equal length")
    cm = [[0 for _ in range(num_classes)] for _ in range(num_classes)]
    for t, p in zip(y_true, y_pred):
        cm[int(t)][int(p)] += 1

    per_class: Dict[str, Dict[str, float]] = {}
    f1s: List[float] = []
    supports: List[int] = []
    for c in range(num_classes):
        tp = cm[c][c]
        fp = sum(cm[r][c] for r in range(num_classes) if r != c)
        fn = sum(cm[c][k] for k in range(num_classes) if k != c)
        support = sum(cm[c])
        prec = tp / (tp + fp) if (tp + fp) else 0.0
        rec = tp / (tp + fn) if (tp + fn) else 0.0
        f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) else 0.0
        name = ID_TO_EMOTION.get(c, str(c))
        per_class[name] = {
            "precision": round(prec, 4),
            "recall": round(rec, 4),
            "f1": round(f1, 4),
            "support": support,
        }
        if support > 0:
            f1s.append(f1)
            supports.append(support)

    correct = sum(cm[i][i] for i in range(num_classes))
    total = len(y_true)
    macro_f1 = sum(f1s) / max(len(f1s), 1)
    weighted_f1 = sum(f * s for f, s in zip(f1s, supports)) / max(sum(supports), 1)
    return {
        "accuracy": round(correct / total, 4),
        "macro_f1": round(macro_f1, 4),
        "weighted_f1": round(weighted_f1, 4),
        "num_samples": total,
        "per_class": per_class,
        "confusion_matrix": cm,
    }


def evaluate_manifest(manifest_path: Path, enable_hf_load: bool = False) -> Dict[str, object]:
    """Run full pipeline evaluation (WER, macro-F1, latency p50/p95/p99) on a UnitLab manifest."""
    segments = load_unitlab_segments(manifest_path)
    pipeline = CypherPipeline(enable_hf_load=enable_hf_load, audit_log_path=None)
    y_true: List[int] = []
    y_pred: List[int] = []
    wer_pairs: List[Tuple[str, str]] = []
    latencies: List[float] = []

    for seg in segments:
        t0 = time.perf_counter()
        out = pipeline.process_segment(
            call_id=seg.call_id,
            text=seg.transcript,
            speaker=seg.speaker,
            claim_type=seg.claim_type,
            call_duration_seconds=int(seg.duration_seconds),
            bypass_consent_for_demo=True,
        )
        latencies.append((time.perf_counter() - t0) * 1000.0)
        pred_label = str(out["stress"]["emotion_label"])
        y_true.append(seg.emotion_id)
        y_pred.append(EMOTION_TO_ID.get(pred_label, 1))
        wer_pairs.append((seg.reference_transcript, seg.transcript))

    cls_metrics = compute_classification_metrics(y_true, y_pred, num_classes=len(EMOTION_TO_ID))
    wer_metrics = compute_corpus_wer(wer_pairs)
    lats = sorted(latencies)
    p50 = lats[int(0.50 * (len(lats) - 1))]
    p95 = lats[int(0.95 * (len(lats) - 1))]
    p99 = lats[int(0.99 * (len(lats) - 1))]

    return {
        "manifest": str(manifest_path),
        "backends": pipeline.health()["backends"],
        "classification": cls_metrics,
        "stt_wer": wer_metrics,
        "latency_ms": {
            "p50": round(p50, 2),
            "p95": round(p95, 2),
            "p99": round(p99, 2),
            "slo_target_ms": pipeline.config.streaming.latency_slo_ms,
            "meets_slo_p95": p95 <= pipeline.config.streaming.latency_slo_ms,
        },
        "note": "Real benchmark numbers require UnitLab-annotated audio segments and fine-tuned checkpoints.",
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate Cypher pipeline on UnitLab-annotated segments.")
    parser.add_argument("--manifest", type=Path, help="Path to UnitLab .jsonl/.json/.csv manifest.")
    parser.add_argument("--create-sample", action="store_true", help="Generate a synthetic schema smoke-test file and evaluate it.")
    parser.add_argument("--enable-hf-load", action="store_true", help="Load trained HuggingFace/PyTorch checkpoints.")
    parser.add_argument("--output", type=Path, default=None, help="Optional JSON report output path.")
    args = parser.parse_args()

    manifest = args.manifest
    if args.create_sample:
        manifest = Path("ml_backend/data/unitlab_synthetic_sample.jsonl")
        write_synthetic_schema_sample(manifest, num_segments=50)
    if manifest is None:
        parser.error("Provide --manifest <path> or --create-sample")

    report = evaluate_manifest(manifest, enable_hf_load=args.enable_hf_load)
    text = json.dumps(report, indent=2)
    print(text)
    if args.output is not None:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(text, encoding="utf-8")


if __name__ == "__main__":
    main()
