import numpy as np
from audio_engine.dsp import PRESETS, process_metallic_dsp
from audio_engine.engine import AudioEngine


def test_python_metallic_dsp_no_clipping():
    sr = 24000
    t = np.linspace(0, 0.5, int(sr * 0.5), endpoint=False, dtype=np.float32)
    dry = 0.8 * np.sin(2 * np.pi * 150 * t) + 0.4 * np.sin(2 * np.pi * 300 * t)
    for name, params in PRESETS.items():
        wet = process_metallic_dsp(dry, sr, params)
        assert wet.size == dry.size
        assert np.all(np.isfinite(wet)), f"non-finite sample in {name}"
        assert float(np.max(np.abs(wet))) <= 0.961, f"clipping in {name}"


def test_python_barge_in_flushes_queue():
    engine = AudioEngine()
    dry = np.ones(4000, dtype=np.float32) * 0.3
    engine.crossfade_append(dry)
    engine.crossfade_append(dry)
    engine.playing = True
    ms = engine.trigger_barge_in()
    assert ms < 150.0
    assert len(engine.tts_queue) == 0
    assert engine.playing is False
