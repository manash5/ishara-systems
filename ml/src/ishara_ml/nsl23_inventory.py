"""Inventory of every NSL23 source file and its mapping to our 49 letter slugs.

Two label schemes exist in NSL23:

* **S1 scheme** (S1, S2, S3 per-letter): names from ``labels/nsl23_map.csv`` (``TA`` = ट, ``TAA`` = त, ``RE`` = ऋ).
* **Alt scheme** (S7, S8, S10, S11, S12): a different spelling (``T``, ``D``, ``N``, ``DHHA``, ``FA``, ``KSH`` ...).
  Every alt name carries a confidence; anything below ``high`` must be confirmed by eye (``check-images``).

Folders with a handful of files hold long videos (every letter in one clip) and are listed with the number of
letters they should contain. Nothing here reads video frames except the optional confirmation sheets.
"""

from __future__ import annotations

import csv
import json
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

from . import config
from .nsl23 import is_signer_dir

VIDEO_SUFFIXES = {".mov", ".mp4", ".m4v", ".avi"}
IGNORED_FILES = {"desktop.ini"}
PER_LETTER_MIN_FILES = 10  # a folder with at least this many videos holds one clip per letter
EXPECTED_CONSONANTS = 36
EXPECTED_VOWELS = 13
S1_SCHEME_SIGNERS = ("S1", "S2", "S3")
ALT_SCHEME_SIGNERS = ("S7", "S8", "S10", "S11", "S12")

# Alt-scheme name -> (slug, confidence, note). Names identical to S1's and obvious are 'high'.
_SAME = "same spelling as S1"
ALT_NAMES: dict[str, tuple[str, str, str]] = {
    **{n: (n.lower(), "high", _SAME) for n in "BA BHA CHA CHHA GA GHA HA JA JHA KA KHA LA MA PA RA YA".split()},
    "WA": ("va", "high", "S1 calls व 'WA'"),
    "GYA": ("gya", "high", _SAME),
    "TRA": ("tra", "high", _SAME),
    "KSH": ("ksha", "medium", "truncated KSHA"),
    "NGA": ("nga", "medium", "S1 spelling for ङ"),
    "ANGA": ("nga", "medium", "S12 only; NGA is absent there"),
    "NYA": ("nya", "medium", "S1 calls ञ 'YAN'; could be ण"),
    "TA": ("tta", "medium", "S1 spelling for ट (retroflex)"),
    "THA": ("ttha", "medium", "S1 spelling for ठ (retroflex)"),
    "DA": ("dda", "medium", "S1 spelling for ड (retroflex)"),
    "DHA": ("ddha", "medium", "S1 spelling for ढ (retroflex)"),
    "NA": ("nna", "medium", "S1 spelling for ण (retroflex)"),
    "T": ("ta", "low", "single letter: dental त or retroflex ट?"),
    "D": ("da", "low", "single letter: dental द or retroflex ड?"),
    "N": ("na", "low", "single letter: dental न or retroflex ण?"),
    "DHHA": ("dha", "medium", "HH = aspirated dental ध"),
    "THH": ("tha", "medium", "HH = aspirated dental थ"),
    "THHA": ("tha", "medium", "S10 spelling of THH"),
    "FA": ("pha", "medium", "F is the usual Latin for फ"),
    "SHA": ("sha", "medium", "श (S1 'T_SHA')"),
    "SHHA": ("ssa", "low", "ष (S1 'M_SHA') or श?"),
    "SA": ("sa", "medium", "स (S1 'D_SHA')"),
}

