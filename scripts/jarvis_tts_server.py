#!/usr/bin/env python3
"""
Persistent local Python TTS daemon for JARVIS using piper-tts (ONNX).

Protocol: newline-delimited JSON on stdin/stdout (zero open network ports).
Stdlib-only framing; keeps ONNX voice models warm in RAM across requests so
subsequent sentences synthesize in ~50-350 ms on CPU (~0.06x real-time).

Commands:
  {"id": 1, "cmd": "ping"}
  {"id": 2, "cmd": "status"}
  {"id": 3, "cmd": "warmup", "models": ["en_GB-alan-medium"]}
  {"id": 4, "cmd": "unload"}
  {"id": 5, "cmd": "synthesize", "segments": [{"lang": "en", "text": "..."}],
            "englishModel": "en_GB-alan-medium", "hindiModel": "hi_IN-rohan-medium",
            "speed": 1.15, "pauseMs": 65, "volume": 1.0, "noiseScale": 0.62, "noiseW": 0.72}
  {"id": 6, "cmd": "quit"}
"""

from __future__ import annotations

import base64
import io
import json
import os
import sys
import time
import wave
from pathlib import Path
from typing import Any, Dict, List, Tuple

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent
DEFAULT_VOICES_DIR = PROJECT_ROOT / ".data" / "voice-models" / "piper" / "voices"
VOICES_DIR = Path(os.environ.get("JARVIS_PIPER_VOICES_DIR", str(DEFAULT_VOICES_DIR)))

SAMPLE_RATE = 22050
KNOWN_MODELS = {
    "en_GB-alan-medium": {"lang": "en-GB", "label": "Alan (British RP Male)"},
    "en_US-ryan-medium": {"lang": "en-US", "label": "Ryan (Deep Synthetic Male)"},
    "hi_IN-rohan-medium": {"lang": "hi-IN", "label": "Rohan (Hindi Male)"},
}

_LOADED: Dict[str, Any] = {}
_PIPER_IMPORT_ERROR: str | None = None
_PiperVoice = None
_SynthesisConfig = None

try:
    from piper_tts import PiperVoice as _PV, SynthesisConfig as _SC  # type: ignore

    _PiperVoice = _PV
    _SynthesisConfig = _SC
except Exception as exc:  # pragma: no cover - runtime guard
    try:
        from piper import PiperVoice as _PV, SynthesisConfig as _SC  # type: ignore

        _PiperVoice = _PV
        _SynthesisConfig = _SC
    except Exception as exc2:
        _PIPER_IMPORT_ERROR = f"{exc}; {exc2}"


def installed_models() -> List[str]:
    if not VOICES_DIR.is_dir():
        return []
    found: List[str] = []
    for onnx_path in sorted(VOICES_DIR.glob("*.onnx")):
        cfg_path = onnx_path.with_suffix(".onnx.json")
        if cfg_path.is_file() and onnx_path.stat().st_size > 1_000_000:
            found.append(onnx_path.stem)
    return found


def resolve_model_name(requested: str | None, fallback_order: List[str]) -> str | None:
    avail = set(installed_models())
    if requested and requested in avail:
        return requested
    for name in fallback_order:
        if name in avail:
            return name
    return next(iter(sorted(avail)), None)


def load_voice(model_name: str) -> Tuple[Any, int]:
    if model_name in _LOADED:
        return _LOADED[model_name], 0
    if _PiperVoice is None:
        raise RuntimeError(f"piper-tts is not installed: {_PIPER_IMPORT_ERROR or 'unknown error'}")
    onnx_path = VOICES_DIR / f"{model_name}.onnx"
    cfg_path = VOICES_DIR / f"{model_name}.onnx.json"
    if not onnx_path.is_file() or not cfg_path.is_file():
        raise FileNotFoundError(f"Piper voice model not found: {model_name}")
    t0 = time.perf_counter()
    voice = _PiperVoice.load(str(onnx_path), config_path=str(cfg_path))
    init_ms = int(round((time.perf_counter() - t0) * 1000))
    _LOADED[model_name] = voice
    return voice, init_ms


def clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def render_pcm16(
    model_name: str,
    text: str,
    speed: float,
    volume: float,
    noise_scale: float,
    noise_w: float,
) -> Tuple[bytes, int, int, int]:
    voice, init_ms = load_voice(model_name)
    length_scale = clamp(1.0 / clamp(speed, 0.65, 2.0), 0.45, 1.55)
    syn_cfg = _SynthesisConfig(
        length_scale=length_scale,
        noise_scale=clamp(noise_scale, 0.2, 1.0),
        noise_w_scale=clamp(noise_w, 0.2, 1.2),
        normalize_audio=True,
        volume=clamp(volume, 0.1, 1.2),
        sentence_silence=0.0,
    )
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        voice.synthesize_wav(text, wf, syn_config=syn_cfg)
    buf.seek(0)
    with wave.open(buf, "rb") as wf:
        sr = wf.getframerate()
        frames = wf.readframes(wf.getnframes())
    return frames, sr, init_ms, len(frames)


def pcm_to_wav(pcm_bytes: bytes, sample_rate: int) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)
    return out.getvalue()


