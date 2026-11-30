from pathlib import Path

import pytest

from ishara_ml import config
from ishara_ml.recordings import (
    RecordingSign,
    VideoMeta,
    hands_problems,
    load_recording_map,
    match_recordings,
    metadata_problems,
    parse_take,
)


def test_the_committed_map_is_valid():
    signs = load_recording_map(config.SELF_RECORDED_MAP)
    slugs = [s.slug for s in signs]
    assert "namaste" in slugs and "thank_you" in slugs
    assert len(slugs) == len(set(slugs))
    assert all(s.takes >= 1 for s in signs)
    assert {s.category for s in signs} <= {"greeting", "etiquette"}


def test_map_rejects_bad_slugs_and_duplicates(tmp_path: Path):
    bad = tmp_path / "m.csv"
    bad.write_text("slug,english,nepali,category,takes\nThank You,x,y,etiquette,2\n", encoding="utf-8")
    with pytest.raises(ValueError, match="bad slug"):
        load_recording_map(bad)
    dup = tmp_path / "d.csv"
    dup.write_text(
        "slug,english,nepali,category,takes\nyes,Yes,हो,etiquette,2\nyes,Yes,हो,etiquette,2\n", encoding="utf-8"
    )
    with pytest.raises(ValueError, match="duplicate"):
        load_recording_map(dup)


@pytest.mark.parametrize(
    ("name", "expected"),
    [
        ("namaste_take1.mp4", ("namaste", 1)),
        ("thank_you_take2.MOV", ("thank_you", 2)),
        ("good_morning_take12.m4v", ("good_morning", 12)),
        ("Namaste_take1.mp4", None),  # slugs are lower-case
        ("namaste_take0.mp4", None),
        ("namaste.mp4", None),
        ("namaste_take1.jpg", None),
        ("namaste take1.mp4", None),
    ],
)
def test_parse_take(name: str, expected):
    assert parse_take(Path(name)) == expected


def test_match_recordings_finds_takes_missing_and_stray(tmp_path: Path):
    signs = [
        RecordingSign("namaste", "Namaste", "नमस्ते", "greeting", 2),
        RecordingSign("yes", "Yes", "हो", "etiquette", 2),
    ]
    for name in ["namaste_take1.mp4", "namaste_take2.mov", "yes_take2.mp4", "hello_take1.mp4", "IMG_0042.MOV"]:
        (tmp_path / name).write_bytes(b"")

    statuses, stray = match_recordings(signs, tmp_path)

    by_slug = {s.sign.slug: s for s in statuses}
    assert sorted(by_slug["namaste"].takes) == [1, 2]
    assert by_slug["namaste"].missing == []
    assert by_slug["yes"].missing == [1]
    assert sorted(p.name for p in stray) == ["IMG_0042.MOV", "hello_take1.mp4"]


def test_match_recordings_without_a_folder(tmp_path: Path):
    statuses, stray = match_recordings([RecordingSign("yes", "Yes", "हो", "etiquette", 1)], tmp_path / "nope")
    assert statuses[0].missing == [1]
    assert stray == []


def test_metadata_rules():
    good = VideoMeta(width=1920, height=1080, fps=60, seconds=3.2)
    assert metadata_problems(good) == []
    problems = metadata_problems(VideoMeta(width=480, height=854, fps=15, seconds=12))
    assert any("landscape" in p for p in problems)
    assert any("720p" in p for p in problems)
    assert any("fps" in p for p in problems)
    assert any("too long" in p for p in problems)
    assert any("too short" in p for p in metadata_problems(VideoMeta(1280, 720, 30, 0.8)))


def test_hands_rules():
    assert hands_problems([2, 2, 1, 2]) == []
    assert "no hands" in hands_problems([0, 0, 0])[0]
    assert "no hands" in hands_problems([])[0]
    assert "only" in hands_problems([0, 0, 0, 1])[0]
