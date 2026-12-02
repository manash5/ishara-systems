"""Landmark normaliser, spec v1 — must give the same 63 floats in Python (training) and Dart (app).

Input: the 21 MediaPipe Hand Landmarker *image* landmarks of one hand, as MediaPipe returns them (x, z in units of
the frame width, y in units of the frame height, all roughly 0..1), the frame's width and height in pixels, and
whether the signer is left-handed.

1. Aspect-correct: X = x·width, Y = y·height, Z = z·width (pixels). Without this the same hand would have a
   different shape in a 16:9, 9:16 or 4:3 frame.
2. Translate so the wrist (landmark 0) is the origin.
3. Scale s = 2-D distance (X, Y) wrist (0) → middle-finger MCP (9). If s < ``SCALE_EPS`` or any value is not
   finite, the frame has no usable hand: return ``None`` (never divide).
4. If the signer is left-handed, mirror x (X → −X). This follows the user's dominant-hand setting, never MediaPipe's
   handedness label. NSL23 signers are all right-handed, so training data is never mirrored.
5. Divide all 63 values by s and flatten in landmark order: x0, y0, z0, …, x20, y20, z20 (float32).

The app feeds the raw, un-mirrored front-camera frame (only the on-screen preview may be mirrored).
Parity fixture: ``ml/fixtures/normaliser_v1.json``. Any change bumps ``LANDMARK_SPEC_VERSION``, regenerates the
fixture and means retraining.
"""

from __future__ import annotations

import numpy as np

from ishara_ml import config

SPEC_VERSION = config.LANDMARK_SPEC_VERSION
SCALE_EPS = 1e-6  # pixels
WRIST, MIDDLE_MCP = 0, 9


def to_pixels(landmarks: np.ndarray, width: float, height: float) -> np.ndarray:
    """Step 1: MediaPipe 0..1 image landmarks (21, 3) -> aspect-correct pixels (x·w, y·h, z·w)."""
    pts = np.asarray(landmarks, dtype=np.float64).reshape(-1, config.NUM_LANDMARKS, 3)
    return pts * np.array([width, height, width], dtype=np.float64)


def normalise_batch(points_px: np.ndarray, is_left: bool = False) -> tuple[np.ndarray, np.ndarray]:
    """Steps 2-5 for many frames already in pixel space (N, 21, 3).

    Returns ``(features (N, 63) float32, valid (N,) bool)``; rows that are not valid are all zero and must be dropped.
    """
    pts = np.asarray(points_px, dtype=np.float64).reshape(-1, config.NUM_LANDMARKS, 3)
    centred = pts - pts[:, WRIST : WRIST + 1, :]
    scale = np.linalg.norm(centred[:, MIDDLE_MCP, :2], axis=1)
    valid = np.isfinite(pts).all(axis=(1, 2)) & np.isfinite(scale) & (scale >= SCALE_EPS)
    if is_left:
        centred[:, :, 0] = -centred[:, :, 0]
    out = np.zeros((len(pts), config.FEATURE_DIM), dtype=np.float32)
    out[valid] = (centred[valid] / scale[valid, None, None]).reshape(-1, config.FEATURE_DIM)
    return out, valid


def normalise_px(points_px: np.ndarray, is_left: bool = False) -> np.ndarray | None:
    """Steps 2-5 for one frame in pixel space (21, 3); ``None`` if the frame is unusable."""
    out, valid = normalise_batch(points_px, is_left)
    return out[0] if valid[0] else None


def normalise(landmarks: np.ndarray, width: float, height: float, is_left: bool = False) -> np.ndarray | None:
    """Spec v1, steps 1-5: MediaPipe image landmarks (21, 3) + frame size -> 63 float32, or ``None``."""
    if not (width > 0 and height > 0):
        return None
    return normalise_px(to_pixels(landmarks, width, height)[0], is_left)
