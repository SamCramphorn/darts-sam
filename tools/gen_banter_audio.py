#!/usr/bin/env python3
"""Generate the accent packs of Career Mode banter MP3s from web/banter.js.

Each line is said by one voice per pack (Kokoro-82M or Piper): the English text goes
to English IPA through the engine's own espeak, a short table of phoneme swaps gives
it the pack's accent, and the voice speaks the phonemes. Clips land in
web/audio/banter/<pack>/<kind>-<lvl>-<idx>.mp3 (banterClipUrl in web/banter.js).

  python tools/gen_banter_audio.py --models DIR [--packs english,french] [--tiers auto|all|0,2]

Needs Python 3.12 with kokoro-onnx, soundfile and piper-tts (a venv under .run/<phase>/);
a missing model file stops the run with the download commands.
"""
import argparse
import io
import json
import re
import subprocess
import unicodedata
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "audio" / "banter"

# Every voice carries its licence; NOTICE credits each one (checked 2026-12-02, R1.5-003).
# Only licences that allow commercial use and redistribution without share-alike may be used.
ALLOWED_LICENCES = {"Apache-2.0", "CC BY 3.0", "CC BY 4.0", "CC0"}

KOKORO = "Apache-2.0"  # Kokoro-82M model card; kokoro-onnx itself is MIT
KOKORO_FILES = {
    "kokoro-v1.0.onnx": "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx",
    "voices-v1.0.bin": "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin",
}
PIPER_URL = "https://huggingface.co/rhasspy/piper-voices/resolve/main"
# SynthesisConfig per Piper voice: less sampling noise (and thorsten a touch slower) read
# clearer to speech recognition in the T7.c2 trials.
PIPER_SYN = {
    "de_DE-thorsten-medium": {"noise_scale": 0.333, "noise_w_scale": 0.333, "length_scale": 1.1},
    "pl_PL-gosia-medium": {"noise_scale": 0.333, "noise_w_scale": 0.333},
}

# Light L1 traits, applied in order to the English IPA (regex -> replacement, or a dict
# for a class). A target must be a symbol the voice was trained on (checked at start).
# German espeak writes r as ɾ, never ʁ, so thorsten gets ɾ.
DEVOICE = {"b": "p", "d": "t", "ɡ": "k", "z": "s", "v": "f"}
# DISABLED: final devoicing (DEVOICE) in GERMAN — 2026-12-02, phase 1.5 T7.c2
#   Original intent: German speakers devoice word-final b d g z v.
#   Why disabled: thorsten was least intelligible with it (WER 0.32-0.34 with, 0.28-0.32 without;
#   "doubles" heard as "dapples").
#   Re-enable if a German voice clears the WER check with it: add the rule after ("ɹ", "ɾ").
DEVOICE_RULE = ("[bdɡzv](?=ː?(?:[\\s,.!?;]|$))", DEVOICE)
GERMAN = [("θ", "s"), ("ð", "z"), ("w", "v"), ("ɹ", "ɾ"), ("ʌ", "a"), ("æ", "ɛ"), ("ɒ", "ɔ"), ("ɐ", "a")]
FRENCH = [("θ", "s"), ("ð", "z"), ("h", ""), ("ɹ", "ʁ"), ("ɪ", "i")]
SPANISH = [("ð", "d"), ("v", "b"), ("ɪ", "i"), ("z", "s")]
POLISH = [("θ", "f"), ("ð", "d"), ("ɹ", "r"), ("h", "x"), ("[æəɜ]", "ɛ"), ("[ɐʌɑ]", "a"), ("ɪ", "i"),
          ("ʊ", "u"), ("ɒ", "ɔ"), ("e", "ɛ"), ("ː", "")]
JAPANESE = [("[lɹ]", "ɾ"), ("v", "b"), ("θ", "s"), ("ð", "z"), ("[æʌ]", "a")]

# pack -> (engine, voice, espeak language for the English IPA, licence, swaps).
# Voices picked by a speech-recognition intelligibility check (log T7.c2).
PACKS = {
    "english": ("kokoro", "bm_george", "en-gb", KOKORO, []),
    "american": ("kokoro", "am_michael", "en-us", KOKORO, []),
    "french": ("kokoro", "ff_siwis", "en-gb", "CC BY 4.0", FRENCH),  # SIWIS corpus, CC BY 4.0
    "spanish": ("kokoro", "em_alex", "en-gb", KOKORO, SPANISH),
    # Piper voices follow their dataset's licence (MODEL_CARD); the Piper engine grants none.
    # Piper's espeak calls British English "en".
    # thorsten medium, not high: high is fine-tuned from the lessac voice, whose Blizzard 2013 data is
    # research-licence only; medium's base (rdh) is CC0.
    "central_european": ("piper", "de_DE-thorsten-medium", "en", "CC0", GERMAN),  # Thorsten-Voice
    # gosia over the male darkman: darkman was far less intelligible (WER 0.36-0.40 vs 0.20-0.25).
    "eastern_european": ("piper", "pl_PL-gosia-medium", "en", "CC0", POLISH),  # OHF-Voice voice-datasets
    "japanese": ("kokoro", "jm_kumo", "en-gb", "CC BY 3.0", JAPANESE),  # VOICES.md: CC BY, Koniwa "kumonoito"
}


