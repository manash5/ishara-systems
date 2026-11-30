"""Check our own greeting recordings before they go into the animation pipeline.

Run from ``ml/`` after copying the videos into ``ml/data/raw/self_recorded/``:
    uv run python -m ishara_ml.check_recordings            # names, takes, format and hands
    uv run python -m ishara_ml.check_recordings --no-probe # names and takes only (no ffmpeg / MediaPipe)

Lists, per sign in ``labels/self_recorded_map.csv``: which takes are there, which are missing, and what's wrong
with each file (portrait, < 720p, < 25 fps, too short/long, hands out of frame). Files that match no sign are listed
too (usually a naming mistake: ``<slug>_take<n>.mp4``). Exit code 1 if anything is missing or wrong.
"""

from __future__ import annotations

import argparse
import os
import sys

from ishara_ml import config
from ishara_ml.recordings import (
    hands_problems,
    load_recording_map,
    match_recordings,
    metadata_problems,
    probe_recording,
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--no-probe", action="store_true", help="only check names and takes")
    args = parser.parse_args(argv)
    os.environ.setdefault("GLOG_minloglevel", "2")

    signs = load_recording_map()
    statuses, stray = match_recordings(signs)
    print(f"Recordings folder: {config.SELF_RECORDED_DIR}")
    if not config.SELF_RECORDED_DIR.is_dir():
        print("  (folder doesn't exist yet: create it and copy the videos in)")

    bad = 0
    for st in statuses:
        line = f"{st.sign.slug:<13} {st.sign.english:<13} takes {len(st.takes)}/{st.sign.takes}"
        if st.missing:
            line += f"  MISSING take {', '.join(map(str, st.missing))}"
            bad += 1
        print(line)
        for take, path in sorted(st.takes.items()):
            if args.no_probe:
                continue
            try:
                meta, hands = probe_recording(path)
                problems = metadata_problems(meta) + hands_problems(hands)
                summary = (
                    f"{meta.width}×{meta.height} {meta.fps:.0f} fps {meta.seconds:.1f} s, "
                    f"up to {max(hands, default=0)} hands"
                )
            except Exception as exc:  # unreadable file
                problems, summary = [f"can't read: {exc}"], "?"
            mark = "ok" if not problems else "FIX"
            print(f"    take {take}: {path.name}  {summary}  {mark}")
            for p in problems:
                print(f"      - {p}")
            bad += bool(problems)

    if stray:
        print("\nFiles that match no sign (name them <slug>_take<n>.mp4):")
        for path in stray:
            print(f"  {path.name}")
        bad += len(stray)

    print("\nAll recordings are ready." if not bad else f"\n{bad} thing(s) to fix.")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
