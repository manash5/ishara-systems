"""Tests for hold labelling and long-video splitting on synthetic landmark tracks (no MediaPipe, no video)."""

from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from ishara_ml import extract_landmarks as cli
from ishara_ml import landmarks as lm
from ishara_ml import nsl23_inventory as inv

FPS = 15.0


def hand(shape: int = 0) -> np.ndarray:
    """A fixed 21-point hand (metres); ``shape`` bends it into a different hand shape."""
    rng = np.random.default_rng(shape)
    base = np.zeros((21, 3))
    base[1:, 1] = -np.linspace(0.02, 0.09, 20)  # fingers up
    base[1:, 0] = np.repeat(np.linspace(-0.03, 0.03, 5), 4)
    return base + rng.normal(0, 0.01, (21, 3)) * (shape > 0)


def track(segments: list[tuple[str, int, int]]) -> tuple[np.ndarray, np.ndarray]:
    """Image (px) + world (m) arrays from (kind, frames, shape) segments: kind is hold | move | none."""
    image, world = [], []
    x = 500.0
    for kind, n, shape in segments:
        for _ in range(n):
            w = hand(shape)
            if kind == "none":
                image.append(np.full((21, 3), np.nan))
                world.append(np.full((21, 3), np.nan))
                continue
            if kind == "move":
                x += 40.0  # px per frame: several hand sizes per second
            image.append(w * 2000 + [x, 500.0, 0.0])
            world.append(w)
    return np.array(image), np.array(world)


def test_label_clip_hold_transition_none() -> None:
    image, world = track([("none", 3, 0), ("move", 6, 0), ("hold", 12, 0), ("move", 6, 0), ("none", 2, 0)])
    phase, quality = lm.label_clip(lm.speed_profile(image, world, FPS), FPS)
    assert quality == "held"
    assert list(phase[:3]) == ["none"] * 3 and list(phase[-2:]) == ["none"] * 2
    holds = np.where(phase == "hold")[0]
    assert len(holds) >= 8 and 9 <= holds.mean() <= 15  # inside the still segment
    assert "transition" in set(phase)


def test_label_clip_fallback_when_always_moving() -> None:
    image, world = track([("move", 25, 0)])
    phase, quality = lm.label_clip(lm.speed_profile(image, world, FPS), FPS)
    assert quality == "fallback"
    assert (phase == "hold").sum() == round(lm.MIN_HOLD_S * FPS)


def test_label_clip_without_any_hand() -> None:
    image, world = track([("none", 10, 0)])
    phase, quality = lm.label_clip(lm.speed_profile(image, world, FPS), FPS)
    assert quality == "none" and set(phase) == {"none"}


def test_still_runs_merges_short_gaps_and_drops_short_runs() -> None:
    speed = np.array([0.1] * 6 + [5.0] + [0.1] * 6 + [5.0] * 5 + [0.1] * 2 + [np.inf] * 3 + [0.1] * 6)
    assert lm.still_runs(speed, 1.0, min_len=5, merge_gap=1) == [(0, 13), (23, 29)]


def test_find_holds_exact_count_or_skip() -> None:
    def speed(k: int) -> np.ndarray:
        return np.concatenate([np.r_[[0.2] * 8, [4.0] * 6] for _ in range(k)])

    ok = lm.find_holds(speed(13), FPS, 13)
    assert ok.status == "ok" and len(ok.holds) == 13 and ok.params == {"still": 1.0, "min_hold_s": 0.3}
    bad = lm.find_holds(speed(12), FPS, 13)
    assert bad.status == "skipped" and bad.holds == [] and len(bad.counts) == len(lm.LADDER)


def test_alphabet_order_matches_signs_json() -> None:
    vowels, consonants = lm.alphabet("vowel"), lm.alphabet("consonant")
    assert len(vowels) == 13 and len(consonants) == 36
    assert vowels[0] == "a" and vowels[-1] == "ah" and consonants[0] == "ka" and consonants[-1] == "gya"


def _frames(image: np.ndarray, world: np.ndarray, kind: str, slug: str = "") -> pd.DataFrame:
    meta = {"signer": "S5", "path": "P/S5_NSL_Vowel_Prepared/S5_all.mov", "kind": kind, "slug": slug}
    n = len(image)
    return lm.frame_table(meta, (1920, 1080), FPS, image, world, np.ones(n), ["Right"] * n)


def test_segment_long_assigns_slugs_in_order() -> None:
    segments = []
    for k in range(13):
        segments += [("hold", 8, k + 1), ("move", 6, k + 1)]
    image, world = track(segments)
    df = _frames(image, world, "long_video")
    info = lm.segment_long(df, 13, "vowel", FPS)
    assert info["status"] == "done"
    held = df[df["phase"] == "hold"].groupby("segment")["slug"].first()
    assert list(held) == lm.alphabet("vowel")
    assert (df.loc[df["phase"] != "hold", "slug"] == "").all()


def test_segment_long_skips_instead_of_guessing() -> None:
    image, world = track([("hold", 8, 1), ("move", 6, 1)] * 5)
    df = _frames(image, world, "long_video")
    info = lm.segment_long(df, 13, "vowel", FPS)
    assert info["status"] == "skipped"
    assert set(df["slug"]) == {""} and "hold" not in set(df["phase"])


def test_parquet_round_trip_and_resume(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(lm, "LANDMARKS_DIR", tmp_path)
    image, world = track([("move", 4, 0), ("hold", 10, 0)])
    df = _frames(image, world, "per_letter", "a")
    lm.label_per_letter(df, FPS)
    s = inv.Source("S5", "P/S5_NSL_Vowel_Prepared/S5_A.mov", "per_letter", "a", "vowel")
    assert not cli.is_done(s)
    cli.write_outputs(s, df, {"status": "done"})
    assert cli.is_done(s)
    back = pd.read_parquet(lm.parquet_path(s.signer, s.path))
    assert list(back.columns) == lm.FRAME_COLUMNS
    img, wld = lm.arrays_of(back)
    np.testing.assert_allclose(img, image, rtol=1e-6)
    assert np.isnan(img[0]).sum() == 0 and set(back["phase"]) <= set(lm.PHASES)
    assert lm.parquet_path("S1", "A/S1_X_Bright/S1_KA.MOV") != lm.parquet_path("S1", "A/S1_X_Dark/S1_KA.MOV")
