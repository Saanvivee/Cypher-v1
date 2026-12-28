"""Checkpoint loading must never activate an untrained classification head."""

import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from ml_backend.audio.features import extract_acoustic_features
from ml_backend.models.checkpoints import checkpoint_available, load_checkpoint
from ml_backend.models.hubert_emotion import HuBERTEmotionService
from ml_backend.models.roberta_emotion import RoBERTaEmotionService


class CheckpointTests(unittest.TestCase):
    def test_missing_checkpoints_use_fallback_even_with_hf_enabled(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = str(Path(tmp) / "missing.pt")
            self.assertFalse(checkpoint_available(path))
            speech = HuBERTEmotionService(checkpoint_path=path, enable_hf_load=True)
            text = RoBERTaEmotionService(checkpoint_path=path, enable_hf_load=True)
            self.assertEqual(speech.load_status, "checkpoint_missing")
            self.assertEqual(text.load_status, "checkpoint_missing")
            self.assertEqual(text.predict("Thank you").backend, "lexicon_fallback")

    def test_checkpoint_metadata_is_validated(self):
        fake_torch = SimpleNamespace(load=Mock(return_value={
            "model_state_dict": {"weight": 1}, "model_name": "encoder", "labels": ["a", "b"]
        }))
        with patch.dict(sys.modules, {"torch": fake_torch}):
            self.assertEqual(load_checkpoint("model.pt", "encoder", ["a", "b"]), {"weight": 1})
            with self.assertRaises(ValueError):
                load_checkpoint("model.pt", "different", ["a", "b"])
            with self.assertRaises(ValueError):
                load_checkpoint("model.pt", "encoder", ["b", "a"])
        fake_torch.load.assert_called_with("model.pt", map_location="cpu", weights_only=True)

    def test_inference_error_falls_back_for_segment(self):
        speech = HuBERTEmotionService()
        speech._model = speech._processor = object()
        acoustic = extract_acoustic_features([0.1] * 1600, sample_rate=16000)
        with patch.object(speech, "_predict_torch", side_effect=RuntimeError("test")):
            self.assertEqual(speech.predict(acoustic, [0.1] * 1600).backend, "prosodic_fallback")
        text = RoBERTaEmotionService()
        text._model = text._tokenizer = object()
        with patch.dict(sys.modules, {"torch": SimpleNamespace()}):
            self.assertEqual(text.predict("hello").backend, "lexicon_fallback")


if __name__ == "__main__":
    unittest.main()
