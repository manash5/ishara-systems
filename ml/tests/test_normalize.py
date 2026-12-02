"""Normaliser spec v1: properties and parity with ml/fixtures/normaliser_v1.json (the file the app also tests)."""

import json

import numpy as np
import pytest

from ishara_ml import config
from ishara_ml.normalize import SCALE_EPS, normalise, normalise_batch, normalise_px, to_pixels

W, H = 1920.0, 1080.0


def raw_hand(seed: int = 0) -> np.ndarray:
    """A plausible right hand in MediaPipe 0..1 image units."""
    rng = np.random.default_rng(seed)
    pts = np.zeros((21, 3))
    pts[0] = [0.40, 0.70, 0.0]
    pts[1:, 0] = 0.40 + np.repeat(np.linspace(-0.05, 0.05, 5), 4) + rng.normal(0, 0.003, 20)
    pts[1:, 1] = 0.70 - np.tile(np.linspace(0.05, 0.18, 4), 5) + rng.normal(0, 0.003, 20)
    pts[1:, 2] = rng.normal(0, 0.02, 20)
    return pts


def test_wrist_origin_and_unit_scale() -> None:
    out = normalise(raw_hand(), W, H)
    assert out is not None and out.shape == (63,) and out.dtype == np.float32
    pts = out.reshape(21, 3)
    np.testing.assert_allclose(pts[0], 0.0, atol=1e-7)
    assert np.linalg.norm(pts[9, :2]) == pytest.approx(1.0, abs=1e-6)


def test_flatten_order_is_x0_y0_z0() -> None:
    raw = raw_hand()
    px = to_pixels(raw, W, H)[0]
    out = normalise(raw, W, H)
    s = np.linalg.norm(px[9, :2] - px[0, :2])
    assert out[3:6] == pytest.approx((px[1] - px[0]) / s, abs=1e-6)  # landmark 1 = x1, y1, z1


def test_left_hand_mirror_negates_x_only() -> None:
    right = normalise(raw_hand(), W, H).reshape(21, 3)
    left = normalise(raw_hand(), W, H, is_left=True).reshape(21, 3)
    np.testing.assert_allclose(left[:, 0], -right[:, 0], atol=1e-7)
    np.testing.assert_allclose(left[:, 1:], right[:, 1:], atol=1e-7)


@pytest.mark.parametrize(
    "case",
    ["identical", "z_only", "tiny", "nan", "inf"],
)
def test_zero_scale_and_bad_input_guard(case: str) -> None:
    raw = raw_hand()
    if case == "identical":
        raw = np.tile(raw[:1], (21, 1))
    elif case == "z_only":  # MCP 9 differs from the wrist only in depth: 2-D scale is 0
        raw[9] = raw[0] + [0.0, 0.0, 0.1]
    elif case == "tiny":
        raw[9, :2] = raw[0, :2] + SCALE_EPS / 10 / W
    elif case == "nan":
        raw[5, 1] = np.nan
    else:
        raw[3, 0] = np.inf
    assert normalise(raw, W, H) is None


def test_bad_frame_size_is_rejected() -> None:
    assert normalise(raw_hand(), 0, H) is None


def test_translation_and_scale_invariant_in_pixels() -> None:
    px = to_pixels(raw_hand(), W, H)[0]
    a = normalise_px(px)
    b = normalise_px(px * 2.5 + [300.0, -40.0, 12.0])
    np.testing.assert_allclose(a, b, atol=1e-5)


def test_aspect_correction_same_hand_any_frame() -> None:
    """The same physical hand (same pixels) seen in frames of different size gives the same features."""
    px = to_pixels(raw_hand(), W, H)[0] + [100.0, 50.0, 0.0]
    for w, h in [(W, H), (1080.0, 1920.0), (640.0, 480.0)]:
        raw = px / [w, h, w]
        np.testing.assert_allclose(normalise(raw, w, h), normalise_px(px), atol=1e-5)


def test_batch_matches_single_and_flags_invalid() -> None:
    good = to_pixels(raw_hand(1), W, H)[0]
    bad = np.tile(good[:1], (21, 1))
    out, valid = normalise_batch(np.stack([good, bad, good]))
    assert valid.tolist() == [True, False, True]
    np.testing.assert_allclose(out[0], normalise_px(good))
    assert not out[1].any()


def test_matches_parity_fixture() -> None:
    fixture = json.loads(config.PARITY_FIXTURE.read_text(encoding="utf-8"))
    assert fixture["landmark_spec_version"] == config.LANDMARK_SPEC_VERSION
    real = [c for c in fixture["cases"] if not c["synthetic"]]
    assert len(real) >= 20
    assert len({c["signer"] for c in real}) >= 5 and len({c["letter"] for c in real}) == len(real)
    assert any(c["expected"] is None for c in fixture["cases"])  # the guard is covered
    assert any(c["is_left"] for c in fixture["cases"])  # the mirror is covered
    for case in fixture["cases"]:
        got = normalise(np.array(case["landmarks"]), case["width"], case["height"], case["is_left"])
        if case["expected"] is None:
            assert got is None, case["id"]
        else:
            np.testing.assert_allclose(got, case["expected"], atol=fixture["tolerance"], err_msg=str(case["id"]))
