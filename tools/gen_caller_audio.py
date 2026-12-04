#!/usr/bin/env python3
"""Generate the built-in neural score caller pack (web/audio/caller/british/) using Qwen3-TTS (Apache 2.0).

Uses the cached local Qwen3-TTS-12Hz-1.7B-Base model + a synthetic Qwen3-TTS VoiceDesign anchor
(zero real human voice cloned) and encodes 48 kbps mono MP3 clips via ffmpeg / imageio-ffmpeg.
Updates manifest.json incrementally so the app can play clips as soon as they land.

  .run/audition/.venv-qwen/bin/python tools/gen_caller_audio.py [--names Sam,Alex] [--stage core|all]
"""
from __future__ import annotations

import argparse
import io
import json
import os
import re
import shutil
import subprocess
import time
import unicodedata
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AUDITION = ROOT / ".run" / "audition"
OUT_ROOT = ROOT / "web" / "audio" / "caller"

os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("HF_HOME", str(AUDITION / "hf_cache"))

IMPOSSIBLE_SCORES = {163, 166, 169, 172, 173, 175, 176, 178, 179}

# Most common X01 totals and finishes rendered first so live playtesting sounds complete right away.
PRIORITY_SCORES = [
    180, 140, 100, 60, 45, 41, 26, 85, 81, 83, 43, 40, 32, 36, 24, 20, 16, 8, 4, 2,
    50, 121, 125, 134, 135, 137, 138, 139, 170, 167, 164, 161, 160, 156, 150, 141,
    120, 118, 115, 110, 105, 99, 98, 97, 96, 95, 92, 90, 88, 86, 84, 82, 80, 79,
    78, 76, 75, 72, 70, 68, 66, 65, 64, 62, 59, 58, 57, 56, 55, 54, 52, 48, 46,
    44, 42, 38, 34, 30, 28, 25, 22, 18, 14, 12, 10, 6, 7, 11, 15, 19, 21, 23, 27,
    29, 31, 33, 35, 37, 39, 47, 49, 51, 53, 0,
]

PHRASES = [
    ("phrase-gameon.mp3", "Game on!"),
    ("phrase-noscore.mp3", "No score."),
    ("phrase-bust.mp3", "Bust!"),
    ("phrase-noout.mp3", "Can't check out."),
    ("phrase-gameshot.mp3", "Game shot!"),
    ("phrase-gameshot-leg.mp3", "Game shot, and the leg,"),
    ("phrase-gameshot-set.mp3", "Game shot, and the set,"),
    ("phrase-wins.mp3", "wins!"),
    ("phrase-nextleg.mp3", "Next leg."),
    ("phrase-nextset.mp3", "Next set."),
    ("phrase-tothrowfirst.mp3", "to throw first."),
    ("phrase-yourequire.mp3", "You require"),
]

# All 30 Career Mode pros' first names (from web/career.js PROS), Tier 0 Pub League pros first.
CAREER_PRO_NAMES = [
    "Davey", "Terry", "Gavin", "Kev", "Bas", "Toby", "Dieter", "Sean",
    "Craig", "Wim", "Connor", "Marek", "Callum", "Bram", "Stefan", "Ricky",
    "Maren", "Rhys", "Koji", "Lukas", "Liam", "Jeroen", "Mateo", "Rory",
    "Paolo", "Jack", "Thibault", "Owen", "Viktor", "Arthur",
]

ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
        "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
        "seventeen", "eighteen", "nineteen"]
TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]


