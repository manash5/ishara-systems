"""Evaluation for the fingerspelling classifier: per-clip / per-frame metrics, app-like smoothing, threshold choice,
confusion matrix and the plain-language summary (``docs/tasks/ml-brief.md`` §4).

Headline (H1) = **per-clip accuracy**: each letter clip's held frames vote (argmax per frame, majority wins).
``_other`` rows count in the per-frame numbers but are not clips.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import confusion_matrix, f1_score, precision_recall_fscore_support

from ishara_ml import config
from ishara_ml.teaching.keypose import MOVEMENT_SIGNS

OTHER = "_other"
SMOOTH_WINDOW = 8  # app: mean of the last ~8 probability vectors (brief §2)
MAX_WRONG_ACCEPT = 0.05  # threshold rule (brief §4): lowest t with wrong-letter accepts < 5 %
THRESHOLDS = np.round(np.arange(0.30, 0.951, 0.05), 2)


def clip_keys(rows: pd.DataFrame) -> np.ndarray:
    """One key per letter clip. ``clip_id`` alone is shared by a clip's hold and its ``_other`` frames."""
    return (rows["clip_id"].astype(str) + "|" + rows["label"].astype(str)).to_numpy()


def per_clip(rows: pd.DataFrame, pred: np.ndarray, classes: list[str]) -> pd.DataFrame:
    """Majority vote over each letter clip's frames. Returns one row per clip: signer, label, predicted, correct."""
    letters = rows["label"].to_numpy() != OTHER
    keys = clip_keys(rows)[letters]
    sub = rows[letters]
    p = pred[letters]
    out = []
    for key in pd.unique(keys):
        m = keys == key
        votes = np.bincount(p[m], minlength=len(classes))
        winner = classes[int(votes.argmax())]
        label = sub["label"].to_numpy()[m][0]
        out.append(
            {
                "clip": key,
                "signer": sub["signer"].to_numpy()[m][0],
                "label": label,
                "pred": winner,
                "correct": winner == label,
                "frames": int(m.sum()),
            }
        )
    return pd.DataFrame(out)


def smooth_by_clip(probs: np.ndarray, rows: pd.DataFrame, window: int = SMOOTH_WINDOW) -> np.ndarray:
    """Causal moving average of the probability vectors over the last ``window`` frames of the same clip (as the app
    does on a live stream); never mixes clips."""
    out = np.empty_like(probs)
    keys = rows["clip_id"].astype(str).to_numpy()
    frames = rows["frame_idx"].to_numpy()
    order = np.lexsort((frames, keys))
    sorted_keys = keys[order]
    starts = np.r_[0, np.flatnonzero(sorted_keys[1:] != sorted_keys[:-1]) + 1, len(order)]
    for a, b in zip(starts[:-1], starts[1:], strict=True):
        idx = order[a:b]
        c = np.cumsum(np.vstack([np.zeros((1, probs.shape[1])), probs[idx]]), axis=0)
        n = np.arange(1, b - a + 1)
        lo = np.maximum(0, n - window)
        out[idx] = (c[n] - c[lo]) / (n - lo)[:, None]
    return out


def threshold_table(probs: np.ndarray, y: np.ndarray, other: int, thresholds=THRESHOLDS) -> pd.DataFrame:
    """Accept/reject trade-off. ``accept`` = the (smoothed) top class is a letter with probability >= t.

    * ``true_accept``  letter frames accepted as their own letter.
    * ``wrong_accept`` all frames (letters and ``_other``) accepted as a different letter.
    * ``reject``       letter frames not accepted at all (the learner waits longer).
    """
    top = probs.argmax(axis=1)
    p = probs.max(axis=1)
    letters = y != other
    rows = []
    for t in thresholds:
        acc = (p >= t) & (top != other)
        rows.append(
            {
                "threshold": float(t),
                "true_accept": float((acc & (top == y))[letters].mean()),
                "wrong_accept": float((acc & (top != y)).mean()),
                "reject": float((~acc)[letters].mean()),
            }
        )
    return pd.DataFrame(rows)


