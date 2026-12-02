"""Train the RandomForest baseline and the MLP, choose model + threshold on validation, evaluate on the test signers.

    uv run python -m ishara_ml.train

Protocol (``docs/tasks/ml-brief.md`` §4): hyper-parameters are fixed in advance (no search). Both models are
cross-validated on the training pool with the signer folds of ``split_v1.json``; the model and the acceptance
threshold are chosen on those out-of-fold predictions; the final models are fitted on the whole pool and the test
signers are evaluated once. Writes ``reports/model_v1/`` and ``artifacts/model_v1/`` (both git-ignored) and the
expected top labels into the parity fixture.
"""

from __future__ import annotations

import json
import sys
import time

import numpy as np
import pandas as pd

from ishara_ml import config
from ishara_ml import evaluate as ev
from ishara_ml import landmarks as lm
from ishara_ml.dataset import FEATURES, OTHER

REPORT_DIR = config.REPORTS_DIR / "model_v1"
ARTIFACT_DIR = config.ARTIFACTS_DIR / "model_v1"

RF_PARAMS = {"n_estimators": 500, "class_weight": "balanced_subsample", "min_samples_leaf": 2}
MLP_HIDDEN = (128, 64)
MLP_DROPOUT = 0.3
LEARNING_RATE = 1e-3
BATCH = 128
MAX_EPOCHS = 300
PATIENCE = 20
AUG_ROTATION_DEG = 15.0
AUG_SCALE = 0.10
AUG_NOISE = 0.02


# --- data ----------------------------------------------------------------------------------------------------------


def load() -> tuple[pd.DataFrame, dict, list[str]]:
    data = pd.read_parquet(config.DATASET_PATH)
    split = json.loads(config.SPLIT_PATH.read_text(encoding="utf-8"))
    return data, split, list(split["classes"])


def xy(rows: pd.DataFrame, classes: list[str]) -> tuple[np.ndarray, np.ndarray]:
    index = {c: i for i, c in enumerate(classes)}
    return rows[FEATURES].to_numpy(np.float32), rows["label"].map(index).to_numpy(np.int64)


