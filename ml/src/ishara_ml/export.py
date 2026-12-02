"""Export the trained MLP to TFLite (LiteRT) for the app and prove the export gives the same results.

    uv run python -m ishara_ml.export

Writes ``artifacts/fingerspell_v1/`` (git-ignored): ``fingerspell_v1.tflite``, ``labels.json`` and ``metadata.json``
as specified in ``docs/tasks/ml-brief.md`` §5, and ``reports/model_v1/export_check.json``. float16 weights are used
only if every test-frame prediction and the per-clip result are identical to the Keras model; otherwise float32.
"""

from __future__ import annotations

import hashlib
import json
import sys
import time
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd

from ishara_ml import config
from ishara_ml import evaluate as ev
from ishara_ml import landmarks as lm
from ishara_ml.dataset import OTHER
from ishara_ml.train import ARTIFACT_DIR as MODEL_DIR
from ishara_ml.train import REPORT_DIR, xy

EXPORT_DIR = config.ARTIFACTS_DIR / "fingerspell_v1"
MODEL_NAME = "fingerspell_v1"
LATENCY_RUNS = 2000
LANDMARKER_PRECISION = "float16"  # the hand_landmarker.task bundle used in training and in the app (brief §2)


def convert(model, float16: bool) -> bytes:
    import tensorflow as tf

    converter = tf.lite.TFLiteConverter.from_keras_model(model)
    if float16:
        converter.optimizations = [tf.lite.Optimize.DEFAULT]
        converter.target_spec.supported_types = [tf.float16]
    return converter.convert()


class TFLiteModel:
    """Single-frame runner (batch 1, like the app)."""

    def __init__(self, flatbuffer: bytes) -> None:
        import tensorflow as tf

        self.interpreter = tf.lite.Interpreter(model_content=flatbuffer)
        self.interpreter.allocate_tensors()
        self.inp = self.interpreter.get_input_details()[0]
        self.out = self.interpreter.get_output_details()[0]

    @property
    def input_shape(self) -> list[int]:
        return [int(v) for v in self.inp["shape"]]

    @property
    def output_shape(self) -> list[int]:
        return [int(v) for v in self.out["shape"]]

    def predict_one(self, x: np.ndarray) -> np.ndarray:
        self.interpreter.set_tensor(self.inp["index"], x.reshape(1, -1).astype(np.float32))
        self.interpreter.invoke()
        return self.interpreter.get_tensor(self.out["index"])[0]

    def predict(self, x: np.ndarray) -> np.ndarray:
        return np.stack([self.predict_one(row) for row in x])

    def latency_ms(self, x: np.ndarray, runs: int = LATENCY_RUNS) -> float:
        for row in x[:50]:  # warm-up
            self.predict_one(row)
        rows = x[np.arange(runs) % len(x)]
        t0 = time.perf_counter()
        for row in rows:
            self.predict_one(row)
        return (time.perf_counter() - t0) / runs * 1000


def compare(keras_probs: np.ndarray, tfl_probs: np.ndarray, rows: pd.DataFrame, classes: list[str]) -> dict:
    groups = {c: "vowel" for c in lm.alphabet("vowel")} | {c: "consonant" for c in lm.alphabet("consonant")}
    groups[OTHER] = OTHER
    k = ev.metrics_block(rows, keras_probs, classes, groups)
    t = ev.metrics_block(rows, tfl_probs, classes, groups)
    same = keras_probs.argmax(axis=1) == tfl_probs.argmax(axis=1)
    return {
        "frames": int(len(rows)),
        "argmax_agreement": float(same.mean()),
        "argmax_differences": int((~same).sum()),
        "max_abs_prob_diff": float(np.abs(keras_probs - tfl_probs).max()),
        "keras": {key: k[key] for key in ("clip_accuracy", "frame_accuracy", "macro_f1")},
        "tflite": {key: t[key] for key in ("clip_accuracy", "frame_accuracy", "macro_f1")},
        "identical": bool(same.all() and k["clip_accuracy"] == t["clip_accuracy"]),
    }


def labels_json(classes: list[str]) -> list[dict]:
    glyphs = ev.glyphs()
    return [{"index": i, "key": c, "glyph": None if c == OTHER else glyphs.get(c)} for i, c in enumerate(classes)]


