"""
VISION Phase 2 — Local Low-Latency Audio Engine Sidecar.

Runs locally alongside the Node.js server (zero cloud microphone uploads) and
connects to `/ws/audio-engine` on port 3000 using a shared authentication token.

Architecture (tuned for Ryzen 5 7535HS + RTX 3050 6GB + 16GB RAM + Windows 11):
- Full-duplex 16 kHz microphone capture via `sounddevice` (512-sample = 32 ms frames)
- Adaptive `EchoSuppressor` ducking + playback barge-in gate (< 150 ms stop)
- Local Silero VAD (`silero-vad` ONNX on CPU) with 300..500 ms end-of-speech window
  (falls back cleanly to energy RMS VAD if `silero-vad` is not installed)
- Local wake-word detection for "Vision" / "Hey Vision":
    1) Custom ONNX model slot (`JARVIS_WAKE_MODEL_PATH`) via `openWakeWord`
    2) On-device `faster-whisper` short-buffer keyword gate matching EN/HI/UR/AS
- Warm `faster-whisper` STT (`base`, CUDA `float16` on RTX 3050 with auto CPU `int8`
  fallback, `beam_size=1`, `vad_filter=False`, auto language detection en/hi/ur/as)
- Never uploads raw microphone recordings to any external/cloud service.

Usage:
  python -m audio_engine.engine --self-test
  set JARVIS_AUDIO_ENGINE_TOKEN=<same token as server .env>
  python -m audio_engine.engine
"""

from __future__ import annotations

import argparse
import asyncio
import importlib.util
import json
import os
import re
import sys
import time
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

try:
    import numpy as np  # type: ignore
except ImportError:  # pragma: no cover - allows --self-test on minimal Python
    np = None  # type: ignore

try:
    from audio_engine.dsp import MetallicDspParams, PRESETS, process_metallic_dsp
except ImportError:  # pragma: no cover - allows running directly as script
    MetallicDspParams = Any  # type: ignore
    PRESETS = {}
    process_metallic_dsp = None  # type: ignore

SAMPLE_RATE_IN = 16000
SILERO_WINDOW_SAMPLES = 512  # 32 ms @ 16 kHz (native Silero VAD v5 frame size)
CHUNK_MS = 32
DEFAULT_WS_URL = "ws://127.0.0.1:3000/ws/audio-engine"
SUPPORTED_STT_LANGS = {"en", "hi", "ur", "as"}

# Local wake phrases across English, Hindi, Urdu, and Assamese (plus legacy alias)
WAKE_WORD_PATTERNS = [
    re.compile(r"\b(?:hey|ok|hi|hello|yo|listen)\s+vision\b", re.IGNORECASE),
    re.compile(r"\bvision\b", re.IGNORECASE),
    re.compile(r"(?:हे\s*|ओके\s*)?(?:विज़न|विजन|वीज़न)", re.IGNORECASE),
    re.compile(r"(?:ہے\s*)?(?:وژن|ویژن)", re.IGNORECASE),
    re.compile(r"(?:হেই\s*)?(?:ভিজন|ভিজন্)", re.IGNORECASE),
]

STRIP_WAKE_PREFIX = re.compile(
    r"^\s*(?:(?:hey|ok|hi|hello|yo|listen|हे|ओके|ہے|হেই)\s+)?"
    r"(?:vision|विज़न|विजन|वीज़न|وژن|ویژن|ভিজন|ভিজন্)[,.:;!?،۔\s]*",
    re.IGNORECASE,
)


def detect_local_wake_phrase(text: str, custom_phrases: list[str] | None = None) -> tuple[bool, str]:
    """Check whether a local whisper transcript contains a VISION wake phrase."""
    cleaned = (text or "").strip()
    if not cleaned:
        return False, ""
    if custom_phrases:
        low = cleaned.lower()
        for phrase in custom_phrases:
            p = phrase.strip().lower()
            if p and p in low:
                idx = low.find(p)
                remainder = cleaned[idx + len(p) :].lstrip(" ,.:;!?،۔")
                return True, remainder
    for pat in WAKE_WORD_PATTERNS:
        if pat.search(cleaned):
            remainder = STRIP_WAKE_PREFIX.sub("", cleaned).strip()
            return True, remainder
    return False, ""


