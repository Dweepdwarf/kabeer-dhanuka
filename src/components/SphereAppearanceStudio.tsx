import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  Check,
  Lock,
  Pencil,
  RotateCcw,
  Shuffle,
  Sparkles,
  Trash2,
  Unlock,
} from 'lucide-react';
import { EMOTION_LIST, getEmotionProfile } from '../controllers/EmotionController';
import {
  AUTONOMOUS_THEMES,
  createDefaultLayerConfigs,
  evaluatePaletteComposition,
  generateAutonomousPalette,
  generateHarmoniousPalette,
  hexToRgb,
  hslToRgb,
  isHexValid,
  normalizeHex,
  rgbToHex,
  rgbToHsl,
  SIGNATURE_PURPLE_PALETTE,
  SPHERE_LAYER_META,
  syncLayersToPalette,
} from '../services/colorIntelligence';
import { normalizeCustomPalette } from '../services/spherePalette';
import type {
  EmotionKey,
  JarvisSettings,
  SavedSpherePalette,
  SphereColorHarmony,
  SphereColorMode,
  SphereCustomPalette,
  SphereGradientMode,
  SphereLayerConfig,
  SphereLayerKey,
  SphereState,
} from '../types/jarvis';
import { AtomicSphere } from './sphere/AtomicSphere';

interface SphereAppearanceStudioProps {
  settings: JarvisSettings;
  liveEmotion: EmotionKey;
  sphereState: SphereState;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onRunSphereCommand?: (prompt: string) => string | null;
}

const COLOR_MODES: Array<{ key: SphereColorMode; label: string }> = [
  { key: 'automatic', label: 'Automatic' },
  { key: 'single', label: 'Single' },
  { key: 'dual', label: 'Dual' },
  { key: 'multi', label: 'Multi' },
  { key: 'gradient', label: 'Gradient' },
  { key: 'custom', label: 'Custom' },
  { key: 'emotion', label: 'Emotion' },
];

const HARMONIES: Array<{ key: SphereColorHarmony; label: string }> = [
  { key: 'analogous', label: 'Analogous' },
  { key: 'monochromatic', label: 'Monochromatic' },
  { key: 'complementary', label: 'Complementary' },
  { key: 'split-complementary', label: 'Split-Comp' },
  { key: 'triadic', label: 'Triadic' },
  { key: 'tetradic', label: 'Tetradic' },
];

const GRADIENT_MODES: Array<{ key: SphereGradientMode; label: string }> = [
  { key: 'radial', label: 'Radial' },
  { key: 'linear', label: 'Linear' },
  { key: 'animated', label: 'Animated' },
];

const LAYER_SLIDERS: Array<{
  key: Exclude<keyof SphereLayerConfig, 'color'>;
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
}> = [
  { key: 'brightness', label: 'Brightness', min: 0.2, max: 1.8, step: 0.05 },
  { key: 'saturation', label: 'Saturation', min: 0, max: 1.6, step: 0.05 },
  { key: 'opacity', label: 'Opacity', min: 0.05, max: 1.0, step: 0.05 },
  { key: 'glowIntensity', label: 'Glow intensity', min: 0, max: 1.8, step: 0.05 },
  { key: 'density', label: 'Density', min: 0.2, max: 1.0, step: 0.05 },
  { key: 'speed', label: 'Speed', min: 0.2, max: 2.2, step: 0.05 },
  { key: 'rotation', label: 'Rotation', min: 0.1, max: 2.2, step: 0.05 },
  { key: 'animationIntensity', label: 'Motion intensity', min: 0.1, max: 1.8, step: 0.05 },
  { key: 'transitionDuration', label: 'Transition (s)', min: 0.15, max: 2.4, step: 0.05, unit: 's' },
];

