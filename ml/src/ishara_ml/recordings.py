"""Our own greeting/etiquette recordings (docs/tasks/greetings-recording.md).

NSL23 has only the 49 letters and no open word-level NSL dataset exists, so these signs are recorded by us, using
the NDFN dictionary only as a reference (never its footage). Files live in ``ml/data/raw/self_recorded/`` (git-ignored)
as ``<slug>_take<n>.mp4``; ``ml/labels/self_recorded_map.csv`` lists the signs and how many takes each needs.

Pure helpers here (map, file matching, metadata rules) are unit-tested; probing a real file needs ffmpeg and the
MediaPipe model and lives in ``probe_recording``.
"""

from __future__ import annotations

import csv
import re
from dataclasses import dataclass, field
from pathlib import Path

from ishara_ml import config

VIDEO_SUFFIXES = (".mp4", ".mov", ".m4v")
TAKE_PATTERN = re.compile(r"^(?P<slug>[a-z0-9_]+)_take(?P<take>[1-9][0-9]*)$")

# What a usable recording looks like (the guide's filming rules).
MIN_HEIGHT = 720  # px (1080p recommended)
MIN_FPS = 25.0  # 60 recommended
MIN_SECONDS = 1.5  # rest → sign → rest
MAX_SECONDS = 8.0


@dataclass(frozen=True)
class RecordingSign:
    slug: str
    english: str
    nepali: str
    category: str
    takes: int


@dataclass(frozen=True)
class VideoMeta:
    width: int
    height: int
    fps: float
    seconds: float


@dataclass
class SignStatus:
    sign: RecordingSign
    takes: dict[int, Path] = field(default_factory=dict)

    @property
    def missing(self) -> list[int]:
        return [n for n in range(1, self.sign.takes + 1) if n not in self.takes]


def load_recording_map(path: Path = config.SELF_RECORDED_MAP) -> list[RecordingSign]:
    """The signs to record, in teaching order. Rejects bad slugs, duplicates and take counts < 1."""
    signs: list[RecordingSign] = []
    seen: set[str] = set()
    with path.open(encoding="utf-8", newline="") as fh:
        for i, row in enumerate(csv.DictReader(fh), start=2):
            slug = row["slug"].strip()
            if not re.fullmatch(r"[a-z0-9_]+", slug):
                raise ValueError(f"{path.name}:{i}: bad slug {slug!r}")
            if slug in seen:
                raise ValueError(f"{path.name}:{i}: duplicate slug {slug!r}")
            takes = int(row.get("takes") or 1)
            if takes < 1:
                raise ValueError(f"{path.name}:{i}: takes must be ≥ 1")
            seen.add(slug)
            signs.append(
                RecordingSign(slug, row["english"].strip(), row["nepali"].strip(), row["category"].strip(), takes)
            )
    return signs


def parse_take(path: Path) -> tuple[str, int] | None:
    """(slug, take) for a correctly named recording (``namaste_take2.mp4``), else None."""
    if path.suffix.casefold() not in VIDEO_SUFFIXES:
        return None
    m = TAKE_PATTERN.match(path.stem)
    return (m["slug"], int(m["take"])) if m else None


def match_recordings(
    signs: list[RecordingSign], folder: Path = config.SELF_RECORDED_DIR
) -> tuple[list[SignStatus], list[Path]]:
    """Each sign's takes found in [folder], and the files that don't match any sign (wrong names)."""
    status = {s.slug: SignStatus(s) for s in signs}
    stray: list[Path] = []
    if folder.is_dir():
        for path in sorted(p for p in folder.iterdir() if p.is_file()):
            parsed = parse_take(path)
            if parsed is None or parsed[0] not in status:
                stray.append(path)
                continue
            slug, take = parsed
            status[slug].takes[take] = path
    return list(status.values()), stray


def metadata_problems(meta: VideoMeta) -> list[str]:
    """What's wrong with a recording's format, per the filming rules (empty = fine)."""
    problems: list[str] = []
    if meta.width < meta.height:
        problems.append(f"portrait {meta.width}×{meta.height}: film in landscape")
    if min(meta.width, meta.height) < MIN_HEIGHT:
        problems.append(f"{meta.width}×{meta.height} is below 720p (1080p recommended)")
    if meta.fps < MIN_FPS:
        problems.append(f"{meta.fps:.0f} fps is too low (60 recommended, at least 25)")
    if meta.seconds < MIN_SECONDS:
        problems.append(f"{meta.seconds:.1f} s is too short: rest, sign once, rest (2–3 s)")
    if meta.seconds > MAX_SECONDS:
        problems.append(f"{meta.seconds:.1f} s is too long: one sign per file")
    return problems


def hands_problems(hands_per_frame: list[int]) -> list[str]:
    """What's wrong with hand visibility, given hands found in sampled frames (empty = fine)."""
    if not hands_per_frame or max(hands_per_frame) == 0:
        return ["no hands found: keep both hands in frame, light from the front"]
    seen = sum(1 for n in hands_per_frame if n > 0) / len(hands_per_frame)
    if seen < 0.5:
        return [f"hands visible in only {seen:.0%} of the sampled frames: keep them in frame"]
    return []


def probe_recording(path: Path, sample_fps: float = 3.0, model: Path = config.HAND_LANDMARKER_MODEL):
    """(VideoMeta, hands per sampled frame) for a real file. Needs ffmpeg and the MediaPipe hand model."""
    import imageio_ffmpeg
    import mediapipe as mp
    from mediapipe.tasks.python import vision

    from ishara_ml.teaching.ffmpeg import read_frames
    from ishara_ml.teaching.landmarker import _options

    reader = imageio_ffmpeg.read_frames(str(path))
    info = next(reader)
    reader.close()
    width, height = info["size"]
    meta = VideoMeta(
        width=int(width),
        height=int(height),
        fps=float(info.get("fps") or 0.0),
        seconds=float(info.get("duration") or 0.0),
    )

    counts: list[int] = []
    with vision.HandLandmarker.create_from_options(_options(model, "image")) as landmarker:
        for frame in read_frames(path, fps=sample_fps):
            import numpy as np

            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(frame))
            counts.append(len(landmarker.detect(image).hand_landmarks))
    return meta, counts
