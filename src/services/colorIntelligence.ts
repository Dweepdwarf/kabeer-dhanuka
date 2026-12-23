/**
 * JARVIS Colour Intelligence Engine
 *
 * Perceptually accurate colour science implemented natively in TypeScript:
 * - RGB <-> HEX <-> HSL <-> HSV <-> Linear RGB <-> OKLab <-> OKLCH <-> CIELAB (D65)
 * - WCAG 2.1 relative luminance & contrast ratios
 * - Perceptual colour difference (Delta E OKLab & CIE76)
 * - Approximate colour temperature (warm / cool / neutral + Kelvin estimate)
 * - Additive light mixing & alpha blending for dark glowing particle interfaces
 * - OKLCH harmony generators (monochromatic, complementary, analogous, triadic,
 *   tetradic, split-complementary)
 * - Multi-stop gradient interpolation in OKLCH space
 * - Autonomous role-based palette generation & aesthetic composition analysis
 * - Natural language colour, theme, HEX, layer-specific, scalar & priority parser
 */

import type {
  EmotionKey,
  SphereAppearanceConfig,
  SphereColorHarmony,
  SphereColorMode,
  SphereCustomPalette,
  SphereGradientMode,
  SphereLayerConfig,
  SphereLayerKey,
} from '../types/jarvis.ts';

export interface RgbColor {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
}

export interface HslColor {
  h: number; // 0..360
  s: number; // 0..100
  l: number; // 0..100
}

export interface HsvColor {
  h: number; // 0..360
  s: number; // 0..100
  v: number; // 0..100
}

export interface OklabColor {
  L: number; // 0..1
  a: number; // ~ -0.4..0.4
  b: number; // ~ -0.4..0.4
}

export interface OklchColor {
  L: number; // 0..1
  C: number; // 0..0.4
  h: number; // 0..360
}

export interface LabColor {
  L: number; // 0..100
  a: number;
  b: number;
}

export interface PaletteCompositionReport {
  harmony: SphereColorHarmony;
  temperature: 'cool' | 'warm' | 'neutral' | 'balanced-dual';
  estimatedKelvin: number;
  primaryContrastOnDark: number;
  highlightContrastOnDark: number;
  coreContrastOnDark: number;
  meanChroma: number;
  overwhelmingRisk: 'low' | 'moderate' | 'high';
  darkSuitability: 'excellent' | 'good' | 'needs-restraint';
  summary: string;
  roleNotes: Array<{ role: string; hex: string; note: string }>;
}

export const SPHERE_LAYER_META: Array<{
  key: SphereLayerKey;
  label: string;
  shortLabel: string;
  description: string;
  paletteSlot: keyof SphereCustomPalette;
}> = [
  { key: 'core', label: 'Central atomic core', shortLabel: 'Core', description: 'Luminous plasma nucleus at the centre', paletteSlot: 'core' },
  { key: 'innerParticles', label: 'Inner particle field', shortLabel: 'Inner field', description: 'Dense inner shell close to the core', paletteSlot: 'core' },
  { key: 'middleParticles', label: 'Middle particle field', shortLabel: 'Middle field', description: 'Primary sculpted Fibonacci mantle', paletteSlot: 'primary' },
  { key: 'outerParticles', label: 'Outer particle field', shortLabel: 'Outer field', description: 'Translucent gossamer outer shell', paletteSlot: 'secondary' },
  { key: 'orbitalRings', label: 'Orbital rings', shortLabel: 'Orbit rings', description: 'Precision multi-axis elliptical tracks', paletteSlot: 'orbit' },
  { key: 'orbitalParticles', label: 'Orbital particles', shortLabel: 'Orbit beads', description: 'Travelling energy beads along rings', paletteSlot: 'highlight' },
  { key: 'connectingLines', label: 'Connecting energy lines', shortLabel: 'Energy links', description: 'Atomic lattice filaments binding nodes', paletteSlot: 'primary' },
  { key: 'floatingParticles', label: 'Floating particles', shortLabel: 'Floating motes', description: 'Drifting ambient halo particles', paletteSlot: 'orbit' },
  { key: 'highlights', label: 'Particle highlights', shortLabel: 'Highlights', description: 'Specular crests and anchor nodes', paletteSlot: 'highlight' },
  { key: 'outerGlow', label: 'Outer glow', shortLabel: 'Outer glow', description: 'Soft atmospheric depth halo', paletteSlot: 'secondary' },
  { key: 'energyWaves', label: 'Energy waves', shortLabel: 'Energy waves', description: 'Concentric listening and speaking pulses', paletteSlot: 'highlight' },
  { key: 'envLighting', label: 'Environmental lighting', shortLabel: 'Env light', description: 'Optical Fresnel veil and rim lighting', paletteSlot: 'primary' },
];

export const SIGNATURE_PURPLE_PALETTE: SphereCustomPalette = {
  primary: '#7C3AED',
  secondary: '#2E1065',
  highlight: '#E9D5FF',
  core: '#A78BFA',
  orbit: '#C4B5FD',
};

export function createDefaultLayerConfigs(
  palette: SphereCustomPalette = SIGNATURE_PURPLE_PALETTE,
): Record<SphereLayerKey, SphereLayerConfig> {
  return {
    core: { color: palette.core, brightness: 1.15, saturation: 1.0, opacity: 0.92, glowIntensity: 1.1, density: 1.0, speed: 1.0, rotation: 1.0, animationIntensity: 1.0, transitionDuration: 0.65 },
    innerParticles: { color: palette.core, brightness: 1.05, saturation: 1.0, opacity: 0.9, glowIntensity: 1.0, density: 1.0, speed: 1.0, rotation: 1.0, animationIntensity: 1.0, transitionDuration: 0.65 },
    middleParticles: { color: palette.primary, brightness: 1.05, saturation: 1.0, opacity: 0.96, glowIntensity: 1.0, density: 1.0, speed: 1.0, rotation: 1.0, animationIntensity: 1.0, transitionDuration: 0.65 },
    outerParticles: { color: palette.secondary, brightness: 1.0, saturation: 1.0, opacity: 0.85, glowIntensity: 0.9, density: 1.0, speed: 0.92, rotation: 0.95, animationIntensity: 0.95, transitionDuration: 0.7 },
    orbitalRings: { color: palette.orbit, brightness: 1.0, saturation: 0.95, opacity: 0.75, glowIntensity: 0.85, density: 1.0, speed: 1.0, rotation: 1.0, animationIntensity: 1.0, transitionDuration: 0.6 },
    orbitalParticles: { color: palette.highlight, brightness: 1.15, saturation: 0.92, opacity: 0.95, glowIntensity: 1.05, density: 1.0, speed: 1.0, rotation: 1.0, animationIntensity: 1.0, transitionDuration: 0.55 },
    connectingLines: { color: palette.primary, brightness: 0.95, saturation: 0.95, opacity: 0.72, glowIntensity: 0.8, density: 1.0, speed: 1.0, rotation: 1.0, animationIntensity: 0.9, transitionDuration: 0.65 },
    floatingParticles: { color: palette.orbit, brightness: 0.9, saturation: 0.9, opacity: 0.68, glowIntensity: 0.75, density: 1.0, speed: 0.85, rotation: 0.8, animationIntensity: 0.9, transitionDuration: 0.85 },
    highlights: { color: palette.highlight, brightness: 1.18, saturation: 0.88, opacity: 0.92, glowIntensity: 1.0, density: 1.0, speed: 1.0, rotation: 1.0, animationIntensity: 1.0, transitionDuration: 0.5 },
    outerGlow: { color: palette.secondary, brightness: 0.92, saturation: 0.95, opacity: 0.72, glowIntensity: 0.95, density: 1.0, speed: 0.7, rotation: 0.5, animationIntensity: 0.85, transitionDuration: 0.9 },
    energyWaves: { color: palette.highlight, brightness: 1.05, saturation: 0.95, opacity: 0.78, glowIntensity: 1.0, density: 1.0, speed: 1.0, rotation: 1.0, animationIntensity: 1.0, transitionDuration: 0.5 },
    envLighting: { color: palette.primary, brightness: 0.95, saturation: 0.92, opacity: 0.72, glowIntensity: 0.85, density: 1.0, speed: 0.9, rotation: 0.8, animationIntensity: 0.9, transitionDuration: 0.75 },
  };
}

