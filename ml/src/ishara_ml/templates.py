"""Motion templates for the movement letters (आ उ ऊ ए ऐ ओ औ अं अः), from the NSL23 landmarks we already extracted.

One template per letter = the motion features (``motion.py``) of every usable NSL23 take of that letter. "Cropped"
copies of a take are the same video and are left out. Each take is cut to the sign with the teaching pipeline's
``sign_segment(moving=True)`` (drops the arm rising and lowering), then to its active part (``motion.active_span``).

Evaluation is leave-one-signer-out: each take is compared, by DTW, with the templates built from the *other* signers
only. Reported: nearest-letter accuracy among the 9 movement letters, distances to the right letter and to the wrong
ones, and a "held still" check (the take's final shape held without movement must not count as correct). The path
and z weights are picked here by that accuracy. Per-letter ``correct`` / ``almost`` thresholds come from the same
held-out distances; "correct" also needs the motion check (``motion.passes_motion_gate``).

Output: ``artifacts/templates/letters/<slug>.json`` (copy to ``ishara-app/assets/ml/templates/letters/``) and
``reports/motion_v1/summary.md`` + ``metrics.json``. This is practice feedback, not verified recognition.

    uv run python -m ishara_ml.templates
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

from ishara_ml import config, motion
from ishara_ml.landmarks import CAPTURE_FPS, LANDMARKS_DIR
from ishara_ml.teaching.geometry import sign_segment
from ishara_ml.teaching.keypose import MOVEMENT_SIGNS

OUT_DIR = config.ARTIFACTS_DIR / "templates" / "letters"
REPORT_DIR = config.REPORTS_DIR / "motion_v1"
PATH_WEIGHTS = (0.0, 0.5, 1.0, 2.0)
Z_WEIGHTS = (0.0, 1.0)
MIN_FRAMES = 6
# Thresholds from held-out distances: "correct" accepts this share of right-letter takes, but never more than
# CORRECT_MAX_WRONG of other letters' takes; "almost" sits halfway to the median distance of the other letters.
CORRECT_RIGHT_SHARE = 0.8
CORRECT_MAX_WRONG = 0.05


@dataclass
class Take:
    signer: str
    slug: str
    source: str
    frames: list[motion.MotionFrame]
    points: list[np.ndarray]  # pixel landmarks (21, 3) of ``frames``, for the parity fixture

    def features(self, w: tuple[float, float]) -> np.ndarray:
        return motion.sign_features(self.frames, path_weight=w[0], z_weight=w[1])

    def amount(self) -> float:
        return motion.motion_amount(motion.active_frames(self.frames))

    def held_still(self, w: tuple[float, float]) -> np.ndarray:
        """The take's last frame held for as many frames, without movement."""
        f = self.features(w)
        return np.repeat(f[-1:], len(f), axis=0)


def load_takes(root: Path = LANDMARKS_DIR) -> list[Take]:
    takes: list[Take] = []
    for path in sorted(root.glob("*/*.parquet")):
        if "Cropped" in path.name:
            continue  # same video as the uncropped file
        df = pd.read_parquet(path, columns=["signer", "source", "slug", "segment", "frame_idx", "phase", "image"])
        df = df[df["slug"].isin(MOVEMENT_SIGNS)]
        for (slug, _), g in df.groupby(["slug", "segment"]):
            g = g[g["phase"] != "none"].sort_values("frame_idx")
            if len(g) < MIN_FRAMES:
                continue
            poses = [np.asarray(v, dtype=np.float64).reshape(21, 3) for v in g["image"]]
            a, b = sign_segment(poses, CAPTURE_FPS, moving=True)
            kept = [(p, f) for p in poses[a:b] if (f := motion.motion_frame(p)) is not None]
            if len(kept) >= MIN_FRAMES:
                takes.append(
                    Take(
                        str(g["signer"].iloc[0]),
                        str(slug),
                        str(g["source"].iloc[0]),
                        [f for _, f in kept],
                        [p for p, _ in kept],
                    )
                )
    return takes


def held_out(takes: list[Take], w: tuple[float, float]) -> pd.DataFrame:
    """Every take against every letter's templates from the other signers: one row per (take, letter)."""
    feats = [t.features(w) for t in takes]
    still = [t.held_still(w) for t in takes]
    amounts = [t.amount() for t in takes]
    rows = []
    letters = sorted({t.slug for t in takes})
    for i, t in enumerate(takes):
        for letter in letters:
            idx = [j for j, o in enumerate(takes) if o.slug == letter and o.signer != t.signer]
            if not idx:
                continue
            refs = [feats[j] for j in idx]
            distance, best = motion.best_match(feats[i], refs)
            rows.append(
                {
                    "take": i,
                    "signer": t.signer,
                    "slug": t.slug,
                    "letter": letter,
                    "distance": distance,
                    "moves": motion.passes_motion_gate(amounts[i], amounts[idx[best]]),
                    "still_distance": motion.best_distance(still[i], refs) if letter == t.slug else np.nan,
                }
            )
    return pd.DataFrame(rows)