def check_licences():
    for pack, entry in PACKS.items():
        if entry[3] not in ALLOWED_LICENCES:
            raise SystemExit(f"{pack}: {entry[1]} is {entry[3]}, not allowed in a shipped clip")


def voice_list() -> str:
    rows = [f"  {p:17} {e[0]:6} {e[1]:24} {e[3]}" for p, e in PACKS.items()]
    return "packs (pack, engine, voice, licence):\n" + "\n".join(rows)


def node_json(script: str):
    return json.loads(subprocess.check_output(["node", "-e", script], cwd=ROOT, text=True))


def load_bank():
    return node_json("import('./web/banter.js').then(m => console.log(JSON.stringify(m.BANTER_BANK)))")


def auto_tiers() -> dict:
    """pack -> intensities its pros can meet: the tiers whose levels hold the pro's level,
    each one notch up for a cup final, and careerIntensity's proLevel fallback."""
    got = node_json(
        "Promise.all([import('./web/banter.js'), import('./web/career.js')]).then(([b, c]) => {"
        " const out = {};"
        " for (const p of c.PROS) {"
        "  const s = (out[b.accentFor(p.country)] ??= new Set());"
        "  for (const t of c.TIERS) if (p.level >= t.levels[0] && p.level <= t.levels[1]) {"
        "   s.add(b.careerIntensity({ tier: t.index })); s.add(b.careerIntensity({ tier: t.index, isFinal: true })); }"
        "  s.add(b.careerIntensity({ proLevel: p.level })); }"
        " console.log(JSON.stringify({ packs: b.ACCENT_PACKS ?? null,"
        "  tiers: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v].sort()])) })); })"
    )
    if got["packs"] is not None and sorted(got["packs"]) != sorted(PACKS):
        raise SystemExit(f"web/banter.js ACCENT_PACKS {got['packs']} != PACKS {sorted(PACKS)}")
    unknown = sorted(set(got["tiers"]) - set(PACKS))
    if unknown:
        raise SystemExit(f"web/banter.js accentFor gives packs this tool has no voice for: {unknown}")
    return got["tiers"]


def clean_text(text: str) -> str:
    # "Oche" is said "ock-key"; voices read it as "osh" (same rule as spokenBanter in web/voice.js).
    text = re.sub(r"\boche\b", "ockey", re.sub(r"\*[^*]+\*", "", text), flags=re.I)
    return re.sub(r"\s+", " ", text).strip()


def swap(phonemes: str, table) -> str:
    for pattern, repl in table:
        phonemes = re.sub(pattern, (lambda m, d=repl: d[m.group()]) if isinstance(repl, dict) else repl, phonemes)
    return phonemes


def check_swaps(pack: str, table, known):
    for pattern, repl in table:
        targets = "".join(repl.values()) if isinstance(repl, dict) else repl
        missing = sorted(set(targets) - set(known))
        if missing:
            raise SystemExit(f"{pack}: swap {pattern} -> {repl} gives {missing}, which the voice doesn't know")


def trim(samples, sr: int, pad: float = 0.05):
    """Cut leading and trailing silence (below -50 dB of the peak), keeping `pad` seconds."""
    import numpy as np

    peak = float(np.max(np.abs(samples))) if len(samples) else 0.0
    loud = np.nonzero(np.abs(samples) > peak * 10 ** (-50 / 20))[0]
    if not len(loud):
        return samples
    p = int(pad * sr)
    return samples[max(0, loud[0] - p): loud[-1] + 1 + p]


def to_wav(samples, sr: int) -> bytes:
    import numpy as np

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
    return buf.getvalue()


def check_clip(samples, sr: int, name: str):
    import numpy as np

    peak = float(np.max(np.abs(samples))) if len(samples) else 0.0
    if len(samples) / sr <= 0.3 or peak <= 10 ** (-40 / 20):
        raise SystemExit(f"{name}: {len(samples) / sr:.2f} s, peak {peak:.4f}: too short or too quiet to ship")


def encode_mp3(wav_bytes: bytes, dest: Path, bitrate: str):
    dest.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "wav", "-i", "pipe:0",
            "-af", "loudnorm=I=-16:TP=-1.5",
            "-ac", "1", "-ar", "24000", "-c:a", "libmp3lame", "-b:a", bitrate,
            str(dest),
        ],
        input=wav_bytes,
        check=True,
    )