@dataclass
class AudioEngineConfig:
    chunk_ms: int = CHUNK_MS
    vad_end_ms: int = 380
    vad_speech_threshold: float = 0.50
    wake_sensitivity: float = 0.62
    wake_word_phrases: list[str] = field(default_factory=lambda: ["vision", "hey vision"])
    custom_wake_model_path: str = ""
    whisper_model: str = "base"
    use_cuda: bool = True
    language: str = "auto"  # auto | en | hi | ur | as
    mic_device_id: str = "default"
    dsp_preset: str = "ultron_metallic"
    barge_in_threshold: float = 0.045
    echo_duck_factor: float = 2.6
    max_utterance_seconds: float = 12.0


class EchoSuppressor:
    """Adaptive echo floor + playback ducking preventing VISION from hearing himself."""

    def __init__(self, duck_factor: float = 2.6) -> None:
        self.duck_factor = duck_factor
        self.playback_rms = 0.0
        self.is_playing = False

    def update_playback(self, pcm_chunk: Any, active: bool) -> None:
        self.is_playing = active
        if active and np is not None and getattr(pcm_chunk, "size", 0):
            self.playback_rms = float(np.sqrt(np.mean(pcm_chunk ** 2)))
        else:
            self.playback_rms *= 0.85

    def compute_rms(self, mic_chunk: Any) -> float:
        if np is None or not getattr(mic_chunk, "size", 0):
            return 0.0
        return float(np.sqrt(np.mean(mic_chunk ** 2)))

    def is_user_speech(self, mic_chunk: Any, base_threshold: float = 0.025) -> bool:
        rms = self.compute_rms(mic_chunk)
        if not self.is_playing:
            return rms >= base_threshold
        # Require higher energy than speaker echo bleed to trigger barge-in
        return rms >= max(base_threshold * 1.8, self.playback_rms * self.duck_factor)


class SileroVadWrapper:
    """Local Silero VAD v5 ONNX wrapper with automatic energy-RMS fallback."""

    def __init__(self, threshold: float = 0.50) -> None:
        self.threshold = threshold
        self._model: Any = None
        self._torch: Any = None
        self.backend = "energy-rms-fallback"

    def load(self) -> str:
        try:
            import torch  # type: ignore
            from silero_vad import load_silero_vad  # type: ignore

            self._torch = torch
            self._model = load_silero_vad(onnx=True)
            self.backend = "silero-vad-onnx"
        except Exception:
            self._model = None
            self._torch = None
            self.backend = "energy-rms-fallback"
        return self.backend

    def reset_states(self) -> None:
        if self._model is not None and hasattr(self._model, "reset_states"):
            try:
                self._model.reset_states()
            except Exception:
                pass

    def probability(self, frame_16k: Any) -> float:
        if np is None or getattr(frame_16k, "size", 0) == 0:
            return 0.0
        if self._model is not None and self._torch is not None:
            try:
                f32 = frame_16k.astype(np.float32)
                if f32.size < SILERO_WINDOW_SAMPLES:
                    f32 = np.pad(f32, (0, SILERO_WINDOW_SAMPLES - f32.size))
                elif f32.size > SILERO_WINDOW_SAMPLES:
                    f32 = f32[:SILERO_WINDOW_SAMPLES]
                tensor = self._torch.from_numpy(f32)
                prob = float(self._model(tensor, SAMPLE_RATE_IN).item())
                return max(0.0, min(1.0, prob))
            except Exception:
                pass
        # Energy RMS fallback (0.0 .. 1.0 scaled score)
        rms = float(np.sqrt(np.mean(frame_16k.astype(np.float32) ** 2)))
        return max(0.0, min(1.0, rms / 0.045))


def _normalize_lang_code(raw: str) -> str | None:
    if not raw or raw == "auto":
        return None
    low = raw.lower()
    prefix = low.split("-")[0]
    if prefix in SUPPORTED_STT_LANGS:
        return prefix
    return None


def _detect_cuda_available() -> bool:
    try:
        import ctranslate2  # type: ignore

        return ctranslate2.get_cuda_device_count() > 0
    except Exception:
        pass
    try:
        import torch  # type: ignore

        return bool(torch.cuda.is_available())
    except Exception:
        return False