def accuracy(rows: pd.DataFrame) -> float:
    nearest = rows.loc[rows.groupby("take")["distance"].idxmin()]
    return float((nearest["letter"] == nearest["slug"]).mean())


def thresholds(rows: pd.DataFrame, letter: str) -> dict[str, float]:
    to_letter = rows[rows["letter"] == letter]
    right = to_letter[to_letter["slug"] == letter]["distance"].to_numpy()
    wrong = to_letter[to_letter["slug"] != letter]["distance"].to_numpy()
    correct = float(np.quantile(right, CORRECT_RIGHT_SHARE))
    if len(wrong):
        correct = min(correct, float(np.quantile(wrong, CORRECT_MAX_WRONG)))
        almost = max(correct, (correct + float(np.median(wrong))) / 2)
    else:
        almost = correct * 1.5
    return {"correct": round(correct, 4), "almost": round(almost, 4)}


def letter_report(rows: pd.DataFrame, letter: str, th: dict[str, float]) -> dict[str, float]:
    own = rows[(rows["slug"] == letter) & (rows["letter"] == letter)]
    others = rows[(rows["letter"] == letter) & (rows["slug"] != letter)]

    def correct(r: pd.DataFrame, col: str = "distance") -> pd.Series:
        return (r[col] <= th["correct"]) & r["moves"]

    return {
        "takes": int(len(own)),
        "signers": int(own["signer"].nunique()),
        "right_correct": float(correct(own).mean()),
        "right_almost_or_better": float((own["distance"] <= th["almost"]).mean()),
        "right_correct_without_motion_check": float((own["distance"] <= th["correct"]).mean()),
        # Held still has no movement, so the motion check always rejects it; shown without the check too.
        "held_still_correct": 0.0,
        "held_still_within_correct_distance": float((own["still_distance"] <= th["correct"]).mean()),
        "other_letters_correct": float(correct(others).mean()) if len(others) else float("nan"),
        "median_right": float(own["distance"].median()),
        "median_other": float(others["distance"].median()) if len(others) else float("nan"),
    }


def template_json(letter: str, takes: list[Take], th: dict[str, float], w: tuple[float, float]) -> dict[str, object]:
    own = [t for t in takes if t.slug == letter]
    recs = [t.features(w) for t in own]
    return {
        "specVersion": config.LANDMARK_SPEC_VERSION,
        "features": f"motion_v{motion.MOTION_SPEC_VERSION}",
        "pathWeight": w[0],
        "zWeight": w[1],
        "motionGate": motion.MOTION_GATE,
        "motionAmounts": [round(t.amount(), 5) for t in own],
        "synthetic": False,
        "slug": letter,
        "source": "nsl23",
        "signers": sorted({t.signer for t in own}),
        "thresholds": th,
        "recordings": [[[round(float(v), 5) for v in frame] for frame in rec] for rec in recs],
    }