def augment(x: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Training-only augmentation of normalised features: rotation of (x, y) about the wrist ±15°, uniform scale
    ±10 %, Gaussian noise on landmarks 1-20 (the wrist stays at the origin)."""
    pts = x.reshape(-1, 21, 3).astype(np.float64).copy()
    n = len(pts)
    a = np.radians(rng.uniform(-AUG_ROTATION_DEG, AUG_ROTATION_DEG, n))
    c, s = np.cos(a)[:, None], np.sin(a)[:, None]
    px, py = pts[:, :, 0].copy(), pts[:, :, 1].copy()
    pts[:, :, 0], pts[:, :, 1] = c * px - s * py, s * px + c * py
    pts *= rng.uniform(1 - AUG_SCALE, 1 + AUG_SCALE, n)[:, None, None]
    pts[:, 1:, :] += rng.normal(0, AUG_NOISE, (n, 20, 3))
    return pts.reshape(n, -1).astype(np.float32)


def class_weights(y: np.ndarray, n_classes: int) -> dict[int, float]:
    """Balanced weights (n / (k * count)) for the classes present in ``y``."""
    counts = np.bincount(y, minlength=n_classes)
    present = counts > 0
    w = np.zeros(n_classes)
    w[present] = len(y) / (present.sum() * counts[present])
    return {i: float(w[i]) for i in range(n_classes) if present[i]}


# --- models --------------------------------------------------------------------------------------------------------


def seed_everything() -> None:
    import tensorflow as tf

    config.set_seeds()
    tf.keras.utils.set_random_seed(config.SEED)
    tf.config.experimental.enable_op_determinism()


def build_mlp(n_classes: int):
    import tensorflow as tf

    layers = [tf.keras.Input(shape=(config.FEATURE_DIM,), name="landmarks")]
    for units in MLP_HIDDEN:
        layers += [tf.keras.layers.Dense(units, activation="relu"), tf.keras.layers.Dropout(MLP_DROPOUT)]
    layers.append(tf.keras.layers.Dense(n_classes, activation="softmax", name="probs"))
    model = tf.keras.Sequential(layers, name="fingerspell_mlp")
    model.compile(
        optimizer=tf.keras.optimizers.Adam(LEARNING_RATE), loss="sparse_categorical_crossentropy", metrics=["accuracy"]
    )
    return model


def fit_mlp(x, y, n_classes: int, val: tuple | None = None, epochs: int = MAX_EPOCHS, seed: int = config.SEED):
    """Fresh augmentation each epoch. With ``val``: early stopping on validation loss (best weights restored).
    Returns (model, best_epoch, history)."""
    model = build_mlp(n_classes)
    rng = np.random.default_rng(seed)
    cw = class_weights(y, n_classes)
    best = (np.inf, 0, model.get_weights())
    history = []
    for epoch in range(1, epochs + 1):
        h = model.fit(augment(x, rng), y, batch_size=BATCH, epochs=1, class_weight=cw, shuffle=True, verbose=0)
        entry = {"epoch": epoch, "loss": float(h.history["loss"][0])}
        if val is not None:
            val_loss, val_acc = model.evaluate(val[0], val[1], batch_size=1024, verbose=0)
            entry.update({"val_loss": float(val_loss), "val_accuracy": float(val_acc)})
            if val_loss < best[0]:
                best = (val_loss, epoch, model.get_weights())
            elif epoch - best[1] >= PATIENCE:
                history.append(entry)
                break
        history.append(entry)
    if val is not None:
        model.set_weights(best[2])
        return model, best[1], history
    return model, epochs, history


def fit_rf(x, y):
    from sklearn.ensemble import RandomForestClassifier

    return RandomForestClassifier(**RF_PARAMS, n_jobs=-1, random_state=config.SEED).fit(x, y)


def rf_proba(model, x, n_classes: int) -> np.ndarray:
    """predict_proba mapped onto all classes (a fold may miss a class)."""
    out = np.zeros((len(x), n_classes), dtype=np.float32)
    out[:, model.classes_] = model.predict_proba(x)
    return out


def mlp_proba(model, x) -> np.ndarray:
    return model.predict(x, batch_size=1024, verbose=0).astype(np.float32)


# --- protocol ------------------------------------------------------------------------------------------------------


def cross_validate(data: pd.DataFrame, split: dict, classes: list[str]) -> dict:
    pool = data[data["signer"].isin(split["train_pool_signers"])].reset_index(drop=True)
    n = len(classes)
    oof = {"rf": np.zeros((len(pool), n), np.float32), "mlp": np.zeros((len(pool), n), np.float32)}
    folds = []
    for fold in split["validation"]["folds"]:
        val_mask = pool["signer"].isin(fold["val_signers"]).to_numpy()
        xt, yt = xy(pool[~val_mask], classes)
        xv, yv = xy(pool[val_mask], classes)
        t0 = time.perf_counter()
        rf = fit_rf(xt, yt)
        oof["rf"][val_mask] = rf_proba(rf, xv, n)
        mlp, best_epoch, hist = fit_mlp(xt, yt, n, val=(xv, yv))
        oof["mlp"][val_mask] = mlp_proba(mlp, xv)
        rows = pool[val_mask]
        info = {"fold": fold["fold"], "val_signers": fold["val_signers"], "mlp_best_epoch": best_epoch}
        for name in ("rf", "mlp"):
            pred = oof[name][val_mask].argmax(axis=1)
            info[f"{name}_clip_accuracy"] = float(ev.per_clip(rows, pred, classes)["correct"].mean())
            info[f"{name}_frame_accuracy"] = float((pred == yv).mean())
        info["seconds"] = round(time.perf_counter() - t0, 1)
        folds.append(info)
        print(
            f"  fold {fold['fold']} val {fold['val_signers']}: RF clip {info['rf_clip_accuracy']:.3f} "
            f"frame {info['rf_frame_accuracy']:.3f} | MLP clip {info['mlp_clip_accuracy']:.3f} "
            f"frame {info['mlp_frame_accuracy']:.3f} (best epoch {best_epoch}, {info['seconds']} s)"
        )
    return {"pool": pool, "oof": oof, "folds": folds}


def main(argv: list[str] | None = None) -> int:
    seed_everything()
    t_start = time.perf_counter()
    data, split, classes = load()
    n = len(classes)
    groups = {c: "vowel" for c in lm.alphabet("vowel")} | {c: "consonant" for c in lm.alphabet("consonant")}
    groups[OTHER] = OTHER
    print(f"classes {n}, pool {split['train_pool_signers']}, test {split['test_signers']} (untouched until the end)")

    print("cross-validation on the training pool:")
    cv = cross_validate(data, split, classes)
    pool = cv["pool"]
    validation = {name: ev.metrics_block(pool, cv["oof"][name], classes, groups) for name in ("rf", "mlp")}
    chosen = max(("mlp", "rf"), key=lambda m: validation[m]["clip_accuracy"])  # ties -> MLP (listed first)
    print(
        f"validation per-clip: RF {validation['rf']['clip_accuracy']:.3f}, MLP {validation['mlp']['clip_accuracy']:.3f}"
        f" -> chosen {chosen}"
    )

    y_pool = xy(pool, classes)[1]
    tables = {
        m: ev.threshold_table(ev.smooth_by_clip(cv["oof"][m], pool), y_pool, classes.index(OTHER)) for m in cv["oof"]
    }
    thr, meets = ev.choose_threshold(tables[chosen])
    print(f"threshold (validation, smoothed over {ev.SMOOTH_WINDOW} frames): {thr:.2f} (rule met: {meets})")
    print(tables[chosen].to_string(index=False, float_format=lambda v: f"{v:.3f}"))

    print("final fit on the whole pool ...")
    x_pool, _ = xy(pool, classes)
    epochs = max(1, int(np.median([f["mlp_best_epoch"] for f in cv["folds"]])))
    rf = fit_rf(x_pool, y_pool)
    mlp, _, _ = fit_mlp(x_pool, y_pool, n, val=None, epochs=epochs)

    print("evaluating the test signers (once) ...")
    test_rows = data[data["signer"].isin(split["test_signers"])].reset_index(drop=True)
    x_test, y_test = xy(test_rows, classes)
    probs = {"rf": rf_proba(rf, x_test, n), "mlp": mlp_proba(mlp, x_test)}
    test = {m: ev.metrics_block(test_rows, probs[m], classes, groups) for m in probs}
    test_table = ev.threshold_table(ev.smooth_by_clip(probs[chosen], test_rows), y_test, classes.index(OTHER), [thr])

    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    ev.plot_confusion(
        y_test,
        probs[chosen].argmax(axis=1),
        classes,
        f"{chosen.upper()} — test signers {', '.join(split['test_signers'])}",
        REPORT_DIR / "confusion_matrix.png",
    )
    other_model = "rf" if chosen == "mlp" else "mlp"
    ev.plot_confusion(
        y_test,
        probs[other_model].argmax(axis=1),
        classes,
        f"{other_model.upper()} — test signers",
        REPORT_DIR / f"confusion_matrix_{other_model}.png",
    )

    mlp.save(ARTIFACT_DIR / "mlp.keras")
    import joblib

    joblib.dump(rf, ARTIFACT_DIR / "rf.joblib", compress=3)
    g = ev.glyphs()
    labels = [{"index": i, "key": c, "glyph": g.get(c)} for i, c in enumerate(classes)]
    (ARTIFACT_DIR / "labels.json").write_text(json.dumps(labels, ensure_ascii=False, indent=1), encoding="utf-8")

    metrics = {
        "model_version": "v1",
        "landmark_spec_version": split["landmark_spec_version"],
        "dataset_sha256": split["dataset"]["sha256"],
        "classes": classes,
        "split": {k: split[k] for k in ("test_signers", "train_pool_signers")}
        | {"folds": split["validation"]["folds"]},
        "hyperparameters": {
            "rf": RF_PARAMS,
            "mlp": {
                "hidden": MLP_HIDDEN,
                "dropout": MLP_DROPOUT,
                "lr": LEARNING_RATE,
                "batch": BATCH,
                "max_epochs": MAX_EPOCHS,
                "patience": PATIENCE,
                "final_epochs": epochs,
                "class_weights": "balanced",
                "augmentation": {"rotation_deg": AUG_ROTATION_DEG, "scale": AUG_SCALE, "noise": AUG_NOISE},
            },
            "seed": config.SEED,
        },
        "chosen_model": chosen,
        "chosen_on": "validation (out-of-fold) per-clip accuracy",
        "cv_folds": cv["folds"],
        "validation": validation,
        "test": test,
        "threshold": {
            "chosen": thr,
            "meets_rule": meets,
            "rule": f"lowest t with wrong-letter accepts < {ev.MAX_WRONG_ACCEPT:.0%} on validation, smoothed over "
            f"{ev.SMOOTH_WINDOW} frames",
            "validation_table": tables[chosen].to_dict("records"),
            "validation_table_other_model": tables[other_model].to_dict("records"),
            "test_at_chosen": test_table.iloc[0].to_dict(),
        },
        "runtime_s": round(time.perf_counter() - t_start, 1),
    }
    (REPORT_DIR / "metrics.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=1), encoding="utf-8")
    ev.write_summary(metrics, REPORT_DIR / "summary.md")

    from ishara_ml.dataset import add_top_labels

    model = mlp if chosen == "mlp" else rf
    predict = (lambda x: mlp_proba(model, x)) if chosen == "mlp" else (lambda x: rf_proba(model, x, n))
    filled = add_top_labels(predict, classes)

    t, o = test[chosen], test[other_model]
    print(
        f"\nTEST per-clip: {chosen.upper()} {t['clip_accuracy']:.3f} ({t['clips']} clips), {other_model.upper()} "
        f"{o['clip_accuracy']:.3f}; per-frame {t['frame_accuracy']:.3f} / {o['frame_accuracy']:.3f}; macro-F1 "
        f"{t['macro_f1']:.3f} / {o['macro_f1']:.3f}"
    )
    print(f"H1 (>= 85 % per clip): {'MET' if t['clip_accuracy'] >= 0.85 else 'NOT MET'}")
    print(f"fixture: expected_top_label filled for {filled} cases; runtime {metrics['runtime_s']} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
