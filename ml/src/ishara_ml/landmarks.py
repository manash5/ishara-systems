"""Hand landmarks for NSL23 clips, labelled hold / transition / none, and splitting of long videos into letters.

Per frame (largest hand; VIDEO-mode pass + 512 px crop pass, as in the teaching pipeline) the raw, unsmoothed
landmarks are kept; smoothing is only used to measure motion. ``phase``:

* ``hold``       the longest low-motion run (same rule as the teaching pipeline: speed < ``STILL`` hand sizes/s,
                 at least ``MIN_HOLD_S``). If a clip has no such run (moving vowels) its stillest ``MIN_HOLD_S``
                 window is used and ``hold_quality`` is ``fallback``.
* ``transition`` a hand was found but it is not part of the hold (kept for the ``_other`` class).
* ``none``       no hand detected (landmark columns are NaN).

Long videos hold every letter once. They are split only when the number of holds equals the expected number of
letters; otherwise the video is skipped with the counts found. A match is never forced.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd

from ishara_ml import config
from ishara_ml.teaching import keypose
from ishara_ml.teaching.keypose import MIN_HOLD_S, MOVEMENT_SIGNS, STILL, Track, longest_hold, stillest_window

CAPTURE_FPS = 15.0
MERGE_GAP_S = 0.2  # still runs closer than this are one hold (a single frame of jitter must not split a hold)
MIN_POSE_DISTANCE = 0.1  # hand sizes: neighbouring holds closer than this look like the same hand shape (warning)
# (still threshold in hand sizes/s, minimum hold in s), tried in this fixed order for long videos.
LADDER: list[tuple[float, float]] = [(s, m) for m in (0.3, 0.5) for s in (1.0, 0.7, 1.5, 2.0)]
LANDMARKS_DIR = config.PROCESSED_DIR / "landmarks"
PHASES = ("hold", "transition", "none")
FRAME_COLUMNS = [
    "signer",
    "source",
    "kind",
    "slug",
    "segment",
    "frame_idx",
    "time_s",
    "width",
    "height",
    "score",
    "handedness",
    "phase",
    "hold_quality",
    "moving",
    "image",
    "world",
]


def alphabet(group: str) -> list[str]:
    """Letter slugs of ``vowel`` / ``consonant`` in signs.json order (अ … अः, क … ज्ञ)."""
    signs = json.loads(config.SIGNS_JSON.read_text(encoding="utf-8"))["signs"]
    letters = [s for s in signs if s.get("kind") == "letter" and s.get("category") == group]
    return [s["slug"] for s in sorted(letters, key=lambda s: s["sortOrder"])]


def out_stem(path: str) -> str:
    """Unique file stem for a source path: ``<folder>__<file>`` (S1 has the same file names in 4 folders)."""
    p = Path(path)
    return f"{p.parent.name}__{p.stem}"


def parquet_path(signer: str, path: str) -> Path:
    return LANDMARKS_DIR / signer / f"{out_stem(path)}.parquet"


def sidecar_path(signer: str, path: str) -> Path:
    return LANDMARKS_DIR / signer / f"{out_stem(path)}.json"


# --- motion and holds --------------------------------------------------------------------------------------------


def speed_profile(image: np.ndarray, world: np.ndarray, fps: float) -> np.ndarray:
    """Per-frame hand speed in hand sizes/s (teaching ``prepare`` smoothing), ``inf`` where no hand was detected."""
    n = len(image)
    out = np.full(n, np.inf)
    if not (~np.isnan(image[:, 0, 0])).any():
        return out
    track = Track("", "", "", fps, (0, 0), None, image, world, np.full((n, 2), np.nan))
    try:
        prep = keypose.prepare(track)
    except RuntimeError:
        return out
    speed = prep.speed.copy()
    speed[~prep.detected] = np.inf
    out[prep.first : prep.first + len(speed)] = speed
    return out


def still_runs(speed: np.ndarray, still: float, min_len: int, merge_gap: int = 0) -> list[tuple[int, int]]:
    """[start, end) runs with ``speed < still`` (never over undetected frames), gaps <= ``merge_gap`` frames
    merged, runs shorter than ``min_len`` dropped."""
    runs: list[tuple[int, int]] = []
    start: int | None = None
    for i, slow in enumerate([*(speed < still), False]):
        if slow and start is None:
            start = i
        elif not slow and start is not None:
            runs.append((start, i))
            start = None
    merged: list[tuple[int, int]] = []
    for a, b in runs:
        if merged and a - merged[-1][1] <= merge_gap:
            merged[-1] = (merged[-1][0], b)
        else:
            merged.append((a, b))
    return [(a, b) for a, b in merged if b - a >= max(min_len, 1)]


def label_clip(speed: np.ndarray, fps: float) -> tuple[np.ndarray, str]:
    """Phase per frame for a one-letter clip and the hold quality (``held`` | ``fallback`` | ``none``)."""
    present = np.isfinite(speed)
    phase = np.where(present, "transition", "none").astype(object)
    if not present.any():
        return phase, "none"
    min_len = max(1, round(MIN_HOLD_S * fps))
    hold = longest_hold(speed, STILL, min_len)
    quality = "held"
    if hold is None:
        hold = stillest_window(np.where(present, speed, 1e6), min_len)
        quality = "fallback"
    a, b = hold
    idx = np.arange(a, b)
    phase[idx[present[a:b]]] = "hold"
    return phase, quality


@dataclass
class HoldSearch:
    status: str  # ok | skipped
    holds: list[tuple[int, int]] = field(default_factory=list)
    params: dict[str, float] | None = None
    counts: list[dict[str, float]] = field(default_factory=list)


def find_holds(speed: np.ndarray, fps: float, expected: int) -> HoldSearch:
    """Holds of a long video. The first ``LADDER`` step whose hold count equals ``expected`` wins; if none does the
    video is skipped and the counts per step are returned."""
    counts: list[dict[str, float]] = []
    for still, min_s in LADDER:
        holds = still_runs(speed, still, max(1, round(min_s * fps)), round(MERGE_GAP_S * fps))
        counts.append({"still": still, "min_hold_s": min_s, "count": len(holds)})
        if len(holds) == expected:
            return HoldSearch("ok", holds, {"still": still, "min_hold_s": min_s}, counts)
    return HoldSearch("skipped", [], None, counts)


def neighbour_distance(world: np.ndarray, holds: list[tuple[int, int]]) -> float:
    """Smallest hand-shape distance (hand sizes) between consecutive holds; ~0 means two holds look identical."""
    if len(holds) < 2:
        return float("nan")
    poses = []
    for a, b in holds:
        w = np.nanmedian(world[a:b], axis=0)
        w = w - w[0]
        poses.append(w / max(float(np.linalg.norm(w[9])), 1e-9))
    return float(min(np.linalg.norm(p - q, axis=1).mean() for p, q in zip(poses, poses[1:], strict=False)))


# --- frame table -------------------------------------------------------------------------------------------------


def frame_table(
    meta: dict[str, str],
    size: tuple[int, int],
    fps: float,
    image: np.ndarray,
    world: np.ndarray,
    score: np.ndarray,
    handedness: list[str],
) -> pd.DataFrame:
    """One row per sampled frame; phase/slug are filled in later. ``image`` is in px, ``world`` in metres."""
    n = len(image)
    return pd.DataFrame(
        {
            "signer": meta["signer"],
            "source": meta["path"],
            "kind": meta["kind"],
            "slug": meta.get("slug", ""),
            "segment": -1,
            "frame_idx": np.arange(n, dtype=np.int32),
            "time_s": (np.arange(n) / fps).astype(np.float32),
            "width": size[0],
            "height": size[1],
            "score": score.astype(np.float32),
            "handedness": handedness,
            "phase": "none",
            "hold_quality": "",
            "moving": meta.get("slug", "") in MOVEMENT_SIGNS,
            "image": list(image.reshape(n, 63).astype(np.float32)),
            "world": list(world.reshape(n, 63).astype(np.float32)),
        }
    )[FRAME_COLUMNS]


def arrays_of(df: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    n = len(df)
    return (
        np.stack(df["image"].to_numpy()).reshape(n, 21, 3).astype(np.float64),
        np.stack(df["world"].to_numpy()).reshape(n, 21, 3).astype(np.float64),
    )


def label_per_letter(df: pd.DataFrame, fps: float) -> dict[str, object]:
    """Fill ``phase`` / ``hold_quality`` of a one-letter clip in place; returns the sidecar facts."""
    image, world = arrays_of(df)
    phase, quality = label_clip(speed_profile(image, world, fps), fps)
    df["phase"] = phase
    df["hold_quality"] = quality
    return {"status": "done", "hold_quality": quality}


def segment_long(df: pd.DataFrame, expected: int, group: str, fps: float) -> dict[str, object]:
    """Split a long video in place (slug, segment, phase) when the hold count equals ``expected``."""
    image, world = arrays_of(df)
    speed = speed_profile(image, world, fps)
    present = np.isfinite(speed)
    df["phase"] = np.where(present, "transition", "none")
    df["slug"] = ""
    df["segment"] = -1
    df["hold_quality"] = ""
    found = find_holds(speed, fps, expected)
    info: dict[str, object] = {"expected": expected, "counts": found.counts, "params": found.params}
    if found.status != "ok":
        return {**info, "status": "skipped", "reason": f"hold count never equals {expected}"}
    slugs = alphabet(group)
    if len(slugs) != expected:
        raise ValueError(f"{group}: signs.json has {len(slugs)} letters, expected {expected}")
    for k, (a, b) in enumerate(found.holds):
        sel = df.index[a:b][present[a:b]]
        df.loc[sel, "phase"] = "hold"
        df.loc[sel, "slug"] = slugs[k]
        df.loc[sel, "segment"] = k
        df.loc[sel, "hold_quality"] = "held"
    dist = neighbour_distance(world, found.holds)
    warning = "two neighbouring holds look identical" if dist < MIN_POSE_DISTANCE else ""
    return {**info, "status": "done", "min_neighbour_distance": round(dist, 3), "warning": warning}