def summary_md(metrics: dict[str, object]) -> str:
    lines = [
        "# Movement letters — motion templates v1 (practice feedback)",
        "",
        "Leave-one-signer-out: every NSL23 take is compared only with templates from the other signers.",
        "",
        "## Feature weights (chosen on held-out nearest-letter accuracy among the 9 movement letters)",
        "",
        "| Path weight | z weight | Nearest-letter accuracy |",
        "|---:|---:|---:|",
    ]
    for key, acc in metrics["weights"].items():  # type: ignore[union-attr]
        pw, zw = key.split("/")
        lines.append(f"| {pw} | {zw} | {acc * 100:.1f} % |")
    lines += [
        "",
        f"Chosen: path weight **{metrics['path_weight']}**, z weight **{metrics['z_weight']}** "
        "(path 0 = hand shape only; z 0 = no depth). "
        f"Held-out nearest-letter accuracy **{metrics['accuracy'] * 100:.1f} %** on {metrics['takes']} takes "
        f"(per signer: {metrics['per_signer']}).",
        "",
        f'Motion check: "correct" also needs at least {motion.MOTION_GATE:.0%} of the movement of the closest '
        "template take (path + hand-shape change), so holding the final shape still is never correct.",
        "",
        "## Per letter (held out, at its thresholds)",
        "",
        "| Letter | Takes (signers) | correct | almost | Right take → correct | → almost or better | "
        "Right → correct w/o motion check | Held still within correct distance | Other letters → correct |",
        "|---|---|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for letter, r in metrics["letters"].items():  # type: ignore[union-attr]
        th = r["thresholds"]
        lines.append(
            f"| {letter} | {r['takes']} ({r['signers']}) | {th['correct']} | {th['almost']} | "
            f"{r['right_correct'] * 100:.0f} % | {r['right_almost_or_better'] * 100:.0f} % | "
            f"{r['right_correct_without_motion_check'] * 100:.0f} % | "
            f"{r['held_still_within_correct_distance'] * 100:.0f} % | {r['other_letters_correct'] * 100:.0f} % |"
        )
    lines += [
        "",
        "## Limitations",
        "",
        "- Only NSL23 signers S1, S2 (two takes each, bright/dark) and S3 (long video) sign the vowels, so each "
        "template rests on 2–3 people and every held-out check on the other 1–2.",
        "- Thresholds are set on the same held-out distances that are reported: the per-letter numbers are "
        "optimistic. Treat this as practice feedback, not verified recognition.",
        "- Learners record from a phone's front camera; NSL23 was filmed on other cameras and distances.",
    ]
    return "\n".join(lines) + "\n"


# Parity fixture: a nominal frame size turns the pixel landmarks back into MediaPipe's 0-1 form for the app.
FIXTURE_SIZE = (1920.0, 1080.0)


def parity_fixture(takes: list[Take], w: tuple[float, float]) -> dict[str, object]:
    """Real NSL23 takes (public data) -> expected motion features, span, amount and DTW distance, for the app."""
    width, height = FIXTURE_SIZE
    cases = []
    picked = [t for t in takes if t.slug == "u"][:1] + [t for t in takes if t.slug == "e"][:1]
    for t in picked:
        for is_left in (False, True):
            frames = [motion.motion_frame(p, is_left) for p in t.points]
            assert all(f is not None for f in frames)
            fs = [f for f in frames if f is not None]
            a, b = motion.active_span(motion.movement_view(fs, is_left))
            cases.append(
                {
                    "slug": t.slug,
                    "is_left": is_left,
                    "width": width,
                    "height": height,
                    "landmarks": [
                        [[float(p[k, 0] / width), float(p[k, 1] / height), float(p[k, 2] / width)] for k in range(21)]
                        for p in t.points
                    ],
                    "active_span": [a, b],
                    "motion_amount": motion.motion_amount(fs[a:b]),
                    "features": motion.sign_features(fs, is_left, w[0], w[1]).tolist(),
                }
            )
    f0, f1 = np.asarray(cases[0]["features"]), np.asarray(cases[2]["features"])
    return {
        "name": f"motion_v{motion.MOTION_SPEC_VERSION}",
        "landmark_spec_version": config.LANDMARK_SPEC_VERSION,
        "path_weight": w[0],
        "z_weight": w[1],
        "tolerance": 1e-6,
        "cases": cases,
        "dtw": {"a": 0, "b": 2, "distance": motion.dtw_distance(f0, f1)},
    }


def main() -> None:
    takes = load_takes()
    if not takes:
        raise SystemExit(f"no movement-letter takes under {LANDMARKS_DIR}")
    grid = [(p, z) for z in Z_WEIGHTS for p in PATH_WEIGHTS]
    weights = {w: accuracy(held_out(takes, w)) for w in grid}
    # Ties: prefer using the path (the point of motion templates), then keeping depth.
    best = max(weights, key=lambda w: (round(weights[w], 6), w[0] > 0, w[1]))
    rows = held_out(takes, best)
    nearest = rows.loc[rows.groupby("take")["distance"].idxmin()]
    per_signer = (nearest["letter"] == nearest["slug"]).groupby(nearest["signer"]).mean()
    letters = sorted({t.slug for t in takes})
    per_letter = {}
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for letter in letters:
        th = thresholds(rows, letter)
        per_letter[letter] = {"thresholds": th, **letter_report(rows, letter, th)}
        (OUT_DIR / f"{letter}.json").write_text(
            json.dumps(template_json(letter, takes, th, best), separators=(",", ":")), encoding="utf-8"
        )
    metrics = {
        "path_weight": best[0],
        "z_weight": best[1],
        "weights": {f"{p}/{z}": round(a, 4) for (p, z), a in weights.items()},
        "per_signer": ", ".join(f"{s} {v * 100:.0f} %" for s, v in per_signer.items()),
        "accuracy": round(accuracy(rows), 4),
        "takes": len(takes),
        "letters": per_letter,
    }
    config.MOTION_FIXTURE.write_text(json.dumps(parity_fixture(takes, best), indent=1), encoding="utf-8")
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    (REPORT_DIR / "metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    (REPORT_DIR / "summary.md").write_text(summary_md(metrics), encoding="utf-8")
    print(summary_md(metrics))


if __name__ == "__main__":
    main()