class Speaker:
    """One pack's voice: English text -> accented phonemes -> float samples."""

    def __init__(self, pack: str, models_dir: Path, cache: dict):
        self.pack = pack
        self.engine, self.voice, self.lang, self.licence, self.table = PACKS[pack]
        if self.engine == "kokoro":
            if "k" not in cache:
                from kokoro_onnx import Kokoro

                cache["k"] = Kokoro(*(str(models_dir / f) for f in KOKORO_FILES))
            self.kokoro = cache["k"]
            check_swaps(pack, self.table, self.kokoro.tokenizer.vocab)
        else:
            from piper import PiperVoice
            from piper.phonemize_espeak import EspeakPhonemizer

            self.piper = PiperVoice.load(str(models_dir / f"{self.voice}.onnx"))
            if "espeak" not in cache:  # espeak is process-global: set it up once
                cache["espeak"] = EspeakPhonemizer()
            self.espeak = cache["espeak"]
            check_swaps(pack, self.table, self.piper.config.phoneme_id_map)

    def phonemes(self, text: str) -> list[str]:
        if self.engine == "kokoro":
            return [swap(self.kokoro.tokenizer.phonemize(text, self.lang), self.table)]
        return [swap("".join(s), self.table) for s in self.espeak.phonemize(self.lang, text)]

    def say(self, text: str):
        import numpy as np

        if self.engine == "kokoro":
            samples, sr = self.kokoro.create(self.phonemes(text)[0], voice=self.voice, speed=1.02, is_phonemes=True)
            return np.asarray(samples, dtype=np.float32), sr
        from piper.config import SynthesisConfig

        syn = SynthesisConfig(**PIPER_SYN.get(self.voice, {}))
        parts = [self.piper.phoneme_ids_to_audio(self.piper.phonemes_to_ids(list(unicodedata.normalize("NFD", s))), syn)
                 for s in self.phonemes(text)]
        return np.concatenate(parts).astype(np.float32), self.piper.config.sample_rate


def missing_models(packs, models_dir: Path) -> list[str]:
    cmds = []
    if any(PACKS[p][0] == "kokoro" for p in packs):
        cmds += [f"curl -L -o {models_dir / f} {url}" for f, url in KOKORO_FILES.items() if not (models_dir / f).exists()]
    for p in packs:
        engine, voice = PACKS[p][:2]
        if engine != "piper":
            continue
        lang = voice.split("-")[0]
        folder = f"{PIPER_URL}/{lang.split('_')[0]}/{lang}/{voice.split('-')[1]}/{voice.split('-')[2]}"
        for f in (f"{voice}.onnx", f"{voice}.onnx.json"):
            if not (models_dir / f).exists():
                cmds.append(f"curl -L -o {models_dir / f} {folder}/{f}")
    return cmds


def render(bank, plan: dict, models_dir: Path, bitrate: str):
    cache, total = {}, 0
    for pack, levels in plan.items():
        speaker = Speaker(pack, models_dir, cache)
        count = 0
        for kind, tier_lists in bank.items():
            for t in sorted(set(levels) | ({0} if kind == "intro" else set())):
                if t >= len(tier_lists):
                    continue
                for idx, line in enumerate(tier_lists[t]):
                    spoken = clean_text(line)
                    if not spoken:
                        continue
                    name = f"{kind}-{t}-{idx}.mp3"
                    samples, sr = speaker.say(spoken)
                    samples = trim(samples, sr)
                    check_clip(samples, sr, f"{pack}/{name}")
                    encode_mp3(to_wav(samples, sr), OUT / pack / name, bitrate)
                    count += 1
        total += count
        print(f"[{speaker.engine}] {pack} ({speaker.voice}, {speaker.licence}) levels {levels}: {count} clips"
              f" — total: {total}", flush=True)


def main():
    ap = argparse.ArgumentParser(epilog=voice_list(), formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--models", type=Path, required=True,
                    help="Folder holding kokoro-v1.0.onnx, voices-v1.0.bin and the Piper .onnx/.onnx.json files")
    ap.add_argument("--tiers", default="auto",
                    help="'auto' (the intensities each pack's pros meet), 'all', or comma-separated 0..4;"
                         " intro is always made at 0 (the preview button)")
    ap.add_argument("--packs", default=",".join(PACKS))
    # 24k = the shipped packs (768 clips, 6.3 MB); 40k made 10.4 MB. was "40k"
    ap.add_argument("--bitrate", default="24k", help="CBR MP3 bitrate (shipped packs: 24k, 6.3 MB)")
    args = ap.parse_args()
    check_licences()

    packs = [p.strip() for p in args.packs.split(",") if p.strip()]
    unknown = [p for p in packs if p not in PACKS]
    if unknown:
        raise SystemExit(f"No such pack: {', '.join(unknown)}. There are: {', '.join(PACKS)}")
    cmds = missing_models(packs, args.models)
    if cmds:
        raise SystemExit("Missing model files; download them with:\n  mkdir -p " + str(args.models) + "\n  "
                         + "\n  ".join(cmds))

    if args.tiers == "auto":
        tiers = auto_tiers()
        plan = {p: tiers.get(p, []) for p in packs}
    else:
        levels = list(range(5)) if args.tiers == "all" else [int(x) for x in args.tiers.split(",")]
        plan = {p: levels for p in packs}
    render(load_bank(), plan, args.models, args.bitrate)


if __name__ == "__main__":
    main()