def handle_request(req: Dict[str, Any]) -> Dict[str, Any]:
    cmd = str(req.get("cmd", "")).strip().lower()

    if cmd == "ping":
        return {"ok": True, "pong": True, "loaded": sorted(_LOADED.keys())}

    if cmd == "status":
        return {
            "ok": True,
            "engine": "piper-python-onnx",
            "pythonVersion": sys.version.split()[0],
            "piperAvailable": _PiperVoice is not None,
            "piperError": _PIPER_IMPORT_ERROR,
            "voicesDir": str(VOICES_DIR),
            "installedModels": installed_models(),
            "loadedModels": sorted(_LOADED.keys()),
            "sampleRate": SAMPLE_RATE,
        }

    if cmd == "warmup":
        req_models = req.get("models")
        if not isinstance(req_models, list) or len(req_models) == 0:
            req_models = installed_models()
        total_init = 0
        loaded_now: List[str] = []
        for m in req_models:
            name = str(m)
            if name in installed_models():
                _, init_ms = load_voice(name)
                total_init += init_ms
                loaded_now.append(name)
        return {
            "ok": True,
            "initMs": total_init,
            "loadedModels": sorted(_LOADED.keys()),
            "warmed": loaded_now,
        }

    if cmd == "unload":
        _LOADED.clear()
        return {"ok": True, "loadedModels": []}

    if cmd == "synthesize":
        segments = req.get("segments")
        if not isinstance(segments, list) or len(segments) == 0:
            return {"ok": False, "error": "segments array is required."}

        speed = float(req.get("speed", 1.15))
        pause_ms = int(clamp(float(req.get("pauseMs", 65)), 0, 400))
        volume = float(req.get("volume", 1.0))
        noise_scale = float(req.get("noiseScale", 0.60))
        noise_w = float(req.get("noiseW", 0.72))

        en_model = resolve_model_name(
            str(req.get("englishModel") or ""),
            ["en_GB-alan-medium", "en_US-ryan-medium"],
        )
        hi_model = resolve_model_name(
            str(req.get("hindiModel") or ""),
            ["hi_IN-rohan-medium", en_model or "en_GB-alan-medium"],
        )
        if not en_model and not hi_model:
            return {"ok": False, "error": "No Piper ONNX voice models installed in .data/voice-models/piper/voices."}

        pcm_parts: List[bytes] = []
        used_models: List[str] = []
        total_init_ms = 0
        sample_rate = SAMPLE_RATE

        t_synth = time.perf_counter()
        for idx, seg in enumerate(segments):
            if not isinstance(seg, dict):
                continue
            text = str(seg.get("text", "")).strip()
            if not text:
                continue
            lang = str(seg.get("lang", "en")).lower()
            model_name = hi_model if lang.startswith("hi") else en_model
            if not model_name:
                continue
            frames, sr, init_ms, _ = render_pcm16(
                model_name=model_name,
                text=text,
                speed=speed,
                volume=volume,
                noise_scale=noise_scale,
                noise_w=noise_w,
            )
            sample_rate = sr
            total_init_ms += init_ms
            if model_name not in used_models:
                used_models.append(model_name)
            if frames:
                if pcm_parts and pause_ms > 0:
                    silence_samples = int(round((pause_ms / 1000.0) * sample_rate))
                    pcm_parts.append(b"\x00\x00" * silence_samples)
                pcm_parts.append(frames)

        if not pcm_parts:
            return {"ok": False, "error": "Synthesis produced empty audio."}

        combined_pcm = b"".join(pcm_parts)
        wav_bytes = pcm_to_wav(combined_pcm, sample_rate)
        total_elapsed_ms = int(round((time.perf_counter() - t_synth) * 1000))
        pure_synth_ms = max(1, total_elapsed_ms - total_init_ms)
        duration_ms = int(round((len(combined_pcm) / 2 / sample_rate) * 1000))
        rtf = round(pure_synth_ms / duration_ms, 3) if duration_ms > 0 else 0.0

        return {
            "ok": True,
            "wavBase64": base64.b64encode(wav_bytes).decode("ascii"),
            "sampleRate": sample_rate,
            "durationMs": duration_ms,
            "synthMs": pure_synth_ms,
            "initMs": total_init_ms,
            "rtf": rtf,
            "modelsUsed": used_models,
            "segments": len(pcm_parts),
        }

    return {"ok": False, "error": f"Unknown command: {cmd}"}


def main() -> None:
    # Force line-buffered UTF-8 stdio
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    # Optional pre-warm via env
    if os.environ.get("JARVIS_PIPER_PREWARM") == "1":
        for name in installed_models():
            try:
                load_voice(name)
            except Exception as exc:
                sys.stderr.write(f"[jarvis_tts_server] prewarm failed for {name}: {exc}\n")
                sys.stderr.flush()

    for line in sys.stdin:
        raw = line.strip()
        if not raw:
            continue
        req_id: Any = None
        try:
            req = json.loads(raw)
            req_id = req.get("id")
            if str(req.get("cmd", "")).lower() == "quit":
                sys.stdout.write(json.dumps({"id": req_id, "ok": True}) + "\n")
                sys.stdout.flush()
                return
            resp = handle_request(req)
            resp["id"] = req_id
        except Exception as exc:
            resp = {"id": req_id, "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