# Names that need a confirmation sheet: alt name -> S1 labels to compare against (best candidate first).
CHECK_NAMES: dict[str, list[str]] = {
    "D": ["DAA", "DA"],
    "T": ["TAA", "TA"],
    "N": ["NAA", "NA"],
    "DA": ["DA", "DAA"],
    "TA": ["TA", "TAA"],
    "NA": ["NA", "NAA"],
    "DHA": ["DHA", "DHAA"],
    "DHHA": ["DHAA", "DHA"],
    "THA": ["THA", "THAA"],
    "THH": ["THAA", "THA"],
    "FA": ["PHA", "PA"],
    "NGA": ["NGA", "YAN"],
    "ANGA": ["NGA", "YAN"],
    "KSH": ["KSHA", "TRA"],
    "NYA": ["YAN", "NA", "NGA"],
    "SHA": ["T_SHA", "M_SHA", "D_SHA"],
    "SHHA": ["M_SHA", "T_SHA"],
    "SA": ["D_SHA", "T_SHA"],
}
NAME_ALIASES = {"THHA": "THH"}  # S10 spelling, shown on the same sheet as THH

# S1-scheme names that differ from nsl23_map.csv's label column.
S1_EXTRA_NAMES = {"RE": "ri", "D_SA": "sa", "K_SHA": "ksha"}  # K_SHA: S2 Bright_cropped only


@dataclass(frozen=True)
class Source:
    signer: str
    path: str  # relative to the NSL23 root, POSIX separators
    kind: str  # per_letter | long_video
    slug: str = ""
    group: str = ""  # consonant | vowel
    version: str = ""
    expected_letters: int | None = None
    duration_s: float | None = None
    name_confidence: str = ""
    source_label: str = ""


CSV_COLUMNS = [
    "signer",
    "path",
    "kind",
    "slug",
    "group",
    "version",
    "expected_letters",
    "duration_s",
    "name_confidence",
    "source_label",
]


def load_letters() -> tuple[dict[str, str], dict[str, str]]:
    """(S1 label -> slug, slug -> 'consonant'|'vowel') from the label map and signs.json."""
    with (config.LABELS_DIR / "nsl23_map.csv").open(encoding="utf-8", newline="") as fh:
        rows = list(csv.DictReader(fh))
    signs = json.loads(config.SIGNS_JSON.read_text(encoding="utf-8"))["signs"]
    category = {s["slug"]: s["category"] for s in signs}
    labels = {r["nsl23_label"].upper(): r["slug"] for r in rows}
    labels.update(S1_EXTRA_NAMES)
    groups = {r["slug"]: category.get(r["slug"], "consonant") for r in rows}
    return labels, groups


def signer_of(name: str) -> str | None:
    m = re.match(r"(S\d+)(?:_|$)", name, re.IGNORECASE)
    return m.group(1).upper() if m else None


def label_token(file: Path, signer: str) -> str:
    """The letter label of ``S7_KSH.MOV`` -> ``KSH``. Any ``S<n>_`` prefix is dropped (S2 has a stray ``S1_YA``)."""
    return re.sub(r"^S\d+_", "", file.stem, flags=re.IGNORECASE).upper()


def version_of(folder: str, file: str) -> str:
    low = f"{folder} {file}".lower()
    parts: list[str] = []
    for key, tag in (
        ("bright", "bright"),
        ("dark", "dark"),
        ("real_world", "real_world"),
        ("realworld", "real_world"),
        ("unprepared", "unprepared"),
        ("phone", "phone"),
        ("pnone", "phone"),
        ("camera", "camera"),
        ("cropped", "cropped"),
    ):
        if key in low and tag not in parts:
            parts.append(tag)
    if "prepared" in low.replace("unprepared", "") and "prepared" not in parts:
        parts.append("prepared")
    return "+".join(parts)


def probe_video(path: Path) -> tuple[float | None, str]:
    """(duration in seconds, 'WxH @ fps') read from the ffmpeg header; no frames are decoded."""
    from .teaching.ffmpeg import ffmpeg_exe

    proc = subprocess.run([ffmpeg_exe(), "-hide_banner", "-nostdin", "-i", str(path)], capture_output=True)
    text = proc.stderr.decode(errors="replace")
    m = re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", text)
    duration = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3)) if m else None
    s = re.search(r"Video:.*?, (\d{2,5})x(\d{2,5})[^,]*,.*?([\d.]+) fps", text)
    return duration, (f"{s.group(1)}x{s.group(2)} @ {s.group(3)}" if s else "")


