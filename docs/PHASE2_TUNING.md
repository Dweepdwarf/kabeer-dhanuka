# VISION Phase 2 — Hybrid ElevenLabs + Local STT Tuning Guide

Optimized for **AMD Ryzen 5 7535HS · NVIDIA RTX 3050 6GB · 16GB RAM · Windows 11**.

## Architecture
- **Primary TTS**: ElevenLabs streaming (`POST /v1/text-to-speech/{voiceId}/stream?output_format=pcm_24000&optimize_streaming_latency=3`)
  - **English / Hindi / Hinglish** → `eleven_flash_v2_5` (~75–100 ms model TTFB)
  - **Urdu / Assamese** → `eleven_v3` (native Urdu Nastaliq & Assamese script support)
  - **Single voice identity**: One locked `voice_id` across all 4 languages and all 22 brains.
- **TTS Fallback Chain**: `ElevenLabs → Kokoro-82M ONNX → Piper ONNX → Browser TTS`
- **Primary STT (100% Local)**: `faster-whisper` (`base`, CUDA `float16` on RTX 3050 6GB; auto-falls back to CPU `int8`)
- **VAD (100% Local)**: Silero VAD v5 ONNX on CPU (`32 ms` / `512`-sample frames, `300–500 ms` end-of-speech window)
- **Wake Word (100% Local)**: `"Vision"` / `"Hey Vision"` via custom `.onnx` model slot (`JARVIS_WAKE_MODEL_PATH`) with on-device `faster-whisper` keyword gate fallback (EN/HI/UR/AS)
- **Privacy**: Raw microphone audio is **never** uploaded to any cloud service by default.

## Windows 11 Setup (Local Python Audio Engine)
```powershell
python -m venv .venv-audio
.venv-audio\Scripts\activate
pip install --upgrade pip
pip install -r audio_engine\requirements.txt
# Optional: install CUDA-enabled PyTorch if needed for your driver
# pip install torch --index-url https://download.pytorch.org/whl/cu124

# Verify environment before launching
python -m audio_engine.engine --self-test
```

Set matching secrets in `.env` (server) and your shell (sidecar):
```env
ELEVENLABS_API_KEY=sk_...
ELEVENLABS_VOICE_ID=JBFqnCBsd6RMkjVDRZzb
ELEVENLABS_FAST_MODEL=eleven_flash_v2_5
ELEVENLABS_MULTILINGUAL_MODEL=eleven_v3
JARVIS_AUDIO_ENGINE_TOKEN=<generate a 32+ char random string>
JARVIS_AUDIO_ENGINE_WS=ws://127.0.0.1:3000/ws/audio-engine
# Optional custom wake-word model for "Vision" / "Hey Vision":
# JARVIS_WAKE_MODEL_PATH=models/hey_vision.onnx
```

Run the local sidecar in a second terminal:
```powershell
$env:JARVIS_AUDIO_ENGINE_TOKEN="<same token as .env>"
$env:JARVIS_USE_CUDA="1"
$env:JARVIS_WHISPER_MODEL="base"
python -m audio_engine.engine
```

## Target Latency Budgets
| Stage | Target | Tuning Lever |
|---|---|---|
| Wake word (`"Vision"` / `"Hey Vision"`) | **≤ 120 ms** | Custom `.onnx` model on CPU with Silero VAD gating |
| Silero VAD end-of-speech | **300–500 ms** | `vadEndWindowMs` (360–400 ms recommended) |
| `faster-whisper` final STT | **≤ 250 ms** | `base` + `float16` on RTX 3050 CUDA, `beam_size=1` |
| Router (speculative) | **≤ 30 ms** | Fast-path + `SpeculativeRouter` |
| ElevenLabs TTFB (EN/HI) | **≤ 250 ms** | `eleven_flash_v2_5` + `pcm_24000` chunked playback |
| ElevenLabs TTFB (UR/AS) | Higher (v3) | `eleven_v3` native script handling |
| **Barge-in stop** | **< 150 ms** | `AbortController` + Web Audio stop + `/api/voice/engine/barge-in` |

## Hardware Memory Budget (RTX 3050 6GB + 16GB RAM)
- Silero VAD ONNX (CPU): ~2 MB RAM
- `faster-whisper base` (`float16` CUDA): ~0.35–0.6 GB VRAM
- `faster-whisper small` (`float16` CUDA): ~0.9–1.3 GB VRAM (better Urdu/Assamese accuracy if desired)
- Piper ONNX fallback (CPU): ~60–100 MB RAM
- Kokoro-82M ONNX fallback (CPU): ~150–350 MB RAM
