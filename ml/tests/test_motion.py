"""Motion features v1 (movement letters): path, active span, motion check, DTW and the app parity fixture."""

from __future__ import annotations

import json

import numpy as np
import pytest

from ishara_ml import config, motion


def hand(dx: float = 0.0, dy: float = 0.0, bend: float = 0.0) -> np.ndarray:
    """A synthetic hand in pixels: wrist at (100 + dx, 200 + dy), middle MCP 50 px above; ``bend`` moves the tips."""
    pts = np.zeros((21, 3))
    for k in range(21):
        pts[k] = [100 + dx + (k % 5) * 6, 200 + dy - 10 * (k // 4 + 1), 0.0]
    pts[0] = [100 + dx, 200 + dy, 0.0]
    pts[9] = [100 + dx, 150 + dy, 0.0]
    for tip in (4, 8, 12, 16, 20):
        pts[tip, 0] += bend
    return pts


def frames(points: list[np.ndarray], is_left: bool = False) -> list[motion.MotionFrame]:
    out = [motion.motion_frame(p, is_left) for p in points]
    assert all(f is not None for f in out)
    return [f for f in out if f is not None]


def test_path_in_palm_lengths_from_the_first_frame_and_mirrored_for_left_hands():
    fs = frames([hand(), hand(dx=25), hand(dx=50, dy=-100)])
    f = motion.features(fs)
    assert f.shape == (3, motion.MOTION_DIM)
    np.testing.assert_allclose(f[:, -2:], [[0, 0], [0.5, 0], [1.0, -2.0]])
    left = motion.features(frames([hand(), hand(dx=25)], is_left=True), is_left=True)
    assert left[1, -2] == pytest.approx(-0.5)
    np.testing.assert_allclose(motion.features(fs, path_weight=0.5)[2, -2:], [0.5, -1.0])


def test_z_weight_scales_only_depth():
    p = hand()
    p[8, 2] = 30.0
    f1 = motion.features(frames([p]))[0]
    f0 = motion.features(frames([p]), z_weight=0.0)[0]
    assert f1[8 * 3 + 2] != 0 and f0[8 * 3 + 2] == 0
    np.testing.assert_allclose(f0[0::3][:21], f1[0::3][:21])


def test_active_span_drops_the_still_lead_in_and_the_long_final_hold():
    pts = [hand()] * 6 + [hand(dx=10 * i) for i in range(1, 6)] + [hand(dx=50)] * 10
    a, b = motion.active_span(motion.movement_view(frames(pts)))
    assert a == 7 - motion.LEAD_FRAMES  # frame 7 is the first > MOVE_THRESHOLD (0.4 palm) from frame 0
    assert b == 10 + motion.TAIL_FRAMES + 1  # the hold starts at frame 10


def test_no_movement_keeps_everything():
    assert motion.active_span(motion.movement_view(frames([hand()] * 5))) == (0, 5)


def test_motion_check_rejects_holding_still():
    moving = frames([hand(dx=10 * i) for i in range(6)])
    still = frames([hand(dx=50)] * 6)
    assert motion.motion_amount(moving) == pytest.approx(1.0)  # 50 px = 1 palm length
    assert motion.motion_amount(still) == 0
    assert motion.passes_motion_gate(motion.motion_amount(moving), 1.5)
    assert not motion.passes_motion_gate(motion.motion_amount(still), 1.5)


def test_dtw_identical_is_zero_and_time_warping_is_cheap():
    a = motion.features(frames([hand(bend=i) for i in range(10)]))
    slow = motion.features(frames([hand(bend=i / 2) for i in range(20)]))
    other = motion.features(frames([hand(bend=-i) for i in range(10)]))
    assert motion.dtw_distance(a, a) == 0
    assert motion.dtw_distance(a, slow) < motion.dtw_distance(a, other)
    assert motion.best_match(a, [other, slow]) == (pytest.approx(motion.dtw_distance(a, slow)), 1)


def test_resample_endpoints():
    seq = np.arange(5, dtype=float)[:, None]
    r = motion.resample(seq, 9)
    assert r[0, 0] == 0 and r[-1, 0] == 4 and r[1, 0] == pytest.approx(0.5)


@pytest.mark.skipif(not config.MOTION_FIXTURE.exists(), reason="run `python -m ishara_ml.templates` first")
def test_parity_fixture_is_reproduced():
    fx = json.loads(config.MOTION_FIXTURE.read_text(encoding="utf-8"))
    feats = []
    for case in fx["cases"]:
        size = np.array([case["width"], case["height"], case["width"]])
        fs = frames([np.asarray(lm) * size for lm in case["landmarks"]], case["is_left"])
        a, b = motion.active_span(motion.movement_view(fs, case["is_left"]))
        assert [a, b] == case["active_span"]
        assert motion.motion_amount(fs[a:b]) == pytest.approx(case["motion_amount"], abs=fx["tolerance"])
        f = motion.sign_features(fs, case["is_left"], fx["path_weight"], fx["z_weight"])
        np.testing.assert_allclose(f, case["features"], atol=fx["tolerance"])
        feats.append(f)
    d = fx["dtw"]
    assert motion.dtw_distance(feats[d["a"]], feats[d["b"]]) == pytest.approx(d["distance"], abs=fx["tolerance"])
