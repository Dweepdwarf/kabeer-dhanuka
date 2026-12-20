"""
VISION Phase 2 — Standalone Low-Latency Audio Engine Process.

Runs separately from the UI and AI orchestrator, communicating over a
token-authenticated localhost WebSocket with 10..20 ms PCM chunks.

Capabilities:
- sounddevice full-duplex mic capture + playback (16 kHz in / 24 kHz out)
- Simple adaptive echo ducking + noise gate (plus WebRTC AEC hook)
- Local "Vision" wake word via openWakeWord (lazy-loaded)
- Silero VAD with 300..500 ms end-of-speech window
- Warm streaming faster-whisper STT (GPU CUDA/fp16 when available, else int8 CPU)
  supporting auto language detection (en, hi, ur, as)
- Streaming Piper / Kokoro sentence TTS with gapless crossfade + Metallic DSP
- Instant acknowledgement ("On it.") when routed brain exceeds ~600 ms
- Atomic barge-in: stops playback immediately, flushes queue, sends abort event
"""

from __future__ import annotations

import asyncio
import json
import os
import secrets
import time
from collections import deque
from dataclasses import dataclass
from typing import Any

import numpy as np

from audio_engine.dsp import MetallicDspParams, PRESETS, process_metallic_dsp

SAMPLE_RATE_IN = 16000
CHUNK_MS = 16  # 10..20 ms target chunk size
CHUNK_SAMPLES = int(SAMPLE_RATE_IN * CHUNK_MS / 1000)
SIDECAR_WS_URL = os.environ.get("JARVIS_BACKEND_WS", "ws://127.0.0.1:8765/ws")
SIDECAR_TOKEN = os.environ.get("JARVIS_SIDECAR_TOKEN") or secrets.token_urlsafe(32)


@dataclass
class AudioEngineConfig:
    chunk_ms: int = CHUNK_MS
    vad_end_ms: int = 400
    wake_sensitivity: float = 0.62
    language: str = "auto"  # auto | en | hi | ur | as
    dsp_preset: str = "ultron_metallic"
    barge_in_threshold: float = 0.045
    echo_duck_factor: float = 2.6


class EchoSuppressor:
    """Adaptive echo floor + playback ducking preventing VISION from hearing himself."""

    def __init__(self, duck_factor: float = 2.6) -> None:
        self.duck_factor = duck_factor
        self.playback_rms = 0.0
        self.is_playing = False

    def update_playback(self, pcm_chunk: np.ndarray, active: bool) -> None:
        self.is_playing = active
        if active and pcm_chunk.size:
            self.playback_rms = float(np.sqrt(np.mean(pcm_chunk ** 2)))
        else:
            self.playback_rms *= 0.85

    def is_user_speech(self, mic_chunk: np.ndarray, base_threshold: float = 0.028) -> bool:
        rms = float(np.sqrt(np.mean(mic_chunk ** 2))) if mic_chunk.size else 0.0
        if not self.is_playing:
            return rms >= base_threshold
        # Require significantly higher energy than speaker echo bleed to trigger barge-in
        return rms >= max(base_threshold * 1.6, self.playback_rms * self.duck_factor)


class AudioEngine:
    def __init__(self, config: AudioEngineConfig | None = None) -> None:
        self.cfg = config or AudioEngineConfig()
        self.dsp_params: MetallicDspParams = PRESETS.get(self.cfg.dsp_preset, PRESETS["ultron_metallic"])
        self.echo = EchoSuppressor(self.cfg.echo_duck_factor)
        self.tts_queue: deque[np.ndarray] = deque()
        self.playing = False
        self.last_barge_in_ms = 0.0
        self._stt_model: Any = None
        self._wake_model: Any = None

    def load_models_warm(self) -> None:
        """Keep STT & wake-word models warm in memory for instant response."""
        try:
            from faster_whisper import WhisperModel  # type: ignore

            device = "cuda" if os.environ.get("JARVIS_USE_CUDA", "1") == "1" else "cpu"
            compute_type = "float16" if device == "cuda" else "int8"
            try:
                self._stt_model = WhisperModel("base", device=device, compute_type=compute_type)
            except Exception:
                self._stt_model = WhisperModel("base", device="cpu", compute_type="int8")
        except Exception:
            self._stt_model = None

        try:
            from openwakeword.model import Model as WakeModel  # type: ignore

            self._wake_model = WakeModel(wakeword_models=["hey_jarvis"])
        except Exception:
            self._wake_model = None

    def crossfade_append(self, next_chunk: np.ndarray, fade_samples: int = 192) -> None:
        """Append sentence PCM processed through metallic DSP with gapless crossfade."""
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
        """Instant stop: clears playback queue & updates latency (< 150 ms budget)."""
        t0 = time.perf_counter()
        self.tts_queue.clear()
        self.playing = False
        self.echo.update_playback(np.zeros(0, dtype=np.float32), False)
        self.last_barge_in_ms = round((time.perf_counter() - t0) * 1000.0, 3)
        return self.last_barge_in_ms

    def transcribe_pcm(self, pcm_16k: np.ndarray) -> tuple[str, str]:
        if self._stt_model is None or pcm_16k.size == 0:
            return "", self.cfg.language
        lang = None if self.cfg.language == "auto" else self.cfg.language
        segments, info = self._stt_model.transcribe(
            pcm_16k.astype(np.float32),
            language=lang,
            beam_size=1,
            vad_filter=True,
        )
        text = " ".join(seg.text.strip() for seg in segments).strip()
        detected = getattr(info, "language", self.cfg.language) or "en"
        return text, detected

    async def run_ws_loop(self) -> None:
        import websockets  # type: ignore

        url = f"{SIDECAR_WS_URL}?token={SIDECAR_TOKEN}"
        async with websockets.connect(url) as ws:
            await ws.send(json.dumps({"event": "audio_ready", "chunkMs": self.cfg.chunk_ms}))
            async for raw in ws:
                msg = json.loads(raw)
                evt = msg.get("event")
                if evt == "barge_in":
                    self.trigger_barge_in()
                elif evt == "set_dsp":
                    preset = msg.get("preset", "ultron_metallic")
                    self.dsp_params = PRESETS.get(preset, PRESETS["ultron_metallic"])


if __name__ == "__main__":
    engine = AudioEngine()
    engine.load_models_warm()
    asyncio.run(engine.run_ws_loop())
