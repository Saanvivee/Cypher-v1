"""Training script for (XLM-)RoBERTa transcript-embedding emotion classifier (UnitLab manifest)."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from ml_backend.models.roberta_emotion import build_roberta_classifier
from ml_backend.training.evaluate import compute_classification_metrics
from ml_backend.training.unitlab_loader import EMOTION_TO_ID, load_unitlab_segments, stratified_call_split


def train_roberta(
    manifest_path: Path,
    model_name: str,
    output_ckpt: Path,
    epochs: int = 6,
    batch_size: int = 16,
    lr: float = 2e-5,
    max_length: int = 256,
    seed: int = 42,
) -> None:
    import torch
    import torch.nn as nn
    from torch.utils.data import DataLoader, Dataset
    from transformers import AutoTokenizer, get_cosine_schedule_with_warmup

    torch.manual_seed(seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    segments = [s for s in load_unitlab_segments(manifest_path) if s.transcript.strip()]
    if len(segments) < 10:
        raise RuntimeError(f"Need at least 10 annotated transcript segments in {manifest_path}.")

    train_segs, val_segs, test_segs = stratified_call_split(segments, seed=seed)
    tokenizer = AutoTokenizer.from_pretrained(model_name)

    class TextDataset(Dataset):
        def __init__(self, items):
            self.items = items

        def __len__(self):
            return len(self.items)

        def __getitem__(self, idx):
            s = self.items[idx]
            return s.transcript, s.emotion_id

    def collate(batch):
        texts, labels = zip(*batch)
        enc = tokenizer(list(texts), padding=True, truncation=True, max_length=max_length, return_tensors="pt")
        return enc["input_ids"], enc["attention_mask"], torch.tensor(labels, dtype=torch.long)

    train_loader = DataLoader(TextDataset(train_segs), batch_size=batch_size, shuffle=True, collate_fn=collate)
    val_loader = DataLoader(TextDataset(val_segs), batch_size=batch_size, shuffle=False, collate_fn=collate)
    test_loader = DataLoader(TextDataset(test_segs), batch_size=batch_size, shuffle=False, collate_fn=collate)

    counts = [0] * len(EMOTION_TO_ID)
    for s in train_segs:
        counts[s.emotion_id] += 1
    total = sum(counts)
    weights = torch.tensor([total / max(c * len(counts), 1) for c in counts], dtype=torch.float32, device=device)

    model = build_roberta_classifier(model_name=model_name, num_classes=len(EMOTION_TO_ID)).to(device)
    criterion = nn.CrossEntropyLoss(weight=weights)
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=0.01)
    total_steps = len(train_loader) * epochs
    scheduler = get_cosine_schedule_with_warmup(optimizer, int(0.1 * total_steps), total_steps)

    def run_eval(loader):
        model.eval()
        ys, ps = [], []
        with torch.no_grad():
            for ids, mask, y in loader:
                ids, mask = ids.to(device), mask.to(device)
                logits, _ = model(ids, mask)
                ps.extend(torch.argmax(logits, dim=-1).cpu().tolist())
                ys.extend(y.tolist())
        return compute_classification_metrics(ys, ps, num_classes=len(EMOTION_TO_ID))

    best_f1 = -1.0
    output_ckpt.parent.mkdir(parents=True, exist_ok=True)
    for epoch in range(1, epochs + 1):
        model.train()
        running_loss = 0.0
        for ids, mask, y in train_loader:
            ids, mask, y = ids.to(device), mask.to(device), y.to(device)
            optimizer.zero_grad()
            logits, _ = model(ids, mask)
            loss = criterion(logits, y)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
            scheduler.step()
            running_loss += float(loss.item())
        val_m = run_eval(val_loader)
        print(f"Epoch {epoch}/{epochs} | loss={running_loss / max(len(train_loader), 1):.4f} | val_macro_f1={val_m['macro_f1']}")
        if float(val_m["macro_f1"]) > best_f1:
            best_f1 = float(val_m["macro_f1"])
            torch.save({"model_state_dict": model.state_dict(), "model_name": model_name,
                        "labels": list(EMOTION_TO_ID), "val_macro_f1": best_f1}, output_ckpt)

    ckpt = torch.load(output_ckpt, map_location=device)
    model.load_state_dict(ckpt["model_state_dict"])
    test_m = run_eval(test_loader)
    report_path = output_ckpt.with_suffix(".metrics.json")
    report_path.write_text(json.dumps({"best_val_macro_f1": best_f1, "test": test_m}, indent=2), encoding="utf-8")
    print(f"Saved best RoBERTa checkpoint to {output_ckpt} | test_macro_f1={test_m['macro_f1']}")


def main() -> None:
    p = argparse.ArgumentParser(description="Train (XLM-)RoBERTa transcript emotion classifier.")
    p.add_argument("--manifest", type=Path, required=True)
    p.add_argument("--model-name", default="xlm-roberta-base")
    p.add_argument("--output", type=Path, default=Path("ml_backend/artifacts/roberta_emotion.pt"))
    p.add_argument("--epochs", type=int, default=6)
    p.add_argument("--batch-size", type=int, default=16)
    p.add_argument("--lr", type=float, default=2e-5)
    args = p.parse_args()
    train_roberta(args.manifest, args.model_name, args.output, args.epochs, args.batch_size, args.lr)


if __name__ == "__main__":
    main()
