import assert from 'node:assert/strict';
import test from 'node:test';
import {
  additiveMixHex,
  alphaBlendHex,
  createDefaultSphereAppearance,
  evaluatePaletteComposition,
  explainCurrentSphereAppearance,
  generateAutonomousPalette,
  generateHarmoniousPalette,
  getColorTemperature,
  getContrastRatio,
  getPerceptualDeltaE,
  hexToRgb,
  hslToRgb,
  hsvToRgb,
  interpolateOklch,
  oklabToRgb,
  oklchToRgb,
  parseAdvancedSphereCommand,
  rgbToCielab,
  rgbToHex,
  rgbToHsl,
  rgbToHsv,
  rgbToOklab,
  rgbToOklch,
  sampleMultiStopGradient,
  SIGNATURE_PURPLE_PALETTE,
} from './colorIntelligence.ts';
import { normalizeSphereAppearance } from './spherePalette.ts';

test('colour space round-trips stay accurate', () => {
  const sample = '#7C3AED';
  const rgb = hexToRgb(sample);
  assert.equal(rgbToHex(rgb), sample);

  const hsl = rgbToHsl(rgb);
  const backHsl = hslToRgb(hsl);
  assert.ok(Math.abs(backHsl.r - rgb.r) <= 1);
  assert.ok(Math.abs(backHsl.g - rgb.g) <= 1);
  assert.ok(Math.abs(backHsl.b - rgb.b) <= 1);

  const hsv = rgbToHsv(rgb);
  const backHsv = hsvToRgb(hsv);
  assert.ok(Math.abs(backHsv.r - rgb.r) <= 1);
  assert.ok(Math.abs(backHsv.g - rgb.g) <= 1);
  assert.ok(Math.abs(backHsv.b - rgb.b) <= 1);

  const lab = rgbToOklab(rgb);
  const backLab = oklabToRgb(lab);
  assert.ok(Math.abs(backLab.r - rgb.r) <= 2);
  assert.ok(Math.abs(backLab.g - rgb.g) <= 2);
  assert.ok(Math.abs(backLab.b - rgb.b) <= 2);

  const lch = rgbToOklch(rgb);
  const backLch = oklchToRgb(lch);
  assert.ok(Math.abs(backLch.r - rgb.r) <= 3);
  assert.ok(Math.abs(backLch.g - rgb.g) <= 3);
  assert.ok(Math.abs(backLch.b - rgb.b) <= 3);

  const cielab = rgbToCielab(rgb);
  assert.ok(cielab.L > 35 && cielab.L < 60);
});

test('contrast, perceptual delta E, temperature, and mixing behave as expected', () => {
  assert.ok(getContrastRatio('#FFFFFF', '#000000') > 20.5);
  assert.equal(getContrastRatio('#7C3AED', '#7C3AED'), 1);
  assert.equal(getPerceptualDeltaE('#7C3AED', '#7C3AED'), 0);
  assert.ok(getPerceptualDeltaE('#7C3AED', '#10B981') > 0.25);

  assert.equal(getColorTemperature('#2563EB').kind, 'cool');
  assert.equal(getColorTemperature('#D97706').kind, 'warm');
  assert.equal(getColorTemperature('#A3A3A3').kind, 'neutral');

  assert.equal(alphaBlendHex('#FFFFFF', '#000000', 0.5), '#808080');
  assert.equal(additiveMixHex('#102030', '#203040'), '#305070');
});

