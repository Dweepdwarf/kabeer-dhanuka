# JARVIS Phase 2 — Hardware Latency Tuning Guide

## Target Budgets
| Stage | Budget | Where Time Goes |
|---|---|---|
| Wake word (`"Jarvis"`) | **≤ 120 ms** | Frame hop + model inference |
| VAD end-of-speech | **300–500 ms** | Silence confirmation window (held longer on `"and"`, `"but"`, `"aur"`, etc.) |
| STT final | **≤ 250 ms** | Whisper decoder pass |
| Router (speculative) | **≤ 30 ms** | Partial-transcript rule/fast-path dispatch |
| LLM first token | **≤ 500 ms** | OpenRouter network + cold provider queue |
| TTS first audio | **≤ 200 ms** | Sentence 1 synth + metallic DSP pass |
| **Local command total** | **< 400 ms** | End-to-end audible reply |
| **Normal chat first word** | **< 900 ms** | End-to-end audible word |
| **Barge-in stop** | **< 150 ms** | Stop playback + flush queue + abort LLM |

## Biggest Latency Wins on Your Hardware (Windows + RTX GPU)
1. **Keep models warm in VRAM**: Load `faster-whisper` (`base` or `small`, `compute_type="float16"`) and `openWakeWord` at process startup in `/audio_engine/engine.py`. Cold model loads add 1.5–4 s.
2. **Use 10–16 ms PCM audio chunks**: Small WASAPI exclusive/shared buffers (`sounddevice` `blocksize=256` at 16 kHz) shave 40–80 ms off both capture and barge-in stop latency.
3. **Overlap stages via speculative routing**: Start `SpeculativeRouter` on partial transcripts while you are still speaking; only re-route if token similarity drops below 0.72.
4. **Tighten VAD with smart continuation hold**: Set `vadEndWindowMs` to `320–360 ms` in **Settings → Voice & DSP**. The smart turn detector holds longer automatically when you trail off with `"and"`, `"because"`, `"aur"`, or a comma.
5. **Fast-path before LLM**: All OS/sphere/media/timer/time/date/color commands bypass OpenRouter completely and complete in `< 2 ms` router time.
6. **Sentence-level streaming TTS + gapless crossfade**: Synthesize and DSP-process sentence 1 immediately on `.`, `!`, `?`, or `।` (Devanagari danda) while the model is still streaming sentence 2.
7. **HTTP/2 persistent pooling + Fast Chat defaults**: Use `nvidia/nemotron-3.5-lightning:free` with `3000 ms` TTFT abort rotation. If a brain's estimated latency exceeds `600 ms`, speak the `"On it."` filler within `220 ms`.
8. **Echo suppression**: Use headphones during initial calibration, or enable Windows Acoustic Echo Cancellation (`WASAPI AEC`) alongside `EchoSuppressor` ducking so speaker output never re-triggers listening.
