import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { getEmotionProfile } from '../../controllers/EmotionController';
import { getSphereStateProfile } from '../../controllers/SphereStateController';
import {
  AUTONOMOUS_EMOTION_PALETTES,
  SIGNATURE_PURPLE_PALETTE,
  SPHERE_LAYER_META,
} from '../../services/colorIntelligence';
import { normalizeCustomPalette } from '../../services/spherePalette';
import type {
  EmotionKey,
  ParticleQuality,
  SphereAppearanceConfig,
  SphereColorMode,
  SphereCustomPalette,
  SphereLayerKey,
  SphereState,
} from '../../types/jarvis';
import type { VisionSphereSignal } from '../../types/vision';
import { createOrbitalSystem } from './OrbitalSystem';
import { createParticleSystem } from './ParticleSystem';
import { sphereControlService } from '../../services/spatial/sphereControlService';

export interface AtomicSphereProps {
  emotion: EmotionKey;
  state: SphereState;
  sizeMultiplier?: number;
  animationSpeed?: number;
  brightness?: number;
  sphereOpacity?: number;
  energyPulse?: number;
  colorMode?: SphereColorMode;
  customPalette?: SphereCustomPalette;
  appearance?: SphereAppearanceConfig;
  blendEmotion?: EmotionKey | null;
  blendAmount?: number;
  performanceMode?: boolean;
  particleQuality?: ParticleQuality;
  reducedMotion?: boolean;
  mouseSensitivity?: number;
  cursorFollow?: boolean;
  audioLevel?: number;
  /** 0 = cohesive sphere, 1 = fully disintegrated drifting atoms */
  disintegration?: number;
  /** Enable direct 3D drag orbit, shift-drag pan, scroll/pinch to disintegrate, and double-click reset */
  interactive?: boolean;
  onDisintegrationChange?: (next: number) => void;
  onResetView?: () => void;
  visionSignal?: VisionSphereSignal;
  brainCue?: 'reasoning' | 'research' | 'creative' | 'vision' | 'collaboration' | null;
  variant?: 'hero' | 'compact' | 'preview';
  className?: string;
}

// Module-scoped reusable Color/HSL scratch instances (zero GC in render loop)
const _hslScratch = { h: 0, s: 0, l: 0 };
const _alertRed = new THREE.Color('#DC2626');
const _alertDark = new THREE.Color('#7F1D1D');
const _alertCore = new THREE.Color('#EF4444');
const _alertOrbit = new THREE.Color('#FCA5A5');
const _blendColor = new THREE.Color();
const _targetGrad0 = new THREE.Color();
const _targetGrad1 = new THREE.Color();
const _targetGrad2 = new THREE.Color();
const _targetGrad3 = new THREE.Color();

const _layerTargets: Record<SphereLayerKey, THREE.Color> = {
  core: new THREE.Color('#A78BFA'),
  innerParticles: new THREE.Color('#A78BFA'),
  middleParticles: new THREE.Color('#7C3AED'),
  outerParticles: new THREE.Color('#2E1065'),
  orbitalRings: new THREE.Color('#C4B5FD'),
  orbitalParticles: new THREE.Color('#E9D5FF'),
  connectingLines: new THREE.Color('#7C3AED'),
  floatingParticles: new THREE.Color('#C4B5FD'),
  highlights: new THREE.Color('#E9D5FF'),
  outerGlow: new THREE.Color('#2E1065'),
  energyWaves: new THREE.Color('#E9D5FF'),
  envLighting: new THREE.Color('#7C3AED'),
};

function applySaturation(color: THREE.Color, mult: number) {
  if (Math.abs(mult - 1) < 0.01) return;
  color.getHSL(_hslScratch);
  color.setHSL(_hslScratch.h, THREE.MathUtils.clamp(_hslScratch.s * mult, 0, 1), _hslScratch.l);
}

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const rendererString = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererString);
  } catch {
    return true;
  }
}

function resolvePaletteForMode(
  mode: SphereColorMode,
  emotion: EmotionKey,
  customPalette: SphereCustomPalette | undefined,
  appearance: SphereAppearanceConfig | undefined,
  blendEmotion: EmotionKey | null | undefined,
  blendAmount: number,
): SphereCustomPalette {
  const emo = getEmotionProfile(emotion);

  // Locked or explicit user/command palettes take priority over emotions
  const isLocked = Boolean(appearance?.locked);
  const isExplicitCustom =
    isLocked ||
    mode === 'custom' ||
    mode === 'single' ||
    mode === 'dual' ||
    mode === 'multi' ||
    mode === 'gradient';

  if (isExplicitCustom && customPalette) {
    return normalizeCustomPalette(customPalette, SIGNATURE_PURPLE_PALETTE);
  }

  // Raw EmotionController mode (when explicitly requested)
  if (mode === 'emotion') {
    const base: SphereCustomPalette = {
      primary: emo.primary,
      secondary: emo.secondary,
      highlight: emo.highlight,
      core: emo.core,
      orbit: emo.orbit,
    };
    return base;
  }

  // Automatic / autonomous mode: harmonised Obsidian Violet baseline + expressive emotional palettes
  const autoPreset = AUTONOMOUS_EMOTION_PALETTES[emotion]?.palette;
  const base: SphereCustomPalette = autoPreset
    ? { ...autoPreset }
    : emotion === 'neutral'
      ? { ...SIGNATURE_PURPLE_PALETTE }
      : {
          primary: emo.primary,
          secondary: emo.secondary,
          highlight: emo.highlight,
          core: emo.core,
          orbit: emo.orbit,
        };

  if (blendEmotion && blendEmotion !== emotion && blendAmount > 0.01) {
    const secPreset = AUTONOMOUS_EMOTION_PALETTES[blendEmotion]?.palette;
    const secEmo = getEmotionProfile(blendEmotion);
    const sec: SphereCustomPalette = secPreset
      ? secPreset
      : {
          primary: secEmo.primary,
          secondary: secEmo.secondary,
          highlight: secEmo.highlight,
          core: secEmo.core,
          orbit: secEmo.orbit,
        };
    const mix = (a: string, b: string) => {
      _blendColor.set(a).lerp(_targetGrad0.set(b), THREE.MathUtils.clamp(blendAmount, 0, 1));
      return `#${_blendColor.getHexString()}`;
    };
    return {
      primary: mix(base.primary, sec.primary),
      secondary: mix(base.secondary, sec.secondary),
      highlight: mix(base.highlight, sec.highlight),
      core: mix(base.core, sec.core),
      orbit: mix(base.orbit, sec.orbit),
    };
  }

  return base;
}