test('OKLCH gradient interpolation and harmonies return valid hex palettes', () => {
  const mid = interpolateOklch('#7C3AED', '#06B6D4', 0.5);
  assert.match(mid, /^#[0-9A-F]{6}$/);

  const stop = sampleMultiStopGradient(['#2E1065', '#7C3AED', '#E9D5FF'], 0.5);
  assert.equal(stop, '#7C3AED');

  for (const harmony of [
    'monochromatic',
    'complementary',
    'analogous',
    'triadic',
    'tetradic',
    'split-complementary',
  ] as const) {
    const gen = generateHarmoniousPalette('#7C3AED', harmony);
    assert.match(gen.palette.primary, /^#[0-9A-F]{6}$/);
    assert.match(gen.palette.core, /^#[0-9A-F]{6}$/);
    assert.ok(gen.gradientStops.length >= 4);
    assert.ok(gen.reasoning.length > 20);
  }

  const report = evaluatePaletteComposition(SIGNATURE_PURPLE_PALETTE, 'analogous');
  assert.ok(report.highlightContrastOnDark > report.primaryContrastOnDark);
  assert.equal(report.roleNotes.length, 5);

  const auto = generateAutonomousPalette({ seed: 3 });
  assert.ok(auto.name.length > 0);
  assert.ok(auto.gradientStops.length >= 4);
});

test('natural language sphere colour and layer commands parse accurately', () => {
  const single = parseAdvancedSphereCommand('Jarvis, become blue.');
  assert.equal(single?.kind, 'set_palette');
  if (single?.kind === 'set_palette') {
    assert.equal(single.mode, 'single');
  }

  const dual = parseAdvancedSphereCommand('Make yourself purple and silver');
  assert.equal(dual?.kind, 'set_palette');

  const multi = parseAdvancedSphereCommand('Mix violet, cyan and pink');
  assert.equal(multi?.kind, 'set_palette');
  if (multi?.kind === 'set_palette') {
    assert.equal(multi.mode, 'multi');
  }

  const hexLayer = parseAdvancedSphereCommand('Set the core colour to #8B5CF6.');
  assert.equal(hexLayer?.kind, 'set_layer_color');
  if (hexLayer?.kind === 'set_layer_color') {
    assert.equal(hexLayer.layer, 'core');
    assert.equal(hexLayer.color, '#8B5CF6');
  }

  const outerLayer = parseAdvancedSphereCommand('Make the outer particles electric blue');
  assert.equal(outerLayer?.kind, 'set_layer_color');
  if (outerLayer?.kind === 'set_layer_color') {
    assert.equal(outerLayer.layer, 'outerParticles');
  }

  const ringLayer = parseAdvancedSphereCommand('Change the orbital rings to rose gold');
  assert.equal(ringLayer?.kind, 'set_layer_color');
  if (ringLayer?.kind === 'set_layer_color') {
    assert.equal(ringLayer.layer, 'orbitalRings');
  }

  const aurora = parseAdvancedSphereCommand('Give yourself an aurora appearance');
  assert.equal(aurora?.kind, 'set_palette');
  if (aurora?.kind === 'set_palette') {
    assert.match(aurora.label, /aurora/i);
  }

  const glow = parseAdvancedSphereCommand('Make the glow softer');
  assert.equal(glow?.kind, 'adjust_scalar');
  if (glow?.kind === 'adjust_scalar') {
    assert.equal(glow.target, 'glow');
    assert.ok(glow.delta < 0);
  }

  const bright = parseAdvancedSphereCommand('Increase the brightness slightly');
  assert.equal(bright?.kind, 'adjust_scalar');
  if (bright?.kind === 'adjust_scalar') {
    assert.equal(bright.target, 'brightness');
    assert.ok(bright.delta > 0);
  }

  assert.equal(parseAdvancedSphereCommand('Lock the palette')?.kind, 'lock_palette');
  assert.equal(parseAdvancedSphereCommand('Unlock the palette')?.kind, 'lock_palette');
  assert.equal(parseAdvancedSphereCommand('Save this palette as Midnight Prism')?.kind, 'save_palette');
  assert.equal(parseAdvancedSphereCommand('Explain your colours')?.kind, 'explain_colors');
  assert.equal(parseAdvancedSphereCommand('Return to your original appearance')?.kind, 'restore_purple');
  assert.equal(parseAdvancedSphereCommand('Return to automatic colors')?.kind, 'reset_emotion');
  assert.equal(parseAdvancedSphereCommand('What is the weather in London?'), null);
});

test('normalizeSphereAppearance safely hydrates partial state with all 12 layers', () => {
  const hydrated = normalizeSphereAppearance({
    mode: 'gradient',
    glowIntensity: 99,
    layers: {
      core: {
        color: '#8B5CF6',
        brightness: 1.4,
        saturation: 1,
        opacity: 0.9,
        glowIntensity: 1.1,
        density: 1,
        speed: 1,
        rotation: 1,
        animationIntensity: 1,
        transitionDuration: 0.6,
      },
    } as never,
  });

  assert.equal(hydrated.mode, 'gradient');
  assert.equal(hydrated.glowIntensity, 2.0);
  assert.equal(Object.keys(hydrated.layers).length, 12);
  assert.equal(hydrated.layers.core.color, '#8B5CF6');
  assert.equal(hydrated.layers.orbitalRings.color, SIGNATURE_PURPLE_PALETTE.orbit);

  const explanation = explainCurrentSphereAppearance(
    createDefaultSphereAppearance(),
    SIGNATURE_PURPLE_PALETTE,
  );
  assert.match(explanation, /Obsidian Violet/);
});