export function createDefaultSphereAppearance(): SphereAppearanceConfig {
  return {
    mode: 'automatic',
    locked: false,
    priority: 'default',
    activePaletteName: 'Obsidian Violet',
    harmony: 'analogous',
    gradientMode: 'radial',
    gradientStops: ['#2E1065', '#7C3AED', '#A78BFA', '#E9D5FF'],
    gradientSpeed: 0.55,
    glowIntensity: 1.0,
    particleDensity: 1.0,
    orbitalSpeed: 1.0,
    animationIntensity: 1.0,
    transitionSpeed: 1.0,
    performanceMode: false,
    layers: createDefaultLayerConfigs(SIGNATURE_PURPLE_PALETTE),
    blendEmotion: null,
    blendAmount: 0.35,
    lastReasoning:
      'Signature Obsidian Violet identity: deep ultraviolet shadow anchor with electric violet mantle and soft lavender-silver highlights tuned for dark-mode legibility without harsh bloom.',
  };
}

export function syncLayersToPalette(
  current: Record<SphereLayerKey, SphereLayerConfig>,
  palette: SphereCustomPalette,
): Record<SphereLayerKey, SphereLayerConfig> {
  const next = { ...current };
  for (const meta of SPHERE_LAYER_META) {
    next[meta.key] = {
      ...current[meta.key],
      color: palette[meta.paletteSlot],
    };
  }
  return next;
}

// ---------------------------------------------------------------------------
// Utility math
// ---------------------------------------------------------------------------

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function wrapHue(h: number): number {
  const m = h % 360;
  return m < 0 ? m + 360 : m;
}

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

export function normalizeHex(hex: string, fallback = '#7C3AED'): string {
  const raw = (hex || '').trim();
  const match = HEX_RE.exec(raw);
  if (!match) return fallback.toUpperCase();
  const body = match[1];
  if (body.length === 3) {
    return `#${body[0]}${body[0]}${body[1]}${body[1]}${body[2]}${body[2]}`.toUpperCase();
  }
  return `#${body.toUpperCase()}`;
}

export function isHexValid(value: unknown): value is string {
  return typeof value === 'string' && HEX_RE.test(value.trim());
}

// ---------------------------------------------------------------------------
// Core colour space conversions
// ---------------------------------------------------------------------------