export const AtomicSphere: React.FC<AtomicSphereProps> = ({
  emotion,
  state,
  sizeMultiplier = 1,
  animationSpeed = 1,
  brightness = 1.05,
  sphereOpacity = 1,
  energyPulse = 1,
  colorMode = 'automatic',
  customPalette,
  appearance,
  blendEmotion,
  blendAmount = 0.35,
  performanceMode = false,
  particleQuality = 'high',
  reducedMotion = false,
  mouseSensitivity = 1,
  cursorFollow = true,
  audioLevel = 0,
  disintegration = 0,
  interactive = false,
  onDisintegrationChange,
  onResetView,
  visionSignal,
  brainCue = null,
  variant = 'hero',
  className = '',
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [isGrabbing, setIsGrabbing] = useState(false);

  const effectiveMode: SphereColorMode = appearance?.mode ?? colorMode;
  const effectiveBlendEmotion = blendEmotion !== undefined ? blendEmotion : appearance?.blendEmotion;
  const effectiveBlendAmount = blendAmount ?? appearance?.blendAmount ?? 0.35;
  const effectivePerf = performanceMode || Boolean(appearance?.performanceMode);

  const livePropsRef = useRef({
    emotion,
    state,
    sizeMultiplier,
    animationSpeed,
    brightness,
    sphereOpacity,
    energyPulse,
    colorMode: effectiveMode,
    customPalette,
    appearance,
    blendEmotion: effectiveBlendEmotion,
    blendAmount: effectiveBlendAmount,
    performanceMode: effectivePerf,
    reducedMotion,
    mouseSensitivity,
    cursorFollow,
    audioLevel,
    disintegration,
    interactive,
    onDisintegrationChange,
    onResetView,
    visionSignal,
    brainCue,
    variant,
  });

  useEffect(() => {
    livePropsRef.current = {
      emotion,
      state,
      sizeMultiplier,
      animationSpeed,
      brightness,
      sphereOpacity,
      energyPulse,
      colorMode: effectiveMode,
      customPalette,
      appearance,
      blendEmotion: effectiveBlendEmotion,
      blendAmount: effectiveBlendAmount,
      performanceMode: effectivePerf,
      reducedMotion,
      mouseSensitivity,
      cursorFollow,
      audioLevel,
      disintegration,
      interactive,
      onDisintegrationChange,
      onResetView,
      visionSignal,
      brainCue,
      variant,
    };
  }, [
    emotion,
    state,
    sizeMultiplier,
    animationSpeed,
    brightness,
    sphereOpacity,
    energyPulse,
    effectiveMode,
    customPalette,
    appearance,
    effectiveBlendEmotion,
    effectiveBlendAmount,
    effectivePerf,
    reducedMotion,
    mouseSensitivity,
    cursorFollow,
    audioLevel,
    disintegration,
    interactive,
    onDisintegrationChange,
    onResetView,
    visionSignal,
    brainCue,
    variant,
  ]);

  const activeQuality: ParticleQuality = effectivePerf
    ? 'balanced'
    : variant === 'compact'
      ? 'balanced'
      : particleQuality;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl && !livePropsRef.current.performanceMode,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const pixelRatio = isSoftwareGl
      ? 1
      : Math.min(window.devicePixelRatio || 1, livePropsRef.current.performanceMode ? 1.25 : 2);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.24;
    renderer.setPixelRatio(pixelRatio);
    renderer.setClearColor(0x000000, 0);

    const width = Math.max(container.clientWidth, 120);
    const height = Math.max(container.clientHeight, 120);
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const baseCameraZ = variant === 'compact' ? 4.35 : variant === 'hero' ? 5.45 : 4.85;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 50);
    camera.position.set(0, 0, baseCameraZ);

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    const particles = createParticleSystem(activeQuality);
    const orbitals = createOrbitalSystem();
    rootGroup.add(orbitals.group);
    rootGroup.add(particles.group);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const initialEmotion = getEmotionProfile(livePropsRef.current.emotion);
    const initialState = getSphereStateProfile(livePropsRef.current.state);
    const initialPalette = resolvePaletteForMode(
      livePropsRef.current.colorMode,
      livePropsRef.current.emotion,
      livePropsRef.current.customPalette,
      livePropsRef.current.appearance,
      livePropsRef.current.blendEmotion,
      livePropsRef.current.blendAmount,
    );

    const layerColors: Record<SphereLayerKey, THREE.Color> = {
      core: new THREE.Color(initialPalette.core),
      innerParticles: new THREE.Color(initialPalette.core),
      middleParticles: new THREE.Color(initialPalette.primary),
      outerParticles: new THREE.Color(initialPalette.secondary),
      orbitalRings: new THREE.Color(initialPalette.orbit),
      orbitalParticles: new THREE.Color(initialPalette.highlight),
      connectingLines: new THREE.Color(initialPalette.primary),
      floatingParticles: new THREE.Color(initialPalette.orbit),
      highlights: new THREE.Color(initialPalette.highlight),
      outerGlow: new THREE.Color(initialPalette.secondary),
      energyWaves: new THREE.Color(initialPalette.highlight),
      envLighting: new THREE.Color(initialPalette.primary),
    };

    const currentGrad0 = new THREE.Color(initialPalette.secondary);
    const currentGrad1 = new THREE.Color(initialPalette.primary);
    const currentGrad2 = new THREE.Color(initialPalette.core);
    const currentGrad3 = new THREE.Color(initialPalette.highlight);

    let currentExpansion = initialState.expansion * initialEmotion.physics.expansionModifier;
    let currentInwardPull = initialState.inwardPull + initialEmotion.physics.inwardBias;
    let currentTurbulence = initialEmotion.turbulence;
    let currentWave = initialState.waveStrength;
    let currentCoreBright = initialState.coreBrightness;
    let currentConnOpacity = initialState.connectionOpacity;
    let currentOrbitSpeed = initialState.orbitSpeed * initialEmotion.physics.orbitSpeedModifier;
    let currentDim = initialState.dimFactor * initialEmotion.physics.brightnessModifier;
    let currentSpread = initialEmotion.physics.particleSpread;
    let currentRegularity = initialEmotion.physics.orbitalRegularity;
    let currentPulseRate = initialEmotion.pulseRate;
    let currentPulseAmp = initialEmotion.physics.pulseAmplitude;
    let currentScale = livePropsRef.current.sizeMultiplier;
    let currentAudio = livePropsRef.current.audioLevel;
    let currentDisintegrate = livePropsRef.current.disintegration;

    let lastEmotionKey = livePropsRef.current.emotion;
    let lastStateKey = livePropsRef.current.state;
    let wakePulse = livePropsRef.current.state === 'sleeping' ? 0 : 0.45;
    let colorWaveProgress = 1.0;
    const prevInnerCol = new THREE.Color(initialPalette.core);
    const prevMiddleCol = new THREE.Color(initialPalette.primary);
    const prevOuterCol = new THREE.Color(initialPalette.secondary);
    const prevFloatingCol = new THREE.Color(initialPalette.orbit);
    const prevHighlightCol = new THREE.Color(initialPalette.highlight);

    let ctrlOffsetX = 0;
    let ctrlOffsetY = 0;
    let ctrlRotX = 0;
    let ctrlRotY = 0;
    let ctrlScale = 1.0;
    let ctrlSpread = 0;

    let pointerX = 0;
    let pointerY = 0;
    let dampedPointerX = 0;
    let dampedPointerY = 0;

    let userRotX = 0;
    let userRotY = 0;
    let velRotX = 0;
    let velRotY = 0;
    let panX = 0;
    let panY = 0;
    let targetPanX = 0;
    let targetPanY = 0;

    let dragging = false;
    let panMode = false;
    let lastClientX = 0;
    let lastClientY = 0;
    const activePointers = new Map<number, { x: number; y: number }>();
    let lastPinchDist = 0;

    const handleGlobalPointerMove = (e: PointerEvent) => {
      if (!livePropsRef.current.cursorFollow) return;
      pointerX = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
      pointerY = (e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
    };

    const handleGlobalPointerLeave = () => {
      pointerX = 0;
      pointerY = 0;
    };

    const onCanvasPointerDown = (e: PointerEvent) => {
      if (!livePropsRef.current.interactive) return;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      container.setPointerCapture(e.pointerId);

      if (activePointers.size === 1) {
        dragging = true;
        panMode = e.shiftKey || e.button === 2;
        lastClientX = e.clientX;
        lastClientY = e.clientY;
        velRotX = 0;
        velRotY = 0;
        setIsGrabbing(true);
      } else if (activePointers.size === 2) {
        const pts = Array.from(activePointers.values());
        lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
    };

    const onCanvasPointerMove = (e: PointerEvent) => {
      if (!livePropsRef.current.interactive || !activePointers.has(e.pointerId)) return;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointers.size === 2) {
        const pts = Array.from(activePointers.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (lastPinchDist > 0) {
          const delta = (dist - lastPinchDist) * 0.0042;
          const next = THREE.MathUtils.clamp(livePropsRef.current.disintegration + delta, 0, 1);
          livePropsRef.current.onDisintegrationChange?.(next);
        }
        lastPinchDist = dist;
        return;
      }

      if (!dragging) return;
      const dx = e.clientX - lastClientX;
      const dy = e.clientY - lastClientY;
      lastClientX = e.clientX;
      lastClientY = e.clientY;

      const sens = Math.max(0.3, livePropsRef.current.mouseSensitivity);
      if (panMode || e.shiftKey) {
        const panScale = 0.0068 * sens;
        targetPanX = THREE.MathUtils.clamp(targetPanX + dx * panScale, -2.6, 2.6);
        targetPanY = THREE.MathUtils.clamp(targetPanY - dy * panScale, -1.9, 1.9);
      } else {
        const rotScale = 0.0085 * sens;
        velRotY = dx * rotScale;
        velRotX = dy * rotScale;
        userRotY += velRotY;
        userRotX = THREE.MathUtils.clamp(userRotX + velRotX, -Math.PI * 0.9, Math.PI * 0.9);
      }
    };

    const onCanvasPointerUp = (e: PointerEvent) => {
      activePointers.delete(e.pointerId);
      try {
        container.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      if (activePointers.size < 2) lastPinchDist = 0;
      if (activePointers.size === 0) {
        dragging = false;
        panMode = false;
        setIsGrabbing(false);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!livePropsRef.current.interactive) return;
      e.preventDefault();
      const delta = e.deltaY * 0.0014;
      const next = THREE.MathUtils.clamp(livePropsRef.current.disintegration + delta, 0, 1);
      livePropsRef.current.onDisintegrationChange?.(next);
    };

    const onDoubleClick = () => {
      if (!livePropsRef.current.interactive) return;
      userRotX = 0;
      userRotY = 0;
      velRotX = 0;
      velRotY = 0;
      targetPanX = 0;
      targetPanY = 0;
      livePropsRef.current.onResetView?.();
    };

    const onContextMenu = (e: MouseEvent) => {
      if (livePropsRef.current.interactive) e.preventDefault();
    };

    let targetZoomFactor = 1.0;
    let currentZoomFactor = 1.0;
    const onApiZoom = (e: Event) => {
      const detail = (e as CustomEvent<{ direction?: 'in' | 'out' | 'reset'; amount?: number }>).detail;
      const step = Math.max(0.05, Math.min(0.6, detail?.amount ?? 0.22));
      if (detail?.direction === 'in') {
        targetZoomFactor = THREE.MathUtils.clamp(targetZoomFactor - step, 0.52, 1.85);
      } else if (detail?.direction === 'out') {
        targetZoomFactor = THREE.MathUtils.clamp(targetZoomFactor + step, 0.52, 1.85);
      } else {
        targetZoomFactor = 1.0;
      }
    };

    window.addEventListener('pointermove', handleGlobalPointerMove, { passive: true });
    window.addEventListener('pointerleave', handleGlobalPointerLeave);
    window.addEventListener('jarvis:sphere-zoom', onApiZoom);
    container.addEventListener('pointerdown', onCanvasPointerDown);
    container.addEventListener('pointermove', onCanvasPointerMove);
    container.addEventListener('pointerup', onCanvasPointerUp);
    container.addEventListener('pointercancel', onCanvasPointerUp);
    container.addEventListener('wheel', onWheel, { passive: false });
    container.addEventListener('dblclick', onDoubleClick);
    container.addEventListener('contextmenu', onContextMenu);

    let contextLost = false;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      contextLost = false;
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(Math.floor(entry.contentRect.width), 64);
      const h = Math.max(Math.floor(entry.contentRect.height), 64);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    resizeObserver.observe(container);

    let frameId = 0;
    let disposed = false;
    let lastNow = performance.now();
    let elapsedSimTime = 0;
    let autoSpinY = 0;
    let lastOpacity = -1;

    const prefersReducedQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 32);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 36);
      }
    }

    function tick() {
      if (disposed) return;

      const now = performance.now();
      const rawDelta = Math.min((now - lastNow) / 1000, 0.08);
      lastNow = now;

      const p = livePropsRef.current;
      const ap = p.appearance;
      const emo = getEmotionProfile(p.emotion);
      const st = getSphereStateProfile(p.state);
      const isReduced = p.reducedMotion || Boolean(prefersReducedQuery?.matches);

      if (p.state !== lastStateKey) {
        if (lastStateKey === 'sleeping' && p.state !== 'sleeping') {
          wakePulse = isReduced ? 0.35 : 1.0;
        } else if (p.state === 'listening' || p.state === 'speaking') {
          wakePulse = Math.max(wakePulse, isReduced ? 0.2 : 0.52);
        } else if (p.state === 'sleeping') {
          wakePulse = 0;
        }
        lastStateKey = p.state;
      } else if (wakePulse > 0.001) {
        wakePulse *= Math.exp(-2.1 * rawDelta);
        if (wakePulse < 0.002) wakePulse = 0;
      }

      if (p.emotion !== lastEmotionKey) {
        prevInnerCol.copy(layerColors.innerParticles);
        prevMiddleCol.copy(layerColors.middleParticles);
        prevOuterCol.copy(layerColors.outerParticles);
        prevFloatingCol.copy(layerColors.floatingParticles);
        prevHighlightCol.copy(layerColors.highlights);
        colorWaveProgress = isReduced ? 1.0 : 0.0;
        lastEmotionKey = p.emotion;
      } else if (colorWaveProgress < 1.0) {
        colorWaveProgress = Math.min(1.0, colorWaveProgress + rawDelta * 1.15);
      }

      const globalSpeed = ap?.orbitalSpeed ?? 1;
      const animIntensity = (ap?.animationIntensity ?? 1) * (p.performanceMode ? 0.85 : 1);
      const glowMult = ap?.glowIntensity ?? 1;
      const densityMult = ap?.particleDensity ?? 1;
      const transSpeed = ap?.transitionSpeed ?? 1;

      const speedFactor =
        p.animationSpeed *
        globalSpeed *
        emo.speedMultiplier *
        st.speedMultiplier *
        (isReduced ? 0.22 : 1);
      elapsedSimTime += rawDelta * speedFactor;

      const activePalette = resolvePaletteForMode(
        p.colorMode,
        p.emotion,
        p.customPalette,
        ap,
        p.blendEmotion,
        p.blendAmount,
      );

      const useLayerOverrides =
        Boolean(ap?.layers) &&
        (Boolean(ap?.locked) ||
          p.colorMode === 'custom' ||
          p.colorMode === 'single' ||
          p.colorMode === 'dual' ||
          p.colorMode === 'multi' ||
          p.colorMode === 'gradient');

      const colorLambda = (isReduced ? 12 : 7.2) * transSpeed;
      const blend = 1 - Math.exp(-colorLambda * rawDelta);

      for (const meta of SPHERE_LAYER_META) {
        const layerCfg = ap?.layers?.[meta.key];
        const targetCol = _layerTargets[meta.key];
        const targetHex = useLayerOverrides && layerCfg?.color
          ? layerCfg.color
          : activePalette[meta.paletteSlot];
        targetCol.set(targetHex);
        if (layerCfg) {
          applySaturation(targetCol, layerCfg.saturation);
        }
      }

      if (p.state === 'error') {
        _layerTargets.middleParticles.lerp(_alertRed, 0.72);
        _layerTargets.outerParticles.lerp(_alertDark, 0.78);
        _layerTargets.core.lerp(_alertCore, 0.82);
        _layerTargets.orbitalRings.lerp(_alertOrbit, 0.7);
      }

      for (const meta of SPHERE_LAYER_META) {
        layerColors[meta.key].lerp(_layerTargets[meta.key], blend);
      }

      // Gradient stops
      const stops = ap?.gradientStops;
      const isGradMode = p.colorMode === 'gradient';
      if (isGradMode && stops && stops.length >= 2) {
        _targetGrad0.set(stops[0]);
        _targetGrad1.set(stops[Math.min(1, stops.length - 1)]);
        _targetGrad2.set(stops[Math.min(2, stops.length - 1)]);
        _targetGrad3.set(stops[stops.length - 1]);
      } else {
        _targetGrad0.set(activePalette.secondary);
        _targetGrad1.set(activePalette.primary);
        _targetGrad2.set(activePalette.core);
        _targetGrad3.set(activePalette.highlight);
      }
      currentGrad0.lerp(_targetGrad0, blend);
      currentGrad1.lerp(_targetGrad1, blend);
      currentGrad2.lerp(_targetGrad2, blend);
      currentGrad3.lerp(_targetGrad3, blend);

      const gradModeNum = !isGradMode
        ? 0
        : ap?.gradientMode === 'linear'
          ? 2
          : ap?.gradientMode === 'animated'
            ? 3
            : 1;
      const gradMix = isGradMode ? 0.72 : 0.0;

      // Physics damping
      const dampRate = 3.0 * transSpeed;
      const brainOrbitBoost =
        p.brainCue === 'collaboration'
          ? 1.24
          : p.brainCue === 'reasoning' || p.brainCue === 'research'
            ? 1.14
            : p.brainCue === 'creative'
              ? 1.18
              : p.brainCue === 'vision'
                ? 1.12
                : 1.0;
      const brainPulseBoost =
        p.brainCue === 'collaboration'
          ? 1.22
          : p.brainCue === 'creative'
            ? 1.16
            : p.brainCue === 'reasoning' || p.brainCue === 'research' || p.brainCue === 'vision'
              ? 1.1
              : 1.0;
      const targetExpansion = st.expansion * emo.physics.expansionModifier;
      const targetInwardPull = st.inwardPull + emo.physics.inwardBias;
      const targetOrbitSpeed = st.orbitSpeed * emo.physics.orbitSpeedModifier * globalSpeed * brainOrbitBoost;
      const targetDim = st.dimFactor * emo.physics.brightnessModifier;

      currentExpansion = THREE.MathUtils.damp(currentExpansion, targetExpansion, dampRate, rawDelta);
      currentInwardPull = THREE.MathUtils.damp(currentInwardPull, targetInwardPull, dampRate, rawDelta);
      currentTurbulence = THREE.MathUtils.damp(currentTurbulence, emo.turbulence, 2.8 * transSpeed, rawDelta);
      currentWave = THREE.MathUtils.damp(
        currentWave,
        Math.max(st.waveStrength, emo.waveIntensity * 0.58),
        3.2 * transSpeed,
        rawDelta,
      );
      currentCoreBright = THREE.MathUtils.damp(currentCoreBright, st.coreBrightness, 3.2 * transSpeed, rawDelta);
      currentConnOpacity = THREE.MathUtils.damp(
        currentConnOpacity,
        st.connectionOpacity * (ap?.layers?.connectingLines?.opacity ?? 0.72) * 1.15,
        3.2 * transSpeed,
        rawDelta,
      );
      currentOrbitSpeed = THREE.MathUtils.damp(currentOrbitSpeed, targetOrbitSpeed, 2.8 * transSpeed, rawDelta);
      currentDim = THREE.MathUtils.damp(currentDim, targetDim, 2.6 * transSpeed, rawDelta);
      currentSpread = THREE.MathUtils.damp(currentSpread, emo.physics.particleSpread, 2.8, rawDelta);
      currentRegularity = THREE.MathUtils.damp(currentRegularity, emo.physics.orbitalRegularity, 2.8, rawDelta);
      currentPulseRate = THREE.MathUtils.damp(currentPulseRate, emo.pulseRate, 2.8, rawDelta);
      // Strictly isolated Exclusive Sphere Hand-Control Mode:
      // Normal hand movements NEVER move/rotate/scale the sphere unless explicitly activated.
      const ctrl = sphereControlService.getState();
      const ctrlActive = ctrl.active;
      ctrlOffsetX = THREE.MathUtils.damp(ctrlOffsetX, ctrlActive ? ctrl.offsetX : 0, 5.5, rawDelta);
      ctrlOffsetY = THREE.MathUtils.damp(ctrlOffsetY, ctrlActive ? ctrl.offsetY : 0, 5.5, rawDelta);
      ctrlRotX = THREE.MathUtils.damp(ctrlRotX, ctrlActive ? ctrl.rotX : 0, 5.5, rawDelta);
      ctrlRotY = THREE.MathUtils.damp(ctrlRotY, ctrlActive ? ctrl.rotY : 0, 5.5, rawDelta);
      ctrlScale = THREE.MathUtils.damp(ctrlScale, ctrlActive ? ctrl.scale : 1.0, 5.5, rawDelta);
      ctrlSpread = THREE.MathUtils.damp(ctrlSpread, ctrlActive ? ctrl.particleSpread : 0, 4.5, rawDelta);

      const vsPulse = ctrlActive ? (p.visionSignal?.gesturePulse ?? 0) : 0;
      const analyzingBoost = p.visionSignal?.analyzing ? 1.18 : 1.0;
      const pulseMultiplier = THREE.MathUtils.clamp(
        (p.energyPulse ?? 1) * analyzingBoost * brainPulseBoost + vsPulse * 0.25,
        0.3,
        1.8,
      );
      currentPulseAmp = THREE.MathUtils.damp(
        currentPulseAmp,
        emo.physics.pulseAmplitude * pulseMultiplier,
        2.8,
        rawDelta,
      );
      currentScale = THREE.MathUtils.damp(
        currentScale,
        p.sizeMultiplier * ctrlScale * (1 + vsPulse * 0.035),
        4.5,
        rawDelta,
      );
      currentAudio = THREE.MathUtils.damp(currentAudio, p.audioLevel, 10.0, rawDelta);
      currentDisintegrate = THREE.MathUtils.damp(
        currentDisintegrate,
        THREE.MathUtils.clamp(p.disintegration + (ctrlActive && ctrlSpread > 0 ? ctrlSpread * 0.45 : 0), 0, 1),
        4.2,
        rawDelta,
      );

      const nextOpacity = THREE.MathUtils.clamp(p.sphereOpacity ?? 1, 0.35, 1);
      if (Math.abs(nextOpacity - lastOpacity) > 0.001) {
        renderer.domElement.style.opacity = String(nextOpacity);
        lastOpacity = nextOpacity;
      }
      currentZoomFactor = THREE.MathUtils.damp(currentZoomFactor, targetZoomFactor, 5.2, rawDelta);
      camera.position.z = baseCameraZ * currentZoomFactor;

      if (!dragging) {
        const friction = Math.exp(-3.4 * rawDelta);
        velRotX *= friction;
        velRotY *= friction;
        userRotY += velRotY;
        userRotX = THREE.MathUtils.clamp(userRotX + velRotX, -Math.PI * 0.9, Math.PI * 0.9);
      }

      const followRange = p.interactive ? 1.4 : 1.0;
      const targetPx = p.cursorFollow ? pointerX * p.mouseSensitivity * followRange : 0;
      const targetPy = p.cursorFollow ? pointerY * p.mouseSensitivity * followRange : 0;
      dampedPointerX = THREE.MathUtils.damp(dampedPointerX, targetPx, 4.6, rawDelta);
      dampedPointerY = THREE.MathUtils.damp(dampedPointerY, targetPy, 4.6, rawDelta);
      panX = THREE.MathUtils.damp(panX, targetPanX, 6.0, rawDelta);
      panY = THREE.MathUtils.damp(panY, targetPanY, 6.0, rawDelta);

      const motionMult = (isReduced ? 0.14 : 1) * animIntensity;
      if (!dragging && !ctrlActive) {
        autoSpinY += rawDelta * 0.18 * st.orbitSpeed * globalSpeed * motionMult;
      }

      rootGroup.rotation.y = autoSpinY + userRotY + ctrlRotY + dampedPointerX * 0.14;
      rootGroup.rotation.x =
        userRotX + ctrlRotX + dampedPointerY * 0.34 + Math.sin(elapsedSimTime * 0.28) * 0.08 * motionMult;
      rootGroup.rotation.z = -dampedPointerX * 0.18;

      const heroLiftY = p.variant === 'hero' ? 0.4 : 0;
      rootGroup.position.x = panX + ctrlOffsetX + dampedPointerX * (p.interactive ? 0.36 : 0.16);
      rootGroup.position.y =
        heroLiftY +
        panY +
        ctrlOffsetY -
        dampedPointerY * (p.interactive ? 0.26 : 0.12) +
        Math.sin(elapsedSimTime * 0.65) * 0.052 * motionMult;
      rootGroup.scale.setScalar(currentScale * (p.variant === 'compact' ? 0.96 : 1.0));

      const pointScale = p.variant === 'compact' ? 1.5 : p.variant === 'preview' ? 1.2 : 1.12;
      const L = ap?.layers;

      particles.update({
        time: elapsedSimTime,
        primary: layerColors.middleParticles,
        secondary: layerColors.outerParticles,
        highlight: layerColors.highlights,
        innerLayer: {
          color: layerColors.innerParticles,
          brightness: L?.innerParticles?.brightness ?? 1.05,
          opacity: L?.innerParticles?.opacity ?? 0.9,
          glow: L?.innerParticles?.glowIntensity ?? 1.0,
          density: L?.innerParticles?.density ?? 1.0,
          speed: L?.innerParticles?.speed ?? 1.0,
          animationIntensity: L?.innerParticles?.animationIntensity ?? 1.0,
        },
        middleLayer: {
          color: layerColors.middleParticles,
          brightness: L?.middleParticles?.brightness ?? 1.05,
          opacity: L?.middleParticles?.opacity ?? 0.96,
          glow: L?.middleParticles?.glowIntensity ?? 1.0,
          density: L?.middleParticles?.density ?? 1.0,
          speed: L?.middleParticles?.speed ?? 1.0,
          animationIntensity: L?.middleParticles?.animationIntensity ?? 1.0,
        },
        outerLayer: {
          color: layerColors.outerParticles,
          brightness: L?.outerParticles?.brightness ?? 1.0,
          opacity: L?.outerParticles?.opacity ?? 0.85,
          glow: L?.outerParticles?.glowIntensity ?? 0.9,
          density: L?.outerParticles?.density ?? 1.0,
          speed: L?.outerParticles?.speed ?? 0.92,
          animationIntensity: L?.outerParticles?.animationIntensity ?? 0.95,
        },
        floatingLayer: {
          color: layerColors.floatingParticles,
          brightness: L?.floatingParticles?.brightness ?? 0.9,
          opacity: L?.floatingParticles?.opacity ?? 0.68,
          glow: L?.floatingParticles?.glowIntensity ?? 0.75,
          density: L?.floatingParticles?.density ?? 1.0,
          speed: L?.floatingParticles?.speed ?? 0.85,
          animationIntensity: L?.floatingParticles?.animationIntensity ?? 0.9,
        },
        highlightLayer: {
          color: layerColors.highlights,
          brightness: L?.highlights?.brightness ?? 1.15,
          opacity: L?.highlights?.opacity ?? 0.92,
          glow: L?.highlights?.glowIntensity ?? 1.0,
          density: L?.highlights?.density ?? 1.0,
          speed: L?.highlights?.speed ?? 1.0,
          animationIntensity: L?.highlights?.animationIntensity ?? 1.0,
        },
        linkColor: layerColors.connectingLines,
        linkBrightness: L?.connectingLines?.brightness ?? 0.95,
        linkDensity: L?.connectingLines?.density ?? 1.0,
        linkSpeed: L?.connectingLines?.speed ?? 1.0,
        gradientMode: gradModeNum,
        gradientMix: gradMix,
        gradientSpeed: ap?.gradientSpeed ?? 0.55,
        gradStop0: currentGrad0,
        gradStop1: currentGrad1,
        gradStop2: currentGrad2,
        gradStop3: currentGrad3,
        expansion: currentExpansion + wakePulse * 0.08,
        inwardPull: currentInwardPull,
        turbulence: currentTurbulence,
        waveStrength: currentWave + wakePulse * 0.45,
        audioLevel: currentAudio,
        connectionOpacity: Math.min(0.95, currentConnOpacity + wakePulse * 0.24),
        brightness: p.brightness * (1 + wakePulse * 0.32),
        glowMultiplier: glowMult * (1 + wakePulse * 0.42),
        densityMultiplier: densityMult,
        animationIntensity: animIntensity,
        dimFactor: currentDim * (1 + wakePulse * 0.28),
        disintegrate: currentDisintegrate,
        particleSpread: THREE.MathUtils.clamp(currentSpread + (ctrlActive ? ctrlSpread * 0.85 : 0), 0.0, 2.2),
        pulseRate: currentPulseRate,
        pulseAmplitude: currentPulseAmp,
        pixelRatio,
        pointScale,
        reducedMotion: isReduced,
        colorWaveProgress,
        prevInnerColor: prevInnerCol,
        prevMiddleColor: prevMiddleCol,
        prevOuterColor: prevOuterCol,
        prevFloatingColor: prevFloatingCol,
        prevHighlightColor: prevHighlightCol,
      });

      orbitals.update({
        time: elapsedSimTime,
        delta: rawDelta,
        primary: layerColors.middleParticles,
        secondary: layerColors.outerParticles,
        highlight: layerColors.highlights,
        core: layerColors.core,
        orbitColor: layerColors.orbitalRings,
        coreLayer: {
          color: layerColors.core,
          brightness: L?.core?.brightness ?? 1.12,
          opacity: L?.core?.opacity ?? 0.92,
          glow: L?.core?.glowIntensity ?? 1.1,
          speed: L?.core?.speed ?? 1.0,
          rotation: L?.core?.rotation ?? 1.0,
          animationIntensity: L?.core?.animationIntensity ?? 1.0,
        },
        ringsLayer: {
          color: layerColors.orbitalRings,
          brightness: L?.orbitalRings?.brightness ?? 1.0,
          opacity: L?.orbitalRings?.opacity ?? 0.75,
          glow: L?.orbitalRings?.glowIntensity ?? 0.85,
          speed: L?.orbitalRings?.speed ?? 1.0,
          rotation: L?.orbitalRings?.rotation ?? 1.0,
          animationIntensity: L?.orbitalRings?.animationIntensity ?? 1.0,
        },
        beadsLayer: {
          color: layerColors.orbitalParticles,
          brightness: L?.orbitalParticles?.brightness ?? 1.15,
          opacity: L?.orbitalParticles?.opacity ?? 0.95,
          glow: L?.orbitalParticles?.glowIntensity ?? 1.05,
          speed: L?.orbitalParticles?.speed ?? 1.0,
          rotation: L?.orbitalParticles?.rotation ?? 1.0,
          animationIntensity: L?.orbitalParticles?.animationIntensity ?? 1.0,
        },
        outerGlowLayer: {
          color: layerColors.outerGlow,
          brightness: L?.outerGlow?.brightness ?? 0.92,
          opacity: L?.outerGlow?.opacity ?? 0.72,
          glow: L?.outerGlow?.glowIntensity ?? 0.95,
          speed: L?.outerGlow?.speed ?? 0.7,
          rotation: L?.outerGlow?.rotation ?? 0.5,
          animationIntensity: L?.outerGlow?.animationIntensity ?? 0.85,
        },
        energyWavesLayer: {
          color: layerColors.energyWaves,
          brightness: L?.energyWaves?.brightness ?? 1.05,
          opacity: L?.energyWaves?.opacity ?? 0.78,
          glow: L?.energyWaves?.glowIntensity ?? 1.0,
          speed: L?.energyWaves?.speed ?? 1.0,
          rotation: L?.energyWaves?.rotation ?? 1.0,
          animationIntensity: L?.energyWaves?.animationIntensity ?? 1.0,
        },
        envLightingLayer: {
          color: layerColors.envLighting,
          brightness: L?.envLighting?.brightness ?? 0.95,
          opacity: L?.envLighting?.opacity ?? 0.72,
          glow: L?.envLighting?.glowIntensity ?? 0.85,
          speed: L?.envLighting?.speed ?? 0.9,
          rotation: L?.envLighting?.rotation ?? 0.8,
          animationIntensity: L?.envLighting?.animationIntensity ?? 0.9,
        },
        orbitSpeed: currentOrbitSpeed + wakePulse * 0.65,
        coreBrightness: currentCoreBright + wakePulse * 0.82,
        waveStrength: currentWave + wakePulse * 0.45,
        audioLevel: currentAudio,
        expansion: currentExpansion + wakePulse * 0.08,
        dimFactor: currentDim * (1 + wakePulse * 0.28),
        brightness: p.brightness * (1 + wakePulse * 0.32),
        glowMultiplier: glowMult * (1 + wakePulse * 0.42),
        animationIntensity: animIntensity,
        disintegrate: currentDisintegrate,
        orbitalRegularity: currentRegularity,
        pulseRate: currentPulseRate,
        pulseAmplitude: currentPulseAmp,
        pixelRatio,
        pointScale,
        reducedMotion: isReduced,
      });

      if (!contextLost) {
        renderer.render(scene, camera);
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      resizeObserver.disconnect();
      window.removeEventListener('pointermove', handleGlobalPointerMove);
      window.removeEventListener('pointerleave', handleGlobalPointerLeave);
      window.removeEventListener('jarvis:sphere-zoom', onApiZoom);
      container.removeEventListener('pointerdown', onCanvasPointerDown);
      container.removeEventListener('pointermove', onCanvasPointerMove);
      container.removeEventListener('pointerup', onCanvasPointerUp);
      container.removeEventListener('pointercancel', onCanvasPointerUp);
      container.removeEventListener('wheel', onWheel);
      container.removeEventListener('dblclick', onDoubleClick);
      container.removeEventListener('contextmenu', onContextMenu);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      particles.dispose();
      orbitals.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [activeQuality, variant]);

  if (webglUnavailable) {
    const palette = resolvePaletteForMode(
      effectiveMode,
      emotion,
      customPalette,
      appearance,
      effectiveBlendEmotion,
      effectiveBlendAmount,
    );
    const emo = getEmotionProfile(emotion);
    return (
      <div
        className={`relative flex items-center justify-center ${className}`}
        aria-label={`Atomic sphere preview in ${emo.label} state`}
      >
        <div
          className="h-56 w-56 rounded-full"
          style={{
            background: `radial-gradient(circle at 42% 38%, ${palette.highlight} 0%, ${palette.core} 24%, ${palette.primary} 55%, ${palette.secondary} 78%, transparent 100%)`,
            boxShadow: `0 0 80px ${palette.primary}66`,
            opacity: Math.min(1, brightness * 0.9 * (sphereOpacity ?? 1)),
          }}
        />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      style={{ touchAction: interactive ? 'none' : 'auto' }}
      className={`relative h-full w-full select-none ${
        interactive ? (isGrabbing ? 'cursor-grabbing' : 'cursor-grab') : ''
      } ${className}`}
      role="img"
      aria-label={`VISION 3D atomic sphere in ${state} state with ${emotion} expression`}
    />
  );
};
