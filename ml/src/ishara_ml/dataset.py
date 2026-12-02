"""Training dataset (normalised hold frames + ``_other``), signer-independent split and the normaliser fixture.

    uv run python -m ishara_ml.dataset build split fixture

* ``build``   -> ``data/processed/dataset_v1.parquet``: one row per frame with ``signer``, ``clip_id``, ``label``
  (a letter slug or ``_other``) and the 63 normaliser spec v1 features ``f0..f62``.
* ``split``   -> ``data/processed/split_v1.json``: held-out test signers, GroupKFold-by-signer validation folds on
  the rest, excluded sources with reasons and class counts per split.
* ``fixture`` -> ``fixtures/normaliser_v1.json``: real raw landmark sets + expected 63 floats, for the app's parity
  test.

Which data are used (see ``docs/tasks/ml-brief.md`` §3-4):

* letters: the ``hold`` frames of every per-letter clip, plus the one long video whose split passed the order check
  (S3 vowels, camera). The other segmented long videos matched the hold count by chance (assigned letters at chance
  level against the per-letter clips) and every skipped long video holds unlabelled letters: none of them is used,
  not even for ``_other``.
* ``_other``: ``transition`` frames of per-letter clips, at least ``EDGE_MARGIN_S`` away from the hold (frames
  approaching the hold already look like the letter), never from a clip with movement (moving vowels, fallback holds:
  their non-hold frames are still the letter). Capped per partition at ``OTHER_CAP_FACTOR`` x the mean letter class.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from collections.abc import Iterable
from pathlib import Path

import numpy as np
import pandas as pd

from ishara_ml import config
from ishara_ml import landmarks as lm
from ishara_ml.normalize import SCALE_EPS, SPEC_VERSION, normalise, normalise_batch

OTHER = "_other"
FEATURES = [f"f{i}" for i in range(config.FEATURE_DIM)]
TEST_SIGNERS = ("S3", "S11")
N_FOLDS = 3
EDGE_MARGIN_S = 0.2
OTHER_CAP_FACTOR = 2.0
VERIFIED_LONG = {
    "NSL_Vowel/S3_NSL_Vowel_Prepared/S3_NSL_Vowel_Prepared_Camera_all.mov": "order check: 77% of holds nearest to "
    "their assigned vowel (mean rank 0.6/13)",
}
UNVERIFIED_LONG = {
    "NSL_Consonant_Part_1/S3_NSL_Consonant_Prepared/S3_Consonant_Camera.MOV": "order check failed (14% nearest)",
    "NSL_Consonant_Part_1/S3_NSL_Consonant_Real_World/S3_all_Consonant_Real_World_1.MOV": "order check failed (6%)",
    "NSL_Vowel/S3_NSL_Vowel_Prepared/S3_NSL_Vowel_Prepared_Phone_all_Cropped.MOV": "order check failed (8%)",
    "NSL_Consonant_Part_1/S6_NSL_Consonant_Prepared/S6_NSL_Consonant_PnoneCamera.mov": "order check failed (17%)",
    "NSL_Consonant_Part_2/S9_NSL_Consonant_Prepared/S9_NSL_ALL_Consonant.mov": "order check failed (0%)",
}
LOW_TRAIN_SIGNERS = 3  # warn when a class has fewer training signers
LOW_TEST_CLIPS = 2  # warn when a class has fewer test clips
FIXTURE_SIGNERS = ("S1", "S2", "S3", "S7", "S8", "S10", "S11", "S12")
FIXTURE_PER_SIGNER = 3


def signer_key(s: str) -> int:
    return int(s[1:])


def sidecars() -> list[dict]:
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted(lm.LANDMARKS_DIR.glob("*/*.json"))]


def source_decision(info: dict) -> tuple[bool, str]:
    """(use?, reason) for one extracted source."""
    if info["kind"] == "per_letter":
        return True, "per-letter clip"
    if info["source"] in VERIFIED_LONG:
        return True, VERIFIED_LONG[info["source"]]
    if info["status"] != "done":
        return False, f"long video skipped in ML2 (hold count never {info.get('expected')})"
    return False, UNVERIFIED_LONG.get(info["source"], "segmented but not order-verified")


def other_mask(phase: np.ndarray, margin: int) -> np.ndarray:
    """Transition frames at least ``margin`` frames away from every hold frame."""
    hold = np.where(phase == "hold")[0]
    cand = phase == "transition"
    if len(hold) == 0:
        return cand
    idx = np.arange(len(phase))
    dist = np.abs(idx[:, None] - hold[None, :]).min(axis=1)
    return cand & (dist > margin)


def clip_rows(df: pd.DataFrame, info: dict) -> pd.DataFrame:
    """Letter + ``_other`` candidate rows (not yet normalised) of one source."""
    fps = float(info["fps"])
    phase = df["phase"].to_numpy()
    keep_hold = (phase == "hold") & (df["slug"].to_numpy() != "")
    moving = bool(df["moving"].any()) or info.get("hold_quality") == "fallback" or info["kind"] == "long_video"
    keep_other = np.zeros(len(df), bool) if moving else other_mask(phase, round(EDGE_MARGIN_S * fps))
    out = df[keep_hold | keep_other].copy()
    is_hold = keep_hold[keep_hold | keep_other]
    out["label"] = np.where(is_hold, out["slug"], OTHER)
    if info["kind"] == "long_video":
        out["clip_id"] = out["source"] + "#" + out["segment"].astype(str)
    else:
        out["clip_id"] = out["source"]
    return out


def cap_other(df: pd.DataFrame, factor: float, seed: int) -> pd.DataFrame:
    """Keep at most ``factor`` x the mean letter-class size of ``_other``, spread evenly over signers."""
    letters = df[df["label"] != OTHER]
    other = df[df["label"] == OTHER]
    if letters.empty or other.empty:
        return df
    cap = int(round(factor * letters["label"].value_counts().mean()))
    if len(other) <= cap:
        return df
    rng = np.random.default_rng(seed)
    avail = other.groupby("signer").size().sort_values()
    quota: dict[str, int] = {}
    left, n = cap, len(avail)
    for k, (signer, count) in enumerate(avail.items()):  # smallest first, leftovers go to the bigger signers
        quota[signer] = min(int(count), left // (n - k))
        left -= quota[signer]
    picked = [
        g.iloc[np.sort(rng.choice(len(g), quota[s], replace=False))] for s, g in other.groupby("signer") if quota[s]
    ]
    return pd.concat([letters, *picked]).sort_index()


def build(seed: int = config.SEED) -> tuple[pd.DataFrame, dict]:
    parts, excluded, dropped = [], [], 0
    for info in sidecars():
        use, reason = source_decision(info)
        if not use:
            excluded.append({"signer": info["signer"], "source": info["source"], "reason": reason})
            continue
        df = pd.read_parquet(lm.parquet_path(info["signer"], info["source"]))
        rows = clip_rows(df, info)
        if rows.empty:
            continue
        image, _ = lm.arrays_of(rows.reset_index(drop=True))
        feats, valid = normalise_batch(image)  # NSL23 signers are right-handed: never mirrored
        dropped += int((~valid).sum())
        rows = rows[valid].reset_index(drop=True)
        rows[FEATURES] = pd.DataFrame(feats[valid], columns=FEATURES)
        parts.append(rows)
    data = pd.concat(parts, ignore_index=True)
    vowels = set(lm.alphabet("vowel"))
    data["group"] = np.where(data["label"] == OTHER, OTHER, np.where(data["label"].isin(vowels), "vowel", "consonant"))
    cols = ["signer", "clip_id", "source", "frame_idx", "label", "group", "hold_quality", "moving", *FEATURES]
    data = data[cols]
    is_test = data["signer"].isin(TEST_SIGNERS)
    candidates = int((data["label"] == OTHER).sum())
    data = pd.concat(
        [cap_other(data[~is_test], OTHER_CAP_FACTOR, seed), cap_other(data[is_test], OTHER_CAP_FACTOR, seed)]
    )
    data = data.sort_values(
        ["signer", "clip_id", "frame_idx"], key=lambda c: c.map(signer_key) if c.name == "signer" else c
    )
    meta = {"excluded": excluded, "dropped_invalid_frames": dropped, "other_candidates": candidates}
    return data.reset_index(drop=True), meta


# --- split ---------------------------------------------------------------------------------------------------------


def coverage_problems(data: pd.DataFrame, test_signers: Iterable[str] = TEST_SIGNERS) -> list[str]:
    """Each test signer must cover every letter of each group it has data for, and together all 49 letters."""
    problems = []
    groups = {"vowel": set(lm.alphabet("vowel")), "consonant": set(lm.alphabet("consonant"))}
    covered: set[str] = set()
    for s in test_signers:
        have = set(data.loc[(data["signer"] == s) & (data["label"] != OTHER), "label"])
        covered |= have
        for name, letters in groups.items():
            if have & letters and letters - have:
                problems.append(f"{s} misses {sorted(letters - have)} ({name})")
    missing = (groups["vowel"] | groups["consonant"]) - covered
    if missing:
        problems.append(f"test signers together miss {sorted(missing)}")
    return problems


def make_folds(data: pd.DataFrame, pool: list[str], n_folds: int = N_FOLDS) -> tuple[list[list[str]], str]:
    """GroupKFold by signer; falls back to a fixed assignment if a fold's training part would lose a letter group."""
    from sklearn.model_selection import GroupKFold

    rows = data[data["signer"].isin(pool)]
    folds = []
    for _, val_idx in GroupKFold(n_splits=n_folds).split(rows, groups=rows["signer"]):
        folds.append(sorted(set(rows["signer"].iloc[val_idx]), key=signer_key))

    def ok(val: list[str]) -> bool:
        train = rows[~rows["signer"].isin(val)]
        return set(rows["label"]) <= set(train["label"])

    if all(ok(v) for v in folds):
        return folds, f"sklearn GroupKFold(n_splits={n_folds}) by signer"
    # Spread signers that hold a rare group (vowels) over different folds first, then the rest by size.
    vowel_signers = sorted(set(rows.loc[rows["group"] == "vowel", "signer"]), key=signer_key)
    others = rows[~rows["signer"].isin(vowel_signers)].groupby("signer").size().sort_values(ascending=False)
    fixed: list[list[str]] = [[] for _ in range(n_folds)]
    for k, s in enumerate([*vowel_signers, *others.index]):
        fixed[k % n_folds].append(s)
    fixed = [sorted(f, key=signer_key) for f in fixed]
    if not all(ok(v) for v in fixed):
        raise RuntimeError(f"no fold assignment keeps every class in training: {fixed}")
    return fixed, "fixed assignment (GroupKFold would leave a class out of a fold's training part)"


