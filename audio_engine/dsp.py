"""
Real-time Metallic Robotic DSP Chain (Python / NumPy + SciPy).

Original robotic timbre only — does NOT clone any real person or copyrighted character.
Mirrors src/services/voice/metallicDsp.ts with matching presets and zero-clipping safety.
"""

from __future__ import annotations

from dataclasses import dataclass, asdict
import math
import numpy as np


@dataclass
class MetallicDspParams:
    preset: str = "ultron_metallic"
    metallic_intensity: float = 78.0
    pitch_ratio: float = 0.86
    formant_shift_semitones: float = -2.4
    ring_mod_freq_hz: float = 68.0
    ring_mod_depth: float = 0.22
    comb_delay_ms: float = 9.5
    comb_feedback: float = 0.62
    comb_mix: float = 0.42
    bit_depth: int = 11
    saturation_drive: float = 1.65
    double_layer_delay_ms: float = 7.0
    double_layer_ratio: float = 0.986
    double_layer_mix: float = 0.34
    reverb_mix: float = 0.24
    eq_low_mid_db: float = 4.0
    eq_presence_db: float = 4.5
    eq_high_sheen_db: float = 2.5
    speed: float = 1.0
    volume: float = 0.92


PRESETS: dict[str, MetallicDspParams] = {
    "ultron_metallic": MetallicDspParams(),
    "clean_jarvis": MetallicDspParams(
        preset="clean_jarvis", metallic_intensity=26, pitch_ratio=0.96,
        formant_shift_semitones=-0.6, ring_mod_freq_hz=48, ring_mod_depth=0.06,
        comb_delay_ms=6.5, comb_feedback=0.28, comb_mix=0.16, bit_depth=15,
        saturation_drive=1.15, double_layer_delay_ms=4.5, double_layer_ratio=0.994,
        double_layer_mix=0.14, reverb_mix=0.14, eq_low_mid_db=1.8, eq_presence_db=3.0,
        eq_high_sheen_db=2.0, speed=1.02,
    ),
    "deep_machine": MetallicDspParams(
        preset="deep_machine", metallic_intensity=92, pitch_ratio=0.74,
        formant_shift_semitones=-4.2, ring_mod_freq_hz=52, ring_mod_depth=0.30,
        comb_delay_ms=13.5, comb_feedback=0.70, comb_mix=0.52, bit_depth=9,
        saturation_drive=2.2, double_layer_delay_ms=11.0, double_layer_ratio=0.975,
        double_layer_mix=0.44, reverb_mix=0.30, eq_low_mid_db=6.0, eq_presence_db=3.5,
        eq_high_sheen_db=1.8, speed=0.94,
    ),
    "soft_assistant": MetallicDspParams(
        preset="soft_assistant", metallic_intensity=10, pitch_ratio=1.0,
        formant_shift_semitones=0.0, ring_mod_freq_hz=40, ring_mod_depth=0.02,
        comb_delay_ms=5.5, comb_feedback=0.12, comb_mix=0.06, bit_depth=16,
        saturation_drive=1.02, double_layer_delay_ms=3.5, double_layer_ratio=0.997,
        double_layer_mix=0.05, reverb_mix=0.10, eq_low_mid_db=1.0, eq_presence_db=1.8,
        eq_high_sheen_db=1.5, speed=1.0,
    ),
}


def _soft_limit(x: np.ndarray) -> np.ndarray:
    x = np.nan_to_num(x, nan=0.0, posinf=0.96, neginf=-0.96)
    mag = np.abs(x)
    out = np.where(
        mag <= 0.8,
        x,
        np.sign(x) * (0.8 + 0.16 * np.tanh((mag - 0.8) / 0.16)),
    )
    peak = float(np.max(np.abs(out))) if out.size else 0.0
    if peak > 0.96:
        out = out * (0.96 / peak)
    return out.astype(np.float32)


def _peaking_eq(x: np.ndarray, freq_hz: float, q: float, gain_db: float, sr: int) -> np.ndarray:
    if abs(gain_db) < 0.05 or x.size == 0:
        return x
    a = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * max(40.0, min(sr * 0.45, freq_hz)) / sr
    alpha = math.sin(w0) / (2.0 * q)
    cosw0 = math.cos(w0)
    a0 = 1.0 + alpha / a
    b0 = (1.0 + alpha * a) / a0
    b1 = (-2.0 * cosw0) / a0
    b2 = (1.0 - alpha * a) / a0
    a1 = (-2.0 * cosw0) / a0
    a2 = (1.0 - alpha / a) / a0

    y = np.empty_like(x)
    z1 = 0.0
    z2 = 0.0
    for i in range(x.size):
        xi = float(x[i])
        yi = b0 * xi + z1
        z1 = b1 * xi - a1 * yi + z2
        z2 = b2 * xi - a2 * yi
        y[i] = yi
    return y


