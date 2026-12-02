#!/usr/bin/env python3
"""Generate regional-accent Career Mode banter MP3s from web/banter.js using Kokoro-82M (or Piper)."""
import argparse
import io
import json
import re
import subprocess
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "audio" / "banter"

# Every voice carries its licence; NOTICE credits each one (checked 2026-12-02, R1.5-003).
# Only licences that allow commercial use and redistribution without share-alike may be used.
ALLOWED_LICENCES = {"Apache-2.0", "CC BY 3.0", "CC BY 4.0", "CC0"}

KOKORO = "Apache-2.0"  # Kokoro-82M model card; kokoro-onnx itself is MIT
KOKORO_VOICES = {
    "uk_north": ("bm_george", "en-gb-x-gbclan", KOKORO),
    "scot": ("bm_lewis", "en-gb-scotland", KOKORO),
    "uk_south": ("bm_daniel", "en-gb-x-rp", KOKORO),
    "euro": ("im_nicola", "en-gb", KOKORO),
    "es": ("em_alex", "en-gb", KOKORO),
    "us": ("am_fenrir", "en-us", KOKORO),
    "asia": ("jm_kumo", "en-us", "CC BY 3.0"),  # VOICES.md: CC BY, "kumonoito" text from Koniwa
}

# Piper voices follow their dataset's licence (MODEL_CARD); the Piper engine grants none.
# Removed 2026-12-02: uk_north northern_english_male (CC BY-SA 4.0), uk_south alan
# ("not licensed for commercial use"), us ryan (CC BY-NC-SA 4.0).
PIPER_VOICES = {
    "scot": ("en_GB-alba-medium.onnx", "CC BY 4.0"),  # Hi-Fi TTS reader 92
}


def check_licences():
    for table in (KOKORO_VOICES, PIPER_VOICES):
        for accent, entry in table.items():
            if entry[-1] not in ALLOWED_LICENCES:
                raise SystemExit(f"{accent}: {entry[0]} is {entry[-1]}, not allowed in a shipped clip")


def voice_list() -> str:
    rows = [f"  kokoro {a:9} {v[0]:28} {v[-1]}" for a, v in KOKORO_VOICES.items()]
    rows += [f"  piper  {a:9} {v[0]:28} {v[-1]}" for a, v in PIPER_VOICES.items()]
    return "voices (accent, voice, licence):\n" + "\n".join(rows)


def load_bank():
    cmd = ["node", "-e", "import('./web/banter.js').then(m => console.log(JSON.stringify(m.BANTER_BANK)))"]
    raw = subprocess.check_output(cmd, cwd=ROOT, text=True)
    return json.loads(raw)


def clean_text(text: str) -> str:
    # "Oche" is said "ock-key"; voices read it as "osh" (same rule as spokenBanter in web/voice.js).
    text = re.sub(r"\boche\b", "ockey", re.sub(r"\*[^*]+\*", "", text), flags=re.I)
    return re.sub(r"\s+", " ", text).strip()


def encode_mp3(wav_bytes: bytes, dest: Path):
    dest.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "wav", "-i", "pipe:0",
            "-af", "loudnorm=I=-16:TP=-1.5",
            "-ac", "1", "-ar", "24000", "-c:a", "libmp3lame", "-b:a", "40k",
            str(dest),
        ],
        input=wav_bytes,
        check=True,
    )


def run_kokoro(bank, tiers, accents, models_dir: Path):
    import soundfile as sf
    from kokoro_onnx import Kokoro

    kokoro = Kokoro(str(models_dir / "kokoro-v1.0.int8.onnx"), str(models_dir / "voices-v1.0.bin"))
    total = 0
    for accent in accents:
        if accent not in KOKORO_VOICES:
            continue
        voice_name, lang, licence = KOKORO_VOICES[accent]
        for kind, tier_lists in bank.items():
            for t in tiers:
                if t >= len(tier_lists):
                    continue
                for idx, line in enumerate(tier_lists[t]):
                    spoken = clean_text(line)
                    if not spoken:
                        continue
                    samples, sr = kokoro.create(spoken, voice=voice_name, speed=1.02, lang=lang)
                    buf = io.BytesIO()
                    sf.write(buf, samples, sr, format="WAV")
                    encode_mp3(buf.getvalue(), OUT / accent / f"{kind}-{t}-{idx}.mp3")
                    total += 1
        print(f"[kokoro] Generated {accent} ({voice_name}, {licence}) — total: {total}", flush=True)


def run_piper(bank, tiers, accents, models_dir: Path):
    from piper import PiperVoice

    total = 0
    for accent in accents:
        if accent not in PIPER_VOICES:
            print(f"Skipping {accent}: no Piper voice we may ship")
            continue
        model_file, licence = PIPER_VOICES[accent]
        model_path = models_dir / model_file
        if not model_path.exists():
            print(f"Skipping {accent}: {model_path} not found")
            continue
        voice = PiperVoice.load(str(model_path))
        for kind, tier_lists in bank.items():
            for t in tiers:
                if t >= len(tier_lists):
                    continue
                for idx, line in enumerate(tier_lists[t]):
                    spoken = clean_text(line)
                    if not spoken:
                        continue
                    buf = io.BytesIO()
                    with wave.open(buf, "wb") as wf:
                        voice.synthesize_wav(spoken, wf)
                    encode_mp3(buf.getvalue(), OUT / accent / f"{kind}-{t}-{idx}.mp3")
                    total += 1
        print(f"[piper] Generated {accent} ({model_file}, {licence}) — total: {total}", flush=True)


def main():
    ap = argparse.ArgumentParser(epilog=voice_list(), formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--engine", choices=["kokoro", "piper"], default="kokoro")
    ap.add_argument("--models", type=Path, default=None)
    ap.add_argument("--tiers", default="0", help="Comma-separated tier indices (0..4) or 'all'")
    ap.add_argument("--accents", default=",".join(KOKORO_VOICES.keys()))
    args = ap.parse_args()
    check_licences()

    tiers = list(range(5)) if args.tiers == "all" else [int(x) for x in args.tiers.split(",")]
    accents = [a.strip() for a in args.accents.split(",") if a.strip()]
    bank = load_bank()

    models_dir = args.models or (Path("/tmp/kokoro-models") if args.engine == "kokoro" else Path("/tmp/piper-voices"))
    if args.engine == "kokoro":
        run_kokoro(bank, tiers, accents, models_dir)
    else:
        run_piper(bank, tiers, accents, models_dir)


if __name__ == "__main__":
    main()