export const SphereAppearanceStudio: React.FC<SphereAppearanceStudioProps> = ({
  settings,
  liveEmotion,
  sphereState,
  onUpdateSettings,
  onRunSphereCommand,
}) => {
  const appearance = settings.sphereAppearance;
  const activePalette = normalizeCustomPalette(settings.sphereCustomPalette, SIGNATURE_PURPLE_PALETTE);

  const [selectedLayer, setSelectedLayer] = useState<SphereLayerKey>('middleParticles');
  const [commandInput, setCommandInput] = useState('');
  const [commandFeedback, setCommandFeedback] = useState<string | null>(null);
  const [hexDraft, setHexDraft] = useState(appearance.layers[selectedLayer]?.color ?? activePalette.primary);
  const [paletteNameDraft, setPaletteNameDraft] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [genSeed, setGenSeed] = useState(1);

  // Isolated manual emotion preview (does NOT alter live autonomous state)
  const [previewEmotion, setPreviewEmotion] = useState<EmotionKey>(liveEmotion);
  const [blendEmotion, setBlendEmotion] = useState<EmotionKey | null>(appearance.blendEmotion);
  const [blendAmount, setBlendAmount] = useState<number>(appearance.blendAmount ?? 0.35);

  const layerMeta = SPHERE_LAYER_META.find((m) => m.key === selectedLayer) ?? SPHERE_LAYER_META[2];
  const layerCfg = appearance.layers[selectedLayer] ?? createDefaultLayerConfigs(activePalette)[selectedLayer];

  const layerRgb = useMemo(() => hexToRgb(layerCfg.color), [layerCfg.color]);
  const layerHsl = useMemo(() => rgbToHsl(layerRgb), [layerRgb]);

  const report = useMemo(
    () => evaluatePaletteComposition(activePalette, appearance.harmony),
    [activePalette, appearance.harmony],
  );

  const selectLayer = (key: SphereLayerKey) => {
    setSelectedLayer(key);
    setHexDraft(appearance.layers[key]?.color ?? activePalette.primary);
  };

  const updateAppearance = (patch: Partial<typeof appearance>, extraSettings?: Partial<JarvisSettings>) => {
    onUpdateSettings({
      ...extraSettings,
      sphereAppearance: {
        ...appearance,
        ...patch,
      },
    });
  };

  const updateLayer = (key: SphereLayerKey, patch: Partial<SphereLayerConfig>) => {
    const nextLayer = { ...appearance.layers[key], ...patch };
    const nextLayers = { ...appearance.layers, [key]: nextLayer };
    const slot = SPHERE_LAYER_META.find((m) => m.key === key)?.paletteSlot;
    const nextPalette: SphereCustomPalette =
      patch.color && slot ? { ...activePalette, [slot]: normalizeHex(patch.color) } : activePalette;

    updateAppearance(
      {
        mode: appearance.mode === 'automatic' || appearance.mode === 'emotion' ? 'custom' : appearance.mode,
        priority: appearance.locked ? 'locked' : 'command',
        layers: nextLayers,
      },
      {
        sphereColorMode: appearance.mode === 'automatic' || appearance.mode === 'emotion' ? 'custom' : settings.sphereColorMode,
        sphereCustomPalette: nextPalette,
      },
    );
  };

  const handleApplyPreset = (preset: {
    name: string;
    palette: SphereCustomPalette;
    harmony?: SphereColorHarmony;
    gradientMode?: SphereGradientMode;
    gradientStops?: string[];
    reasoning?: string;
    glowIntensity?: number;
    orbitalSpeed?: number;
  }) => {
    const norm = normalizeCustomPalette(preset.palette, SIGNATURE_PURPLE_PALETTE);
    const mode: SphereColorMode = preset.gradientMode === 'animated' ? 'gradient' : 'custom';
    updateAppearance(
      {
        mode,
        priority: appearance.locked ? 'locked' : 'saved',
        activePaletteName: preset.name,
        harmony: preset.harmony ?? 'analogous',
        gradientMode: preset.gradientMode ?? appearance.gradientMode,
        gradientStops: preset.gradientStops ?? [norm.secondary, norm.primary, norm.core, norm.highlight],
        glowIntensity: preset.glowIntensity ?? appearance.glowIntensity,
        orbitalSpeed: preset.orbitalSpeed ?? appearance.orbitalSpeed,
        layers: syncLayersToPalette(appearance.layers, norm),
        lastReasoning:
          preset.reasoning ??
          `Applied ${preset.name} palette across all 12 sphere layers with balanced dark-mode contrast.`,
      },
      {
        sphereColorMode: mode,
        sphereCustomPalette: norm,
      },
    );
    setHexDraft(syncLayersToPalette(appearance.layers, norm)[selectedLayer].color);
  };

  const handleHarmonyChange = (harmony: SphereColorHarmony) => {
    const gen = generateHarmoniousPalette(activePalette.primary, harmony);
    updateAppearance(
      {
        mode: appearance.mode === 'automatic' ? 'custom' : appearance.mode,
        harmony,
        gradientStops: gen.gradientStops,
        layers: syncLayersToPalette(appearance.layers, gen.palette),
        lastReasoning: gen.reasoning,
      },
      {
        sphereColorMode: appearance.mode === 'automatic' ? 'custom' : settings.sphereColorMode,
        sphereCustomPalette: gen.palette,
      },
    );
    setHexDraft(syncLayersToPalette(appearance.layers, gen.palette)[selectedLayer].color);
  };

  const handleGenerateAutonomous = () => {
    const nextSeed = genSeed + 1;
    setGenSeed(nextSeed);
    const gen = generateAutonomousPalette({ seed: nextSeed });
    handleApplyPreset({
      name: gen.name,
      palette: gen.palette,
      harmony: gen.harmony,
      gradientMode: gen.gradientMode,
      gradientStops: gen.gradientStops,
      glowIntensity: gen.glowIntensity,
      orbitalSpeed: gen.orbitalSpeed,
      reasoning: gen.reasoning,
    });
    setCommandFeedback(`Generated "${gen.name}" (${gen.harmony} harmony).`);
  };

  const handleRestorePurple = () => {
    const base = { ...SIGNATURE_PURPLE_PALETTE };
    const defaultLayers = createDefaultLayerConfigs(base);
    updateAppearance(
      {
        mode: 'automatic',
        locked: false,
        priority: 'default',
        activePaletteName: 'Obsidian Violet',
        harmony: 'analogous',
        gradientMode: 'radial',
        gradientStops: ['#2E1065', '#7C3AED', '#A78BFA', '#E9D5FF'],
        glowIntensity: 1.0,
        orbitalSpeed: 1.0,
        particleDensity: 1.0,
        animationIntensity: 1.0,
        transitionSpeed: 1.0,
        layers: defaultLayers,
        lastReasoning:
          'Restored signature Obsidian Violet identity tuned for calm futuristic legibility on matte black.',
      },
      {
        sphereColorMode: 'automatic',
        sphereCustomPalette: base,
      },
    );
    setHexDraft(defaultLayers[selectedLayer].color);
    setCommandFeedback('Restored signature Obsidian Violet appearance.');
  };

  const handleSavePalette = () => {
    const clean = paletteNameDraft.trim() || `${appearance.activePaletteName} Copy`;
    const entry: SavedSpherePalette = {
      id: `pal-${Date.now()}`,
      name: clean,
      palette: { ...activePalette },
      mode: appearance.mode,
      harmony: appearance.harmony,
      gradientMode: appearance.gradientMode,
      gradientStops: [...appearance.gradientStops],
      layers: JSON.parse(JSON.stringify(appearance.layers)),
      reasoning: appearance.lastReasoning,
      createdAtIso: new Date().toISOString(),
    };
    onUpdateSettings({
      savedPalettes: [entry, ...(settings.savedPalettes ?? [])],
    });
    setPaletteNameDraft('');
    setCommandFeedback(`Saved "${clean}" to palette library.`);
  };

  const handleApplySaved = (saved: SavedSpherePalette) => {
    const norm = normalizeCustomPalette(saved.palette, SIGNATURE_PURPLE_PALETTE);
    const syncedBase = syncLayersToPalette(appearance.layers, norm);
    const nextLayers = { ...syncedBase };
    if (saved.layers) {
      for (const meta of SPHERE_LAYER_META) {
        const partial = saved.layers[meta.key];
        if (partial) {
          nextLayers[meta.key] = { ...syncedBase[meta.key], ...partial };
        }
      }
    }
    const nextMode = saved.mode ?? 'custom';
    updateAppearance(
      {
        mode: nextMode,
        priority: appearance.locked ? 'locked' : 'saved',
        activePaletteName: saved.name,
        harmony: saved.harmony ?? appearance.harmony,
        gradientMode: saved.gradientMode ?? appearance.gradientMode,
        gradientStops: saved.gradientStops ?? [norm.secondary, norm.primary, norm.core, norm.highlight],
        layers: nextLayers,
        lastReasoning: saved.reasoning ?? `Loaded saved palette "${saved.name}".`,
      },
      {
        sphereColorMode: nextMode,
        sphereCustomPalette: norm,
      },
    );
    setCommandFeedback(`Applied saved palette "${saved.name}".`);
  };

  const handleRenameSaved = (id: string) => {
    const clean = renameText.trim();
    if (!clean) {
      setRenamingId(null);
      return;
    }
    onUpdateSettings({
      savedPalettes: (settings.savedPalettes ?? []).map((p) =>
        p.id === id ? { ...p, name: clean } : p,
      ),
    });
    setRenamingId(null);
    setRenameText('');
  };

  const handleDeleteSaved = (id: string) => {
    onUpdateSettings({
      savedPalettes: (settings.savedPalettes ?? []).filter((p) => p.id !== id),
    });
  };

  const handleRunCommand = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = commandInput.trim();
    if (!clean) return;
    if (onRunSphereCommand) {
      const reply = onRunSphereCommand(clean);
      setCommandFeedback(
        reply ?? 'Try e.g. "Make yourself purple and silver", "Set core colour to #8B5CF6", or "Give yourself an aurora appearance".',
      );
      if (reply) setCommandInput('');
    }
  };

  const previewEmoProfile = getEmotionProfile(previewEmotion);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_310px]">
      {/* Left: Studio Controls */}
      <div className="space-y-6">
        {/* Natural Language / HEX Command Bar */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-medium text-[#F2F2F5]">Natural language colour command</h2>
              <p className="mt-0.5 text-[12px] text-[#8B8B96]">
                Direct Three.js updates from plain English or HEX codes.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  updateAppearance({
                    locked: !appearance.locked,
                    priority: !appearance.locked ? 'locked' : 'command',
                  })
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                  appearance.locked
                    ? 'border-[var(--jarvis-accent)]/50 bg-[var(--jarvis-accent)]/15 text-[var(--jarvis-accent-tint)]'
                    : 'border-white/[0.08] text-[#A1A1AA] hover:border-white/[0.2] hover:text-[#F2F2F5]'
                }`}
              >
                {appearance.locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                {appearance.locked ? 'Locked' : 'Lock palette'}
              </button>
              <button
                type="button"
                onClick={handleRestorePurple}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] px-2.5 py-1.5 text-[11px] text-[#A1A1AA] hover:border-white/[0.2] hover:text-[#F2F2F5]"
              >
                <RotateCcw className="h-3 w-3" />
                Restore purple
              </button>
            </div>
          </div>

          <form onSubmit={handleRunCommand} className="flex gap-2">
            <input
              type="text"
              value={commandInput}
              onChange={(e) => setCommandInput(e.target.value)}
              placeholder='Try "Set the core colour to #8B5CF6" or "Aurora appearance"'
              className="h-9 min-w-0 flex-1 rounded-xl border border-white/[0.09] bg-[#050507] px-3 text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[var(--jarvis-accent)]/60"
            />
            <button
              type="submit"
              className="rounded-xl bg-[#F2F2F5] px-4 text-[12px] font-medium text-[#050507] hover:bg-white shrink-0"
            >
              Apply
            </button>
          </form>

          {commandFeedback && (
            <p className="text-[11.5px] leading-relaxed text-[#C4B5FD]">{commandFeedback}</p>
          )}
        </section>

        {/* Colour Mode & Autonomous Generation */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-medium text-[#F2F2F5]">Colour mode &amp; harmony</h2>
              <p className="mt-0.5 text-[12px] text-[#8B8B96]">
                Switch between autonomous purple-anchored emotions, custom harmonies, or multi-stop gradients.
              </p>
            </div>
            <button
              type="button"
              onClick={handleGenerateAutonomous}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#14141C] px-3 py-1.5 text-[12px] font-medium text-[#F2F2F5] hover:border-[var(--jarvis-accent)]/60"
            >
              <Shuffle className="h-3.5 w-3.5 text-[var(--jarvis-accent-soft)]" />
              Generate palette
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {COLOR_MODES.map((m) => {
              const active = appearance.mode === m.key;
              return (
                <button
                  key={m.key}
                  type="button"
                  onClick={() =>
                    updateAppearance(
                      { mode: m.key, priority: m.key === 'automatic' ? 'autonomous' : 'command' },
                      { sphereColorMode: m.key },
                    )
                  }
                  className={`rounded-lg border px-3 py-1.5 text-[12px] transition-colors ${
                    active
                      ? 'border-[var(--jarvis-accent)]/60 bg-[var(--jarvis-accent)]/15 text-[#F2F2F5]'
                      : 'border-white/[0.06] text-[#8B8B96] hover:border-white/[0.16] hover:text-[#F2F2F5]'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>

          <div className="border-t border-white/[0.06] pt-4">
            <div className="mb-2 text-[11px] uppercase tracking-[0.08em] text-[#6E6E7A]">
              OKLCH Harmony scheme
            </div>
            <div className="flex flex-wrap gap-1.5">
              {HARMONIES.map((h) => {
                const active = appearance.harmony === h.key;
                return (
                  <button
                    key={h.key}
                    type="button"
                    onClick={() => handleHarmonyChange(h.key)}
                    className={`rounded-lg border px-2.5 py-1 text-[11.5px] transition-colors ${
                      active
                        ? 'border-white/[0.25] bg-white/[0.08] text-[#F2F2F5]'
                        : 'border-white/[0.06] text-[#8B8B96] hover:border-white/[0.14]'
                    }`}
                  >
                    {h.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-white/[0.06] pt-4">
            <div className="mb-2.5 text-[11px] uppercase tracking-[0.08em] text-[#6E6E7A]">
              Curated atmosphere presets
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {AUTONOMOUS_THEMES.map((theme) => {
                const active = appearance.activePaletteName === theme.name;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => handleApplyPreset(theme)}
                    className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      active
                        ? 'border-[var(--jarvis-accent)]/55 bg-[#14141D] text-[#F2F2F5]'
                        : 'border-white/[0.06] text-[#A1A1AA] hover:border-white/[0.15]'
                    }`}
                  >
                    <span
                      className="h-5 w-5 shrink-0 rounded-full border border-white/[0.16]"
                      style={{
                        background: `radial-gradient(circle at 30% 30%, ${theme.palette.highlight}, ${theme.palette.primary} 58%, ${theme.palette.secondary})`,
                      }}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-medium text-[#F2F2F5]">
                        {theme.name}
                      </div>
                      <div className="truncate text-[10.5px] text-[#6E6E7A]">{theme.description}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Gradient Editor */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-medium text-[#F2F2F5]">Gradient editor</h2>
              <p className="mt-0.5 text-[12px] text-[#8B8B96]">
                Configure radial, linear, or animated multi-stop shading across particle shells.
              </p>
            </div>
            <div className="flex gap-1 rounded-lg border border-white/[0.08] bg-[#050507] p-0.5">
              {GRADIENT_MODES.map((gm) => (
                <button
                  key={gm.key}
                  type="button"
                  onClick={() =>
                    updateAppearance(
                      { mode: 'gradient', gradientMode: gm.key },
                      { sphereColorMode: 'gradient' },
                    )
                  }
                  className={`rounded-md px-2.5 py-1 text-[11px] transition-colors ${
                    appearance.gradientMode === gm.key && appearance.mode === 'gradient'
                      ? 'bg-[#1B1B26] text-[#F2F2F5]'
                      : 'text-[#8B8B96] hover:text-[#F2F2F5]'
                  }`}
                >
                  {gm.label}
                </button>
              ))}
            </div>
          </div>

          <div
            className="h-3 w-full rounded-full border border-white/[0.08]"
            style={{
              background: `linear-gradient(90deg, ${appearance.gradientStops.join(', ')})`,
            }}
          />

          <div className="flex flex-wrap items-center gap-3">
            {appearance.gradientStops.map((stop, idx) => (
              <label key={idx} className="flex items-center gap-2 text-[11.5px] text-[#A1A1AA]">
                <input
                  type="color"
                  value={normalizeHex(stop)}
                  onChange={(e) => {
                    const nextStops = [...appearance.gradientStops];
                    nextStops[idx] = e.target.value.toUpperCase();
                    updateAppearance(
                      { mode: 'gradient', gradientStops: nextStops },
                      { sphereColorMode: 'gradient' },
                    );
                  }}
                  className="h-7 w-7 cursor-pointer rounded border border-white/[0.12] bg-transparent"
                />
                <span className="font-mono text-[11px]">{normalizeHex(stop)}</span>
              </label>
            ))}
          </div>

          <label className="block">
            <div className="flex justify-between text-[12px]">
              <span className="text-[#A1A1AA]">Gradient flow speed</span>
              <span className="font-mono text-[#F2F2F5] tabular-nums">
                {appearance.gradientSpeed.toFixed(2)}×
              </span>
            </div>
            <input
              type="range"
              min={0.1}
              max={2.2}
              step={0.05}
              value={appearance.gradientSpeed}
              onChange={(e) => updateAppearance({ gradientSpeed: parseFloat(e.target.value) })}
              className="mt-2 w-full"
            />
          </label>
        </section>

        {/* 12-Layer Editor */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-medium text-[#F2F2F5]">12-layer sphere editor</h2>
              <p className="mt-0.5 text-[12px] text-[#8B8B96]">
                Fine-tune colour (HEX / RGB / HSL), luminance, opacity, density, and motion for each visual layer.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const defaults = createDefaultLayerConfigs(activePalette)[selectedLayer];
                updateLayer(selectedLayer, defaults);
                setHexDraft(defaults.color);
              }}
              className="text-[11px] text-[#8B8B96] hover:text-[#F2F2F5]"
            >
              Reset layer
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-4">
            {SPHERE_LAYER_META.map((meta) => {
              const active = selectedLayer === meta.key;
              const col = appearance.layers[meta.key]?.color ?? activePalette[meta.paletteSlot];
              return (
                <button
                  key={meta.key}
                  type="button"
                  onClick={() => selectLayer(meta.key)}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-[11.5px] transition-colors ${
                    active
                      ? 'border-[var(--jarvis-accent)]/60 bg-[#151520] text-[#F2F2F5]'
                      : 'border-white/[0.06] text-[#9A9AA6] hover:border-white/[0.14] hover:text-[#F2F2F5]'
                  }`}
                >
                  <span
                    className="h-3 w-3 shrink-0 rounded-full border border-white/[0.2]"
                    style={{ backgroundColor: col }}
                  />
                  <span className="truncate">{meta.shortLabel}</span>
                </button>
              );
            })}
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#060609] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[13px] font-medium text-[#F2F2F5]">{layerMeta.label}</div>
                <div className="text-[11px] text-[#6E6E7A]">{layerMeta.description}</div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={normalizeHex(layerCfg.color)}
                  onChange={(e) => {
                    const hex = e.target.value.toUpperCase();
                    setHexDraft(hex);
                    updateLayer(selectedLayer, { color: hex });
                  }}
                  aria-label={`${layerMeta.label} colour picker`}
                  className="h-8 w-8 cursor-pointer rounded border border-white/[0.14] bg-transparent"
                />
                <input
                  type="text"
                  value={hexDraft}
                  onChange={(e) => {
                    const val = e.target.value;
                    setHexDraft(val);
                    if (isHexValid(val)) {
                      updateLayer(selectedLayer, { color: normalizeHex(val) });
                    }
                  }}
                  aria-label={`${layerMeta.label} HEX value`}
                  className="h-8 w-24 rounded-lg border border-white/[0.1] bg-[#0E0E14] px-2 font-mono text-[12px] text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]/60"
                />
              </div>
            </div>

            {/* RGB & HSL precise numeric inputs */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 text-[11px]">
              {(['r', 'g', 'b'] as const).map((ch) => (
                <label key={ch} className="block">
                  <span className="uppercase text-[#6E6E7A]">{ch}</span>
                  <input
                    type="number"
                    min={0}
                    max={255}
                    value={layerRgb[ch]}
                    onChange={(e) => {
                      const v = Math.min(255, Math.max(0, Number(e.target.value) || 0));
                      const hex = rgbToHex({ ...layerRgb, [ch]: v });
                      setHexDraft(hex);
                      updateLayer(selectedLayer, { color: hex });
                    }}
                    className="mt-1 h-7 w-full rounded border border-white/[0.08] bg-[#0E0E14] px-2 font-mono text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]/50"
                  />
                </label>
              ))}
              {([
                { k: 'h', label: 'H°', max: 360 },
                { k: 's', label: 'S%', max: 100 },
                { k: 'l', label: 'L%', max: 100 },
              ] as const).map((ch) => (
                <label key={ch.k} className="block">
                  <span className="text-[#6E6E7A]">{ch.label}</span>
                  <input
                    type="number"
                    min={0}
                    max={ch.max}
                    value={Math.round(layerHsl[ch.k])}
                    onChange={(e) => {
                      const v = Math.min(ch.max, Math.max(0, Number(e.target.value) || 0));
                      const rgb = hslToRgb({ ...layerHsl, [ch.k]: v });
                      const hex = rgbToHex(rgb);
                      setHexDraft(hex);
                      updateLayer(selectedLayer, { color: hex });
                    }}
                    className="mt-1 h-7 w-full rounded border border-white/[0.08] bg-[#0E0E14] px-2 font-mono text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]/50"
                  />
                </label>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-3 pt-1">
              {LAYER_SLIDERS.map((sl) => (
                <label key={sl.key} className="block">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#9A9AA6]">{sl.label}</span>
                    <span className="font-mono text-[#E4E4EA] tabular-nums">
                      {layerCfg[sl.key].toFixed(2)}
                      {sl.unit ?? ''}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={sl.min}
                    max={sl.max}
                    step={sl.step}
                    value={layerCfg[sl.key]}
                    onChange={(e) =>
                      updateLayer(selectedLayer, { [sl.key]: parseFloat(e.target.value) })
                    }
                    className="mt-1.5 w-full"
                  />
                </label>
              ))}
            </div>
          </div>
        </section>

        {/* Saved Palette Library */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-4">
          <h2 className="text-[14px] font-medium text-[#F2F2F5]">Palette library</h2>
          <div className="flex gap-2">
            <input
              type="text"
              value={paletteNameDraft}
              onChange={(e) => setPaletteNameDraft(e.target.value)}
              placeholder="Name current palette…"
              className="h-9 min-w-0 flex-1 rounded-xl border border-white/[0.09] bg-[#050507] px-3 text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[var(--jarvis-accent)]/60"
            />
            <button
              type="button"
              onClick={handleSavePalette}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#14141D] px-3.5 text-[12px] font-medium text-[#F2F2F5] hover:border-[var(--jarvis-accent)]/60 shrink-0"
            >
              <Bookmark className="h-3.5 w-3.5 text-[var(--jarvis-accent-soft)]" />
              Save
            </button>
          </div>

          {(settings.savedPalettes ?? []).length === 0 ? (
            <p className="text-[12px] text-[#6E6E7A]">
              No saved palettes yet. Design a look above or run a colour command, then save it here.
            </p>
          ) : (
            <div className="space-y-2">
              {(settings.savedPalettes ?? []).map((saved) => (
                <div
                  key={saved.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#07070B] px-3.5 py-2.5"
                >
                  <button
                    type="button"
                    onClick={() => handleApplySaved(saved)}
                    className="flex items-center gap-3 text-left min-w-0 flex-1"
                  >
                    <span
                      className="h-5 w-5 shrink-0 rounded-full border border-white/[0.16]"
                      style={{
                        background: `radial-gradient(circle at 30% 30%, ${saved.palette.highlight}, ${saved.palette.primary} 58%, ${saved.palette.secondary})`,
                      }}
                    />
                    {renamingId === saved.id ? (
                      <input
                        type="text"
                        value={renameText}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenameText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleRenameSaved(saved.id);
                        }}
                        className="h-6 rounded border border-white/[0.18] bg-[#111118] px-2 text-[12px] text-[#F2F2F5] outline-none"
                        autoFocus
                      />
                    ) : (
                      <div className="min-w-0">
                        <div className="truncate text-[12px] font-medium text-[#F2F2F5]">
                          {saved.name}
                        </div>
                        <div className="text-[10.5px] text-[#6E6E7A]">
                          {saved.harmony ?? 'custom'}
                          {saved.createdAtIso
                            ? ` · ${new Date(saved.createdAtIso).toLocaleDateString()}`
                            : ''}
                        </div>
                      </div>
                    )}
                  </button>

                  <div className="flex items-center gap-1">
                    {renamingId === saved.id ? (
                      <button
                        type="button"
                        onClick={() => handleRenameSaved(saved.id)}
                        className="rounded-lg p-1.5 text-emerald-300 hover:bg-white/[0.05]"
                        aria-label="Confirm rename"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(saved.id);
                          setRenameText(saved.name);
                        }}
                        className="rounded-lg p-1.5 text-[#8B8B96] hover:bg-white/[0.05] hover:text-[#F2F2F5]"
                        aria-label={`Rename ${saved.name}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteSaved(saved.id)}
                      className="rounded-lg p-1.5 text-[#8B8B96] hover:bg-red-500/15 hover:text-red-300"
                      aria-label={`Delete ${saved.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Manual Emotion Preview & Blend */}
        <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-4">
          <div>
            <h2 className="text-[14px] font-medium text-[#F2F2F5]">Emotion expression preview &amp; blend</h2>
            <p className="mt-0.5 text-[12px] text-[#8B8B96]">
              Preview any of the 22 emotions + Neutral baseline and optionally blend a secondary emotion on the live preview sphere.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-[12px]">
              <span className="text-[#9A9AA6]">Primary preview emotion</span>
              <select
                value={previewEmotion}
                onChange={(e) => setPreviewEmotion(e.target.value as EmotionKey)}
                className="mt-1.5 h-9 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 text-[12px] text-[#F2F2F5] outline-none"
              >
                {EMOTION_LIST.map((e) => (
                  <option key={e.key} value={e.key}>
                    {e.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[12px]">
              <span className="text-[#9A9AA6]">Blend secondary emotion</span>
              <select
                value={blendEmotion ?? ''}
                onChange={(e) => {
                  const val = (e.target.value || null) as EmotionKey | null;
                  setBlendEmotion(val);
                  updateAppearance({ blendEmotion: val });
                }}
                className="mt-1.5 h-9 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 text-[12px] text-[#F2F2F5] outline-none"
              >
                <option value="">None</option>
                {EMOTION_LIST.map((e) => (
                  <option key={e.key} value={e.key}>
                    {e.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {blendEmotion && (
            <label className="block">
              <div className="flex justify-between text-[11.5px]">
                <span className="text-[#9A9AA6]">Blend amount</span>
                <span className="font-mono text-[#F2F2F5]">{Math.round(blendAmount * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={blendAmount}
                onChange={(e) => {
                  const next = parseFloat(e.target.value);
                  setBlendAmount(next);
                  updateAppearance({ blendAmount: next });
                }}
                className="mt-1.5 w-full"
              />
            </label>
          )}
        </section>
      </div>

      {/* Right: Sticky Live Preview + Colour Theory Readout */}
      <div className="space-y-4 h-fit lg:sticky lg:top-6">
        <div className="flex flex-col items-center rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5">
          <div className="w-full aspect-square max-w-[268px]">
            <AtomicSphere
              emotion={previewEmotion}
              state={sphereState}
              sizeMultiplier={settings.sphereSize}
              animationSpeed={settings.animationSpeed}
              brightness={settings.sphereBrightness}
              sphereOpacity={settings.sphereOpacity}
              energyPulse={settings.sphereEnergyPulse}
              colorMode={appearance.mode}
              customPalette={activePalette}
              appearance={appearance}
              blendEmotion={blendEmotion}
              blendAmount={blendAmount}
              performanceMode={appearance.performanceMode}
              particleQuality={settings.particleQuality}
              reducedMotion={settings.reducedMotion}
              cursorFollow={settings.cursorFollowEnabled}
              mouseSensitivity={settings.mouseSensitivity}
              variant="preview"
            />
          </div>
          <div className="mt-2 text-center">
            <div className="text-[13px] font-medium text-[#F2F2F5]">
              {appearance.activePaletteName}
            </div>
            <div className="mt-0.5 text-[11px] text-[#6E6E7A]">
              {appearance.mode} · {appearance.harmony} · {previewEmoProfile.label}
              {appearance.locked ? ' · Locked' : ''}
            </div>
          </div>
        </div>

        {/* Colour Theory & Composition Explanation */}
        <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-3">
          <div className="flex items-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--jarvis-accent-soft)]" />
            <span>Composition analysis</span>
          </div>
          <p className="text-[12px] leading-relaxed text-[#A1A1AA]">{appearance.lastReasoning}</p>
          <p className="text-[11.5px] leading-relaxed text-[#8B8B96]">{report.summary}</p>

          <div className="grid grid-cols-2 gap-2 border-t border-white/[0.06] pt-3 text-[11px]">
            <div>
              <span className="text-[#6E6E7A]">Temperature</span>
              <div className="text-[#E4E4EA] capitalize">
                {report.temperature} · ~{report.estimatedKelvin}K
              </div>
            </div>
            <div>
              <span className="text-[#6E6E7A]">Dark suitability</span>
              <div className="text-[#E4E4EA] capitalize">{report.darkSuitability}</div>
            </div>
            <div>
              <span className="text-[#6E6E7A]">Core contrast</span>
              <div className="font-mono text-[#E4E4EA]">{report.coreContrastOnDark}:1</div>
            </div>
            <div>
              <span className="text-[#6E6E7A]">Highlight contrast</span>
              <div className="font-mono text-[#E4E4EA]">{report.highlightContrastOnDark}:1</div>
            </div>
          </div>

          <div className="border-t border-white/[0.06] pt-3 space-y-1.5">
            {report.roleNotes.map((rn) => (
              <div key={rn.role} className="flex items-center gap-2 text-[11px]">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/[0.18]"
                  style={{ backgroundColor: rn.hex }}
                />
                <span className="w-16 text-[#E4E4EA] shrink-0">{rn.role}</span>
                <span className="font-mono text-[#8B8B96] shrink-0">{rn.hex}</span>
                <span className="truncate text-[#5C5C66]">{rn.note}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