def process_metallic_dsp(
    pcm: np.ndarray,
    sample_rate: int = 24000,
    params: MetallicDspParams | None = None,
) -> np.ndarray:
    p = params or PRESETS["ultron_metallic"]
    x = np.asarray(pcm, dtype=np.float32).flatten()
    if x.size == 0:
        return x

    # 1. Pitch + formant ratio shift
    formant_factor = 2.0 ** (p.formant_shift_semitones / 24.0)
    ratio = max(0.62, min(1.38, p.pitch_ratio * (0.85 + 0.15 * formant_factor)))
    idx = (np.arange(x.size, dtype=np.float32) * ratio) % x.size
    i0 = np.floor(idx).astype(np.int32)
    i1 = (i0 + 1) % x.size
    frac = idx - i0
    sig = x[i0] * (1.0 - frac) + x[i1] * frac

    # 2. Ring modulation
    if p.ring_mod_depth > 0.001:
        t = np.arange(sig.size, dtype=np.float32) / float(sample_rate)
        carrier = np.sin(2.0 * math.pi * p.ring_mod_freq_hz * t)
        sig = sig * (1.0 - p.ring_mod_depth) + sig * carrier * p.ring_mod_depth

    # 3. Detuned second voice layer
    if p.double_layer_mix > 0.001:
        dbl_delay = max(8, int(round((p.double_layer_delay_ms / 1000.0) * sample_rate)))
        d_idx = np.maximum(0, np.arange(sig.size) - dbl_delay)
        d_idx = (d_idx * p.double_layer_ratio).astype(np.int32) % sig.size
        sig = sig + sig[d_idx] * p.double_layer_mix

    # 4. Short comb filter (5..15 ms) for hollow metallic resonance
    comb_delay = max(16, int(round((max(5.0, min(15.0, p.comb_delay_ms)) / 1000.0) * sample_rate)))
    comb_buf = np.zeros(comb_delay, dtype=np.float32)
    comb_out = np.empty_like(sig)
    fb = max(0.0, min(0.82, p.comb_feedback))
    for i in range(sig.size):
        ci = i % comb_delay
        val = float(sig[i]) + float(comb_buf[ci]) * fb
        comb_buf[ci] = max(-0.96, min(0.96, val))
        comb_out[i] = val
    sig = sig * (1.0 - p.comb_mix * 0.65) + comb_out * p.comb_mix

    # 5. Subtle bit-crush + soft tanh saturation
    if p.bit_depth < 16:
        levels = float(2 ** (max(4, p.bit_depth) - 1))
        sig = np.round(sig * levels) / levels
    drive = max(1.0, min(4.0, p.saturation_drive))
    sig = np.tanh(sig * drive) / math.tanh(drive)

    # 6. Tight small-room metal reverb
    if p.reverb_mix > 0.001:
        wet = np.zeros_like(sig)
        for ms, gain in ((17.0, 0.44), (23.0, 0.34), (31.0, 0.24)):
            d = max(16, int(round((ms / 1000.0) * sample_rate)))
            if d < sig.size:
                wet[d:] += sig[:-d] * gain
        sig = sig * (1.0 - p.reverb_mix * 0.4) + wet * p.reverb_mix

    # 7. EQ (low-mid warmth, vocal presence, high metallic sheen)
    sig = _peaking_eq(sig, 320.0, 1.1, p.eq_low_mid_db, sample_rate)
    sig = _peaking_eq(sig, 3000.0, 1.2, p.eq_presence_db, sample_rate)
    sig = _peaking_eq(sig, 7500.0, 0.9, p.eq_high_sheen_db, sample_rate)

    # 8. Volume + guaranteed soft limiter
    gain = max(0.0, min(1.2, p.volume)) * (10.0 ** (-1.5 / 20.0))
    return _soft_limit(sig * gain)


def list_presets() -> dict[str, dict]:
    return {k: asdict(v) for k, v in PRESETS.items()}