def scan(root: Path, probe=probe_video) -> tuple[list[Source], list[str]]:
    """Every usable video under ``root``. Returns (sources, problems); unknown names are problems, never skipped."""
    s1_labels, groups = load_letters()
    sources: list[Source] = []
    problems: list[str] = []
    folders = sorted({p.parent for p in root.rglob("*") if p.is_file() and p.suffix.lower() in VIDEO_SUFFIXES})
    for folder in folders:
        signer = signer_of(folder.name)
        if signer is None or not is_signer_dir(folder.name, signer):
            problems.append(f"{folder.relative_to(root).as_posix()}: folder name does not start with a signer id")
            continue
        files = sorted(f for f in folder.iterdir() if f.is_file() and f.suffix.lower() in VIDEO_SUFFIXES)
        rel = lambda f: f.relative_to(root).as_posix()  # noqa: E731
        if len(files) < PER_LETTER_MIN_FILES:
            for f in files:
                low = rel(f).lower()
                expected = EXPECTED_CONSONANTS if "consonant" in low else EXPECTED_VOWELS if "vowel" in low else None
                duration, _ = probe(f)
                sources.append(
                    Source(
                        signer,
                        rel(f),
                        "long_video",
                        group="consonant" if expected == EXPECTED_CONSONANTS else "vowel",
                        version=version_of(folder.name, f.name),
                        expected_letters=expected,
                        duration_s=round(duration, 1) if duration else None,
                    )
                )
            continue
        alt = signer in ALT_SCHEME_SIGNERS
        tokens = {f: label_token(f, signer) for f in files}
        names = {t for t in tokens.values()}
        for f, token in tokens.items():
            if alt:
                hit = ALT_NAMES.get(token)
                slug, conf = (hit[0], hit[1]) if hit else ("", "")
            else:
                slug, conf = s1_labels.get(token, ""), "high"
            prefix = signer_of(f.name)
            if prefix != signer:
                problems.append(f"{rel(f)}: file name says {prefix} but the folder is {signer} - mapped to {signer}")
                conf = "medium"
            if token == "D_SA" and "D_SHA" in names:  # stray duplicate of D_SHA
                problems.append(f"{rel(f)}: stray D_SA next to D_SHA - ignored")
                continue
            if not slug:
                problems.append(f"{rel(f)}: unknown label {token!r} - not mapped")
                continue
            sources.append(
                Source(
                    signer,
                    rel(f),
                    "per_letter",
                    slug=slug,
                    group=groups[slug],
                    version=version_of(folder.name, f.name),
                    name_confidence=conf,
                    source_label=token,
                )
            )
    return sources, problems


