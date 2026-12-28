"""Shared, fail-closed loading for locally trained classifier checkpoints."""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Sequence

log = logging.getLogger(__name__)


def checkpoint_available(path: str | None) -> bool:
    return bool(path and Path(path).is_file())


def load_checkpoint(path: str, model_name: str, labels: Sequence[str]):
    """Load only a trained state dictionary with matching model metadata."""
    import torch

    state = torch.load(path, map_location="cpu", weights_only=True)
    if not isinstance(state, dict) or "model_state_dict" not in state:
        raise ValueError("Checkpoint must contain model_state_dict and model_name")
    if state.get("model_name") != model_name:
        raise ValueError("Checkpoint model_name does not match the configured encoder")
    if "labels" in state and tuple(state["labels"]) != tuple(labels):
        raise ValueError("Checkpoint label order does not match the configured labels")
    return state["model_state_dict"]


def model_device():
    import torch

    setting = os.getenv("CYPHER_MODEL_DEVICE", "cpu").lower()
    if setting == "auto":
        setting = "cuda" if torch.cuda.is_available() else "cpu"
    if setting not in ("cpu", "cuda"):
        raise ValueError("CYPHER_MODEL_DEVICE must be cpu, cuda or auto")
    return torch.device(setting)


def report_load_failure(model: str, exc: Exception) -> str:
    log.warning("%s checkpoint could not be loaded (%s); using fallback", model, type(exc).__name__)
    return "checkpoint_load_failed"


def report_inference_failure(model: str, exc: Exception) -> None:
    log.warning("%s inference failed (%s); using fallback for this segment", model, type(exc).__name__)
