"""Export file formats (brief §5) and, when the exported files exist, their consistency."""

import json

import pytest

from ishara_ml import config
from ishara_ml.export import EXPORT_DIR, MODEL_NAME, labels_json


def test_labels_json_shape() -> None:
    labels = labels_json(["a", "ka", "_other"])
    assert labels == [
        {"index": 0, "key": "a", "glyph": "अ"},
        {"index": 1, "key": "ka", "glyph": "क"},
        {"index": 2, "key": "_other", "glyph": None},
    ]


@pytest.mark.skipif(
    not (EXPORT_DIR / "metadata.json").exists(), reason="model not exported (artifacts are git-ignored)"
)
def test_exported_files_agree() -> None:
    meta = json.loads((EXPORT_DIR / "metadata.json").read_text(encoding="utf-8"))
    labels = json.loads((EXPORT_DIR / "labels.json").read_text(encoding="utf-8"))
    tflite = EXPORT_DIR / f"{MODEL_NAME}.tflite"
    assert meta["input"]["shape"] == [1, config.FEATURE_DIM]
    assert meta["output"]["shape"] == [1, len(labels)] and [lab["key"] for lab in labels] == meta["classes"]
    assert meta["normaliser_spec"] == config.LANDMARK_SPEC_VERSION
    assert meta["bytes"] == tflite.stat().st_size
    assert 0 < meta["threshold"] < 1 and meta["smoothing_window"] > 0
    assert not set(meta["signers"]["test"]) & set(meta["signers"]["train"])