export function hexToRgb(hex: string): RgbColor {
  const norm = normalizeHex(hex);
  const num = parseInt(norm.slice(1), 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toHex = (c: number) => Math.round(clamp(c, 0, 255)).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

export function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;

  let h = 0;
  let s = 0;
  if (delta > 1e-6) {
    s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    switch (max) {
      case rn:
        h = ((gn - bn) / delta + (gn < bn ? 6 : 0)) * 60;
        break;
      case gn:
        h = ((bn - rn) / delta + 2) * 60;
        break;
      default:
        h = ((rn - gn) / delta + 4) * 60;
        break;
    }
  }
  return { h: wrapHue(h), s: s * 100, l: l * 100 };
}

export function hslToRgb({ h, s, l }: HslColor): RgbColor {
  const hn = wrapHue(h);
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;

  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (hn < 60) {
    rp = c; gp = x;
  } else if (hn < 120) {
    rp = x; gp = c;
  } else if (hn < 180) {
    gp = c; bp = x;
  } else if (hn < 240) {
    gp = x; bp = c;
  } else if (hn < 300) {
    rp = x; bp = c;
  } else {
    rp = c; bp = x;
  }
  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

export function rgbToHsv({ r, g, b }: RgbColor): HsvColor {
  const rn = clamp(r, 0, 255) / 255;
  const gn = clamp(g, 0, 255) / 255;
  const bn = clamp(b, 0, 255) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const v = max;
  const s = max === 0 ? 0 : delta / max;
  let h = 0;
  if (delta > 1e-6) {
    if (max === rn) h = ((gn - bn) / delta + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / delta + 2) * 60;
    else h = ((rn - gn) / delta + 4) * 60;
  }
  return { h: wrapHue(h), s: s * 100, v: v * 100 };
}

export function hsvToRgb({ h, s, v }: HsvColor): RgbColor {
  const hn = wrapHue(h);
  const sn = clamp(s, 0, 100) / 100;
  const vn = clamp(v, 0, 100) / 100;
  const c = vn * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = vn - c;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (hn < 60) {
    rp = c; gp = x;
  } else if (hn < 120) {
    rp = x; gp = c;
  } else if (hn < 180) {
    gp = c; bp = x;
  } else if (hn < 240) {
    gp = x; bp = c;
  } else if (hn < 300) {
    rp = x; bp = c;
  } else {
    rp = c; bp = x;
  }
  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

function srgbToLinearChannel(c: number): number {
  const v = clamp(c, 0, 1);
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgbChannel(c: number): number {
  const v = clamp(c, 0, 1);
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

export function rgbToOklab({ r, g, b }: RgbColor): OklabColor {
  const rl = srgbToLinearChannel(r / 255);
  const gl = srgbToLinearChannel(g / 255);
  const bl = srgbToLinearChannel(b / 255);

  const l = 0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl;
  const m = 0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl;
  const s = 0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  return {
    L: 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  };
}

export function oklabToRgb({ L, a, b }: OklabColor): RgbColor {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const rl = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gl = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return {
    r: Math.round(linearToSrgbChannel(rl) * 255),
    g: Math.round(linearToSrgbChannel(gl) * 255),
    b: Math.round(linearToSrgbChannel(bl) * 255),
  };
}

export function rgbToOklch(rgb: RgbColor): OklchColor {
  const lab = rgbToOklab(rgb);
  const C = Math.hypot(lab.a, lab.b);
  const h = C < 1e-5 ? 0 : wrapHue((Math.atan2(lab.b, lab.a) * 180) / Math.PI);
  return { L: clamp(lab.L, 0, 1), C, h };
}

export function oklchToRgb(ok: OklchColor): RgbColor {
  const hRad = (wrapHue(ok.h) * Math.PI) / 180;
  // Soft gamut mapping by reducing chroma until in sRGB bounds
  let C = clamp(ok.C, 0, 0.37);
  const L = clamp(ok.L, 0, 1);
  for (let i = 0; i < 12; i++) {
    const a = C * Math.cos(hRad);
    const b = C * Math.sin(hRad);
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.291485548 * b;
    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;
    const rl = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const gl = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
    if (rl >= -0.002 && rl <= 1.002 && gl >= -0.002 && gl <= 1.002 && bl >= -0.002 && bl <= 1.002) {
      return {
        r: Math.round(linearToSrgbChannel(rl) * 255),
        g: Math.round(linearToSrgbChannel(gl) * 255),
        b: Math.round(linearToSrgbChannel(bl) * 255),
      };
    }
    C *= 0.88;
  }
  return oklabToRgb({ L, a: C * Math.cos(hRad), b: C * Math.sin(hRad) });
}

export function hexToOklch(hex: string): OklchColor {
  return rgbToOklch(hexToRgb(hex));
}

export function oklchToHex(ok: OklchColor): string {
  return rgbToHex(oklchToRgb(ok));
}

export function rgbToCielab({ r, g, b }: RgbColor): LabColor {
  const rl = srgbToLinearChannel(r / 255);
  const gl = srgbToLinearChannel(g / 255);
  const bl = srgbToLinearChannel(b / 255);

  const X = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
  const Y = 0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl;
  const Z = (0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return {
    L: 116 * f(Y) - 16,
    a: 500 * (f(X) - f(Y)),
    b: 200 * (f(Y) - f(Z)),
  };
}

// ---------------------------------------------------------------------------
// Luminance, contrast, perceptual distance, temperature, mixing
// ---------------------------------------------------------------------------

export function getRelativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return (
    0.2126 * srgbToLinearChannel(r / 255) +
    0.7152 * srgbToLinearChannel(g / 255) +
    0.0722 * srgbToLinearChannel(b / 255)
  );
}

export function getContrastRatio(hexA: string, hexB: string): number {
  const la = getRelativeLuminance(hexA);
  const lb = getRelativeLuminance(hexB);
  const light = Math.max(la, lb);
  const dark = Math.min(la, lb);
  return (light + 0.05) / (dark + 0.05);
}

export function getPerceptualDeltaE(hexA: string, hexB: string): number {
  const a = rgbToOklab(hexToRgb(hexA));
  const b = rgbToOklab(hexToRgb(hexB));
  return Math.hypot(a.L - b.L, a.a - b.a, a.b - b.b);
}

export function getColorTemperature(hex: string): {
  kind: 'warm' | 'cool' | 'neutral';
  kelvin: number;
} {
  const ok = hexToOklch(hex);
  if (ok.C < 0.035) {
    return { kind: 'neutral', kelvin: 6500 };
  }
  const h = ok.h;
  if ((h >= 0 && h <= 115) || h >= 330) {
    // Warm reds, oranges, ambers, golds
    const warmth = h >= 330 ? 1 - (h - 330) / 30 : Math.abs(h - 45) / 70;
    return { kind: 'warm', kelvin: Math.round(2700 + clamp(warmth, 0, 1) * 2100) };
  }
  // Cool cyans, blues, indigos, violets
  const coolness = Math.abs(h - 240) / 110;
  return { kind: 'cool', kelvin: Math.round(9200 - clamp(coolness, 0, 1) * 2400) };
}

export function alphaBlendHex(fgHex: string, bgHex: string, alpha: number): string {
  const a = clamp(alpha, 0, 1);
  const fg = hexToRgb(fgHex);
  const bg = hexToRgb(bgHex);
  return rgbToHex({
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  });
}

export function additiveMixHex(hexA: string, hexB: string, weightB = 1): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const w = clamp(weightB, 0, 2);
  return rgbToHex({
    r: Math.min(255, a.r + b.r * w),
    g: Math.min(255, a.g + b.g * w),
    b: Math.min(255, a.b + b.b * w),
  });
}

/**
 * Smooth perceptual interpolation in OKLCH space with shortest hue arc.
 */
export function interpolateOklch(hexA: string, hexB: string, t: number): string {
  const f = clamp(t, 0, 1);
  const a = hexToOklch(hexA);
  const b = hexToOklch(hexB);

  let dh = b.h - a.h;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;

  // Avoid hue jump when one colour is nearly achromatic
  const h = a.C < 0.015 ? b.h : b.C < 0.015 ? a.h : wrapHue(a.h + dh * f);
  return oklchToHex({
    L: a.L + (b.L - a.L) * f,
    C: a.C + (b.C - a.C) * f,
    h,
  });
}

export function sampleMultiStopGradient(stops: string[], t: number): string {
  const valid = stops.filter(isHexValid).map((s) => normalizeHex(s));
  if (valid.length === 0) return SIGNATURE_PURPLE_PALETTE.primary;
  if (valid.length === 1) return valid[0];
  const f = clamp(t, 0, 1) * (valid.length - 1);
  const i = Math.min(valid.length - 2, Math.floor(f));
  return interpolateOklch(valid[i], valid[i + 1], f - i);
}

export function adjustSaturationOklch(hex: string, multiplier: number): string {
  const ok = hexToOklch(hex);
  return oklchToHex({
    L: ok.L,
    C: clamp(ok.C * multiplier, 0, 0.34),
    h: ok.h,
  });
}

export function adjustLightnessOklch(hex: string, deltaL: number): string {
  const ok = hexToOklch(hex);
  return oklchToHex({
    L: clamp(ok.L + deltaL, 0.08, 0.98),
    C: ok.C,
    h: ok.h,
  });
}

// ---------------------------------------------------------------------------
// OKLCH Harmony & Role-Based Palette Builder
// ---------------------------------------------------------------------------

export function generateHarmoniousPalette(
  baseHex: string,
  harmony: SphereColorHarmony = 'analogous',
  options?: { restraint?: 'restrained' | 'balanced' | 'expressive' },
): {
  palette: SphereCustomPalette;
  gradientStops: string[];
  reasoning: string;
} {
  const base = hexToOklch(normalizeHex(baseHex));
  const restraint = options?.restraint ?? 'balanced';
  const maxC = restraint === 'restrained' ? 0.14 : restraint === 'expressive' ? 0.24 : 0.19;
  const primaryC = clamp(base.C, 0.04, maxC);
  const primaryL = clamp(base.L, 0.42, 0.68);
  const h = base.h;

  let secondaryH = h;
  let orbitH = h;
  let highlightH = h;
  let coreH = h;
  let reasoning = '';

  switch (harmony) {
    case 'monochromatic':
      secondaryH = h;
      coreH = h;
      orbitH = h;
      highlightH = h;
      reasoning = 'Monochromatic OKLCH progression: uniform hue with stepped luminance creates calm depth and high legibility against matte black.';
      break;
    case 'complementary':
      secondaryH = h;
      coreH = wrapHue(h + 12);
      orbitH = wrapHue(h + 180);
      highlightH = wrapHue(h + 180);
      reasoning = 'Complementary harmony (180° opposition in OKLCH): secondary keeps dark field restraint while orbital rings introduce crisp chromatic tension.';
      break;
    case 'split-complementary':
      secondaryH = wrapHue(h - 18);
      coreH = wrapHue(h + 12);
      orbitH = wrapHue(h + 152);
      highlightH = wrapHue(h - 152);
      reasoning = 'Split-complementary balance softens 180° contrast into two adjacent accents on the rings and specular crests.';
      break;
    case 'triadic':
      secondaryH = wrapHue(h - 24);
      coreH = wrapHue(h + 120);
      orbitH = wrapHue(h + 240);
      highlightH = wrapHue(h + 120);
      reasoning = 'Triadic OKLCH distribution (120° steps) controlled by unequal luminance hierarchy so one dominant tone anchors the sphere.';
      break;
    case 'tetradic':
      secondaryH = wrapHue(h + 180);
      coreH = wrapHue(h + 90);
      orbitH = wrapHue(h + 270);
      highlightH = wrapHue(h + 45);
      reasoning = 'Tetradic quaternary chord tuned with reduced chroma on outer layers so four hues feel cohesive rather than noisy.';
      break;
    case 'analogous':
    default:
      secondaryH = wrapHue(h - 22);
      coreH = wrapHue(h + 16);
      orbitH = wrapHue(h + 38);
      highlightH = wrapHue(h + 28);
      reasoning = 'Analogous OKLCH flow (~20–38° adjacency): seamless luminous transition from shadow mantle to orbital rings and silvered highlight crests.';
      break;
  }

  const palette: SphereCustomPalette = {
    primary: oklchToHex({ L: primaryL, C: primaryC, h }),
    secondary: oklchToHex({ L: clamp(primaryL - 0.30, 0.16, 0.34), C: primaryC * 0.72, h: secondaryH }),
    core: oklchToHex({ L: clamp(primaryL + 0.14, 0.62, 0.84), C: primaryC * 0.78, h: coreH }),
    orbit: oklchToHex({ L: clamp(primaryL + 0.18, 0.66, 0.88), C: primaryC * (harmony === 'monochromatic' ? 0.42 : 0.64), h: orbitH }),
    highlight: oklchToHex({ L: 0.92, C: Math.min(0.06, primaryC * 0.32), h: highlightH }),
  };

  return {
    palette,
    gradientStops: [palette.secondary, palette.primary, palette.core, palette.highlight],
    reasoning,
  };
}

export function buildMultiColorPalette(
  hexColors: string[],
  label?: string,
): {
  palette: SphereCustomPalette;
  harmony: SphereColorHarmony;
  gradientStops: string[];
  reasoning: string;
} {
  const valid = hexColors.filter(isHexValid).map((c) => normalizeHex(c));
  if (valid.length === 0) {
    return {
      palette: { ...SIGNATURE_PURPLE_PALETTE },
      harmony: 'analogous',
      gradientStops: ['#2E1065', '#7C3AED', '#A78BFA', '#E9D5FF'],
      reasoning: 'Restored signature Obsidian Violet identity.',
    };
  }
  if (valid.length === 1) {
    const gen = generateHarmoniousPalette(valid[0], 'analogous');
    return { ...gen, harmony: 'analogous' };
  }

  const c0 = hexToOklch(valid[0]);
  const c1 = hexToOklch(valid[1]);
  const c2 = valid[2] ? hexToOklch(valid[2]) : null;

  const palette: SphereCustomPalette = {
    primary: oklchToHex({ L: clamp(c0.L, 0.44, 0.68), C: clamp(c0.C, 0.03, 0.24), h: c0.h }),
    secondary: oklchToHex({
      L: clamp(Math.min(c0.L, c1.L) * 0.48, 0.15, 0.34),
      C: clamp((c0.C + c1.C) * 0.38, 0.02, 0.18),
      h: c2 ? c0.h : c1.h,
    }),
    core: oklchToHex({
      L: clamp((c2 ? c2.L : c1.L) + 0.16, 0.66, 0.86),
      C: clamp((c2 ? c2.C : c0.C) * 0.72, 0.02, 0.20),
      h: c2 ? c2.h : c0.h,
    }),
    orbit: oklchToHex({
      L: clamp(c1.L + 0.18, 0.68, 0.90),
      C: clamp(c1.C * 0.72, 0.015, 0.18),
      h: c1.h,
    }),
    highlight: oklchToHex({
      L: 0.93,
      C: clamp((c2 ? c2.C : c1.C) * 0.24, 0.008, 0.055),
      h: c2 ? c2.h : c1.h,
    }),
  };

  const gradientStops =
    valid.length >= 3
      ? [palette.secondary, palette.primary, palette.orbit, palette.core, palette.highlight]
      : [palette.secondary, palette.primary, palette.orbit, palette.highlight];

  const harmony: SphereColorHarmony =
    valid.length >= 3 ? 'triadic' : 'complementary';

  return {
    palette,
    harmony,
    gradientStops,
    reasoning: `${label ? `${label}: ` : ''}Assigned ${valid[0]} as the dominant shell mantle, ${valid[1]} for orbital precision rings, and ${
      c2 ? `${valid[2]} for the energetic core & accent crests` : 'a tinted silver-white highlight for crisp depth separation'
    } using OKLCH luminance hierarchy.`,
  };
}

// ---------------------------------------------------------------------------
// Aesthetic & Contrast Composition Evaluator
// ---------------------------------------------------------------------------

export function evaluatePaletteComposition(
  palette: SphereCustomPalette,
  harmony: SphereColorHarmony = 'custom',
  backgroundHex = '#050507',
): PaletteCompositionReport {
  const primaryContrast = getContrastRatio(palette.primary, backgroundHex);
  const coreContrast = getContrastRatio(palette.core, backgroundHex);
  const highlightContrast = getContrastRatio(palette.highlight, backgroundHex);

  const oks = [palette.primary, palette.secondary, palette.core, palette.orbit, palette.highlight].map(hexToOklch);
  const meanChroma = oks.reduce((sum, c) => sum + c.C, 0) / oks.length;

  const temps = [palette.primary, palette.core, palette.orbit].map(getColorTemperature);
  const hasWarm = temps.some((t) => t.kind === 'warm');
  const hasCool = temps.some((t) => t.kind === 'cool');
  const avgKelvin = Math.round(temps.reduce((s, t) => s + t.kelvin, 0) / temps.length);

  const temperature: PaletteCompositionReport['temperature'] =
    hasWarm && hasCool ? 'balanced-dual' : hasWarm ? 'warm' : hasCool ? 'cool' : 'neutral';

  const overwhelmingRisk: PaletteCompositionReport['overwhelmingRisk'] =
    meanChroma > 0.19 ? 'high' : meanChroma > 0.135 ? 'moderate' : 'low';

  const darkSuitability: PaletteCompositionReport['darkSuitability'] =
    overwhelmingRisk === 'high' || primaryContrast < 2.2
      ? 'needs-restraint'
      : coreContrast >= 4.2 && highlightContrast >= 8.5
        ? 'excellent'
        : 'good';

  const summary =
    darkSuitability === 'excellent'
      ? `Well-balanced ${temperature} composition for matte obsidian interfaces. Crisp core (${coreContrast.toFixed(1)}:1) and highlight (${highlightContrast.toFixed(1)}:1) separation without overwhelming chroma.`
      : darkSuitability === 'good'
        ? `Harmonious ${temperature} palette with readable contrast on dark surfaces (${primaryContrast.toFixed(1)}:1 primary, ${highlightContrast.toFixed(1)}:1 highlights).`
        : overwhelmingRisk === 'high'
          ? 'High chroma across layers may feel intense or wash out particle detail. Consider slightly softening saturation or outer glow.'
          : 'Primary mantle sits close to the dark canvas luminance; raising brightness slightly improves 3D shell legibility.';

  return {
    harmony,
    temperature,
    estimatedKelvin: avgKelvin,
    primaryContrastOnDark: Number(primaryContrast.toFixed(2)),
    coreContrastOnDark: Number(coreContrast.toFixed(2)),
    highlightContrastOnDark: Number(highlightContrast.toFixed(2)),
    meanChroma: Number(meanChroma.toFixed(3)),
    overwhelmingRisk,
    darkSuitability,
    summary,
    roleNotes: [
      { role: 'Primary', hex: normalizeHex(palette.primary), note: 'Dominant middle particle mantle' },
      { role: 'Secondary', hex: normalizeHex(palette.secondary), note: 'Deep shadow outer shell & halo' },
      { role: 'Core', hex: normalizeHex(palette.core), note: 'Inner plasma nucleus & energy source' },
      { role: 'Orbit', hex: normalizeHex(palette.orbit), note: 'Elliptical rings & floating motes' },
      { role: 'Highlight', hex: normalizeHex(palette.highlight), note: 'Specular crests & wave pulses' },
    ],
  };
}

// ---------------------------------------------------------------------------
// Curated Autonomous Themes (used by NL commands & "Surprise me")
// ---------------------------------------------------------------------------

export interface AutonomousThemeRecipe {
  id: string;
  name: string;
  keywords: RegExp;
  harmony: SphereColorHarmony;
  gradientMode: SphereGradientMode;
  palette: SphereCustomPalette;
  gradientStops: string[];
  glowIntensity: number;
  orbitalSpeed: number;
  description: string;
  reasoning: string;
}

export const AUTONOMOUS_THEMES: AutonomousThemeRecipe[] = [
  {
    id: 'obsidian-violet',
    name: 'Obsidian Violet',
    keywords: /\b(original|default|signature|obsidian violet|classic purple)\b/i,
    harmony: 'analogous',
    gradientMode: 'radial',
    palette: { ...SIGNATURE_PURPLE_PALETTE },
    gradientStops: ['#2E1065', '#7C3AED', '#A78BFA', '#E9D5FF'],
    glowIntensity: 1.0,
    orbitalSpeed: 1.0,
    description: 'Signature deep purple core with soft lavender-silver highlights',
    reasoning: 'Preserves JARVIS’s core visual identity using low-luminance indigo shadows, violet mid-shell particles, and desaturated lavender highlights for high clarity on matte black.',
  },
  {
    id: 'deep-galaxy',
    name: 'Deep Galaxy',
    keywords: /\b(galaxy|cosmic|cosmos|space|starfield|interstellar|milky way)\b/i,
    harmony: 'analogous',
    gradientMode: 'animated',
    palette: {
      primary: '#4F46E5',
      secondary: '#17143A',
      highlight: '#E2E8F0',
      core: '#818CF8',
      orbit: '#A855F7',
    },
    gradientStops: ['#0F1029', '#312E81', '#4F46E5', '#A855F7', '#E2E8F0'],
    glowIntensity: 1.08,
    orbitalSpeed: 0.92,
    description: 'Midnight indigo depth laced with violet orbits and silver starlight',
    reasoning: 'Uses cool celestial indigo as the 60% visual anchor, violet rings for orbital layering, and cool titanium-white highlights evoking distant stars.',
  },
  {
    id: 'aurora-borealis',
    name: 'Aurora Borealis',
    keywords: /\b(aurora|northern lights|polar|borealis)\b/i,
    harmony: 'triadic',
    gradientMode: 'animated',
    palette: {
      primary: '#14B8A6',
      secondary: '#1E1B4B',
      highlight: '#CCFBF1',
      core: '#34D399',
      orbit: '#A78BFA',
    },
    gradientStops: ['#1E1B4B', '#0F766E', '#14B8A6', '#8B5CF6', '#CCFBF1'],
    glowIntensity: 1.12,
    orbitalSpeed: 0.85,
    description: 'Emerald-teal curtains drifting over deep violet night sky',
    reasoning: 'Pairs atmospheric teal emission bands with violet-indigo high-altitude rings, keeping luminance balanced so particles shimmer rather than flood the canvas.',
  },
  {
    id: 'violet-nebula',
    name: 'Violet Nebula',
    keywords: /\b(nebula|supernova|stardust|plasma cloud)\b/i,
    harmony: 'analogous',
    gradientMode: 'animated',
    palette: {
      primary: '#9333EA',
      secondary: '#2E1065',
      highlight: '#F5D0FE',
      core: '#EC4899',
      orbit: '#38BDF8',
    },
    gradientStops: ['#1E1B4B', '#7E22CE', '#C026D3', '#38BDF8', '#F5D0FE'],
    glowIntensity: 1.15,
    orbitalSpeed: 1.08,
    description: 'Ionised magenta-violet core framed by electric sapphire rings',
    reasoning: 'Balances warm ionised magenta in the nucleus against cool cyan-blue orbital tracks for cinematic volumetric depth.',
  },
  {
    id: 'obsidian-silver-violet',
    name: 'Black, Silver & Violet',
    keywords: /\b(black.*silver.*violet|silver.*violet|platinum.*violet|elegant.*violet|titanium.*purple|purple.*silver)\b/i,
    harmony: 'monochromatic',
    gradientMode: 'radial',
    palette: {
      primary: '#6D28D9',
      secondary: '#111118',
      highlight: '#F1F5F9',
      core: '#A78BFA',
      orbit: '#CBD5E1',
    },
    gradientStops: ['#0B0B10', '#4C1D95', '#7C3AED', '#CBD5E1', '#F8FAFC'],
    glowIntensity: 0.92,
    orbitalSpeed: 0.96,
    description: 'Refined obsidian depth, machined silver orbits, and royal violet core',
    reasoning: 'Applies strict 60-30-10 luxury restraint: near-black structural depth, cool brushed-silver rings, and focused violet energy in the inner mantle.',
  },
  {
    id: 'futuristic-elegant',
    name: 'Astral Titanium',
    keywords: /\b(futuristic|elegant|minimalist|luxury|sleek|modern|refined)\b/i,
    harmony: 'split-complementary',
    gradientMode: 'radial',
    palette: {
      primary: '#6366F1',
      secondary: '#141625',
      highlight: '#F8FAFC',
      core: '#94A3B8',
      orbit: '#C4B5FD',
    },
    gradientStops: ['#0F111A', '#3730A3', '#6366F1', '#CBD5E1', '#F8FAFC'],
    glowIntensity: 0.88,
    orbitalSpeed: 0.9,
    description: 'Muted titanium silver with architectural indigo-violet precision',
    reasoning: 'Low-chroma steel tones preserve maximum particle sharpness while subtle indigo-lavender light signals active intelligence without neon fatigue.',
  },
  {
    id: 'bioluminescent',
    name: 'Bioluminescent Abyss',
    keywords: /\b(ocean|deep sea|bioluminesc|abyss|jellyfish)\b/i,
    harmony: 'analogous',
    gradientMode: 'animated',
    palette: {
      primary: '#0284C7',
      secondary: '#082F49',
      highlight: '#E0F2FE',
      core: '#22D3EE',
      orbit: '#818CF8',
    },
    gradientStops: ['#051B2C', '#0369A1', '#06B6D4', '#818CF8', '#E0F2FE'],
    glowIntensity: 1.05,
    orbitalSpeed: 0.78,
    description: 'Deep abyssal blue brightened by crisp cyan bioluminescence',
    reasoning: 'Mimics natural deep-water light scattering: very dark navy shadow absorption with narrow high-clarity cyan-blue emission points.',
  },
  {
    id: 'rose-obsidian',
    name: 'Rose Gold & Obsidian',
    keywords: /\b(rose gold|champagne|sunset|dusk|velvet rose)\b/i,
    harmony: 'split-complementary',
    gradientMode: 'radial',
    palette: {
      primary: '#BE185D',
      secondary: '#260E1B',
      highlight: '#FDE68A',
      core: '#F472B6',
      orbit: '#E7B49E',
    },
    gradientStops: ['#1F0A16', '#9D174D', '#EC4899', '#E7B49E', '#FEF3C7'],
    glowIntensity: 0.94,
    orbitalSpeed: 0.88,
    description: 'Muted rose velvet paired with warm metallic rose-gold rings',
    reasoning: 'Uses desaturated rose gold for rings to warm the dark graphite backdrop without tipping into harsh pink neon.',
  },
];

export function generateAutonomousPalette(params?: {
  mood?: EmotionKey;
  seed?: number;
  excludeId?: string;
}): {
  name: string;
  harmony: SphereColorHarmony;
  gradientMode: SphereGradientMode;
  palette: SphereCustomPalette;
  gradientStops: string[];
  glowIntensity: number;
  orbitalSpeed: number;
  reasoning: string;
} {
  const seed = params?.seed ?? Math.floor(Date.now() % 10000);
  const candidates = AUTONOMOUS_THEMES.filter((t) => t.id !== params?.excludeId);
  const pick = candidates[seed % candidates.length] ?? AUTONOMOUS_THEMES[0];

  // Add subtle deterministic OKLCH shift when triggered repeatedly for "Surprise me"
  const shiftHue = ((seed % 11) - 5) * 4;
  const shiftedPrimary = oklchToHex({
    ...hexToOklch(pick.palette.primary),
    h: wrapHue(hexToOklch(pick.palette.primary).h + shiftHue),
  });
  const harmonized =
    params?.seed !== undefined && shiftHue !== 0
      ? generateHarmoniousPalette(shiftedPrimary, pick.harmony)
      : { palette: { ...pick.palette }, gradientStops: [...pick.gradientStops], reasoning: pick.reasoning };

  return {
    name: pick.name,
    harmony: pick.harmony,
    gradientMode: pick.gradientMode,
    palette: harmonized.palette,
    gradientStops: harmonized.gradientStops,
    glowIntensity: pick.glowIntensity,
    orbitalSpeed: pick.orbitalSpeed,
    reasoning: harmonized.reasoning,
  };
}

// ---------------------------------------------------------------------------
// Emotion palette harmonizer (preserves recognisable JARVIS violet identity
// when emotions run in autonomous mode unless overridden)
// ---------------------------------------------------------------------------

export const AUTONOMOUS_EMOTION_PALETTES: Record<
  EmotionKey,
  { palette: SphereCustomPalette; note: string }
> = {
  neutral: {
    palette: { ...SIGNATURE_PURPLE_PALETTE },
    note: 'Signature Obsidian Violet resting identity.',
  },
  happiness: {
    palette: { primary: '#D97706', secondary: '#451A03', highlight: '#FEF3C7', core: '#FBBF24', orbit: '#FDE68A' },
    note: 'Warm solar amber and soft gold glow tuned for dark surfaces.',
  },
  sadness: {
    palette: { primary: '#2563EB', secondary: '#172554', highlight: '#DBEAFE', core: '#60A5FA', orbit: '#93C5FD' },
    note: 'Deep quiet ocean blue softened for calm empathetic presence.',
  },
  anger: {
    palette: { primary: '#EA580C', secondary: '#431407', highlight: '#FFEDD5', core: '#FB923C', orbit: '#F97316' },
    note: 'Controlled molten ember toned down so motion conveys urgency without glare.',
  },
  fear: {
    palette: { primary: '#7E22CE', secondary: '#2E1065', highlight: '#F3E8FF', core: '#A855F7', orbit: '#C084FC' },
    note: 'Deep ultraviolet shadow with alert lilac core.',
  },
  disgust: {
    palette: { primary: '#4D7C0F', secondary: '#1A2E05', highlight: '#ECFCCB', core: '#84CC16', orbit: '#A3E635' },
    note: 'Muted moss and olive with subtle pale-lime highlights.',
  },
  surprise: {
    palette: { primary: '#94A3B8', secondary: '#1E293B', highlight: '#FFFFFF', core: '#E2E8F0', orbit: '#CBD5E1' },
    note: 'Crisp ice-silver flash contrasting sharply against obsidian.',
  },
  curiosity: {
    palette: { primary: '#6366F1', secondary: '#1E1B4B', highlight: '#CFFAFE', core: '#22D3EE', orbit: '#A78BFA' },
    note: 'Exploratory cyan-violet gradient signalling inquiry.',
  },
  excitement: {
    palette: { primary: '#8B5CF6', secondary: '#3B0764', highlight: '#F5D0FE', core: '#38BDF8', orbit: '#E879F9' },
    note: 'Electric blue, violet, and magenta balanced for energetic clarity.',
  },
  amusement: {
    palette: { primary: '#FB7185', secondary: '#4C0519', highlight: '#FFF1F2', core: '#FDBA74', orbit: '#FECDD3' },
    note: 'Warm coral-peach with buoyant soft highlights.',
  },
  empathy: {
    palette: { primary: '#8B5CF6', secondary: '#2E1065', highlight: '#EDE9FE', core: '#C4B5FD', orbit: '#DDD6FE' },
    note: 'Soft violet and lavender for calm emotional receptiveness.',
  },
  confidence: {
    palette: { primary: '#6D28D9', secondary: '#1E1B4B', highlight: '#F1F5F9', core: '#A78BFA', orbit: '#CBD5E1' },
    note: 'Deep royal violet with crisp silver highlights and steady orbits.',
  },
  calmness: {
    palette: { primary: '#3B82F6', secondary: '#172554', highlight: '#E0E7FF', core: '#A78BFA', orbit: '#93C5FD' },
    note: 'Deep twilight blue softened with quiet lavender.',
  },
  confusion: {
    palette: { primary: '#0891B2', secondary: '#451A03', highlight: '#FEF3C7', core: '#22D3EE', orbit: '#F59E0B' },
    note: 'Dual-tone cyan and amber reflecting open ambiguity.',
  },
  frustration: {
    palette: { primary: '#E11D48', secondary: '#4C0519', highlight: '#FFE4E6', core: '#FB7185', orbit: '#F43F5E' },
    note: 'Taut crimson-rose balanced to stay legible without eye strain.',
  },
  focus: {
    palette: { primary: '#4F46E5', secondary: '#1E1B4B', highlight: '#E0E7FF', core: '#38BDF8', orbit: '#818CF8' },
    note: 'Focused indigo-sapphire shell with sharp cyan centre.',
  },
  determination: {
    palette: { primary: '#B45309', secondary: '#451A03', highlight: '#FDE68A', core: '#F59E0B', orbit: '#D97706' },
    note: 'Forged bronze and warm amber converging tightly.',
  },
  thinking: {
    palette: { primary: '#5B21B6', secondary: '#17153B', highlight: '#DDD6FE', core: '#818CF8', orbit: '#A78BFA' },
    note: 'Deep violet-indigo contemplation with concentrated core.',
  },
  concern: {
    palette: { primary: '#0D9488', secondary: '#134E4A', highlight: '#CCFBF1', core: '#5EEAD4', orbit: '#99F6E4' },
    note: 'Steady teal-slate for attentive care and risk awareness.',
  },
  sleepiness: {
    palette: { primary: '#334155', secondary: '#0B0F1A', highlight: '#94A3B8', core: '#64748B', orbit: '#475569' },
    note: 'Low-luminance slate violet resting mode.',
  },
  pride: {
    palette: { primary: '#9333EA', secondary: '#3B0764', highlight: '#FEF3C7', core: '#F59E0B', orbit: '#C084FC' },
    note: 'Royal violet crowned with warm gold highlights for milestones.',
  },
  playfulness: {
    palette: { primary: '#EC4899', secondary: '#500724', highlight: '#FCE7F3', core: '#38BDF8', orbit: '#F472B6' },
    note: 'Lighthearted magenta-rose laced with bright sky accents.',
  },
  analytical: {
    palette: { primary: '#475569', secondary: '#0F172A', highlight: '#E2E8F0', core: '#60A5FA', orbit: '#94A3B8' },
    note: 'Graphite, titanium silver, and cool sapphire precision.',
  },
};

/**
 * Shared OKLCH-blended sphere palette resolver used by both the 3D AtomicSphere
 * and ambient Dashboard UI so sphere color and surrounding interface stay 100% synced.
 */
export function resolveLiveSpherePalette(params: {
  mode: SphereColorMode;
  emotion: EmotionKey;
  customPalette?: SphereCustomPalette | null;
  appearance?: SphereAppearanceConfig | null;
  emotionFallback?: SphereCustomPalette;
  blendEmotion?: EmotionKey | null;
  blendAmount?: number;
}): SphereCustomPalette {
  const { mode, emotion, customPalette, appearance, emotionFallback, blendEmotion, blendAmount = 0.32 } = params;
  const isLocked = Boolean(appearance?.locked);
  const isExplicitCustom =
    isLocked ||
    mode === 'custom' ||
    mode === 'single' ||
    mode === 'dual' ||
    mode === 'multi' ||
    mode === 'gradient';

  if (isExplicitCustom && customPalette?.primary) {
    return {
      primary: normalizeHex(customPalette.primary, SIGNATURE_PURPLE_PALETTE.primary),
      secondary: normalizeHex(customPalette.secondary, SIGNATURE_PURPLE_PALETTE.secondary),
      highlight: normalizeHex(customPalette.highlight, SIGNATURE_PURPLE_PALETTE.highlight),
      core: normalizeHex(customPalette.core, SIGNATURE_PURPLE_PALETTE.core),
      orbit: normalizeHex(customPalette.orbit, SIGNATURE_PURPLE_PALETTE.orbit),
    };
  }

  const base: SphereCustomPalette =
    mode === 'emotion' && emotionFallback
      ? { ...emotionFallback }
      : { ...(AUTONOMOUS_EMOTION_PALETTES[emotion]?.palette ?? SIGNATURE_PURPLE_PALETTE) };

  const activeBlend = blendEmotion ?? appearance?.blendEmotion ?? null;
  const amt = clamp(blendAmount ?? appearance?.blendAmount ?? 0.32, 0, 0.75);
  if (activeBlend && activeBlend !== emotion && amt > 0.01) {
    const sec = AUTONOMOUS_EMOTION_PALETTES[activeBlend]?.palette;
    if (sec) {
      return {
        primary: interpolateOklch(base.primary, sec.primary, amt),
        secondary: interpolateOklch(base.secondary, sec.secondary, amt),
        highlight: interpolateOklch(base.highlight, sec.highlight, amt),
        core: interpolateOklch(base.core, sec.core, amt),
        orbit: interpolateOklch(base.orbit, sec.orbit, amt),
      };
    }
  }

  return base;
}

// ---------------------------------------------------------------------------
// Natural Language Colour & Layer Command Parser
// ---------------------------------------------------------------------------

const NAMED_COLORS: Array<{ match: RegExp; hex: string; name: string }> = [
  { match: /\b(rose gold|champagne gold)\b/i, hex: '#E0A899', name: 'Rose Gold' },
  { match: /\b(electric blue|neon blue|bright blue)\b/i, hex: '#3B82F6', name: 'Electric Blue' },
  { match: /\b(deep purple|royal purple|dark purple)\b/i, hex: '#5B21B6', name: 'Deep Purple' },
  { match: /\b(electric cyan|cyan|aqua)\b/i, hex: '#06B6D4', name: 'Cyan' },
  { match: /\b(lavender|lilac)\b/i, hex: '#C4B5FD', name: 'Lavender' },
  { match: /\b(violet|purple|amethyst)\b/i, hex: '#7C3AED', name: 'Violet' },
  { match: /\b(indigo|midnight blue|midnight)\b/i, hex: '#4F46E5', name: 'Indigo' },
  { match: /\b(blue|sapphire|navy|azure|cobalt)\b/i, hex: '#2563EB', name: 'Blue' },
  { match: /\b(teal|ice|turquoise)\b/i, hex: '#0D9488', name: 'Teal' },
  { match: /\b(silver|platinum|titanium|chrome)\b/i, hex: '#CBD5E1', name: 'Silver' },
  { match: /\b(white|pearl|ice white|snow)\b/i, hex: '#F1F5F9', name: 'White' },
  { match: /\b(black|obsidian|graphite|charcoal)\b/i, hex: '#1E1B2E', name: 'Obsidian' },
  { match: /\b(magenta|fuchsia)\b/i, hex: '#C026D3', name: 'Magenta' },
  { match: /\b(pink|rose|blush)\b/i, hex: '#EC4899', name: 'Rose' },
  { match: /\b(red|crimson|ruby|scarlet)\b/i, hex: '#B91C1C', name: 'Crimson' },
  { match: /\b(amber|gold|golden|honey)\b/i, hex: '#D97706', name: 'Amber Gold' },
  { match: /\b(orange|ember|copper)\b/i, hex: '#EA580C', name: 'Ember' },
  { match: /\b(green|emerald|jade|mint)\b/i, hex: '#059669', name: 'Emerald' },
];

const LAYER_PATTERNS: Array<{ match: RegExp; key: SphereLayerKey; label: string }> = [
  { match: /\b(central core|atomic core|core|nucleus|center|centre)\b/i, key: 'core', label: 'Core' },
  { match: /\b(inner particles?|inner field|inner shell)\b/i, key: 'innerParticles', label: 'Inner particles' },
  { match: /\b(middle particles?|middle field|main shell|mantle)\b/i, key: 'middleParticles', label: 'Middle particles' },
  { match: /\b(outer particles?|outer field|outer shell)\b/i, key: 'outerParticles', label: 'Outer particles' },
  { match: /\b(orbital rings?|orbit rings?|rings?|orbits?)\b/i, key: 'orbitalRings', label: 'Orbital rings' },
  { match: /\b(orbital particles?|orbit beads?|beads?)\b/i, key: 'orbitalParticles', label: 'Orbital particles' },
  { match: /\b(connecting lines?|energy lines?|links?|filaments?|lattice)\b/i, key: 'connectingLines', label: 'Connecting lines' },
  { match: /\b(floating particles?|floating motes?|ambient particles?|motes?)\b/i, key: 'floatingParticles', label: 'Floating particles' },
  { match: /\b(highlights?|crests?|sparkles?|specular)\b/i, key: 'highlights', label: 'Particle highlights' },
  { match: /\b(outer glow|aura|halo)\b/i, key: 'outerGlow', label: 'Outer glow' },
  { match: /\b(energy waves?|pulse rings?|waves?)\b/i, key: 'energyWaves', label: 'Energy waves' },
  { match: /\b(environment(?:al)? lighting|ambient light|rim light|veil)\b/i, key: 'envLighting', label: 'Environmental lighting' },
];

export type AdvancedSphereCommand =
  | { kind: 'reset_emotion'; label: string }
  | { kind: 'restore_purple'; label: string; palette: SphereCustomPalette; gradientStops: string[]; reasoning: string }
  | { kind: 'lock_palette'; locked: boolean; label: string }
  | { kind: 'explain_colors'; label: string }
  | { kind: 'save_palette'; name: string; label: string }
  | {
      kind: 'set_palette';
      mode: SphereColorMode;
      harmony: SphereColorHarmony;
      gradientMode: SphereGradientMode;
      label: string;
      palette: SphereCustomPalette;
      gradientStops: string[];
      glowIntensity?: number;
      orbitalSpeed?: number;
      reasoning: string;
    }
  | {
      kind: 'set_layer_color';
      layer: SphereLayerKey;
      layerLabel: string;
      color: string;
      label: string;
      reasoning: string;
    }
  | {
      kind: 'adjust_scalar';
      target: 'brightness' | 'glow' | 'speed' | 'density' | 'opacity';
      delta: number;
      label: string;
    };

function extractColorsWithOrder(text: string): Array<{ hex: string; name: string; index: number }> {
  const hits: Array<{ hex: string; name: string; index: number; end: number }> = [];

  // 1. Explicit HEX values first
  const hexGlobal = /#[0-9a-f]{3}(?:[0-9a-f]{3})?\b/gi;
  let m: RegExpExecArray | null;
  while ((m = hexGlobal.exec(text)) !== null) {
    const norm = normalizeHex(m[0]);
    hits.push({ hex: norm, name: norm, index: m.index, end: m.index + m[0].length });
  }

  // 2. Named colour phrases (avoid overlapping spans already captured)
  for (const entry of NAMED_COLORS) {
    const match = entry.match.exec(text);
    if (!match || match.index === undefined) continue;
    const start = match.index;
    const end = start + match[0].length;
    const overlaps = hits.some((h) => start < h.end && end > h.index);
    if (!overlaps) {
      hits.push({ hex: entry.hex, name: entry.name, index: start, end });
    }
  }

  hits.sort((a, b) => a.index - b.index);
  const seen = new Set<string>();
  const out: Array<{ hex: string; name: string; index: number }> = [];
  for (const h of hits) {
    if (!seen.has(h.hex)) {
      seen.add(h.hex);
      out.push({ hex: h.hex, name: h.name, index: h.index });
    }
  }
  return out;
}

export function parseAdvancedSphereCommand(prompt: string): AdvancedSphereCommand | null {
  const clean = prompt.trim();
  if (!clean) return null;

  // Explain colour choice
  if (/\b(why|explain).*(colou?rs?|palettes?|appearance|looks?|purple|violet|blue)\b/i.test(clean)) {
    return { kind: 'explain_colors', label: 'Colour choice explanation' };
  }

  // Lock / unlock palette
  if (/\b(unlock|unfreeze)\b.*\b(palettes?|colou?rs?|appearance)\b/i.test(clean)) {
    return { kind: 'lock_palette', locked: false, label: 'Unlocked sphere palette' };
  }
  if (/\b(lock|freeze|keep)\b.*\b(palettes?|colou?rs?|appearance)\b/i.test(clean)) {
    return { kind: 'lock_palette', locked: true, label: 'Locked sphere palette' };
  }

  // Save palette command
  const saveMatch = /\bsave\s+(?:this\s+)?palette(?:\s+as)?\s+["']?([a-zA-Z0-9\s\-&]{2,36})["']?/i.exec(clean);
  if (saveMatch?.[1]) {
    const name = saveMatch[1].trim();
    return { kind: 'save_palette', name, label: `Saved palette "${name}"` };
  }

  // Restore original purple appearance
  if (/\b(restore|return to|back to|reset to)\b.*\b(original|default|signature)\b.*\b(purple|violet|appearance|look|identity|sphere)?\b/i.test(clean)) {
    return {
      kind: 'restore_purple',
      label: 'Obsidian Violet',
      palette: { ...SIGNATURE_PURPLE_PALETTE },
      gradientStops: ['#2E1065', '#7C3AED', '#A78BFA', '#E9D5FF'],
      reasoning: AUTONOMOUS_THEMES[0].reasoning,
    };
  }

  // Return to automatic colours
  if (/\b(return to|switch to|reset to|use|go back to|enable)\b.*\b(automatic|auto)\b.*\b(colou?rs?|palettes?|emotions?|mode|appearance)\b/i.test(clean) ||
      /\breset\s+(sphere\s+)?colou?rs?\b/i.test(clean)) {
    return { kind: 'reset_emotion', label: 'Automatic emotional colors' };
  }

  // Scalar brightness / glow / speed / density adjustments (supports both word orders)
  if (
    /\b(increase|raise|boost|brighter|brighten)\b.*\b(brightness|luminance|light)\b/i.test(clean) ||
    /\b(brightness|luminance)\b.*\b(up|higher|stronger|more|boost|increase)\b/i.test(clean)
  ) {
    return { kind: 'adjust_scalar', target: 'brightness', delta: 0.14, label: 'Increased brightness' };
  }
  if (
    /\b(decrease|lower|reduce|dim|darker|darken)\b.*\b(brightness|luminance|sphere|light)\b/i.test(clean) ||
    /\b(brightness|luminance)\b.*\b(down|lower|softer|less|dim|reduce)\b/i.test(clean)
  ) {
    return { kind: 'adjust_scalar', target: 'brightness', delta: -0.14, label: 'Dimmed brightness' };
  }
  if (
    /\b(softer|lower|reduce|decrease|less|dim|soften)\b.*\b(glow|bloom|halo)\b/i.test(clean) ||
    /\b(glow|bloom|halo)\b.*\b(softer|lower|down|less|dim|subtle|subtler)\b/i.test(clean)
  ) {
    return { kind: 'adjust_scalar', target: 'glow', delta: -0.22, label: 'Softened glow' };
  }
  if (
    /\b(stronger|increase|more|boost|brighter|raise)\b.*\b(glow|bloom|halo)\b/i.test(clean) ||
    /\b(glow|bloom|halo)\b.*\b(stronger|higher|up|more|brighter|boost)\b/i.test(clean)
  ) {
    return { kind: 'adjust_scalar', target: 'glow', delta: 0.22, label: 'Boosted glow' };
  }
  if (
    /\b(faster|speed up|quicker|increase)\b.*\b(orbit|sphere|animation|particles?)\b/i.test(clean) ||
    /\b(orbit|sphere|animation|particles?)\b.*\b(faster|quicker|speed up)\b/i.test(clean)
  ) {
    return { kind: 'adjust_scalar', target: 'speed', delta: 0.22, label: 'Increased orbital speed' };
  }
  if (
    /\b(slower|slow down|calmer|reduce)\b.*\b(orbit|sphere|animation|particles?)\b/i.test(clean) ||
    /\b(orbit|sphere|animation|particles?)\b.*\b(slower|calmer|slow down)\b/i.test(clean)
  ) {
    return { kind: 'adjust_scalar', target: 'speed', delta: -0.22, label: 'Slowed orbital motion' };
  }

  // Surprise me / autonomous generation
  if (/\bsurprise me\b/i.test(clean) && /\b(appearance|colou?r|palette|look|sphere|style|theme|new)\b/i.test(clean)) {
    const gen = generateAutonomousPalette({ seed: Math.floor(Math.random() * 1000) + 1 });
    return {
      kind: 'set_palette',
      mode: 'gradient',
      harmony: gen.harmony,
      gradientMode: gen.gradientMode,
      label: gen.name,
      palette: gen.palette,
      gradientStops: gen.gradientStops,
      glowIntensity: gen.glowIntensity,
      orbitalSpeed: gen.orbitalSpeed,
      reasoning: gen.reasoning,
    };
  }
  if (/^\s*surprise me[.!]?\s*$/i.test(clean)) {
    const gen = generateAutonomousPalette({ seed: Math.floor(Math.random() * 1000) + 1 });
    return {
      kind: 'set_palette',
      mode: 'gradient',
      harmony: gen.harmony,
      gradientMode: gen.gradientMode,
      label: gen.name,
      palette: gen.palette,
      gradientStops: gen.gradientStops,
      glowIntensity: gen.glowIntensity,
      orbitalSpeed: gen.orbitalSpeed,
      reasoning: gen.reasoning,
    };
  }

  const colors = extractColorsWithOrder(clean);

  // Layer-specific colour command (e.g. "Set the core colour to #8B5CF6", "Make the outer particles electric blue")
  const hasActionVerb = /\b(set|change|make|give|turn|paint|colou?r|update|switch|use|mix|create|become|be)\b/i.test(clean);
  if (colors.length > 0 && hasActionVerb) {
    for (const lp of LAYER_PATTERNS) {
      if (lp.match.test(clean) && !/\b(mix|combine|palette|gradient)\b/i.test(clean)) {
        const chosen = colors[0];
        return {
          kind: 'set_layer_color',
          layer: lp.key,
          layerLabel: lp.label,
          color: chosen.hex,
          label: `${lp.label} → ${chosen.name}`,
          reasoning: `Updated the ${lp.label.toLowerCase()} layer directly to ${chosen.hex} (${getColorTemperature(chosen.hex).kind}, contrast ${getContrastRatio(chosen.hex, '#050507').toFixed(1)}:1 on obsidian).`,
        };
      }
    }
  }

  // Named autonomous theme recipes (galaxy, aurora, nebula, black silver violet, futuristic, etc.)
  const mentionsAppearance =
    /\b(sphere|appearance|colou?r|palette|gradient|effect|look like|make yourself|change yourself|give yourself|create|become|turn|glow|theme|combination|style|atmosphere|aurora|nebula|galaxy)\b/i.test(clean);

  if (mentionsAppearance) {
    for (const theme of AUTONOMOUS_THEMES) {
      if (theme.id === 'obsidian-violet') continue;
      if (theme.keywords.test(clean)) {
        return {
          kind: 'set_palette',
          mode: theme.gradientMode === 'animated' ? 'gradient' : 'custom',
          harmony: theme.harmony,
          gradientMode: theme.gradientMode,
          label: theme.name,
          palette: { ...theme.palette },
          gradientStops: [...theme.gradientStops],
          glowIntensity: theme.glowIntensity,
          orbitalSpeed: theme.orbitalSpeed,
          reasoning: theme.reasoning,
        };
      }
    }
  }

  // Single, dual, or multi-colour palette generation
  if (colors.length > 0 && (mentionsAppearance || hasActionVerb)) {
    const mode: SphereColorMode =
      /\bgradient\b/i.test(clean)
        ? 'gradient'
        : colors.length === 1
          ? 'single'
          : colors.length === 2
            ? 'dual'
            : 'multi';

    if (colors.length === 1) {
      const harmony: SphereColorHarmony = /\bmonochrom/i.test(clean)
        ? 'monochromatic'
        : /\bcomplement/i.test(clean)
          ? 'complementary'
          : /\btriadic/i.test(clean)
            ? 'triadic'
            : 'analogous';
      const gen = generateHarmoniousPalette(colors[0].hex, harmony);
      return {
        kind: 'set_palette',
        mode,
        harmony,
        gradientMode: mode === 'gradient' ? 'animated' : 'radial',
        label: colors[0].name,
        palette: gen.palette,
        gradientStops: gen.gradientStops,
        reasoning: gen.reasoning,
      };
    }

    const label = colors.slice(0, 3).map((c) => c.name).join(' + ');
    const built = buildMultiColorPalette(colors.map((c) => c.hex), label);
    return {
      kind: 'set_palette',
      mode,
      harmony: built.harmony,
      gradientMode: mode === 'gradient' ? 'animated' : 'radial',
      label,
      palette: built.palette,
      gradientStops: built.gradientStops,
      reasoning: built.reasoning,
    };
  }

  return null;
}

export function explainCurrentSphereAppearance(
  appearance: SphereAppearanceConfig,
  palette: SphereCustomPalette,
): string {
  const report = evaluatePaletteComposition(palette, appearance.harmony);
  return `${appearance.activePaletteName} (${appearance.mode} mode · ${appearance.harmony} harmony · ${report.temperature}, ~${report.estimatedKelvin}K). ${appearance.lastReasoning} Contrast against obsidian: core ${report.coreContrastOnDark}:1, primary ${report.primaryContrastOnDark}:1, highlights ${report.highlightContrastOnDark}:1.`;
}
