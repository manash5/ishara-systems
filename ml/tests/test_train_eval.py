"""Training/evaluation building blocks on synthetic data (no real training run)."""

import json
from pathlib import Path

import numpy as np
import pandas as pd

from ishara_ml import evaluate as ev
from ishara_ml import train
from ishara_ml.dataset import add_top_labels


def hands(n: int, seed: int = 0) -> np.ndarray:
    rng = np.random.default_rng(seed)
    pts = rng.normal(0, 0.5, (n, 21, 3))
    pts[:, 0] = 0.0
    return pts.reshape(n, 63).astype(np.float32)


def test_augment_keeps_wrist_and_shape() -> None:
    x = hands(50)
    out = train.augment(x, np.random.default_rng(1))
    assert out.shape == x.shape and out.dtype == np.float32
    np.testing.assert_allclose(out.reshape(-1, 21, 3)[:, 0], 0.0)
    assert not np.allclose(out, x)


def test_augment_rotation_preserves_2d_norms(monkeypatch) -> None:
    monkeypatch.setattr(train, "AUG_SCALE", 0.0)
    monkeypatch.setattr(train, "AUG_NOISE", 0.0)
    x = hands(20)
    out = train.augment(x, np.random.default_rng(2)).reshape(-1, 21, 3)
    src = x.reshape(-1, 21, 3)
    np.testing.assert_allclose(np.linalg.norm(out[:, :, :2], axis=2), np.linalg.norm(src[:, :, :2], axis=2), atol=1e-5)
    np.testing.assert_allclose(out[:, :, 2], src[:, :, 2], atol=1e-6)  # z untouched


def test_class_weights_balanced() -> None:
    w = train.class_weights(np.array([0, 0, 0, 1]), 3)
    assert w == {0: 4 / 6, 1: 2.0}


def test_mlp_layer_sizes() -> None:
    model = train.build_mlp(50)
    dense = [layer.units for layer in model.layers if hasattr(layer, "units")]
    assert dense == [128, 64, 50]
    assert model.input_shape == (None, 63)


def rows(spec: list[tuple[str, str, str, int]]) -> pd.DataFrame:
    """(signer, clip_id, label, frames) -> one row per frame."""
    out = []
    for signer, clip, label, n in spec:
        out += [{"signer": signer, "clip_id": clip, "label": label, "frame_idx": f} for f in range(n)]
    return pd.DataFrame(out)


CLASSES = ["a", "ka", "_other"]


def test_per_clip_majority_vote_ignores_other() -> None:
    df = rows([("S3", "c1", "a", 5), ("S3", "c1", "_other", 4), ("S11", "c2", "ka", 3)])
    pred = np.array([0, 0, 1, 0, 1] + [2] * 4 + [0, 0, 1])
    clips = ev.per_clip(df, pred, CLASSES)
    assert len(clips) == 2  # the _other frames of c1 are not a clip
    assert clips.set_index("label")["correct"].to_dict() == {"a": True, "ka": False}


def test_smoothing_never_crosses_clips() -> None:
    df = rows([("S1", "c1", "a", 3), ("S1", "c2", "ka", 3)])
    probs = np.array([[1, 0, 0]] * 3 + [[0, 1, 0]] * 3, dtype=np.float32)
    out = ev.smooth_by_clip(probs, df, window=8)
    np.testing.assert_allclose(out, probs)
    df2 = rows([("S1", "c1", "a", 4)])
    p2 = np.array([[1, 0, 0], [0, 1, 0], [1, 0, 0], [0, 1, 0]], dtype=np.float32)
    np.testing.assert_allclose(ev.smooth_by_clip(p2, df2, window=2)[3], [0.5, 0.5, 0])


def test_threshold_lowest_under_rule() -> None:
    y = np.array([0, 0, 0, 0, 1, 1, 1, 1, 2, 2])
    probs = np.zeros((10, 3))
    probs[np.arange(8), y[:8]] = 0.9  # correct, confident
    probs[8] = [0.5, 0, 0.5]  # _other frame mistaken for 'a' at 0.5 (argmax -> 0)
    probs[9] = [0.0, 0.0, 1.0]
    table = ev.threshold_table(probs, y, other=2, thresholds=[0.3, 0.55, 0.95])
    assert table["wrong_accept"].tolist() == [0.1, 0.0, 0.0]
    assert ev.choose_threshold(table) == (0.55, True)
    assert table.loc[2, "reject"] == 1.0


def test_add_top_labels_fills_non_null_cases(tmp_path: Path) -> None:
    fixture = {
        "cases": [{"expected": [0.0] * 63, "expected_top_label": None}, {"expected": None, "expected_top_label": None}]
    }
    path = tmp_path / "f.json"
    path.write_text(json.dumps(fixture), encoding="utf-8")
    n = add_top_labels(lambda x: np.tile([0.1, 0.8, 0.1], (len(x), 1)), CLASSES, path)
    out = json.loads(path.read_text(encoding="utf-8"))
    assert n == 1 and out["cases"][0]["expected_top_label"] == "ka" and out["cases"][1]["expected_top_label"] is None
