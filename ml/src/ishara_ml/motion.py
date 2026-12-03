"""Motion features spec v1 and DTW, for letters with movement (आ उ ऊ ए ऐ ओ औ अं अः).

Normalisation spec v1 puts the wrist at the origin in every frame, so it cannot see where the hand travels. A movement
letter is judged on a *sequence* of frames, each a spec-v1 hand shape plus where the wrist has moved:

1. Per frame: the 63 spec-v1 floats (``normalize.normalise_px``), the wrist (landmark 0) in pixels (x, y) and the
   palm length = 2-D wrist → middle-MCP distance in pixels. A frame without a usable hand is skipped.
2. Path: (wrist − wrist of the first frame) / palm length of the first frame, x mirrored for left-handed learners,
   times the path weight. Two floats appended → 65 floats per frame. The shape's z values are multiplied by the z
   weight (MediaPipe depth is noisy). Both weights are chosen leave-one-signer-out and stored in each template.
3. ``active_span`` cuts the sequence to the sign: from just before the hand first moves to just after it settles into
   the final hold (the same still/move rules as the app's ``SignSequenceRecorder``). It and ``motion_amount`` always
   use the *movement view*: path weight 1, z weight 0.
4. ``dtw_distance``: both sequences resampled to ``DTW_LENGTH`` frames, Sakoe-Chiba band of ``DTW_BAND`` × length,
   Euclidean frame distance, total cost / path length — identical to the app's ``DtwMatcher``.
5. Motion check: a learner's ``motion_amount`` must be at least ``MOTION_GATE`` × that of the closest template
   recording, so holding the final shape without the movement is never "correct".

Every step must match ``ishara-app`` (``motion_features.dart``); ``fixtures/motion_v1.json`` is the parity fixture.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from ishara_ml import config, normalize

MOTION_SPEC_VERSION = 1
PATH_WEIGHT = 1.0  # default; templates.py picks the weights leave-one-signer-out and stores them per template
Z_WEIGHT = 1.0
MOTION_GATE = 0.5
MOTION_DIM = config.FEATURE_DIM + 2  # 65
# Recorder rules (app: SignSequenceRecorder defaults), in normalised units (palm lengths).
MOVE_THRESHOLD = 0.25  # change from the first frame above which the hand has moved
STILL_THRESHOLD = 0.08  # change from the still anchor below which the hand is holding
LEAD_FRAMES = 2  # frames kept before the first movement
TAIL_FRAMES = 3  # frames kept after the final hold begins
DTW_LENGTH = 32
DTW_BAND = 0.1


@dataclass(frozen=True)
class MotionFrame:
    """One frame: spec-v1 shape (63), wrist in pixels and the 2-D palm length in pixels."""

    shape: np.ndarray
    wrist_x: float
    wrist_y: float
    palm: float


def motion_frame(points_px: np.ndarray, is_left: bool = False) -> MotionFrame | None:
    """A ``MotionFrame`` from one hand in pixel space (21, 3); ``None`` if the hand has no usable scale."""
    pts = np.asarray(points_px, dtype=np.float64).reshape(config.NUM_LANDMARKS, 3)
    shape = normalize.normalise_px(pts, is_left)
    if shape is None:
        return None
    wx, wy = float(pts[normalize.WRIST, 0]), float(pts[normalize.WRIST, 1])
    palm = float(np.hypot(pts[normalize.MIDDLE_MCP, 0] - wx, pts[normalize.MIDDLE_MCP, 1] - wy))
    return MotionFrame(shape.astype(np.float64), wx, wy, palm)


def features(
    frames: list[MotionFrame], is_left: bool = False, path_weight: float = PATH_WEIGHT, z_weight: float = Z_WEIGHT
) -> np.ndarray:
    """Step 2: (N, 65) — shape (z × ``z_weight``) + wrist path from the first frame in its palm lengths."""
    if not frames:
        return np.zeros((0, MOTION_DIM))
    first = frames[0]
    mirror = -1.0 if is_left else 1.0
    z_scale = np.tile([1.0, 1.0, z_weight], config.NUM_LANDMARKS)
    out = np.zeros((len(frames), MOTION_DIM))
    for i, f in enumerate(frames):
        out[i, : config.FEATURE_DIM] = f.shape * z_scale
        out[i, -2] = (f.wrist_x - first.wrist_x) / first.palm * mirror * path_weight
        out[i, -1] = (f.wrist_y - first.wrist_y) / first.palm * path_weight
    return out


def change(a: np.ndarray, b: np.ndarray) -> float:
    """Mean per-landmark 3-D distance of the shapes plus the 2-D distance of the paths (if present)."""
    da = np.asarray(a[: config.FEATURE_DIM]).reshape(-1, 3) - np.asarray(b[: config.FEATURE_DIM]).reshape(-1, 3)
    c = float(np.linalg.norm(da, axis=1).mean())
    if len(a) > config.FEATURE_DIM:
        c += float(np.hypot(a[-2] - b[-2], a[-1] - b[-1]))
    return c


def active_span(seq: np.ndarray) -> tuple[int, int]:
    """Step 3: [start, end) of the sign in ``seq`` (N, 65)."""
    n = len(seq)
    if n == 0:
        return 0, 0
    moved = next((i for i in range(1, n) if change(seq[0], seq[i]) > MOVE_THRESHOLD), None)
    if moved is None:
        return 0, n
    anchor = 0
    for i in range(1, n):
        if change(seq[anchor], seq[i]) > STILL_THRESHOLD:
            anchor = i
    start = max(0, moved - LEAD_FRAMES)
    end = min(n, max(anchor, moved) + TAIL_FRAMES + 1)
    return start, end


def movement_view(frames: list[MotionFrame], is_left: bool = False) -> np.ndarray:
    """Features for finding and measuring movement: path weight 1, z weight 0."""
    return features(frames, is_left, path_weight=1.0, z_weight=0.0)


def motion_amount(frames: list[MotionFrame]) -> float:
    """Total movement: the sum of ``change`` between neighbouring frames of the movement view."""
    view = movement_view(frames)
    return float(sum(change(view[i - 1], view[i]) for i in range(1, len(view))))


def active_frames(frames: list[MotionFrame]) -> list[MotionFrame]:
    """Step 3 on a recording: the frames of its active part."""
    a, b = active_span(movement_view(frames))
    return frames[a:b]


def sign_features(
    frames: list[MotionFrame], is_left: bool = False, path_weight: float = PATH_WEIGHT, z_weight: float = Z_WEIGHT
) -> np.ndarray:
    """Steps 2-3: the active part of a recording, its path re-based on the first kept frame."""
    return features(active_frames(frames), is_left, path_weight, z_weight)


def passes_motion_gate(query_amount: float, template_amount: float, gate: float = MOTION_GATE) -> bool:
    """Step 5."""
    return query_amount >= gate * template_amount


def resample(seq: np.ndarray, length: int = DTW_LENGTH) -> np.ndarray:
    """Linear resampling to ``length`` frames (app: ``DtwMatcher.resample``)."""
    seq = np.asarray(seq, dtype=np.float64)
    if len(seq) == 0:
        raise ValueError("empty sequence")
    if len(seq) == 1:
        return np.repeat(seq, length, axis=0)
    last = len(seq) - 1
    t = np.arange(length) * last / (length - 1) if length > 1 else np.zeros(1)
    lo = np.floor(t).astype(int)
    hi = np.minimum(lo + 1, last)
    f = (t - lo)[:, None]
    return seq[lo] + (seq[hi] - seq[lo]) * f


def dtw_distance(a: np.ndarray, b: np.ndarray, length: int = DTW_LENGTH, band_ratio: float = DTW_BAND) -> float:
    """Path-length-normalised DTW distance (app: ``DtwMatcher.distance``; same tie-breaking on the way back)."""
    x, y = resample(a, length), resample(b, length)
    n, m = len(x), len(y)
    band = max(1, int(np.ceil(band_ratio * max(n, m))))
    d = np.linalg.norm(x[:, None, :] - y[None, :, :], axis=2)
    cost = np.full((n, m), np.inf)
    for i in range(n):
        for j in range(max(0, i - band), min(m - 1, i + band) + 1):
            if i == 0 and j == 0:
                cost[i, j] = d[i, j]
                continue
            prev = np.inf
            if i > 0:
                prev = min(prev, cost[i - 1, j])
            if j > 0:
                prev = min(prev, cost[i, j - 1])
            if i > 0 and j > 0:
                prev = min(prev, cost[i - 1, j - 1])
            cost[i, j] = d[i, j] + prev
    i, j, steps = n - 1, m - 1, 0
    while True:
        steps += 1
        if i == 0 and j == 0:
            break
        if i == 0:
            j -= 1
        elif j == 0:
            i -= 1
        else:
            diag, up, left = cost[i - 1, j - 1], cost[i - 1, j], cost[i, j - 1]
            if diag <= up and diag <= left:
                i, j = i - 1, j - 1
            elif up <= left:
                i -= 1
            else:
                j -= 1
    return float(cost[n - 1, m - 1] / steps)


def best_match(query: np.ndarray, recordings: list[np.ndarray]) -> tuple[float, int]:
    """(distance, index) of the closest of a template's recordings (app: ``DtwMatcher.bestMatch``; first wins ties)."""
    best, index = np.inf, 0
    for i, r in enumerate(recordings):
        d = dtw_distance(query, r)
        if d < best:
            best, index = d, i
    return float(best), index


def best_distance(query: np.ndarray, recordings: list[np.ndarray]) -> float:
    return best_match(query, recordings)[0]