def write_csv(sources: list[Source], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.writer(fh, lineterminator="\n")
        writer.writerow(CSV_COLUMNS)
        for s in sources:
            writer.writerow(
                [
                    s.signer,
                    s.path,
                    s.kind,
                    s.slug,
                    s.group,
                    s.version,
                    "" if s.expected_letters is None else s.expected_letters,
                    "" if s.duration_s is None else s.duration_s,
                    s.name_confidence,
                    s.source_label,
                ]
            )


def read_csv(path: Path) -> list[Source]:
    with path.open(encoding="utf-8", newline="") as fh:
        return [
            Source(
                r["signer"],
                r["path"],
                r["kind"],
                r["slug"],
                r["group"],
                r["version"],
                int(r["expected_letters"]) if r["expected_letters"] else None,
                float(r["duration_s"]) if r["duration_s"] else None,
                r["name_confidence"],
                r["source_label"],
            )
            for r in csv.DictReader(fh)
        ]


def write_name_map(sources: list[Source], path: Path) -> None:
    """Alt-scheme name -> slug table (with confidence and which signers use it) for review and edits."""
    used: dict[str, set[str]] = {}
    for s in sources:
        if s.kind == "per_letter" and s.signer in ALT_SCHEME_SIGNERS:
            used.setdefault(s.source_label, set()).add(s.signer)
    with path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.writer(fh, lineterminator="\n")
        writer.writerow(["name", "slug", "confidence", "signers", "note"])
        for name, (slug, conf, note) in ALT_NAMES.items():
            signers = sorted(used.get(name, ()), key=lambda x: int(x[1:]))
            if signers:
                writer.writerow([name, slug, conf, " ".join(signers), note])


def validate(sources: list[Source], root: Path) -> tuple[list[str], list[str]]:
    """(errors, warnings). Errors: unresolvable/ambiguous file, slug not in the 49, duplicate (signer, path)."""
    from .nsl23 import AmbiguousVideoError, VideoNotFoundError, resolve_video

    s1_labels, groups = load_letters()
    valid = set(groups)
    errors: list[str] = []
    warnings: list[str] = []
    seen: set[tuple[str, str]] = set()
    per_folder: dict[tuple[str, str], list[str]] = {}
    for s in sources:
        key = (s.signer, s.path)
        if key in seen:
            errors.append(f"duplicate (signer, path): {key}")
        seen.add(key)
        if s.kind not in ("per_letter", "long_video"):
            errors.append(f"{s.path}: unknown kind {s.kind!r}")
            continue
        if s.kind == "long_video":
            if not (root / s.path).is_file():
                errors.append(f"{s.path}: long video not found")
            continue
        if s.slug not in valid:
            errors.append(f"{s.path}: slug {s.slug!r} is not one of our 49")
        folder, name = s.path.rsplit("/", 1)
        try:
            resolve_video(root, s.signer, f"{folder.rsplit('/', 1)[-1]}/{name}")
        except (VideoNotFoundError, AmbiguousVideoError) as exc:
            errors.append(f"{s.path}: {exc}")
        per_folder.setdefault((s.signer, folder), []).append(s.slug)
    for (signer, folder), slugs in sorted(per_folder.items()):
        group = groups.get(slugs[0], "consonant")
        want = {k for k, v in groups.items() if v == group}
        label = folder.rsplit("/", 1)[-1]
        missing = sorted(want - set(slugs))
        dupes = sorted({x for x in slugs if slugs.count(x) > 1})
        if missing:
            warnings.append(f"{signer} {label}: missing {missing}")
        if dupes:
            warnings.append(f"{signer} {label}: slug used more than once {dupes}")
    return errors, warnings


def inventory(sources: list[Source]) -> list[dict[str, object]]:
    """One row per signer: clip counts and which letters are covered by per-letter clips / long videos."""
    rows: list[dict[str, object]] = []
    for signer in sorted({s.signer for s in sources}, key=lambda x: int(x[1:])):
        mine = [s for s in sources if s.signer == signer]
        clips = [s for s in mine if s.kind == "per_letter"]
        longs = [s for s in mine if s.kind == "long_video"]
        rows.append(
            {
                "signer": signer,
                "clips": len(clips),
                "long": len(longs),
                "long_hours": round(sum(s.duration_s or 0 for s in longs) / 3600, 2),
                "cons_clip": len({s.slug for s in clips if s.group == "consonant"}),
                "vow_clip": len({s.slug for s in clips if s.group == "vowel"}),
                "cons_long": max((s.expected_letters or 0 for s in longs if s.group == "consonant"), default=0),
                "vow_long": max((s.expected_letters or 0 for s in longs if s.group == "vowel"), default=0),
            }
        )
    return rows


def format_inventory(rows: list[dict[str, object]]) -> str:
    head = ["signer", "clips", "long", "long_h", "cons/36 clips", "cons/36 long", "vow/13 clips", "vow/13 long"]
    lines = [head]
    for r in rows:
        lines.append(
            [
                str(r["signer"]),
                str(r["clips"]),
                str(r["long"]),
                str(r["long_hours"]),
                str(r["cons_clip"]),
                str(r["cons_long"]),
                str(r["vow_clip"]),
                str(r["vow_long"]),
            ]
        )
    widths = [max(len(row[i]) for row in lines) for i in range(len(head))]
    return "\n".join("  ".join(c.rjust(w) for c, w in zip(row, widths, strict=True)) for row in lines)