def file_info(path: Path) -> dict:
    data = path.read_bytes()
    return {"file": path.name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def metadata_json(metrics: dict, split: dict, dtype: str, tflite_bytes: int, tf_version: str) -> dict:
    chosen = metrics["chosen_model"]
    test = metrics["test"][chosen]
    return {
        "model": MODEL_NAME,
        "model_version": 1,
        "created": date.today().isoformat(),
        "file": f"{MODEL_NAME}.tflite",
        "bytes": tflite_bytes,
        "weights": dtype,
        "normaliser_spec": config.LANDMARK_SPEC_VERSION,
        "normaliser": (
            "21 MediaPipe image landmarks + frame width/height: X=x*w, Y=y*h, Z=z*w; minus wrist (0); divide by the "
            "2-D wrist->middle MCP (9) distance (< 1e-6 -> skip frame); mirror x for a left-handed user; flatten "
            "x0,y0,z0..x20,y20,z20. Parity fixture: test/fixtures/landmark_parity.json"
        ),
        "input": {"name": "landmarks", "shape": [1, config.FEATURE_DIM], "dtype": "float32"},
        "output": {"shape": [1, len(metrics["classes"])], "dtype": "float32", "activation": "softmax"},
        "landmarker": {**file_info(config.HAND_LANDMARKER_MODEL), "precision": LANDMARKER_PRECISION},
        "threshold": metrics["threshold"]["chosen"],
        "threshold_rule": metrics["threshold"]["rule"],
        "smoothing_window": ev.SMOOTH_WINDOW,
        "classes": metrics["classes"],
        "signers": {
            "train": split["train_pool_signers"],
            "validation_folds": [f["val_signers"] for f in split["validation"]["folds"]],
            "test": split["test_signers"],
        },
        "metrics_test": {
            "clip_accuracy": test["clip_accuracy"],
            "frame_accuracy": test["frame_accuracy"],
            "macro_f1": test["macro_f1"],
            "consonant_clip_accuracy": test["by_group"]["consonant"]["clip_accuracy"],
            "vowel_clip_accuracy": test["by_group"]["vowel"]["clip_accuracy"],
            "h1_target": 0.85,
            "h1_met": test["clip_accuracy"] >= 0.85,
        },
        "training": {
            "framework": f"tensorflow {tf_version}",
            "seed": config.SEED,
            "dataset_sha256": split["dataset"]["sha256"],
        },
    }


def main(argv: list[str] | None = None) -> int:
    import tensorflow as tf

    metrics = json.loads((REPORT_DIR / "metrics.json").read_text(encoding="utf-8"))
    split = json.loads(config.SPLIT_PATH.read_text(encoding="utf-8"))
    classes = metrics["classes"]
    model = tf.keras.models.load_model(MODEL_DIR / "mlp.keras")
    data = pd.read_parquet(config.DATASET_PATH)
    rows = data[data["signer"].isin(split["test_signers"])].reset_index(drop=True)
    x, _ = xy(rows, classes)
    keras_probs = model.predict(x, batch_size=1024, verbose=0)

    variants = {}
    for dtype in ("float32", "float16"):
        flat = convert(model, float16=dtype == "float16")
        runner = TFLiteModel(flat)
        probs = runner.predict(x)
        variants[dtype] = {
            "flatbuffer": flat,
            "runner": runner,
            "check": {"bytes": len(flat), **compare(keras_probs, probs, rows, classes)},
        }
        variants[dtype]["check"]["latency_ms_per_frame"] = round(runner.latency_ms(x), 4)
        c = variants[dtype]["check"]
        print(
            f"{dtype}: {c['bytes'] / 1024:.1f} KiB, argmax agreement {c['argmax_agreement']:.4%} "
            f"({c['argmax_differences']} differ), max |dprob| {c['max_abs_prob_diff']:.2e}, per-clip keras "
            f"{c['keras']['clip_accuracy']:.4f} vs tflite {c['tflite']['clip_accuracy']:.4f}, "
            f"{c['latency_ms_per_frame']:.3f} ms/frame"
        )
    dtype = "float16" if variants["float16"]["check"]["identical"] else "float32"
    chosen = variants[dtype]

    fixture = json.loads(config.PARITY_FIXTURE.read_text(encoding="utf-8"))
    fixture_cases = [c for c in fixture["cases"] if c["expected"] is not None]
    fx = np.array([c["expected"] for c in fixture_cases], dtype=np.float32)
    top = [classes[int(p.argmax())] for p in chosen["runner"].predict(fx)]
    mismatches = [c["id"] for c, t in zip(fixture_cases, top, strict=True) if t != c["expected_top_label"]]

    EXPORT_DIR.mkdir(parents=True, exist_ok=True)
    (EXPORT_DIR / f"{MODEL_NAME}.tflite").write_bytes(chosen["flatbuffer"])
    (EXPORT_DIR / "labels.json").write_text(
        json.dumps(labels_json(classes), ensure_ascii=False, indent=1), encoding="utf-8"
    )
    meta = metadata_json(metrics, split, dtype, len(chosen["flatbuffer"]), tf.__version__)
    (EXPORT_DIR / "metadata.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    report = {
        "chosen_weights": dtype,
        "rule": "float16 only if every test-frame argmax and the per-clip accuracy equal the Keras model",
        "test_signers": split["test_signers"],
        "variants": {k: v["check"] for k, v in variants.items()},
        "input_shape": chosen["runner"].input_shape,
        "output_shape": chosen["runner"].output_shape,
        "fixture_top_label_mismatches": mismatches,
        "fixture_cases_checked": len(fixture_cases),
        "latency_note": f"mean of {LATENCY_RUNS} single-frame invokes on the development PC (CPU), not the phone",
    }
    (REPORT_DIR / "export_check.json").write_text(json.dumps(report, indent=1), encoding="utf-8")
    print(
        f"chosen: {dtype}; input {report['input_shape']} output {report['output_shape']}; fixture top labels "
        f"{len(fixture_cases) - len(mismatches)}/{len(fixture_cases)} match"
    )
    for f in sorted(EXPORT_DIR.iterdir()):
        print(f"  {f.relative_to(config.REPO_ROOT).as_posix()}  {f.stat().st_size:,} bytes")
    return 0 if not mismatches and (variants["float32"]["check"]["identical"] or dtype == "float16") else 1


if __name__ == "__main__":
    sys.exit(main())