def _package_installed(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


class AudioEngine:
    def __init__(self, config: AudioEngineConfig | None = None) -> None:
        self.cfg = config or AudioEngineConfig()
        self.cfg.whisper_model = os.environ.get("JARVIS_WHISPER_MODEL", self.cfg.whisper_model).strip() or "base"
        self.cfg.use_cuda = os.environ.get("JARVIS_USE_CUDA", "1") == "1"
        self.cfg.custom_wake_model_path = os.environ.get("JARVIS_WAKE_MODEL_PATH", self.cfg.custom_wake_model_path).strip()

        self.dsp_params: Any = PRESETS.get(self.cfg.dsp_preset) if PRESETS else None
        self.echo = EchoSuppressor(self.cfg.echo_duck_factor)
        self.vad = SileroVadWrapper(threshold=self.cfg.vad_speech_threshold)
        self.tts_queue: deque[Any] = deque()
        self.playing = False
        self.awake = False
        self.last_barge_in_ms = 0.0
        self.last_error: str | None = None

        self._stt_model: Any = None
        self._stt_device: str = "unavailable"
        self._stt_compute_type: str = "none"
        self._wake_model: Any = None
        self._wake_backend: str = "whisper-keyword-gate"
        self._custom_wake_loaded = False
        self._cuda_available = _detect_cuda_available()

    def load_models_warm(self) -> dict[str, Any]:
        """Keep Silero VAD, faster-whisper, and optional custom Vision ONNX wake model warm."""
        t0 = time.perf_counter()

        # 1. Local Silero VAD on CPU ONNX (lightweight, ~2 MB)
        vad_backend = self.vad.load()

        # 2. Local faster-whisper STT (CUDA float16 on RTX 3050 6GB, fallback CPU int8)
        self._stt_model = None
        self._stt_device = "unavailable"
        try:
            from faster_whisper import WhisperModel  # type: ignore

            want_cuda = self.cfg.use_cuda and self._cuda_available
            if want_cuda:
                try:
                    self._stt_model = WhisperModel(
                        self.cfg.whisper_model,
                        device="cuda",
                        compute_type="float16",
                    )
                    self._stt_device = "cuda"
                    self._stt_compute_type = "float16"
                except Exception as cuda_err:
                    self.last_error = f"CUDA init failed, fell back to CPU int8: {cuda_err}"
                    self._stt_model = WhisperModel(
                        self.cfg.whisper_model,
                        device="cpu",
                        compute_type="int8",
                    )
                    self._stt_device = "cpu"
                    self._stt_compute_type = "int8"
            else:
                self._stt_model = WhisperModel(
                    self.cfg.whisper_model,
                    device="cpu",
                    compute_type="int8",
                )
                self._stt_device = "cpu"
                self._stt_compute_type = "int8"
        except Exception as err:
            self._stt_model = None
            self.last_error = f"faster-whisper unavailable: {err}"

        # 3. Custom ONNX wake-word slot (for trained "Vision" / "Hey Vision" model)
        #    Note: We intentionally do NOT load openWakeWord's unrelated "hey_jarvis"
        #    model as primary. If no custom Vision .onnx file is provided, the local
        #    Silero VAD + on-device faster-whisper keyword gate handles "Vision" / "Hey Vision".
        self._wake_model = None
        self._custom_wake_loaded = False
        self._wake_backend = "whisper-keyword-gate"
        model_path = Path(self.cfg.custom_wake_model_path).expanduser() if self.cfg.custom_wake_model_path else None
        if model_path and model_path.is_file() and model_path.suffix.lower() == ".onnx":
            try:
                from openwakeword.model import Model as WakeModel  # type: ignore

                self._wake_model = WakeModel(
                    wakeword_models=[str(model_path)],
                    inference_framework="onnx",
                )
                self._custom_wake_loaded = True
                self._wake_backend = "custom-onnx-wakeword"
            except Exception as wake_err:
                self.last_error = f"Custom ONNX wake model load failed: {wake_err}"

        return {
            "loadMs": round((time.perf_counter() - t0) * 1000.0, 1),
            "device": self._stt_device,
            "computeType": self._stt_compute_type,
            "cudaAvailable": self._cuda_available,
            "sttModel": self.cfg.whisper_model,
            "sttReady": self._stt_model is not None,
            "vadEngine": vad_backend,
            "wakeEngine": self._wake_backend,
            "customWakeModelLoaded": self._custom_wake_loaded,
        }

    def status_payload(self) -> dict[str, Any]:
        return {
            "event": "status",
            "device": self._stt_device,
            "cudaAvailable": self._cuda_available,
            "sttModel": self.cfg.whisper_model,
            "sttReady": self._stt_model is not None,
            "vadEngine": self.vad.backend,
            "wakeEngine": self._wake_backend,
            "customWakeModelLoaded": self._custom_wake_loaded,
            "chunkMs": self.cfg.chunk_ms,
            "error": self.last_error,
        }

    def apply_config(self, patch: dict[str, Any]) -> None:
        if "language" in patch and isinstance(patch["language"], str):
            self.cfg.language = patch["language"]
        if "wakeWordSensitivity" in patch:
            try:
                self.cfg.wake_sensitivity = max(0.2, min(0.98, float(patch["wakeWordSensitivity"])))
            except (TypeError, ValueError):
                pass
        if "vadEndWindowMs" in patch:
            try:
                self.cfg.vad_end_ms = max(300, min(500, int(patch["vadEndWindowMs"])))
            except (TypeError, ValueError):
                pass
        if "wakeWordPhrases" in patch and isinstance(patch["wakeWordPhrases"], list):
            phrases = [str(p).strip().lower() for p in patch["wakeWordPhrases"] if str(p).strip()]
            if phrases:
                self.cfg.wake_word_phrases = phrases[:8]

    def crossfade_append(self, next_chunk: Any, fade_samples: int = 192) -> None:
        """Append sentence PCM processed through metallic DSP with gapless crossfade."""
        if np is None or process_metallic_dsp is None or self.dsp_params is None:
            self.tts_queue.append(next_chunk)
            return
        wet = process_metallic_dsp(next_chunk, sample_rate=24000, params=self.dsp_params)
        if self.tts_queue and self.tts_queue[-1].size > fade_samples and wet.size > fade_samples:
            prev = self.tts_queue.pop()
            fade_out = np.linspace(1.0, 0.0, fade_samples, dtype=np.float32)
            fade_in = np.linspace(0.0, 1.0, fade_samples, dtype=np.float32)
            overlap = prev[-fade_samples:] * fade_out + wet[:fade_samples] * fade_in
            merged = np.concatenate([prev[:-fade_samples], overlap, wet[fade_samples:]])
            self.tts_queue.append(merged)
        else:
            self.tts_queue.append(wet)

    def trigger_barge_in(self) -> float:
        """Instant stop: clears playback queue & reports actual stop time (< 150 ms budget)."""
        t0 = time.perf_counter()
        self.tts_queue.clear()
        self.playing = False
        if np is not None:
            self.echo.update_playback(np.zeros(0, dtype=np.float32), False)
        self.last_barge_in_ms = round((time.perf_counter() - t0) * 1000.0, 3)
        return self.last_barge_in_ms

    def transcribe_pcm(self, pcm_16k: Any) -> tuple[str, str, float]:
        """Run on-device faster-whisper inference on a 16 kHz float32 segment."""
        if self._stt_model is None or np is None or getattr(pcm_16k, "size", 0) == 0:
            return "", self.cfg.language, 0.0
        t0 = time.perf_counter()
        lang = _normalize_lang_code(self.cfg.language)
        segments, info = self._stt_model.transcribe(
            pcm_16k.astype(np.float32),
            language=lang,
            beam_size=1,
            vad_filter=False,  # Silero VAD already segmented the utterance
            without_timestamps=True,
        )
        text = " ".join(seg.text.strip() for seg in segments).strip()
        detected = getattr(info, "language", lang or "en") or "en"
        stt_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        return text, detected, stt_ms

    def score_custom_wake_onnx(self, frame_16k: Any) -> float:
        if self._wake_model is None or np is None:
            return 0.0
        try:
            int16_frame = np.clip(frame_16k * 32767.0, -32768, 32767).astype(np.int16)
            preds = self._wake_model.predict(int16_frame)
            if isinstance(preds, dict) and preds:
                return float(max(preds.values()))
        except Exception:
            pass
        return 0.0

    async def _mic_capture_loop(self, ws: Any) -> None:
        """Full-duplex Silero VAD + wake gate + faster-whisper local capture loop."""
        import sounddevice as sd  # type: ignore

        loop = asyncio.get_running_loop()
        audio_q: asyncio.Queue[Any] = asyncio.Queue(maxsize=96)

        def on_audio(indata: Any, frames: int, _time_info: Any, _status: Any) -> None:
            if frames <= 0:
                return
            mono = indata[:, 0].copy()
            try:
                loop.call_soon_threadsafe(audio_q.put_nowait, mono)
            except asyncio.QueueFull:
                pass

        speaking = False
        speech_frames: list[Any] = []
        silence_ms = 0.0
        speech_started_at = 0.0
        max_frames = int((self.cfg.max_utterance_seconds * SAMPLE_RATE_IN) / SILERO_WINDOW_SAMPLES)

        stream = sd.InputStream(
            samplerate=SAMPLE_RATE_IN,
            blocksize=SILERO_WINDOW_SAMPLES,
            channels=1,
            dtype="float32",
            callback=on_audio,
        )

        with stream:
            while True:
                frame = await audio_q.get()
                frame_ms = (frame.size / SAMPLE_RATE_IN) * 1000.0
                prob = self.vad.probability(frame)
                is_speech = prob >= self.cfg.vad_speech_threshold

                # Instant barge-in if user talks over active playback
                if self.playing and is_speech and self.echo.is_user_speech(frame, self.cfg.barge_in_threshold):
                    stopped_ms = self.trigger_barge_in()
                    await ws.send(json.dumps({
                        "event": "barge_in",
                        "stoppedInMs": stopped_ms,
                    }))

                # Fast path: custom trained Vision ONNX wake model runs on every frame
                if not self.awake and self._custom_wake_loaded:
                    wake_score = self.score_custom_wake_onnx(frame)
                    if wake_score >= self.cfg.wake_sensitivity:
                        self.awake = True
                        await ws.send(json.dumps({
                            "event": "wake_detected",
                            "engine": "custom-onnx-wakeword",
                            "score": round(wake_score, 3),
                            "phrase": "vision",
                            "remainder": "",
                        }))

                if is_speech:
                    if not speaking:
                        speaking = True
                        speech_started_at = time.perf_counter()
                        speech_frames = [frame]
                        silence_ms = 0.0
                        await ws.send(json.dumps({"event": "vad_state", "speaking": True, "prob": round(prob, 3)}))
                    else:
                        speech_frames.append(frame)
                        silence_ms = 0.0
                elif speaking:
                    speech_frames.append(frame)
                    silence_ms += frame_ms
                    if silence_ms >= self.cfg.vad_end_ms or len(speech_frames) >= max_frames:
                        speaking = False
                        vad_end_ms = round(silence_ms, 1)
                        utt_pcm = np.concatenate(speech_frames)
                        speech_frames = []
                        silence_ms = 0.0
                        self.vad.reset_states()
                        await ws.send(json.dumps({"event": "vad_state", "speaking": False, "vadEndMs": vad_end_ms}))

                        if utt_pcm.size < int(SAMPLE_RATE_IN * 0.25):
                            continue

                        text, detected_lang, stt_ms = await loop.run_in_executor(
                            None, self.transcribe_pcm, utt_pcm
                        )
                        if not text:
                            continue

                        if not self.awake and not self._custom_wake_loaded:
                            woke, remainder = detect_local_wake_phrase(text, self.cfg.wake_word_phrases)
                            if woke:
                                self.awake = True
                                await ws.send(json.dumps({
                                    "event": "wake_detected",
                                    "engine": "whisper-keyword-gate",
                                    "phrase": "vision",
                                    "remainder": remainder,
                                    "detectedLang": detected_lang,
                                    "sttMs": stt_ms,
                                }))
                                if remainder:
                                    await ws.send(json.dumps({
                                        "event": "final_transcript",
                                        "text": remainder,
                                        "language": detected_lang,
                                        "sttMs": stt_ms,
                                        "vadEndMs": vad_end_ms,
                                        "utteranceMs": round((time.perf_counter() - speech_started_at) * 1000.0, 1),
                                    }))
                            continue

                        await ws.send(json.dumps({
                            "event": "final_transcript",
                            "text": text,
                            "language": detected_lang,
                            "sttMs": stt_ms,
                            "vadEndMs": vad_end_ms,
                            "utteranceMs": round((time.perf_counter() - speech_started_at) * 1000.0, 1),
                        }))

    async def run_ws_loop(self) -> None:
        import websockets  # type: ignore

        ws_url = os.environ.get("JARVIS_AUDIO_ENGINE_WS", DEFAULT_WS_URL).strip() or DEFAULT_WS_URL
        token = os.environ.get("JARVIS_AUDIO_ENGINE_TOKEN", "").strip()
        if not token:
            raise RuntimeError(
                "JARVIS_AUDIO_ENGINE_TOKEN is required to authenticate with /ws/audio-engine."
            )

        headers = {"x-vision-audio-token": token}
        connect_kwargs: dict[str, Any] = {}
        try:
            import inspect

            sig = inspect.signature(websockets.connect)
            if "additional_headers" in sig.parameters:
                connect_kwargs["additional_headers"] = headers
            else:
                connect_kwargs["extra_headers"] = headers
        except Exception:
            connect_kwargs["additional_headers"] = headers

        async with websockets.connect(ws_url, **connect_kwargs) as ws:
            ready = self.status_payload()
            ready["event"] = "audio_ready"
            await ws.send(json.dumps(ready))

            mic_task: asyncio.Task[Any] | None = None
            if _package_installed("sounddevice") and np is not None:
                mic_task = asyncio.create_task(self._mic_capture_loop(ws))

            try:
                async for raw in ws:
                    msg = json.loads(raw)
                    evt = msg.get("event")
                    if evt == "barge_in":
                        stopped_ms = self.trigger_barge_in()
                        await ws.send(json.dumps({"event": "barge_in", "stoppedInMs": stopped_ms}))
                    elif evt == "set_config" and isinstance(msg.get("config"), dict):
                        self.apply_config(msg["config"])
                        await ws.send(json.dumps(self.status_payload()))
                    elif evt == "set_awake":
                        self.awake = bool(msg.get("awake", False))
                    elif evt == "set_dsp" and PRESETS:
                        preset = msg.get("preset", "ultron_metallic")
                        self.dsp_params = PRESETS.get(preset, PRESETS.get("ultron_metallic"))
            finally:
                if mic_task is not None:
                    mic_task.cancel()


def run_self_test() -> dict[str, Any]:
    """Inspect local runtime readiness without requiring microphone or cloud access."""
    packages = {
        pkg: _package_installed(pkg)
        for pkg in [
            "numpy",
            "scipy",
            "sounddevice",
            "websockets",
            "faster_whisper",
            "ctranslate2",
            "torch",
            "silero_vad",
            "openwakeword",
            "onnxruntime",
            "piper",
        ]
    }
    engine = AudioEngine()
    wake_checks = {
        "en": detect_local_wake_phrase("Hey Vision, what is the status?"),
        "hi": detect_local_wake_phrase("हे विज़न समय क्या हुआ"),
        "ur": detect_local_wake_phrase("ویژن آج کا موسم بتاؤ"),
        "as": detect_local_wake_phrase("ভিজন সময় কিমান হ'ল"),
    }
    load_info: dict[str, Any] = {}
    if packages["faster_whisper"] or packages["silero_vad"]:
        load_info = engine.load_models_warm()

    return {
        "ok": True,
        "python": sys.version.split()[0],
        "cudaAvailable": _detect_cuda_available(),
        "packages": packages,
        "wakeModelPath": os.environ.get("JARVIS_WAKE_MODEL_PATH", ""),
        "wakeModelExists": bool(
            os.environ.get("JARVIS_WAKE_MODEL_PATH")
            and Path(os.environ["JARVIS_WAKE_MODEL_PATH"]).is_file()
        ),
        "wakeChecks": {k: {"matched": v[0], "remainder": v[1]} for k, v in wake_checks.items()},
        "loadInfo": load_info,
        "tokenConfigured": bool(os.environ.get("JARVIS_AUDIO_ENGINE_TOKEN", "").strip()),
        "wsUrl": os.environ.get("JARVIS_AUDIO_ENGINE_WS", DEFAULT_WS_URL),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="VISION Phase 2 Local Audio Engine")
    parser.add_argument(
        "--self-test",
        action="store_true",
        help="Report installed packages, CUDA availability, wake checks, and model load status.",
    )
    args = parser.parse_args()

    if args.self_test:
        print(json.dumps(run_self_test(), indent=2, ensure_ascii=False))
        return

    engine = AudioEngine()
    info = engine.load_models_warm()
    print(f"[VISION audio_engine] Loaded: {json.dumps(info)}", flush=True)
    asyncio.run(engine.run_ws_loop())


if __name__ == "__main__":
    main()