def class_counts(df: pd.DataFrame) -> dict[str, dict[str, int]]:
    g = df.groupby("label")
    return {
        label: {"frames": int(len(x)), "clips": int(x["clip_id"].nunique()), "signers": int(x["signer"].nunique())}
        for label, x in g
    }


def make_split(data: pd.DataFrame, meta: dict, dataset_path: Path) -> dict:
    problems = coverage_problems(data)
    if problems:
        raise RuntimeError("test signers do not cover their letters: " + "; ".join(problems))
    signers = sorted(data["signer"].unique(), key=signer_key)
    pool = [s for s in signers if s not in TEST_SIGNERS]
    folds, method = make_folds(data, pool)
    test, train = data[data["signer"].isin(TEST_SIGNERS)], data[data["signer"].isin(pool)]
    order = [*lm.alphabet("vowel"), *lm.alphabet("consonant"), OTHER]
    warnings = []
    tc, cc = class_counts(train), class_counts(test)
    for label in order:
        t = tc.get(label, {"frames": 0, "signers": 0})
        if t["signers"] < LOW_TRAIN_SIGNERS:
            warnings.append(f"{label}: only {t['signers']} training signer(s), {t['frames']} frames")
        if label != OTHER and cc.get(label, {"clips": 0})["clips"] < LOW_TEST_CLIPS:
            c = cc.get(label, {"clips": 0, "frames": 0})
            warnings.append(f"{label}: {c['clips']} test clip(s), {c['frames']} test frames")
    return {
        "version": 1,
        "landmark_spec_version": SPEC_VERSION,
        "dataset": {
            "path": dataset_path.relative_to(config.ML_ROOT).as_posix(),
            "sha256": hashlib.sha256(dataset_path.read_bytes()).hexdigest(),
            "rows": int(len(data)),
        },
        "classes": order,
        "test_signers": list(TEST_SIGNERS),
        "train_pool_signers": pool,
        "validation": {"method": method, "folds": [{"fold": k, "val_signers": v} for k, v in enumerate(folds)]},
        "rules": {
            "other": f"transition frames > {EDGE_MARGIN_S}s from the hold, no clips with movement, capped at "
            f"{OTHER_CAP_FACTOR}x mean letter class per partition",
            "mirroring": "none (all NSL23 signers right-handed)",
            "seed": config.SEED,
        },
        "excluded_sources": meta["excluded"],
        "dropped_invalid_frames": meta["dropped_invalid_frames"],
        "counts": {
            "train_pool": tc,
            "test": cc,
            **{f"val_fold{k}": class_counts(train[train["signer"].isin(v)]) for k, v in enumerate(folds)},
        },
        "warnings": warnings,
    }


