import * as THREE from 'three';
import type { ParticleQuality } from '../../types/jarvis';

export interface ParticleQualityPreset {
  shellParticles: number;
  ambientParticles: number;
  latticeNodes: number;
  maxLinksPerNode: number;
  linkDistance: number;
}

export const PARTICLE_PRESETS: Record<ParticleQuality, ParticleQualityPreset> = {
  low: {
    shellParticles: 1100,
    ambientParticles: 180,
    latticeNodes: 56,
    maxLinksPerNode: 3,
    linkDistance: 0.72,
  },
  balanced: {
    shellParticles: 2000,
    ambientParticles: 320,
    latticeNodes: 78,
    maxLinksPerNode: 3,
    linkDistance: 0.68,
  },
  high: {
    shellParticles: 3200,
    ambientParticles: 520,
    latticeNodes: 96,
    maxLinksPerNode: 4,
    linkDistance: 0.64,
  },
  ultra: {
    shellParticles: 4600,
    ambientParticles: 760,
    latticeNodes: 118,
    maxLinksPerNode: 4,
    linkDistance: 0.62,
  },
};

export interface ParticleLayerUniform {
  color: THREE.Color;
  brightness: number;
  opacity: number;
  glow: number;
  density: number;
  speed: number;
  animationIntensity: number;
}

export interface ParticleSystemHandle {
  group: THREE.Group;
  update: (params: ParticleUpdateParams) => void;
  dispose: () => void;
}

export interface ParticleUpdateParams {
  time: number;
  // Legacy / fallback base colours
  primary: THREE.Color;
  secondary: THREE.Color;
  highlight: THREE.Color;
  // Independent layer controls
  innerLayer?: ParticleLayerUniform;
  middleLayer?: ParticleLayerUniform;
  outerLayer?: ParticleLayerUniform;
  floatingLayer?: ParticleLayerUniform;
  highlightLayer?: ParticleLayerUniform;
  linkColor?: THREE.Color;
  linkBrightness?: number;
  linkDensity?: number;
  linkSpeed?: number;
  // Gradient controls: 0=role, 1=radial, 2=linear, 3=animated
  gradientMode?: number;
  gradientMix?: number;
  gradientSpeed?: number;
  gradStop0?: THREE.Color;
  gradStop1?: THREE.Color;
  gradStop2?: THREE.Color;
  gradStop3?: THREE.Color;
  // Physics
  expansion: number;
  inwardPull: number;
  turbulence: number;
  waveStrength: number;
  audioLevel: number;
  connectionOpacity: number;
  brightness: number;
  glowMultiplier?: number;
  densityMultiplier?: number;
  animationIntensity?: number;
  dimFactor: number;
  disintegrate: number;
  particleSpread?: number;
  pulseRate?: number;
  pulseAmplitude?: number;
  pixelRatio: number;
  pointScale: number;
  reducedMotion: boolean;
  // Color-wave propagation (0..1 sweeps new emotion palette across sphere)
  colorWaveProgress?: number;
  prevInnerColor?: THREE.Color;
  prevMiddleColor?: THREE.Color;
  prevOuterColor?: THREE.Color;
  prevFloatingColor?: THREE.Color;
  prevHighlightColor?: THREE.Color;
}

