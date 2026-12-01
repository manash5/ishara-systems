"""Build, validate and print the NSL23 all-signers inventory; make confirmation sheets for uncertain names.

    uv run python -m ishara_ml.nsl23_inventory_cli build validate inventory check-images

``build`` writes ``labels/nsl23_all_signers.csv`` and ``labels/nsl23_name_map.csv`` (never touches the raw data).
``check-images`` writes one PNG per uncertain alt name into ``reports/nsl23_name_check/`` (git-ignored): that name's
mid-clip frame for every signer that has it, above S1's frames for the candidate letters.
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageDraw

from . import config
from . import nsl23_inventory as inv
from .nsl23 import resolve_video

ALL_SIGNERS_CSV = config.LABELS_DIR / "nsl23_all_signers.csv"
NAME_MAP_CSV = config.LABELS_DIR / "nsl23_name_map.csv"
CHECK_DIR = config.REPORTS_DIR / "nsl23_name_check"
TILE_H = 300
S1_HAND_CROP = (0.02, 0.2, 0.5, 0.9)  # left half: S1 signs with the right hand, which is on the image left


def cmd_build(root: Path) -> int:
    sources, problems = inv.scan(root)
    inv.write_csv(sources, ALL_SIGNERS_CSV)
    inv.write_name_map(sources, NAME_MAP_CSV)
    print(f"build: {len(sources)} sources -> {ALL_SIGNERS_CSV.name}, name map -> {NAME_MAP_CSV.name}")
    for p in problems:
        print(f"  note: {p}")
    return 0


def cmd_validate(root: Path) -> int:
    sources = inv.read_csv(ALL_SIGNERS_CSV)
    errors, warnings = inv.validate(sources, root)
    per_letter = sum(s.kind == "per_letter" for s in sources)
    print(f"validate: {len(sources)} rows ({per_letter} per_letter, {len(sources) - per_letter} long_video)")
    for w in warnings:
        print(f"  warning: {w}")
    for e in errors:
        print(f"  ERROR: {e}")
    print("OK" if not errors else f"FAILED: {len(errors)} error(s)")
    return 1 if errors else 0


def cmd_inventory(root: Path) -> int:
    sources = inv.read_csv(ALL_SIGNERS_CSV)
    print(inv.format_inventory(inv.inventory(sources)))
    print("\nLong videos (should contain every letter once):")
    for s in sources:
        if s.kind == "long_video":
            dur = f"{s.duration_s / 60:.1f} min" if s.duration_s else "?"
            print(f"  {s.signer:<4} expects {s.expected_letters or '?':>2} {s.group:<9} {dur:>9}  {s.path}")
    return 0


def mid_frame(path: Path, duration: float | None, crop: tuple[float, float, float, float] | None = None) -> Image.Image:
    """One frame from the middle of the clip, scaled to TILE_H. Held in memory only."""
    from .teaching.ffmpeg import ffmpeg_exe

    if duration is None:
        duration, _ = inv.probe_video(path)
    cmd = [ffmpeg_exe(), "-hide_banner", "-nostdin", "-loglevel", "error", "-ss", f"{(duration or 2) / 2:.2f}"]
    cmd += [
        "-i",
        str(path),
        "-frames:v",
        "1",
        "-vf",
        f"scale=-2:{TILE_H * 3 if crop else TILE_H}",
        "-f",
        "image2pipe",
        "-vcodec",
        "png",
        "-",
    ]
    out = subprocess.run(cmd, capture_output=True, check=True).stdout
    img = Image.open(BytesIO(out)).convert("RGB")
    if crop:  # fractions (left, top, right, bottom): S1 films the whole upper body, the hand is a small part
        w, h = img.size
        img = img.crop((int(crop[0] * w), int(crop[1] * h), int(crop[2] * w), int(crop[3] * h)))
        img = img.resize((round(img.width * TILE_H / img.height), TILE_H))
    return img


def cmd_check_images(root: Path) -> int:
    sources = inv.read_csv(ALL_SIGNERS_CSV)
    by_label = {(s.signer, s.source_label): s for s in sources if s.kind == "per_letter" and s.version == "bright"}
    CHECK_DIR.mkdir(parents=True, exist_ok=True)
    cache: dict[str, Image.Image] = {}

    def frame(src_path: str) -> Image.Image:
        if src_path not in cache:
            crop = S1_HAND_CROP if src_path.split("/")[-1].upper().startswith("S1_") else None
            cache[src_path] = mid_frame(root / src_path, None, crop)
        return cache[src_path]

    written = 0
    for name, s1_labels in inv.CHECK_NAMES.items():
        names = [name] + [a for a, b in inv.NAME_ALIASES.items() if b == name]
        top = [
            (f"{s.signer} · {s.source_label}", s.path)
            for s in sources
            if s.kind == "per_letter" and s.signer in inv.ALT_SCHEME_SIGNERS and s.source_label in names
        ]
        bottom = []
        for label in s1_labels:
            s = by_label.get(("S1", label))
            if s is not None:
                resolve_video(root, "S1", s.path.split("/", 1)[1])  # exactly one file
                bottom.append((f"S1 · {label}", s.path))
        if not top or not bottom:
            continue
        rows = [top, bottom]
        tiles = [[(cap, frame(p)) for cap, p in row] for row in rows]
        width = max(sum(t.width for _, t in row) for row in tiles)
        sheet = Image.new("RGB", (width, 2 * (TILE_H + 24)), "white")
        draw = ImageDraw.Draw(sheet)
        for r, row in enumerate(tiles):
            x, y = 0, r * (TILE_H + 24)
            for cap, img in row:
                draw.text((x + 4, y + 4), cap, fill="black")
                sheet.paste(img, (x, y + 20))
                x += img.width
        out = CHECK_DIR / f"{name}.png"
        sheet.save(out)
        written += 1
        print(f"  {out.relative_to(config.ML_ROOT.parent).as_posix()}  top: {name} per signer | bottom: S1 {s1_labels}")
    print(f"check-images: {written} sheets")
    return 0


COMMANDS = {"build": cmd_build, "validate": cmd_validate, "inventory": cmd_inventory, "check-images": cmd_check_images}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("commands", nargs="+", choices=list(COMMANDS))
    parser.add_argument("--root", type=Path, default=config.NSL23_DIR)
    args = parser.parse_args(argv)
    status = 0
    for command in args.commands:
        status |= COMMANDS[command](args.root)
    return status


if __name__ == "__main__":
    sys.exit(main())