def score_text(n: int) -> str:
    if n == 180:
        return "ONE HUNDRED AND EIGHTY!"
    if n == 140:
        return "One hundred and forty!"
    if n == 100:
        return "One hundred!"
    if n >= 100:
        r = n - 100
        rest = ONES[r] if r < 20 else (TENS[r // 10] + (f"-{ONES[r % 10]}" if r % 10 else ""))
        return f"One hundred and {rest}!" if n >= 120 else f"One hundred and {rest}."
    if n < 20:
        w = ONES[n].capitalize()
    else:
        w = (TENS[n // 10] + (f"-{ONES[n % 10]}" if n % 10 else "")).capitalize()
    return f"{w}!" if n >= 80 else f"{w}."


def slug_name(raw: str) -> str:
    no_nick = re.sub(r'"[^"]*"', "", str(raw or "")).strip()
    base = unicodedata.normalize("NFKD", no_nick)
    base = "".join(c for c in base if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z0-9]+", "-", base).strip("-")


def ffmpeg_exe() -> str:
    found = shutil.which("ffmpeg")
    if found:
        return found
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def trim_silence(samples, sr: int, pad_sec: float = 0.035):
    import numpy as np
    x = np.asarray(samples, dtype=np.float32).squeeze()
    if x.ndim > 1:
        x = x.mean(axis=-1)
    peak = float(np.max(np.abs(x))) if len(x) else 0.0
    if peak <= 1e-6:
        return x
    loud = np.nonzero(np.abs(x) > peak * (10.0 ** (-45.0 / 20.0)))[0]
    if not len(loud):
        return x
    pad = int(pad_sec * sr)
    return x[max(0, loud[0] - pad) : min(len(x), loud[-1] + 1 + pad)]


def scale_fixed(samples, gain: float = 1.0, ceil_db: float = -1.2):
    """Fixed-gain session scaling with gentle peak safety ceiling so 26 stays quieter than 180."""
    import numpy as np
    y = np.asarray(samples, dtype=np.float32) * gain
    ceil = 10.0 ** (ceil_db / 20.0)
    peak = float(np.max(np.abs(y))) if len(y) else 0.0
    if peak > ceil:
        y = y * (ceil / peak)
    return np.clip(y, -1.0, 1.0).astype(np.float32)


def encode_mp3(samples, sr: int, dest: Path, bitrate: str = "48k"):
    import numpy as np
    dest.parent.mkdir(parents=True, exist_ok=True)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes((np.clip(samples, -1.0, 1.0) * 32767).astype("<i2").tobytes())
    subprocess.run(
        [
            ffmpeg_exe(), "-y", "-loglevel", "error",
            "-f", "wav", "-i", "pipe:0",
            "-ac", "1", "-ar", "24000", "-c:a", "libmp3lame", "-b:a", bitrate,
            str(dest),
        ],
        input=buf.getvalue(),
        check=True,
    )


def write_manifest(out_dir: Path, pack: str):
    files = sorted(str(p.relative_to(out_dir)).replace("\\", "/") for p in out_dir.rglob("*.mp3"))
    manifest = {
        "pack": pack,
        "engine": "Qwen3-TTS-12Hz-1.7B",
        "licence": "Apache-2.0",
        "files": files,
    }
    tmp = out_dir / "manifest.json.tmp"
    tmp.write_text(json.dumps(manifest, indent=2))
    tmp.replace(out_dir / "manifest.json")
    return len(files)


def local_snapshot(repo_id: str) -> str:
    snaps = list((AUDITION / "hf_cache" / "hub" / f"models--{repo_id.replace('/', '--')}" / "snapshots").glob("*"))
    return str(snaps[0]) if snaps else repo_id


def build_jobs(names: list[str], stage: str) -> list[tuple[str, str]]:
    jobs: list[tuple[str, str]] = []
    # 1. Core phrases
    jobs.extend(PHRASES)
    # 2. Household player names first (lead + tail)
    for n in names:
        slug = slug_name(n)
        if slug:
            jobs.append((f"names/{slug}-lead.mp3", f"{n},"))
            jobs.append((f"names/{slug}-tail.mp3", f"{n}!"))
    # 3. Tier 0 Pub League pro names first, then rest
    pro_slice = CAREER_PRO_NAMES[:8] if stage == "core" else CAREER_PRO_NAMES
    for n in pro_slice:
        slug = slug_name(n)
        jobs.append((f"names/{slug}-lead.mp3", f"{n},"))
        jobs.append((f"names/{slug}-tail.mp3", f"{n}!"))
    # 4. Scores (priority order first, then remaining valid 0..180)
    seen = set()
    ordered_scores = []
    for s in PRIORITY_SCORES:
        if s not in IMPOSSIBLE_SCORES and s not in seen:
            ordered_scores.append(s)
            seen.add(s)
    if stage != "core":
        for s in range(0, 181):
            if s not in IMPOSSIBLE_SCORES and s not in seen:
                ordered_scores.append(s)
                seen.add(s)
    else:
        ordered_scores = ordered_scores[:25]
    for s in ordered_scores:
        if s == 180:
            continue  # handled directly from VoiceDesign roar clip
        jobs.append((f"score-{s}.mp3", score_text(s)))
    # 5. Single-dart beds (full stage)
    if stage != "core":
        jobs.append(("bed-0-0.mp3", "Miss."))
        jobs.append(("bed-25-1.mp3", "Outer bull."))
        jobs.append(("bed-25-2.mp3", "Bullseye!"))
        for seg in range(1, 21):
            jobs.append((f"bed-{seg}-3.mp3", f"Treble {seg}!"))
            jobs.append((f"bed-{seg}-2.mp3", f"Double {seg}!"))
            jobs.append((f"bed-{seg}-1.mp3", f"Single {seg}."))
    return jobs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pack", default="british")
    ap.add_argument("--names", default="Sam", help="Comma-separated player names to render")
    ap.add_argument("--stage", choices=["core", "all"], default="all")
    ap.add_argument("--bitrate", default="48k")
    args = ap.parse_args()

    out_dir = OUT_ROOT / args.pack
    out_dir.mkdir(parents=True, exist_ok=True)

    # First copy/encode the winning VoiceDesign roar (#4 Pure Maximum Energy) as score-180.mp3
    import soundfile as sf
    roar_wav = AUDITION / "clips" / "roar180" / "roar_4.wav"
    dest_180 = out_dir / "score-180.mp3"
    if roar_wav.exists() and not dest_180.exists():
        wav, sr = sf.read(str(roar_wav), dtype="float32")
        encode_mp3(scale_fixed(trim_silence(wav, sr), gain=1.0, ceil_db=-1.0), sr, dest_180, args.bitrate)
        print(f"[caller] Encoded VoiceDesign mega-roar -> {dest_180.name}", flush=True)

    names = [x.strip() for x in args.names.split(",") if x.strip()]
    jobs = build_jobs(names, args.stage)
    todo = [(rel, txt) for rel, txt in jobs if not (out_dir / rel).exists()]
    write_manifest(out_dir, args.pack)
    if not todo:
        print(f"[caller] Nothing left to render ({len(jobs)} clips already present).", flush=True)
        return

    import torch
    from qwen_tts import Qwen3TTSModel

    torch.set_num_threads(6)
    anchor_path = AUDITION / "anchors" / "caller_british.wav"
    anchor_text = "Game on! One hundred and forty! You require forty. One hundred and eighty! Game shot, and the leg!"
    if not anchor_path.exists():
        raise SystemExit(f"Missing anchor: {anchor_path}")

    print(f"[caller] Loading Qwen3-TTS-12Hz-1.7B-Base ({len(todo)} clips to render)...", flush=True)
    t0 = time.perf_counter()
    model = Qwen3TTSModel.from_pretrained(local_snapshot("Qwen/Qwen3-TTS-12Hz-1.7B-Base"), device_map="cpu", dtype=torch.float32)
    prompt = model.create_voice_clone_prompt(ref_audio=str(anchor_path), ref_text=anchor_text)
    print(f"[caller] Loaded in {time.perf_counter() - t0:.1f}s", flush=True)

    # Fixed session gain (measured on Base outputs: peaks sit around ~0.55-0.85, so 1.05x keeps 26 quieter than 140/180)
    session_gain = 1.05
    for idx, (rel, txt) in enumerate(todo, 1):
        t1 = time.perf_counter()
        wavs, sr = model.generate_voice_clone(text=txt, language="English", voice_clone_prompt=prompt)
        wav = scale_fixed(trim_silence(wavs[0], sr), gain=session_gain, ceil_db=-1.2)
        encode_mp3(wav, sr, out_dir / rel, args.bitrate)
        dur = len(wav) / sr if sr else 0.0
        dt = time.perf_counter() - t1
        print(f"  [{idx}/{len(todo)}] {rel:28} ({txt!r}) -> {dur:.2f}s in {dt:.1f}s", flush=True)
        if idx % 5 == 0 or idx == len(todo):
            total = write_manifest(out_dir, args.pack)
            print(f"  -> manifest.json updated ({total} clips live)", flush=True)


if __name__ == "__main__":
    main()