def choose_threshold(table: pd.DataFrame, max_wrong: float = MAX_WRONG_ACCEPT) -> tuple[float, bool]:
    """Lowest threshold with wrong accepts below ``max_wrong``; (highest threshold, False) if none qualifies."""
    ok = table[table["wrong_accept"] < max_wrong]
    if ok.empty:
        return float(table["threshold"].max()), False
    return float(ok["threshold"].min()), True


def accuracy(mask: np.ndarray, correct: np.ndarray) -> float | None:
    return float(correct[mask].mean()) if mask.any() else None


def metrics_block(rows: pd.DataFrame, probs: np.ndarray, classes: list[str], groups: dict[str, str]) -> dict:
    """All metrics for one model on one set of rows (test signers or OOF validation)."""
    other = classes.index(OTHER)
    y = np.array([classes.index(label) for label in rows["label"]])
    pred = probs.argmax(axis=1)
    letters = y != other
    letter_only = probs.copy()
    letter_only[:, other] = -1.0
    pred_letters = letter_only.argmax(axis=1)
    clips = per_clip(rows, pred, classes)
    present = sorted(set(y))
    prec, rec, f1, sup = precision_recall_fscore_support(y, pred, labels=present, zero_division=0)
    clip_by_label = clips.groupby("label")["correct"].mean()
    per_class = {
        classes[k]: {
            "precision": round(float(prec[i]), 4),
            "recall": round(float(rec[i]), 4),
            "f1": round(float(f1[i]), 4),
            "frames": int(sup[i]),
            "clip_accuracy": None if classes[k] == OTHER else round(float(clip_by_label.get(classes[k], np.nan)), 4),
        }
        for i, k in enumerate(present)
    }

    def group_block(label_mask: np.ndarray, clip_mask: np.ndarray) -> dict:
        return {
            "clip_accuracy": accuracy(clip_mask, clips["correct"].to_numpy()),
            "clips": int(clip_mask.sum()),
            "frame_accuracy": accuracy(label_mask, pred == y),
            "frames": int(label_mask.sum()),
        }

    label_group = rows["label"].map(groups).to_numpy()
    clip_group = clips["label"].map(groups).to_numpy()
    moving = sorted(MOVEMENT_SIGNS & set(clips["label"]))
    return {
        "clip_accuracy": float(clips["correct"].mean()),
        "clips": int(len(clips)),
        "frame_accuracy": float((pred == y).mean()),
        "frames": int(len(y)),
        "macro_f1": float(f1_score(y, pred, labels=present, average="macro", zero_division=0)),
        "letters_only": {
            "frame_accuracy_with_other": float((pred == y)[letters].mean()),
            "frame_accuracy_letters_argmax": float((pred_letters == y)[letters].mean()),
            "frames": int(letters.sum()),
        },
        "by_group": {g: group_block(label_group == g, clip_group == g) for g in ("consonant", "vowel")},
        "movement_letters": {
            "letters": moving,
            **group_block(np.isin(rows["label"], moving), np.isin(clips["label"], moving)),
            "per_letter_clip_accuracy": {m: round(float(clip_by_label[m]), 4) for m in moving},
        },
        "by_signer": {
            s: {
                "clip_accuracy": accuracy(clips["signer"].to_numpy() == s, clips["correct"].to_numpy()),
                "frame_accuracy": accuracy(rows["signer"].to_numpy() == s, pred == y),
            }
            for s in sorted(rows["signer"].unique(), key=lambda v: int(v[1:]))
        },
        "per_class": per_class,
        "confused_pairs": confused_pairs(y, pred, classes, letters),
        "wrong_clips": clips.loc[~clips["correct"], ["signer", "label", "pred", "frames"]].to_dict("records"),
    }


def confused_pairs(y: np.ndarray, pred: np.ndarray, classes: list[str], mask: np.ndarray, top: int = 10) -> list:
    """Most frequent (true -> predicted) mistakes on letter frames, as a share of the true letter's frames."""
    cm = confusion_matrix(y[mask], pred[mask], labels=range(len(classes)))
    support = cm.sum(axis=1)
    pairs = []
    for i, j in zip(*np.nonzero(cm), strict=True):
        if i != j and support[i]:
            pairs.append(
                {"true": classes[i], "pred": classes[j], "frames": int(cm[i, j]), "share": cm[i, j] / support[i]}
            )
    pairs.sort(key=lambda p: (-p["frames"], -p["share"]))
    return [{**p, "share": round(float(p["share"]), 3)} for p in pairs[:top]]


