# -*- coding: utf-8 -*-
"""Assemble the animatic MP4 from rendered frames + per-shot VO."""
import json
import subprocess
from pathlib import Path

SRC = Path(__file__).resolve().parent
OUT = SRC.parent / "deliverables" / "product-share-2026-12" / "07-90秒-animatic"
VO = SRC / "vo"
TIMING = json.loads((OUT / "timing.json").read_text(encoding="utf-8"))
durations = TIMING["durations"]
starts = TIMING["starts"]
total = TIMING["total"]

# concat list
lines = []
for i, d in enumerate(durations, 1):
    lines.append(f"file '{(OUT / 'frames' / f'frame-{i:02d}.png').as_posix()}'")
    lines.append(f"duration {d}")
lines.append(f"file '{(OUT / 'frames' / 'frame-12.png').as_posix()}'")
(OUT / "frames.txt").write_text("\n".join(lines), encoding="utf-8")

inputs = []
for i in range(1, 13):
    inputs += ["-i", str(VO / f"{i:02d}.wav")]

filter_parts = []
for i, st in enumerate(starts, 1):
    ms = int(st * 1000)
    filter_parts.append(f"[{i}:a]aresample=48000,adelay={ms}|{ms},volume=1.0[a{i}]")
mix = "".join(f"[a{i}]" for i in range(1, 13))
filter_parts.append(f"{mix}amix=inputs=12:normalize=0,apad=pad_dur={total},atrim=0:{total}[aout]")
filter_complex = ";".join(filter_parts)

cmd = [
    r"C:\Users\13266\.dsh\tools\ffmpeg\btbn\ffmpeg-master-latest-win64-gpl\bin\ffmpeg.exe", "-y",
    "-f", "concat", "-safe", "0", "-i", str(OUT / "frames.txt"),
    *inputs,
    "-filter_complex", filter_complex,
    "-map", "0:v", "-map", "[aout]",
    "-vf", f"scale=1920:1080:flags=lanczos,fade=t=in:st=0:d=0.8,fade=t=out:st={total-1.2}:d=1.2,format=yuv420p",
    "-r", "30", "-t", str(total),
    "-c:v", "libx264", "-preset", "medium", "-crf", "20",
    "-c:a", "aac", "-b:a", "160k",
    "-movflags", "+faststart",
    str(OUT / "07-90秒-animatic.mp4"),
]
print(" ".join(cmd[:8]), "...")
subprocess.run(cmd, check=True)
print("MP4", (OUT / "07-90秒-animatic.mp4").stat().st_size // 1024, "KB", total, "s")
