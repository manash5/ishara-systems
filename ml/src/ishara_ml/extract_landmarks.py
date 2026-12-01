"""Extract NSL23 hand landmarks (hold / transition / none) and split long videos into letters.

    uv run python -m ishara_ml.extract_landmarks extract [--group vowel] [--kind long_video] [--workers 3]
    uv run python -m ishara_ml.extract_landmarks resegment   # long videos again from the Parquet files, no MediaPipe
    uv run python -m ishara_ml.extract_landmarks qa summary

Output (git-ignored): ``data/processed/landmarks/<signer>/<folder>__<file>.parquet`` + a ``.json`` sidecar per
source. A source with both files is done and skipped on the next run (``--force`` redoes it). QA sheets and the
summary go to ``reports/``. The raw dataset is only read.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from io import BytesIO
from pathlib import Path

import numpy as np
import pandas as pd

from ishara_ml import config
from ishara_ml import landmarks as lm
from ishara_ml import nsl23_inventory as inv

ALL_SIGNERS_CSV = config.LABELS_DIR / "nsl23_all_signers.csv"
QA_DIR = config.REPORTS_DIR / "landmarks_qa"
SUMMARY_CSV = config.REPORTS_DIR / "landmarks_summary.csv"
QA_TILE = 180
QA_COLS = 9


def is_done(s: inv.Source) -> bool:
    return lm.parquet_path(s.signer, s.path).exists() and lm.sidecar_path(s.signer, s.path).exists()


def write_outputs(s: inv.Source, df: pd.DataFrame, info: dict[str, object]) -> None:
    """Parquet first (atomic rename), then the sidecar: a sidecar means the source is complete."""
    out = lm.parquet_path(s.signer, s.path)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".parquet.tmp")
    df.to_parquet(tmp, index=False)
    tmp.replace(out)
    lm.sidecar_path(s.signer, s.path).write_text(json.dumps(info, indent=1), encoding="utf-8")


def process_source(row: dict[str, object], fps: float) -> dict[str, object]:
    """Worker: one source file -> Parquet + sidecar. Runs in its own process (own MediaPipe landmarkers)."""
    from ishara_ml.teaching import ffmpeg
    from ishara_ml.teaching.landmarker import detect_obs_stream

    s = inv.Source(**row)  # type: ignore[arg-type]
    t0 = time.perf_counter()
    src = config.NSL23_DIR / s.path
    size = ffmpeg.video_size(src)
    image, world, score, hand = [], [], [], []
    nan = np.full((21, 3), np.nan)
    for _frame, ob in detect_obs_stream(ffmpeg.read_frames(src, fps), fps, config.HAND_LANDMARKER_MODEL):
        image.append(nan if ob is None else ob.image)
        world.append(nan if ob is None else ob.world)
        score.append(0.0 if ob is None else ob.score)
        hand.append("" if ob is None else ob.handedness)
    if not image:
        raise RuntimeError(f"{s.path}: no frames decoded")
    meta = {"signer": s.signer, "path": s.path, "kind": s.kind, "slug": s.slug}
    df = lm.frame_table(meta, size, fps, np.array(image), np.array(world), np.array(score), hand)
    if s.kind == "per_letter":
        info = lm.label_per_letter(df, fps)
    else:
        info = lm.segment_long(df, s.expected_letters or 0, s.group, fps)
    counts = df["phase"].value_counts()
    info.update(
        {
            "signer": s.signer,
            "source": s.path,
            "kind": s.kind,
            "slug": s.slug,
            "group": s.group,
            "fps": fps,
            "frames": len(df),
            **{f"{p}_frames": int(counts.get(p, 0)) for p in lm.PHASES},
            "seconds": round(time.perf_counter() - t0, 1),
        }
    )
    write_outputs(s, df, info)
    return info


def select(args: argparse.Namespace) -> list[inv.Source]:
    sources = inv.read_csv(ALL_SIGNERS_CSV)
    if args.signer:
        sources = [s for s in sources if s.signer in args.signer]
    if args.group:
        sources = [s for s in sources if s.group == args.group]
    if args.kind:
        sources = [s for s in sources if s.kind == args.kind]
    # Long videos first (vowels before consonants, longest first) so the slowest jobs start early.
    order = {"vowel": 0, "consonant": 1}
    sources.sort(key=lambda s: (s.kind != "long_video", order.get(s.group, 2), -(s.duration_s or 0)))
    return sources[: args.limit] if args.limit else sources


def cmd_extract(args: argparse.Namespace) -> int:
    todo = [s for s in select(args) if args.force or not is_done(s)]
    print(f"extract: {len(todo)} source(s) to do, {args.workers} worker(s), {args.fps} fps")
    t0 = time.perf_counter()
    failed = 0
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        futures = {pool.submit(process_source, s.__dict__, args.fps): s for s in todo}
        for i, fut in enumerate(as_completed(futures), 1):
            s = futures[fut]
            try:
                info = fut.result()
            except Exception as exc:  # noqa: BLE001 - report and continue; the source stays not-done
                failed += 1
                print(f"  [{i}/{len(todo)}] FAILED {s.path}: {exc}")
                continue
            extra = f" holds={info['hold_frames']}" if s.kind == "per_letter" else f" {info['status']}"
            name = Path(s.path).name
            print(f"  [{i}/{len(todo)}] {s.signer} {name}: {info['frames']} frames{extra} ({info['seconds']} s)")
    print(f"extract: done in {time.perf_counter() - t0:.0f} s, {failed} failed")
    return 1 if failed else 0


def cmd_resegment(args: argparse.Namespace) -> int:
    for s in select(args):
        if s.kind != "long_video" or not is_done(s):
            continue
        df = pd.read_parquet(lm.parquet_path(s.signer, s.path))
        old = json.loads(lm.sidecar_path(s.signer, s.path).read_text(encoding="utf-8"))
        info = lm.segment_long(df, s.expected_letters or 0, s.group, float(old["fps"]))
        counts = df["phase"].value_counts()
        old.update(info)
        old.update({f"{p}_frames": int(counts.get(p, 0)) for p in lm.PHASES})
        for k in ("reason", "warning", "min_neighbour_distance"):
            if k not in info:
                old.pop(k, None)
        write_outputs(s, df, old)
        print(f"  {s.signer} {Path(s.path).name}: {info['status']} {[c['count'] for c in info['counts']]}")
    return 0


# --- QA ----------------------------------------------------------------------------------------------------------


def grab_frame(src: Path, t: float):
    from PIL import Image

    from ishara_ml.teaching.ffmpeg import ffmpeg_exe

    cmd = [ffmpeg_exe(), "-hide_banner", "-nostdin", "-loglevel", "error", "-ss", f"{t:.3f}", "-i", str(src)]
    cmd += ["-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"]
    return Image.open(BytesIO(subprocess.run(cmd, capture_output=True, check=True).stdout)).convert("RGB")


def hand_tile(img, pts: np.ndarray):
    """Square crop around the hand (landmark box x 1.8), resized to QA_TILE."""
    lo, hi = pts[:, :2].min(axis=0), pts[:, :2].max(axis=0)
    side = max(float((hi - lo).max()) * 1.8, 80.0)
    cx, cy = (lo + hi) / 2
    box = (int(cx - side / 2), int(cy - side / 2), int(cx + side / 2), int(cy + side / 2))
    return img.crop(box).resize((QA_TILE, QA_TILE))


def qa_segmented(s: inv.Source, df: pd.DataFrame, out: Path) -> None:
    from PIL import Image, ImageDraw

    holds = df[df["segment"] >= 0].groupby("segment")
    tiles = []
    for seg, g in holds:
        mid = g.iloc[len(g) // 2]
        pts = np.asarray(mid["image"], dtype=np.float64).reshape(21, 3)
        frame = grab_frame(config.NSL23_DIR / s.path, float(mid["time_s"]))
        tiles.append((f"#{seg + 1} {mid['slug']}  {len(g)}f", hand_tile(frame, pts)))
    rows = (len(tiles) + QA_COLS - 1) // QA_COLS
    sheet = Image.new("RGB", (QA_COLS * QA_TILE, rows * (QA_TILE + 18) + 22), "white")
    draw = ImageDraw.Draw(sheet)
    draw.text((4, 4), f"{s.signer}  {s.path}  ({len(tiles)} holds, signs.json order)", fill="black")
    for k, (cap, tile) in enumerate(tiles):
        x, y = (k % QA_COLS) * QA_TILE, 22 + (k // QA_COLS) * (QA_TILE + 18)
        draw.text((x + 3, y + 2), cap, fill="black")
        sheet.paste(tile, (x, y + 16))
    sheet.save(out)


def qa_skipped(s: inv.Source, df: pd.DataFrame, info: dict[str, object], out: Path) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    image, world = lm.arrays_of(df)
    speed = lm.speed_profile(image, world, float(info["fps"]))
    t = df["time_s"].to_numpy()
    fig, ax = plt.subplots(figsize=(14, 3))
    ax.plot(t, np.where(np.isfinite(speed), speed, np.nan), lw=0.8)
    for still in sorted({c["still"] for c in info["counts"]}):  # type: ignore[union-attr]
        ax.axhline(still, ls=":", lw=0.6, color="grey")
    ax.set_ylim(0, 6)
    ax.set_xlabel("s")
    ax.set_ylabel("hand sizes / s")
    counts = ", ".join(f"{c['still']}/{c['min_hold_s']}s→{c['count']}" for c in info["counts"])  # type: ignore[union-attr]
    ax.set_title(
        f"SKIPPED {s.signer} {Path(s.path).name}: expected {info['expected']}; still/min-hold→holds: {counts}",
        fontsize=8,
    )
    fig.tight_layout()
    fig.savefig(out, dpi=100)
    plt.close(fig)


def cmd_qa(args: argparse.Namespace) -> int:
    QA_DIR.mkdir(parents=True, exist_ok=True)
    for s in select(args):
        if s.kind != "long_video" or not is_done(s):
            continue
        info = json.loads(lm.sidecar_path(s.signer, s.path).read_text(encoding="utf-8"))
        df = pd.read_parquet(lm.parquet_path(s.signer, s.path))
        out = QA_DIR / f"{s.signer}_{lm.out_stem(s.path)}.png"
        if info["status"] == "done":
            qa_segmented(s, df, out)
        else:
            qa_skipped(s, df, info, out)
        print(f"  {info['status']:<7} {out.relative_to(config.REPO_ROOT).as_posix()}")
    return 0


# --- summary -----------------------------------------------------------------------------------------------------


def load_sidecars() -> list[dict[str, object]]:
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted(lm.LANDMARKS_DIR.glob("*/*.json"))]


def cmd_summary(args: argparse.Namespace) -> int:
    infos = load_sidecars()
    if not infos:
        print("summary: nothing extracted yet")
        return 1
    holds = []
    for info in infos:
        df = pd.read_parquet(
            lm.parquet_path(str(info["signer"]), str(info["source"])), columns=["signer", "slug", "phase"]
        )
        holds.append(df[(df["phase"] == "hold") & (df["slug"] != "")])
    hold = pd.concat(holds)
    order = lm.alphabet("vowel") + lm.alphabet("consonant")
    pivot = hold.pivot_table(index="signer", columns="slug", values="phase", aggfunc="count", fill_value=0)
    pivot = pivot.reindex(columns=order, fill_value=0)
    pivot = pivot.reindex(sorted(pivot.index, key=lambda x: int(x[1:])))
    SUMMARY_CSV.parent.mkdir(parents=True, exist_ok=True)
    pivot.to_csv(SUMMARY_CSV)

    side = pd.DataFrame(infos)
    side["fallback"] = side.get("hold_quality", pd.Series(dtype=str)).eq("fallback")
    per = side.groupby("signer").agg(
        sources=("source", "count"),
        frames=("frames", "sum"),
        hold=("hold_frames", "sum"),
        transition=("transition_frames", "sum"),
        no_hand=("none_frames", "sum"),
        fallback_clips=("fallback", "sum"),
        cpu_s=("seconds", "sum"),
    )
    per["slugs_with_hold"] = (pivot > 0).sum(axis=1).reindex(per.index).fillna(0).astype(int)
    per["min_hold/slug"] = pivot.where(pivot > 0).min(axis=1).reindex(per.index)
    per["median_hold/slug"] = pivot.where(pivot > 0).median(axis=1).reindex(per.index)
    per = per.reindex(sorted(per.index, key=lambda x: int(x[1:])))
    with pd.option_context("display.width", 200, "display.max_columns", 20):
        print(per.to_string())
        print(
            f"\ntotal: {int(per['frames'].sum())} frames, {int(per['hold'].sum())} hold, "
            f"{int(per['no_hand'].sum())} without a hand ({per['no_hand'].sum() / per['frames'].sum():.1%}); "
            f"worker CPU {per['cpu_s'].sum() / 60:.0f} min"
        )
    print(f"signer x slug hold frames: {SUMMARY_CSV.relative_to(config.REPO_ROOT).as_posix()}")
    longs = side[side["kind"] == "long_video"]
    print("\nLong videos:")
    for _, r in longs.sort_values(["group", "signer"], ascending=[False, True]).iterrows():
        counts = [c["count"] for c in r["counts"]]
        note = (
            f"split with still<{r['params']['still']} min {r['params']['min_hold_s']}s"
            if r["status"] == "done"
            else r.get("reason", "")
        )
        warn = f"  WARNING: {r['warning']}" if isinstance(r.get("warning"), str) and r["warning"] else ""
        head = f"  {r['status']:<7} {r['signer']:<4} {r['group']:<9} expect {r['expected']:>2}"
        print(f"{head} ladder={counts}  {note}{warn}  {Path(str(r['source'])).name}")
    return 0


COMMANDS = {"extract": cmd_extract, "resegment": cmd_resegment, "qa": cmd_qa, "summary": cmd_summary}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("commands", nargs="+", choices=list(COMMANDS))
    parser.add_argument("--fps", type=float, default=lm.CAPTURE_FPS)
    parser.add_argument("--workers", type=int, default=3)  # 4K sources: ~1 GB RAM per worker
    parser.add_argument("--signer", nargs="*", help="only these signers, e.g. S1 S7")
    parser.add_argument("--group", choices=["vowel", "consonant"])
    parser.add_argument("--kind", choices=["per_letter", "long_video"])
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args(argv)
    status = 0
    for command in args.commands:
        status |= COMMANDS[command](args)
    return status


if __name__ == "__main__":
    sys.exit(main())