def plot_confusion(y: np.ndarray, pred: np.ndarray, classes: list[str], title: str, out: Path) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    cm = confusion_matrix(y, pred, labels=range(len(classes))).astype(float)
    cm = cm / np.maximum(cm.sum(axis=1, keepdims=True), 1)
    fig, ax = plt.subplots(figsize=(13, 12))
    im = ax.imshow(cm, cmap="Blues", vmin=0, vmax=1)
    ax.set_xticks(range(len(classes)), classes, rotation=90, fontsize=7)
    ax.set_yticks(range(len(classes)), classes, fontsize=7)
    ax.set_xlabel("predicted")
    ax.set_ylabel("true (row-normalised, per frame)")
    ax.set_title(title, fontsize=10)
    fig.colorbar(im, ax=ax, fraction=0.03)
    fig.tight_layout()
    out.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out, dpi=110)
    plt.close(fig)


def glyphs() -> dict[str, str]:
    signs = json.loads(config.SIGNS_JSON.read_text(encoding="utf-8"))["signs"]
    return {s["slug"]: s["glyph"] for s in signs}


def _pct(v: float | None) -> str:
    return "–" if v is None else f"{100 * v:.1f} %"


def write_summary(metrics: dict, out: Path, target: float = 0.85) -> None:
    """Plain-language summary of ``metrics.json`` for the thesis and the team."""
    g = glyphs()
    chosen = metrics["chosen_model"]
    test = metrics["test"][chosen]
    other_name = "rf" if chosen == "mlp" else "mlp"
    other = metrics["test"][other_name]
    name = {"mlp": "MLP", "rf": "RandomForest"}
    met = test["clip_accuracy"] >= target
    letters = {k: v for k, v in test["per_class"].items() if k != OTHER}
    ranked = sorted(letters.items(), key=lambda kv: (kv[1]["f1"], kv[1]["clip_accuracy"] or 0))
    worst, best = ranked[:8], ranked[::-1][:8]
    thr = metrics["threshold"]
    lines = [
        "# Fingerspelling model v1 — results",
        "",
        f"Test signers **{', '.join(metrics['split']['test_signers'])}** were never used for training, validation or "
        "any choice (model, epochs, threshold). Training pool: "
        f"{', '.join(metrics['split']['train_pool_signers'])}.",
        "",
        "## H1 (≥ 85 % signer-independent accuracy)",
        "",
        f"**{'Met' if met else 'Not met'}.** Chosen model ({name[chosen]}, picked on validation): per-clip accuracy "
        f"**{_pct(test['clip_accuracy'])}** on {test['clips']} test clips "
        f"(baseline {name[other_name]}: {_pct(other['clip_accuracy'])}).",
        "",
        "| | " + name[chosen] + " | " + name[other_name] + " |",
        "|---|---|---|",
        f"| Per-clip accuracy (headline) | {_pct(test['clip_accuracy'])} | {_pct(other['clip_accuracy'])} |",
        f"| Per-frame accuracy (incl. `_other`) | {_pct(test['frame_accuracy'])} | {_pct(other['frame_accuracy'])} |",
        f"| Macro-F1 (per frame) | {test['macro_f1']:.3f} | {other['macro_f1']:.3f} |",
        f"| Letters only, `_other` excluded from the choice "
        f"| {_pct(test['letters_only']['frame_accuracy_letters_argmax'])}"
        f" | {_pct(other['letters_only']['frame_accuracy_letters_argmax'])} |",
        f"| Consonants, per clip | {_pct(test['by_group']['consonant']['clip_accuracy'])} "
        f"({test['by_group']['consonant']['clips']} clips) | {_pct(other['by_group']['consonant']['clip_accuracy'])} |",
        f"| Vowels, per clip | {_pct(test['by_group']['vowel']['clip_accuracy'])} "
        f"({test['by_group']['vowel']['clips']} clips) | {_pct(other['by_group']['vowel']['clip_accuracy'])} |",
        f"| Letters with movement, per clip | {_pct(test['movement_letters']['clip_accuracy'])} "
        f"({test['movement_letters']['clips']} clips) | {_pct(other['movement_letters']['clip_accuracy'])} |",
    ]
    for s, v in test["by_signer"].items():
        lines.append(
            f"| Signer {s}, per clip | {_pct(v['clip_accuracy'])} | {_pct(other['by_signer'][s]['clip_accuracy'])} |"
        )
    lines += [
        "",
        f"Validation (out-of-fold, signer folds) for comparison: {name[chosen]} per-clip "
        f"{_pct(metrics['validation'][chosen]['clip_accuracy'])}, {name[other_name]} "
        f"{_pct(metrics['validation'][other_name]['clip_accuracy'])}.",
        "",
        "## Best and worst letters (test, per-frame F1)",
        "",
        "Best: " + ", ".join(f"{g.get(k, k)} `{k}` {v['f1']:.2f}" for k, v in best),
        "",
        "Worst: " + ", ".join(f"{g.get(k, k)} `{k}` {v['f1']:.2f}" for k, v in worst),
        "",
        "## Most-confused pairs (test, share of the true letter's frames)",
        "",
    ]
    for p in test["confused_pairs"][:8]:
        lines.append(
            f"- {g.get(p['true'], p['true'])} `{p['true']}` → {g.get(p['pred'], p['pred'])} `{p['pred']}`: "
            f"{p['frames']} frames ({100 * p['share']:.0f} %) — {likely_reason(p['true'], p['pred'])}"
        )
    t = thr["chosen"]
    row = next(r for r in thr["validation_table"] if r["threshold"] == t)
    lines += [
        "",
        "## Threshold (chosen on validation)",
        "",
        f"Probabilities are smoothed over the last {SMOOTH_WINDOW} frames of a clip, as in the app. The lowest "
        f"threshold with < {100 * MAX_WRONG_ACCEPT:.0f} % wrong-letter accepts on validation is **{t:.2f}**"
        f"{'' if thr['meets_rule'] else ' (no threshold met the rule; the highest was used)'}: validation true "
        f"accepts {_pct(row['true_accept'])}, wrong accepts {_pct(row['wrong_accept'])}, letter frames not accepted "
        f"{_pct(row['reject'])}. On the test signers at the same threshold: true accepts "
        f"{_pct(thr['test_at_chosen']['true_accept'])}, wrong accepts {_pct(thr['test_at_chosen']['wrong_accept'])}, "
        f"not accepted {_pct(thr['test_at_chosen']['reject'])}. Full table in `metrics.json` → `threshold`.",
        "",
        "## Limitations",
        "",
        "- Vowels: only two training signers (S1, S2) and one test clip per vowel (S3's camera video), so the vowel "
        "number rests on 13 clips.",
        "- A single-frame classifier cannot see movement: for आ उ ऊ ए ऐ ओ औ अं अः it classifies the held/stillest pose "
        "only.",
        "- S1/S2 contribute four versions (bright/dark, original/cropped) of their takes; they add lighting and "
        "resolution variety, not new signers.",
        "- `_other` is built from transition frames of the per-letter clips; real learners' random hand shapes may "
        "differ.",
        "- Four NSL23 signers (S4, S5, S13, S14) and two segmented videos (S6, S9) contribute nothing because their "
        "long videos could not be split reliably.",
        "- Test S3 per-letter consonant clips are short (4–17 hold frames each).",
    ]
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")


DENTAL_RETROFLEX = {("tta", "ta"), ("ttha", "tha"), ("dda", "da"), ("ddha", "dha"), ("nna", "na")}


def likely_reason(a: str, b: str) -> str:
    if (a, b) in DENTAL_RETROFLEX or (b, a) in DENTAL_RETROFLEX:
        return "retroflex/dental pair: closely related hand shapes"
    if a in MOVEMENT_SIGNS or b in MOVEMENT_SIGNS:
        return "a letter with movement: one frame cannot show the movement that tells them apart"
    if a == OTHER or b == OTHER:
        return "transition frames near the hold look like the letter"
    return "similar finger configuration in a single frame (likely differs in thumb/finger detail or orientation)"
