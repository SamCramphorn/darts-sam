#!/usr/bin/env python3
"""Generate Qwen3-TTS (Apache 2.0) regional accent banter packs for Career Mode.

Replaces the legacy espeak phoneme-swap pipeline with natural Qwen3-TTS-12Hz-1.7B
synthetic VoiceDesign anchors (zero real human cloning) locked via Base voice cloning.
Resumable: skips clips that already exist and writes 48 kbps mono MP3 with speech-gated
RMS normalization (~-20 dBFS, -1.5 dBFS ceiling).

  .run/audition/.venv-qwen/bin/python tools/gen_career_qwen.py [--packs scottish,welsh,dutch] [--out .run/qwen-banter]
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
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AUDITION = ROOT / ".run" / "audition"

os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("HF_HOME", str(AUDITION / "hf_cache"))

# 14 regional Career Mode accent personas (100% synthetic VoiceDesign prompts, Apache 2.0).
# Each uses two synthetic anchors: a relaxed Pub/Club anchor (tiers 0-1) and a fierce Arena anchor (tiers 2-4).
ACCENT_PERSONAS = {
    "english": {
        "anchor_calm": "A cheeky working-class English male darts player in his 30s from Northern England, warm relaxed pub banter tone.",
        "anchor_hot": "A fierce, swaggering English male darts pro in his 30s from Northern England, sharp cutting arena trash-talk energy.",
        "tiers": [0, 1, 2, 3, 4],
    },
    "scottish": {
        "anchor_calm": "A cheeky working-class Scottish male darts player in his 30s with a strong Glasgow Scottish accent, relaxed pub banter tone.",
        "anchor_hot": "A fierce, confident Scottish male darts pro in his 30s with a strong Glasgow Scottish accent, sharp intense stage trash-talk.",
        "tiers": [0, 1, 2, 3, 4],
    },
    "welsh": {
        "anchor_calm": "A friendly, cheeky Welsh male darts player in his 30s with a clear South Wales Welsh accent, upbeat pub banter tone.",
        "anchor_hot": "A fiery, intense Welsh male darts pro in his 30s with a clear South Wales Welsh accent, fierce competitive TV arena sledging.",
        "tiers": [0, 1, 2, 3, 4],
    },
    "irish": {
        "anchor_calm": "A jovial, sharp-tongued Irish male darts player in his 30s with a warm Dublin Irish accent, playful pub banter tone.",
        "anchor_hot": "A fierce, intense Irish male darts pro in his 30s with a strong Irish accent, ruthless competitive stage sledging.",
        "tiers": [0, 1, 2],
    },
    "belfast": {
        "anchor_calm": "A quick-witted young Northern Irish male darts player in his 20s with a strong Belfast accent, cheeky relaxed banter tone.",
        "anchor_hot": "A fierce, swaggering Northern Irish male darts pro in his 20s with a strong Belfast accent, intense cutting stage trash-talk.",
        "tiers": [0, 3, 4],
    },
    "australian": {
        "anchor_calm": "A laid-back, cheeky Australian male darts player in his 30s with a broad Australian accent, playful pub sledging tone.",
        "anchor_hot": "A brash, fierce Australian male darts pro in his 30s with a strong Australian accent, sharp competitive stage sledging.",
        "tiers": [0, 1, 2],
    },
    "american": {
        "anchor_calm": "A confident, loud American male darts player in his 30s with a clear American accent, playful trash-talk tone.",
        "anchor_hot": "An intense, brash American male darts pro in his 30s with a strong American accent, fierce stadium trash-talk.",
        "tiers": [0, 1, 2, 3, 4],
    },
    "dutch": {
        "anchor_calm": "A confident Dutch male darts player in his 30s speaking English with a distinct Dutch accent, playful pub banter tone.",
        "anchor_hot": "An intense, ruthless Dutch male darts pro in his 30s speaking English with a distinct Dutch accent, fierce championship arena sledging.",
        "tiers": [0, 1, 2, 3, 4],
    },
    "german": {
        "anchor_calm": "A dry-humoured German male darts player in his 30s speaking English with a clear German accent, calm cheeky pub tone.",
        "anchor_hot": "An icy, intimidating German male darts pro in his 30s speaking English with a strong German accent, cold ruthless World stage sledging.",
        "tiers": [0, 1, 2, 3, 4],
    },
    "swedish": {
        "anchor_calm": "A composed, witty Swedish female darts pro in her late 20s speaking English with a clear Swedish accent, cool confident banter tone.",
        "anchor_hot": "A razor-sharp, ruthless Swedish female darts pro in her late 20s speaking English with a clear Swedish accent, icy focused stage sledging.",
        "tiers": [0, 2, 3],
    },
    "polish": {
        "anchor_calm": "A gritty, competitive Polish male darts player in his 30s speaking English with a clear Polish accent, cheeky club banter tone.",
        "anchor_hot": "A fierce, intense Polish male darts pro in his 30s speaking English with a strong Polish accent, tough competitive sledging.",
        "tiers": [0, 1, 2],
    },
    "french": {
        "anchor_calm": "A smooth, dry-humoured French male darts player in his 30s speaking English with a clear French accent, relaxed cheeky banter tone.",
        "anchor_hot": "A cold, sharp French male darts pro in his 30s speaking English with a clear French accent, cutting arrogant World stage trash-talk.",
        "tiers": [0, 3, 4],
    },
    "spanish": {
        "anchor_calm": "A passionate, charismatic Spanish male darts player in his 30s speaking English with a clear Spanish accent, lively cheeky banter tone.",
        "anchor_hot": "A fiery, intense Spanish male darts pro in his 30s speaking English with a strong Spanish accent, fierce arena sledging.",
        "tiers": [0, 3, 4],
    },
    "japanese": {
        "anchor_calm": "A crisp, disciplined Japanese male darts player in his 30s speaking English with a distinct Japanese accent, polite yet cheeky banter tone.",
        "anchor_hot": "A razor-focused, intense Japanese male darts pro in his 30s speaking English with a distinct Japanese accent, sharp confident stage sledging.",
        "tiers": [0, 2, 3, 4],
    },
}

ANCHOR_TEXT_CALM = "Pint's on the loser then, mate? Don't worry, I'll go easy on you first leg. Step up to the ockey."
ANCHOR_TEXT_HOT = "Stage fright! Look at that scattergun rubbish! Every wire's gonna feel like a brick wall tonight!"


def clean_text(text: str) -> str:
    text = re.sub(r"\boche\b", "ockey", re.sub(r"\*[^*]+\*", "", text), flags=re.I)
    return re.sub(r"\s+", " ", text).strip()


def load_bank() -> dict:
    node = shutil.which("node") or "/home/sam/.local/bin/node"
    out = subprocess.check_output(
        [node, "-e", "import('./web/banter.js').then(m => console.log(JSON.stringify(m.BANTER_BANK)))"],
        cwd=ROOT,
        text=True,
    )
    return json.loads(out)


def ffmpeg_exe() -> str:
    found = shutil.which("ffmpeg")
    if found:
        return found
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def local_snapshot(repo_id: str) -> str:
    snaps = list((AUDITION / "hf_cache" / "hub" / f"models--{repo_id.replace('/', '--')}" / "snapshots").glob("*"))
    return str(snaps[0]) if snaps else repo_id


def trim_and_norm(samples, sr: int, target_rms_db: float = -20.0, peak_ceil_db: float = -1.5):
    import numpy as np
    x = np.asarray(samples, dtype=np.float32).squeeze()
    if x.ndim > 1:
        x = x.mean(axis=-1)
    peak = float(np.max(np.abs(x))) if len(x) else 0.0
    if peak <= 1e-6:
        return x
    loud = np.nonzero(np.abs(x) > peak * (10.0 ** (-45.0 / 20.0)))[0]
    if len(loud):
        pad = int(0.04 * sr)
        x = x[max(0, loud[0] - pad) : min(len(x), loud[-1] + 1 + pad)]
    active = x[np.abs(x) > peak * (10.0 ** (-35.0 / 20.0))]
    if not len(active):
        active = x
    rms = float(np.sqrt(np.mean(active * active)))
    y = x * ((10.0 ** (target_rms_db / 20.0)) / max(rms, 1e-6))
    ceil = 10.0 ** (peak_ceil_db / 20.0)
    max_y = float(np.max(np.abs(y)))
    if max_y > ceil:
        y = y * (ceil / max_y)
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


def ensure_anchors(packs: list[str], anchors_dir: Path):
    import soundfile as sf
    import torch
    from qwen_tts import Qwen3TTSModel

    anchors_dir.mkdir(parents=True, exist_ok=True)
    missing = []
    for p in packs:
        for mood in ("calm", "hot"):
            if not (anchors_dir / f"{p}_{mood}.wav").exists():
                missing.append((p, mood))
    if not missing:
        return

    torch.set_num_threads(6)
    print(f"[anchors] Generating {len(missing)} synthetic VoiceDesign anchors...", flush=True)
    model = Qwen3TTSModel.from_pretrained(local_snapshot("Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign"), device_map="cpu", dtype=torch.float32)
    for p, mood in missing:
        txt = ANCHOR_TEXT_CALM if mood == "calm" else ANCHOR_TEXT_HOT
        inst = ACCENT_PERSONAS[p][f"anchor_{mood}"]
        t0 = time.perf_counter()
        wavs, sr = model.generate_voice_design(text=txt, instruct=inst, language="English")
        wav = trim_and_norm(wavs[0], sr, target_rms_db=-19.0)
        sf.write(str(anchors_dir / f"{p}_{mood}.wav"), wav, sr, subtype="PCM_16")
        print(f"  [anchor] {p}_{mood}.wav -> {len(wav)/sr:.2f}s in {time.perf_counter()-t0:.1f}s", flush=True)
    del model


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--packs", default=",".join(ACCENT_PERSONAS))
    ap.add_argument("--tiers", default="auto", help="'auto' or comma-separated 0..4")
    ap.add_argument("--out", type=Path, default=ROOT / ".run" / "qwen-banter")
    ap.add_argument("--bitrate", default="48k")
    args = ap.parse_args()

    packs = [p.strip() for p in args.packs.split(",") if p.strip()]
    unknown = [p for p in packs if p not in ACCENT_PERSONAS]
    if unknown:
        raise SystemExit(f"Unknown packs: {unknown}")

    bank = load_bank()
    anchors_dir = args.out / "_anchors"
    ensure_anchors(packs, anchors_dir)

    import torch
    from qwen_tts import Qwen3TTSModel

    torch.set_num_threads(6)
    print("[banter] Loading Qwen3-TTS-12Hz-1.7B-Base...", flush=True)
    model = Qwen3TTSModel.from_pretrained(local_snapshot("Qwen/Qwen3-TTS-12Hz-1.7B-Base"), device_map="cpu", dtype=torch.float32)

    for p in packs:
        levels = ACCENT_PERSONAS[p]["tiers"] if args.tiers == "auto" else [int(x) for x in args.tiers.split(",")]
        calm_prompt = model.create_voice_clone_prompt(ref_audio=str(anchors_dir / f"{p}_calm.wav"), ref_text=ANCHOR_TEXT_CALM)
        hot_prompt = model.create_voice_clone_prompt(ref_audio=str(anchors_dir / f"{p}_hot.wav"), ref_text=ANCHOR_TEXT_HOT)
        done = 0
        for kind, tier_lists in bank.items():
            for lvl in sorted(set(levels) | ({0} if kind == "intro" else set())):
                if lvl >= len(tier_lists):
                    continue
                prompt = calm_prompt if lvl <= 1 else hot_prompt
                for idx, line in enumerate(tier_lists[lvl]):
                    spoken = clean_text(line)
                    if not spoken:
                        continue
                    dest = args.out / p / f"{kind}-{lvl}-{idx}.mp3"
                    if dest.exists():
                        continue
                    t0 = time.perf_counter()
                    wavs, sr = model.generate_voice_clone(text=spoken, language="English", voice_clone_prompt=prompt)
                    wav = trim_and_norm(wavs[0], sr, target_rms_db=-20.0)
                    encode_mp3(wav, sr, dest, args.bitrate)
                    done += 1
                    print(f"  [{p}] {kind}-{lvl}-{idx}.mp3 ({len(wav)/sr:.2f}s in {time.perf_counter()-t0:.1f}s)", flush=True)
        print(f"[banter] {p}: rendered {done} new clips.", flush=True)


if __name__ == "__main__":
    main()