const PARTICLE_VERTEX_SHADER = /* glsl */ `
  attribute float aScale;
  attribute float aPhase;
  attribute float aLayer;
  attribute float aSeed;
  attribute vec3 aBurst;

  uniform float uTime;
  uniform float uExpansion;
  uniform float uInwardPull;
  uniform float uTurbulence;
  uniform float uWaveStrength;
  uniform float uAudioLevel;
  uniform float uDisintegrate;
  uniform float uParticleSpread;
  uniform float uPulseRate;
  uniform float uPulseAmplitude;
  uniform float uPixelRatio;
  uniform float uPointScale;
  uniform float uReducedMotion;
  uniform float uAnimIntensity;
  uniform float uDensityMult;
  uniform vec4 uInnerParams;      // x=brightness, y=opacity, z=glow, w=density
  uniform vec4 uMiddleParams;
  uniform vec4 uOuterParams;
  uniform vec4 uFloatingParams;
  uniform vec4 uLayerSpeeds;      // x=inner, y=middle, z=outer, w=floating
  uniform vec4 uLayerAnim;        // x=inner, y=middle, z=outer, w=floating
  uniform float uIsAnchor;

  varying float vLayerRaw;
  varying float vHighlight;
  varying float vAlpha;
  varying float vDepth;
  varying vec3 vLocalDir;
  varying float vRadiusNorm;
  varying float vSeed;

  void main() {
    float isInner = step(aLayer, 0.42);
    float isMiddle = step(0.42, aLayer) * step(aLayer, 0.80);
    float isOuter = step(0.80, aLayer) * step(aLayer, 1.2);
    float isHalo = step(1.2, aLayer);

    float layerDensity =
      uInnerParams.w * isInner +
      uMiddleParams.w * isMiddle +
      uOuterParams.w * isOuter +
      uFloatingParams.w * isHalo;
    float visible = step(aSeed, clamp(layerDensity * uDensityMult, 0.08, 1.0));

    float layerSpeed =
      uLayerSpeeds.x * isInner +
      uLayerSpeeds.y * isMiddle +
      uLayerSpeeds.z * isOuter +
      uLayerSpeeds.w * isHalo;
    float layerAnim = (
      uLayerAnim.x * isInner +
      uLayerAnim.y * isMiddle +
      uLayerAnim.z * isOuter +
      uLayerAnim.w * isHalo
    ) * uAnimIntensity;

    float motion = mix(1.0, 0.14, uReducedMotion) * layerAnim;
    vec3 basePos = position;
    float r = length(basePos);
    vec3 dir = basePos / max(r, 0.0001);

    // Organic intelligent swirl across spherical shells
    float t = uTime * (0.42 + aLayer * 0.14) * max(0.05, layerSpeed) * motion;
    float swirlAngle = (sin(t * 0.55 + aPhase) * 0.16 + cos(t * 0.31 + dir.y * 2.8) * 0.11) * (0.45 + uTurbulence);
    float cs = cos(swirlAngle);
    float sn = sin(swirlAngle);
    vec3 swirled = vec3(
      basePos.x * cs - basePos.z * sn,
      basePos.y,
      basePos.x * sn + basePos.z * cs
    );

    // Secondary harmonic undulation along latitude/longitude
    float harmonic =
      sin(swirled.x * 2.7 + t * 1.15 + aPhase) *
      cos(swirled.y * 2.9 - t * 0.92 + aSeed * 6.2831) +
      sin(swirled.z * 3.1 + t * 0.78);

    float breathe = sin(uTime * 1.05 * uPulseRate * motion + aLayer * 1.4) * uPulseAmplitude * motion;
    float wave = sin(dir.y * 5.2 - uTime * 2.8 * motion + aPhase) * uWaveStrength * 0.065 * motion;
    float audioPulse = uAudioLevel * (0.095 + 0.04 * sin(aSeed * 18.0 + uTime * 8.0 * motion));

    // Inward gravitational convergence during Thinking/Focus states
    float pull = uInwardPull * (0.16 + (1.0 - clamp(aLayer, 0.0, 1.0)) * 0.18);
    float spreadOffset = uParticleSpread * (0.35 + aSeed * 0.85) * (0.6 + aLayer * 0.45);

    float targetRadius = r * uExpansion * (1.0 + breathe - pull) + spreadOffset + harmonic * 0.052 * uTurbulence * motion + wave + audioPulse;
    float haloFloat = isHalo * sin(uTime * 0.65 * max(0.1, layerSpeed) * motion + aPhase * 2.0) * 0.12;

    vec3 finalPos = normalize(swirled) * max(targetRadius + haloFloat, 0.15);
    finalPos.y += cos(swirled.x * 2.2 + uTime * 0.85 * motion + aPhase) * 0.025 * uTurbulence * motion;

    // Dramatic staggered 3D atomic disintegration & swirling vortex scatter/reformation
    float peel = smoothstep(aSeed * 0.42, 0.42 + aSeed * 0.58, uDisintegrate);
    float burstCurve = pow(peel, 1.18);
    float spinOut = peel * (1.55 + aSeed * 3.1) + uTime * peel * 0.42 * motion;
    float sCos = cos(spinOut);
    float sSin = sin(spinOut);
    vec3 radialBurst = vec3(
      aBurst.x * sCos - aBurst.z * sSin,
      aBurst.y + sin(uTime * 1.25 * motion + aPhase) * 0.42,
      aBurst.x * sSin + aBurst.z * sCos
    );
    // Subtle tangential orbital ribbon drift so atoms physically orbit out before dispersing
    vec3 tangentDir = normalize(cross(dir, vec3(0.0, 1.0, 0.0)) + vec3(0.001, 0.0, 0.0));
    float swirlDrift = sin(peel * 3.14159) * (0.48 + aLayer * 0.45);
    float scatterDist = burstCurve * (2.85 + aSeed * 4.8 + aLayer * 1.55);
    finalPos += radialBurst * scatterDist + tangentDir * swirlDrift;

    vec4 mvPosition = modelViewMatrix * vec4(finalPos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float dist = max(-mvPosition.z, 0.5);
    float disintSize = mix(1.0, 0.58 + aSeed * 0.92, peel);
    float glowSize = mix(1.0, 1.18, step(0.5, uIsAnchor));
    gl_PointSize = visible * aScale * disintSize * glowSize * uPointScale * uPixelRatio * (18.5 / dist);
    gl_PointSize = clamp(gl_PointSize, 0.0, 32.0);

    // Highlight crest sweeps organically over the surface
    float crest = 0.5 + 0.5 * sin(dot(dir, normalize(vec3(0.45, 0.85, 0.35))) * 3.8 - uTime * 1.1 * motion + aPhase * 0.4);
    float scanBand = pow(max(0.0, sin(dir.y * 2.6 - uTime * 2.1 * motion)), 10.0) * uWaveStrength;
    float shatterGlow = sin(clamp(peel, 0.0, 1.0) * 3.14159) * 0.78;

    vLayerRaw = aLayer;
    vLocalDir = dir;
    vRadiusNorm = clamp((r - 0.45) / 1.65, 0.0, 1.0);
    vSeed = aSeed;
    vHighlight = clamp(crest * 0.52 + scanBand * 0.88 + uAudioLevel * 0.42 + shatterGlow + uIsAnchor * 0.35, 0.0, 1.0);
    vDepth = smoothstep(9.2, 1.75, dist);

    float layerOpacity =
      uInnerParams.y * isInner +
      uMiddleParams.y * isMiddle +
      uOuterParams.y * isOuter +
      uFloatingParams.y * isHalo;
    float disintFade = mix(1.0, 0.42 + 0.46 * (1.0 - aSeed * 0.45), peel);
    vAlpha =
      visible *
      layerOpacity *
      mix(0.38, 0.96, vDepth) *
      mix(1.0, 0.54, isHalo) *
      disintFade *
      (0.74 + 0.26 * sin(uTime * 1.55 * motion + aPhase * 3.1));
  }
`;

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uInnerColor;
  uniform vec3 uMiddleColor;
  uniform vec3 uOuterColor;
  uniform vec3 uFloatingColor;
  uniform vec3 uHighlightColor;
  uniform vec4 uInnerParams;      // x=brightness, y=opacity, z=glow, w=density
  uniform vec4 uMiddleParams;
  uniform vec4 uOuterParams;
  uniform vec4 uFloatingParams;
  uniform vec4 uHighlightParams;  // x=brightness, y=opacity, z=glow, w=density
  uniform float uGradientMode;    // 0=layered, 1=radial, 2=linear, 3=animated
  uniform float uGradientMix;
  uniform float uGradientSpeed;
  uniform vec3 uGradStop0;
  uniform vec3 uGradStop1;
  uniform vec3 uGradStop2;
  uniform vec3 uGradStop3;
  uniform float uBrightness;
  uniform float uGlowMult;
  uniform float uDimFactor;
  uniform float uIsAnchor;
  uniform float uColorWaveProgress;
  uniform vec3 uPrevInnerColor;
  uniform vec3 uPrevMiddleColor;
  uniform vec3 uPrevOuterColor;
  uniform vec3 uPrevFloatingColor;
  uniform vec3 uPrevHighlightColor;

  varying float vLayerRaw;
  varying float vHighlight;
  varying float vAlpha;
  varying float vDepth;
  varying vec3 vLocalDir;
  varying float vRadiusNorm;
  varying float vSeed;

  vec3 sampleGrad(float t) {
    float f = clamp(t, 0.0, 1.0) * 3.0;
    if (f < 1.0) return mix(uGradStop0, uGradStop1, f);
    if (f < 2.0) return mix(uGradStop1, uGradStop2, f - 1.0);
    return mix(uGradStop2, uGradStop3, f - 2.0);
  }

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;

    float isInner = step(vLayerRaw, 0.42);
    float isMiddle = step(0.42, vLayerRaw) * step(vLayerRaw, 0.80);
    float isOuter = step(0.80, vLayerRaw) * step(vLayerRaw, 1.2);
    float isHalo = step(1.2, vLayerRaw);

    float layerBright =
      uInnerParams.x * isInner +
      uMiddleParams.x * isMiddle +
      uOuterParams.x * isOuter +
      uFloatingParams.x * isHalo;
    float layerGlow = (
      uInnerParams.z * isInner +
      uMiddleParams.z * isMiddle +
      uOuterParams.z * isOuter +
      uFloatingParams.z * isHalo
    ) * uGlowMult;

    // Crisp luminous core + soft controlled optical falloff
    float core = exp(-d * d * mix(26.0, 18.0, clamp(layerGlow * 0.45, 0.0, 1.0)));
    float halo = smoothstep(0.5, 0.04, d) * (0.34 + 0.24 * clamp(layerGlow, 0.0, 1.6));
    float intensity = core + halo;

    vec3 layeredCol =
      uInnerColor * isInner +
      uMiddleColor * isMiddle +
      uOuterColor * isOuter +
      uFloatingColor * isHalo;

    // Pole-to-pole emotion color-wave transition
    float waveFront = clamp(uColorWaveProgress, 0.0, 1.0);
    float waveEdgeGlow = 0.0;
    if (waveFront > 0.001 && waveFront < 0.999) {
      vec3 prevLayered =
        uPrevInnerColor * isInner +
        uPrevMiddleColor * isMiddle +
        uPrevOuterColor * isOuter +
        uPrevFloatingColor * isHalo;
      float lat = vLocalDir.y * 0.5 + 0.5;
      float sweep = smoothstep(waveFront * 1.35 - 0.35, waveFront * 1.35, lat);
      layeredCol = mix(layeredCol, prevLayered, sweep);
      waveEdgeGlow = exp(-pow((lat - (waveFront * 1.35 - 0.175)) * 7.5, 2.0)) * 0.55;
    }

    // Subtle particle-level tonal variation without losing harmony
    layeredCol *= 0.90 + vSeed * 0.22;

    float gradT = vRadiusNorm;
    if (uGradientMode > 1.5 && uGradientMode < 2.5) {
      gradT = clamp(vLocalDir.y * 0.5 + 0.5, 0.0, 1.0);
    } else if (uGradientMode > 2.5) {
      gradT = fract(vRadiusNorm * 0.65 + vLocalDir.y * 0.35 + vLocalDir.x * 0.2 + uTime * 0.14 * uGradientSpeed);
      gradT = abs(gradT * 2.0 - 1.0);
    }
    vec3 gradCol = sampleGrad(gradT);
    vec3 baseCol = mix(layeredCol, gradCol, clamp(uGradientMix, 0.0, 1.0));

    vec3 targetHi = (waveFront > 0.001 && waveFront < 0.999)
      ? mix(uHighlightColor, uPrevHighlightColor, smoothstep(waveFront * 1.35 - 0.35, waveFront * 1.35, vLocalDir.y * 0.5 + 0.5))
      : uHighlightColor;
    float highlightAmt = clamp(
      pow(vHighlight, 1.45) * 0.68 * uHighlightParams.y +
      core * 0.36 * uHighlightParams.z +
      waveEdgeGlow +
      uIsAnchor * 0.45,
      0.0,
      1.0
    );
    vec3 col = mix(baseCol, targetHi * uHighlightParams.x, highlightAmt);

    float depthLuma = mix(0.66, 1.12, vDepth);
    float alpha = intensity * vAlpha * uDimFactor * (0.68 + 0.18 * uBrightness);
    vec3 outCol = max(col * uBrightness * layerBright * depthLuma * (0.68 + core * 0.36), vec3(0.0));
    gl_FragColor = vec4(outCol, clamp(alpha, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const LINK_VERTEX_SHADER = /* glsl */ `
  attribute float aSeed;
  uniform float uTime;
  uniform float uExpansion;
  uniform float uInwardPull;
  uniform float uTurbulence;
  uniform float uWaveStrength;
  uniform float uReducedMotion;
  uniform float uLinkSpeed;
  uniform float uLinkDensity;

  varying float vPulse;
  varying float vVisible;

  void main() {
    float motion = mix(1.0, 0.14, uReducedMotion) * max(0.08, uLinkSpeed);
    vec3 dir = normalize(position);
    float r = length(position);
    float breathe = sin(uTime * 1.05 * motion) * 0.025;
    float pull = uInwardPull * 0.22;
    vec3 pos = dir * r * uExpansion * (1.0 + breathe - pull);

    float wave = pow(max(0.0, sin(dir.y * 3.0 - uTime * 2.2 * motion + aSeed * 6.2831)), 5.0);
    float shimmer = 0.4 + 0.6 * sin(uTime * 1.5 * motion + aSeed * 12.56);
    vPulse = clamp(shimmer * 0.55 + wave * (0.45 + uWaveStrength * 0.8), 0.0, 1.0);
    vVisible = step(aSeed, clamp(uLinkDensity, 0.0, 1.0));

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const LINK_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uPrimary;
  uniform vec3 uHighlight;
  uniform float uOpacity;
  uniform float uBrightness;
  uniform float uDimFactor;

  varying float vPulse;
  varying float vVisible;

  void main() {
    if (vVisible < 0.5) discard;
    vec3 col = mix(uPrimary, uHighlight, clamp(vPulse * 0.55, 0.0, 1.0)) * uBrightness;
    float alpha = uOpacity * (0.35 + vPulse * 0.72) * uDimFactor;
    gl_FragColor = vec4(max(col, vec3(0.0)), clamp(alpha, 0.0, 0.82));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function createParticleSystem(quality: ParticleQuality): ParticleSystemHandle {
  const preset = PARTICLE_PRESETS[quality] ?? PARTICLE_PRESETS.high;
  const rng = createRng(42719);
  const group = new THREE.Group();
  group.name = 'jarvis-particle-system';

  const totalParticles = preset.shellParticles + preset.ambientParticles;
  const positions = new Float32Array(totalParticles * 3);
  const bursts = new Float32Array(totalParticles * 3);
  const scales = new Float32Array(totalParticles);
  const phases = new Float32Array(totalParticles);
  const layers = new Float32Array(totalParticles);
  const seeds = new Float32Array(totalParticles);

  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  const assignBurst = (idx: number, px: number, py: number, pz: number) => {
    const len = Math.hypot(px, py, pz) || 1;
    const bx = px / len + (rng() - 0.5) * 0.95;
    const by = py / len + (rng() - 0.5) * 0.95;
    const bz = pz / len + (rng() - 0.5) * 0.95;
    const bLen = Math.hypot(bx, by, bz) || 1;
    bursts[idx * 3] = bx / bLen;
    bursts[idx * 3 + 1] = by / bLen;
    bursts[idx * 3 + 2] = bz / bLen;
  };

  for (let i = 0; i < preset.shellParticles; i++) {
    const bandRoll = rng();
    let radius: number;
    let layerValue: number;
    let baseScale: number;

    if (bandRoll < 0.24) {
      radius = 0.48 + rng() * 0.34;
      layerValue = 0.14 + rng() * 0.24;
      baseScale = 0.8 + rng() * 1.15;
    } else if (bandRoll < 0.76) {
      const u = i / preset.shellParticles;
      const y = 1 - 2 * u;
      const radialAtY = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      const jitter = (rng() - 0.5) * 0.085;
      radius = 1.14 + Math.sin(u * Math.PI * 5.0) * 0.055 + jitter;
      layerValue = 0.50 + rng() * 0.28;
      baseScale = 0.9 + rng() * 1.45;

      const px = Math.cos(theta) * radialAtY * radius;
      const py = y * radius;
      const pz = Math.sin(theta) * radialAtY * radius;
      positions[i * 3] = px;
      positions[i * 3 + 1] = py;
      positions[i * 3 + 2] = pz;
      assignBurst(i, px, py, pz);
      scales[i] = baseScale;
      phases[i] = rng() * Math.PI * 2;
      layers[i] = layerValue;
      seeds[i] = rng();
      continue;
    } else {
      radius = 1.32 + rng() * 0.26;
      layerValue = 0.86 + rng() * 0.28;
      baseScale = 0.65 + rng() * 1.1;
    }

    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    const px = radius * Math.sin(phi) * Math.cos(theta);
    const py = radius * Math.cos(phi);
    const pz = radius * Math.sin(phi) * Math.sin(theta);
    positions[i * 3] = px;
    positions[i * 3 + 1] = py;
    positions[i * 3 + 2] = pz;
    assignBurst(i, px, py, pz);
    scales[i] = baseScale;
    phases[i] = rng() * Math.PI * 2;
    layers[i] = layerValue;
    seeds[i] = rng();
  }

  for (let j = 0; j < preset.ambientParticles; j++) {
    const idx = preset.shellParticles + j;
    const radius = 1.56 + Math.pow(rng(), 1.3) * 1.18;
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    const px = radius * Math.sin(phi) * Math.cos(theta);
    const py = radius * Math.cos(phi);
    const pz = radius * Math.sin(phi) * Math.sin(theta);
    positions[idx * 3] = px;
    positions[idx * 3 + 1] = py;
    positions[idx * 3 + 2] = pz;
    assignBurst(idx, px, py, pz);
    scales[idx] = 0.5 + rng() * 0.92;
    phases[idx] = rng() * Math.PI * 2;
    layers[idx] = 1.35;
    seeds[idx] = rng();
  }

  const particleGeo = new THREE.BufferGeometry();
  particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  particleGeo.setAttribute('aBurst', new THREE.BufferAttribute(bursts, 3));
  particleGeo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
  particleGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  particleGeo.setAttribute('aLayer', new THREE.BufferAttribute(layers, 1));
  particleGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

  const sharedUniforms = () => ({
    uTime: { value: 0 },
    uExpansion: { value: 1 },
    uInwardPull: { value: 0 },
    uTurbulence: { value: 0.28 },
    uWaveStrength: { value: 0.25 },
    uAudioLevel: { value: 0 },
    uDisintegrate: { value: 0 },
    uParticleSpread: { value: 0 },
    uPulseRate: { value: 1 },
    uPulseAmplitude: { value: 0.032 },
    uPixelRatio: { value: 1 },
    uPointScale: { value: 1 },
    uReducedMotion: { value: 0 },
    uAnimIntensity: { value: 1 },
    uDensityMult: { value: 1 },
    uInnerColor: { value: new THREE.Color('#A78BFA') },
    uMiddleColor: { value: new THREE.Color('#7C3AED') },
    uOuterColor: { value: new THREE.Color('#2E1065') },
    uFloatingColor: { value: new THREE.Color('#C4B5FD') },
    uHighlightColor: { value: new THREE.Color('#E9D5FF') },
    uInnerParams: { value: new THREE.Vector4(1, 0.9, 1, 1) },
    uMiddleParams: { value: new THREE.Vector4(1, 0.96, 1, 1) },
    uOuterParams: { value: new THREE.Vector4(1, 0.85, 0.9, 1) },
    uFloatingParams: { value: new THREE.Vector4(0.9, 0.68, 0.75, 1) },
    uHighlightParams: { value: new THREE.Vector4(1.15, 0.92, 1, 1) },
    uLayerSpeeds: { value: new THREE.Vector4(1, 1, 0.92, 0.85) },
    uLayerAnim: { value: new THREE.Vector4(1, 1, 0.95, 0.9) },
    uGradientMode: { value: 0 },
    uGradientMix: { value: 0 },
    uGradientSpeed: { value: 0.55 },
    uGradStop0: { value: new THREE.Color('#2E1065') },
    uGradStop1: { value: new THREE.Color('#7C3AED') },
    uGradStop2: { value: new THREE.Color('#A78BFA') },
    uGradStop3: { value: new THREE.Color('#E9D5FF') },
    uBrightness: { value: 1.05 },
    uGlowMult: { value: 1.0 },
    uDimFactor: { value: 1.0 },
    uIsAnchor: { value: 0 },
    uColorWaveProgress: { value: 1.0 },
    uPrevInnerColor: { value: new THREE.Color('#A78BFA') },
    uPrevMiddleColor: { value: new THREE.Color('#7C3AED') },
    uPrevOuterColor: { value: new THREE.Color('#2E1065') },
    uPrevFloatingColor: { value: new THREE.Color('#C4B5FD') },
    uPrevHighlightColor: { value: new THREE.Color('#E9D5FF') },
  });

  const particleMat = new THREE.ShaderMaterial({
    vertexShader: PARTICLE_VERTEX_SHADER,
    fragmentShader: PARTICLE_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: sharedUniforms(),
  });

  const nodeUniforms = sharedUniforms();
  nodeUniforms.uIsAnchor.value = 1;
  const nodeMat = new THREE.ShaderMaterial({
    vertexShader: PARTICLE_VERTEX_SHADER,
    fragmentShader: PARTICLE_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: nodeUniforms,
  });

  const particlePoints = new THREE.Points(particleGeo, particleMat);
  particlePoints.frustumCulled = false;
  particlePoints.renderOrder = 4;
  group.add(particlePoints);

  // ---- 2. Interconnected atomic filament lattice ----
  const nodeCoords: THREE.Vector3[] = [];
  for (let i = 0; i < preset.latticeNodes; i++) {
    const u = (i + 0.5) / preset.latticeNodes;
    const y = 1 - 2 * u;
    const radialAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i * 1.02;
    const shell = i % 3 === 0 ? 0.88 : 1.18 + (rng() - 0.5) * 0.1;
    nodeCoords.push(
      new THREE.Vector3(
        Math.cos(theta) * radialAtY * shell,
        y * shell,
        Math.sin(theta) * radialAtY * shell,
      ),
    );
  }

  const linkVerts: number[] = [];
  const linkSeeds: number[] = [];

  for (let i = 0; i < nodeCoords.length; i++) {
    let links = 0;
    for (let j = i + 1; j < nodeCoords.length; j++) {
      if (links >= preset.maxLinksPerNode) break;
      const dist = nodeCoords[i].distanceTo(nodeCoords[j]);
      if (dist <= preset.linkDistance) {
        const s = rng();
        linkVerts.push(
          nodeCoords[i].x, nodeCoords[i].y, nodeCoords[i].z,
          nodeCoords[j].x, nodeCoords[j].y, nodeCoords[j].z,
        );
        linkSeeds.push(s, s);
        links++;
      }
    }
  }

  const linkGeo = new THREE.BufferGeometry();
  linkGeo.setAttribute('position', new THREE.Float32BufferAttribute(linkVerts, 3));
  linkGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(linkSeeds, 1));

  const linkMat = new THREE.ShaderMaterial({
    vertexShader: LINK_VERTEX_SHADER,
    fragmentShader: LINK_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uExpansion: { value: 1 },
      uInwardPull: { value: 0 },
      uTurbulence: { value: 0.28 },
      uWaveStrength: { value: 0.25 },
      uReducedMotion: { value: 0 },
      uLinkSpeed: { value: 1 },
      uLinkDensity: { value: 1 },
      uPrimary: { value: new THREE.Color('#7C3AED') },
      uHighlight: { value: new THREE.Color('#EDE9FE') },
      uOpacity: { value: 0.24 },
      uBrightness: { value: 1.0 },
      uDimFactor: { value: 1.0 },
    },
  });

  const linkSegments = new THREE.LineSegments(linkGeo, linkMat);
  linkSegments.renderOrder = 3;
  group.add(linkSegments);

  // Node anchor highlights
  const nodePositions = new Float32Array(nodeCoords.length * 3);
  const nodeBursts = new Float32Array(nodeCoords.length * 3);
  const nodeScales = new Float32Array(nodeCoords.length);
  const nodePhases = new Float32Array(nodeCoords.length);
  const nodeLayers = new Float32Array(nodeCoords.length);
  const nodeSeeds = new Float32Array(nodeCoords.length);

  for (let i = 0; i < nodeCoords.length; i++) {
    const px = nodeCoords[i].x;
    const py = nodeCoords[i].y;
    const pz = nodeCoords[i].z;
    nodePositions[i * 3] = px;
    nodePositions[i * 3 + 1] = py;
    nodePositions[i * 3 + 2] = pz;
    const len = Math.hypot(px, py, pz) || 1;
    nodeBursts[i * 3] = px / len + (rng() - 0.5) * 0.6;
    nodeBursts[i * 3 + 1] = py / len + (rng() - 0.5) * 0.6;
    nodeBursts[i * 3 + 2] = pz / len + (rng() - 0.5) * 0.6;
    nodeScales[i] = 2.0 + rng() * 1.1;
    nodePhases[i] = rng() * Math.PI * 2;
    nodeLayers[i] = 0.72;
    nodeSeeds[i] = rng();
  }

  const nodeGeo = new THREE.BufferGeometry();
  nodeGeo.setAttribute('position', new THREE.BufferAttribute(nodePositions, 3));
  nodeGeo.setAttribute('aBurst', new THREE.BufferAttribute(nodeBursts, 3));
  nodeGeo.setAttribute('aScale', new THREE.BufferAttribute(nodeScales, 1));
  nodeGeo.setAttribute('aPhase', new THREE.BufferAttribute(nodePhases, 1));
  nodeGeo.setAttribute('aLayer', new THREE.BufferAttribute(nodeLayers, 1));
  nodeGeo.setAttribute('aSeed', new THREE.BufferAttribute(nodeSeeds, 1));

  const nodePoints = new THREE.Points(nodeGeo, nodeMat);
  nodePoints.frustumCulled = false;
  nodePoints.renderOrder = 5;
  group.add(nodePoints);

  const syncMat = (u: Record<string, THREE.IUniform>, params: ParticleUpdateParams) => {
    u.uTime.value = params.time;
    u.uInnerColor.value.copy(params.innerLayer?.color ?? params.primary);
    u.uMiddleColor.value.copy(params.middleLayer?.color ?? params.primary);
    u.uOuterColor.value.copy(params.outerLayer?.color ?? params.secondary);
    u.uFloatingColor.value.copy(params.floatingLayer?.color ?? params.secondary);
    u.uHighlightColor.value.copy(params.highlightLayer?.color ?? params.highlight);

    u.uInnerParams.value.set(
      params.innerLayer?.brightness ?? 1,
      params.innerLayer?.opacity ?? 0.9,
      params.innerLayer?.glow ?? 1,
      params.innerLayer?.density ?? 1,
    );
    u.uMiddleParams.value.set(
      params.middleLayer?.brightness ?? 1,
      params.middleLayer?.opacity ?? 0.96,
      params.middleLayer?.glow ?? 1,
      params.middleLayer?.density ?? 1,
    );
    u.uOuterParams.value.set(
      params.outerLayer?.brightness ?? 1,
      params.outerLayer?.opacity ?? 0.85,
      params.outerLayer?.glow ?? 0.9,
      params.outerLayer?.density ?? 1,
    );
    u.uFloatingParams.value.set(
      params.floatingLayer?.brightness ?? 0.9,
      params.floatingLayer?.opacity ?? 0.68,
      params.floatingLayer?.glow ?? 0.75,
      params.floatingLayer?.density ?? 1,
    );
    u.uHighlightParams.value.set(
      params.highlightLayer?.brightness ?? 1.15,
      params.highlightLayer?.opacity ?? 0.92,
      params.highlightLayer?.glow ?? 1,
      params.highlightLayer?.density ?? 1,
    );
    u.uLayerSpeeds.value.set(
      params.innerLayer?.speed ?? 1,
      params.middleLayer?.speed ?? 1,
      params.outerLayer?.speed ?? 0.92,
      params.floatingLayer?.speed ?? 0.85,
    );
    u.uLayerAnim.value.set(
      params.innerLayer?.animationIntensity ?? 1,
      params.middleLayer?.animationIntensity ?? 1,
      params.outerLayer?.animationIntensity ?? 0.95,
      params.floatingLayer?.animationIntensity ?? 0.9,
    );

    u.uGradientMode.value = params.gradientMode ?? 0;
    u.uGradientMix.value = params.gradientMix ?? 0;
    u.uGradientSpeed.value = params.gradientSpeed ?? 0.55;
    u.uGradStop0.value.copy(params.gradStop0 ?? params.secondary);
    u.uGradStop1.value.copy(params.gradStop1 ?? params.primary);
    u.uGradStop2.value.copy(params.gradStop2 ?? params.primary);
    u.uGradStop3.value.copy(params.gradStop3 ?? params.highlight);

    u.uExpansion.value = params.expansion;
    u.uInwardPull.value = params.inwardPull;
    u.uTurbulence.value = params.turbulence;
    u.uWaveStrength.value = params.waveStrength;
    u.uAudioLevel.value = params.audioLevel;
    u.uDisintegrate.value = params.disintegrate;
    u.uParticleSpread.value = params.particleSpread ?? 0;
    u.uPulseRate.value = params.pulseRate ?? 1;
    u.uPulseAmplitude.value = params.pulseAmplitude ?? 0.032;
    u.uBrightness.value = params.brightness;
    u.uGlowMult.value = params.glowMultiplier ?? 1;
    u.uDensityMult.value = params.densityMultiplier ?? 1;
    u.uAnimIntensity.value = params.animationIntensity ?? 1;
    u.uDimFactor.value = params.dimFactor;
    u.uPixelRatio.value = params.pixelRatio;
    u.uPointScale.value = params.pointScale;
    u.uReducedMotion.value = params.reducedMotion ? 1 : 0;
    u.uColorWaveProgress.value = params.colorWaveProgress ?? 1;
    if (params.prevInnerColor) u.uPrevInnerColor.value.copy(params.prevInnerColor);
    if (params.prevMiddleColor) u.uPrevMiddleColor.value.copy(params.prevMiddleColor);
    if (params.prevOuterColor) u.uPrevOuterColor.value.copy(params.prevOuterColor);
    if (params.prevFloatingColor) u.uPrevFloatingColor.value.copy(params.prevFloatingColor);
    if (params.prevHighlightColor) u.uPrevHighlightColor.value.copy(params.prevHighlightColor);
  };

  return {
    group,
    update(params: ParticleUpdateParams) {
      syncMat(particleMat.uniforms, params);
      syncMat(nodeMat.uniforms, params);
      // Anchor nodes respect highlight layer density directly
      nodeMat.uniforms.uMiddleParams.value.w = params.highlightLayer?.density ?? 1;
      nodeMat.uniforms.uMiddleParams.value.y = params.highlightLayer?.opacity ?? 0.92;

      const linkFade = Math.max(0, 1 - params.disintegrate * 2.1);
      const lu = linkMat.uniforms;
      lu.uTime.value = params.time;
      lu.uPrimary.value.copy(params.linkColor ?? params.primary);
      lu.uHighlight.value.copy(params.highlightLayer?.color ?? params.highlight);
      lu.uExpansion.value = params.expansion * (1 + params.disintegrate * 0.65);
      lu.uInwardPull.value = params.inwardPull;
      lu.uTurbulence.value = params.turbulence;
      lu.uWaveStrength.value = params.waveStrength;
      lu.uOpacity.value = params.connectionOpacity * linkFade;
      lu.uBrightness.value = (params.linkBrightness ?? 1) * params.brightness * 0.95;
      lu.uLinkSpeed.value = params.linkSpeed ?? 1;
      lu.uLinkDensity.value = (params.linkDensity ?? 1) * (params.densityMultiplier ?? 1);
      lu.uDimFactor.value = params.dimFactor;
      lu.uReducedMotion.value = params.reducedMotion ? 1 : 0;
    },
    dispose() {
      particleGeo.dispose();
      particleMat.dispose();
      nodeMat.dispose();
      linkGeo.dispose();
      linkMat.dispose();
      nodeGeo.dispose();
    },
  };
}