def print_counts(split: dict) -> None:
    rows = []
    parts = ["train_pool", *[f"val_fold{k}" for k in range(len(split["validation"]["folds"]))], "test"]
    for label in split["classes"]:
        rows.append([label, *(split["counts"][p].get(label, {}).get("frames", 0) for p in parts)])
        rows[-1].append(split["counts"]["test"].get(label, {}).get("clips", 0))
    table = pd.DataFrame(rows, columns=["class", *parts, "test_clips"]).set_index("class")
    with pd.option_context("display.max_rows", 100, "display.width", 160):
        print(table.to_string())
        print(table.sum().to_frame("total").T.to_string(header=False))


# --- fixture -------------------------------------------------------------------------------------------------------


def make_fixture(seed: int = config.SEED) -> dict:
    """Real raw hold frames (back in MediaPipe 0..1 units) from several signers/letters + expected outputs."""
    rng = np.random.default_rng(seed)
    by_signer: dict[str, list[dict]] = {}
    for info in sidecars():
        if info["kind"] == "per_letter" and info["signer"] in FIXTURE_SIGNERS and info.get("hold_frames", 0) > 0:
            by_signer.setdefault(info["signer"], []).append(info)
    cases, used_letters = [], set()
    for signer in FIXTURE_SIGNERS:
        infos = sorted(by_signer.get(signer, []), key=lambda i: i["source"])
        for k in rng.permutation(len(infos)):
            info = infos[k]
            if info["slug"] in used_letters or sum(c["signer"] == signer for c in cases) >= FIXTURE_PER_SIGNER:
                continue
            df = pd.read_parquet(lm.parquet_path(signer, info["source"]))
            hold = df[df["phase"] == "hold"]
            row = hold.iloc[len(hold) // 2]
            w, h = float(row["width"]), float(row["height"])
            px = np.asarray(row["image"], dtype=np.float64).reshape(21, 3)
            raw = px / np.array([w, h, w])
            expected = normalise(raw, w, h)
            if expected is None:
                continue
            used_letters.add(info["slug"])
            cases.append(_case(len(cases), signer, info["slug"], info["source"], int(row["frame_idx"]), w, h, raw))
    base = cases[0]
    raw0 = np.array(base["landmarks"])
    synthetic = [
        ("left-handed: same hand mirrored (x -> -x)", raw0, base["width"], base["height"], True),
        (
            "zero scale: all 21 points identical -> null",
            np.tile(raw0[:1], (21, 1)),
            base["width"],
            base["height"],
            False,
        ),
        (
            "zero 2-D scale: MCP 9 above the wrist only in z -> null",
            _z_only(raw0),
            base["width"],
            base["height"],
            False,
        ),
    ]
    for note, raw, w, h, left in synthetic:
        cases.append(_case(len(cases), None, None, None, None, w, h, raw, left, note))
    return {
        "name": "normaliser_v1",
        "landmark_spec_version": SPEC_VERSION,
        "spec": (
            "input: 21 MediaPipe image landmarks [x,y,z] (x,z in frame widths, y in frame heights), width, height, "
            "is_left. 1) X=x*width, Y=y*height, Z=z*width; 2) subtract wrist (0); 3) s = 2-D |wrist -> middle MCP "
            f"(9)|, s < {SCALE_EPS} or non-finite -> null; 4) if is_left: X=-X; 5) divide by s, flatten "
            "x0,y0,z0..x20,y20,z20 (63 float32)"
        ),
        "tolerance": 1e-5,
        "expected_top_label_note": "filled in after ML4 (trained model); null until then",
        "cases": cases,
    }


def _z_only(raw: np.ndarray) -> np.ndarray:
    out = raw.copy()
    out[9, :2] = out[0, :2]
    out[9, 2] = out[0, 2] - 0.05
    return out


def _case(i, signer, label, source, frame, w, h, raw, is_left=False, note=None) -> dict:
    expected = normalise(raw, w, h, is_left)
    return {
        "id": i,
        "synthetic": note is not None,
        "note": note,
        "signer": signer,
        "letter": label,
        "source": source,
        "frame_idx": frame,
        "width": w,
        "height": h,
        "is_left": is_left,
        "landmarks": [[float(v) for v in p] for p in raw],
        "expected": None if expected is None else [round(float(v), 7) for v in expected],
        "expected_top_label": None,
    }


def add_top_labels(predict, classes: list[str], path: Path = config.PARITY_FIXTURE) -> int:
    """Fill ``expected_top_label`` of every fixture case whose ``expected`` is not null, using ``predict``
    (63-float rows -> class probabilities). Null cases stay null; nothing else in the fixture changes."""
    fixture = json.loads(path.read_text(encoding="utf-8"))
    cases = [c for c in fixture["cases"] if c["expected"] is not None]
    probs = predict(np.array([c["expected"] for c in cases], dtype=np.float32))
    for case, p in zip(cases, probs, strict=True):
        case["expected_top_label"] = classes[int(np.argmax(p))]
    fixture["expected_top_label_note"] = (
        "top class of the trained model v1 for 'expected' (the app's TFLite model must give the same label)"
    )
    path.write_text(json.dumps(fixture, indent=1), encoding="utf-8")
    return len(cases)


# --- CLI -----------------------------------------------------------------------------------------------------------


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("commands", nargs="+", choices=["build", "split", "fixture"])
    args = parser.parse_args(argv)
    if "build" in args.commands:
        data, meta = build()
        config.DATASET_PATH.parent.mkdir(parents=True, exist_ok=True)
        data.to_parquet(config.DATASET_PATH, index=False)
        config.DATASET_PATH.with_suffix(".meta.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
        signers = sorted(data["signer"].unique(), key=signer_key)
        print(f"build: {len(data)} rows, {data['label'].nunique()} classes, signers {signers}")
        print(f"       {meta['other_candidates']} _other candidates before the cap, ", end="")
        print(f"{meta['dropped_invalid_frames']} frames dropped by the normaliser, {len(meta['excluded'])} excluded")
    if "split" in args.commands:
        data = pd.read_parquet(config.DATASET_PATH)
        meta = json.loads(config.DATASET_PATH.with_suffix(".meta.json").read_text(encoding="utf-8"))
        split = make_split(data, meta, config.DATASET_PATH)
        config.SPLIT_PATH.write_text(json.dumps(split, indent=1, ensure_ascii=False), encoding="utf-8")
        print(
            f"split: test {split['test_signers']}, pool {split['train_pool_signers']} ({split['validation']['method']})"
        )
        for f in split["validation"]["folds"]:
            print(f"  fold {f['fold']}: val {f['val_signers']}")
        print_counts(split)
        for w in split["warnings"]:
            print(f"  warning: {w}")
    if "fixture" in args.commands:
        fixture = make_fixture()
        config.FIXTURES_DIR.mkdir(parents=True, exist_ok=True)
        config.PARITY_FIXTURE.write_text(json.dumps(fixture, indent=1), encoding="utf-8")
        real = sum(not c["synthetic"] for c in fixture["cases"])
        where = config.PARITY_FIXTURE.relative_to(config.REPO_ROOT).as_posix()
        print(f"fixture: {real} real + {len(fixture['cases']) - real} synthetic cases -> {where}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
