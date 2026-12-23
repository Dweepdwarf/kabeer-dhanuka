import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { getEmotionProfile } from '../../controllers/EmotionController';
import type { EmotionKey, SphereCustomPalette, SphereState } from '../../types/jarvis';

export interface EmotionalWavesProps {
  palette: SphereCustomPalette;
  emotion: EmotionKey;
  audioLevel: number;
  sphereState: SphereState;
  disintegration?: number;
  reducedMotion?: boolean;
  performanceMode?: boolean;
  className?: string;
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      const renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '').toLowerCase();
      if (/swiftshader|llvmpipe|software|mesa offscreen|subzero/.test(renderer)) return true;
    }
    return false;
  } catch {
    return true;
  }
}

function afterDraw(cb: () => void): number {
  return window.setTimeout(cb, 42);
}

const RIBBON_VERT = /* glsl */ `
  attribute float aPhaseOffset;
  uniform float uTime;
  uniform float uFreq;
  uniform float uAmp;
  uniform float uAudio;
  uniform float uMotion;
  uniform float uRibbonIndex;
  uniform float uDisintegrate;

  varying vec2 vUv;
  varying float vCrest;

  void main() {
    vUv = uv;
    vec3 pos = position;
    float xNorm = uv.x * 2.0 - 1.0;
    float spread = 1.0 + uDisintegrate * 0.45;
    float env = exp(-xNorm * xNorm * 0.72);
    float wave1 = sin(pos.x * uFreq * 0.42 - uTime * (1.1 + uRibbonIndex * 0.18) * uMotion + uRibbonIndex * 1.45);
    float wave2 = cos(pos.x * uFreq * 0.78 + uTime * 0.72 * uMotion + uRibbonIndex * 2.1);
    float energy = (uAmp * (0.65 + uAudio * 1.45)) * env * spread;
    float yShift = (wave1 * 0.68 + wave2 * 0.32) * energy;
    float zShift = sin(pos.x * 0.25 + uTime * 0.45 * uMotion + uRibbonIndex) * 0.42 * env;

    pos.y += yShift;
    pos.z += zShift;
    vCrest = clamp(0.5 + 0.5 * wave1, 0.0, 1.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const RIBBON_FRAG = /* glsl */ `
  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform vec3 uHighlight;
  uniform float uOpacity;
  uniform float uAudio;

  varying vec2 vUv;
  varying float vCrest;

  void main() {
    float across = abs(vUv.y - 0.5) * 2.0;
    float coreLine = exp(-across * across * 16.0);
    float softSilk = pow(max(0.0, 1.0 - across), 2.4) * 0.36;
    float edgeFade = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
    vec3 col = mix(uSecondary, uPrimary, vUv.x * 0.6 + vCrest * 0.4);
    col = mix(col, uHighlight, coreLine * (0.35 + uAudio * 0.45));
    float alpha = (coreLine * 0.62 + softSilk) * edgeFade * uOpacity * (0.78 + uAudio * 0.55);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col * (0.95 + coreLine * 0.45), clamp(alpha, 0.0, 0.88));
  }
`;

const RIPPLE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RIPPLE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uSpeed;
  uniform float uAudio;
  uniform float uOpacity;
  uniform float uPhase;
  uniform vec3 uPrimary;
  uniform vec3 uHighlight;

  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    float t = fract(uTime * uSpeed + uPhase);
    float radius = mix(0.14, 0.98, t);
    float ring = exp(-pow((r - radius) * 22.0, 2.0));
    float outerFade = (1.0 - t) * smoothstep(1.0, 0.72, r) * smoothstep(0.08, 0.22, r);
    vec3 col = mix(uPrimary, uHighlight, ring * 0.55);
    float alpha = ring * outerFade * uOpacity * (0.85 + uAudio * 0.9);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.7));
  }
`;

const WAVE_PARTICLE_VERT = /* glsl */ `
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aSize;

  uniform float uTime;
  uniform float uFreq;
  uniform float uAmp;
  uniform float uAudio;
  uniform float uMotion;
  uniform float uDisintegrate;
  uniform float uPixelRatio;

  varying float vAlpha;
  varying float vTint;

  void main() {
    vec3 pos = position;
    float spread = 1.0 + uDisintegrate * 0.38;
    float travel = sin(pos.x * uFreq * 0.36 - uTime * aSpeed * uMotion + aPhase);
    float crossWave = cos(pos.z * 0.55 + uTime * 0.65 * uMotion + aPhase * 1.4);
    pos.y += (travel * 0.72 + crossWave * 0.28) * uAmp * (0.55 + uAudio * 1.25) * spread;

    float edge = smoothstep(11.5, 4.2, abs(pos.x));
    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    float dist = max(-mvPos.z, 0.8);
    gl_PointSize = clamp(aSize * uPixelRatio * (18.0 / dist) * (0.85 + uAudio * 0.45), 1.0, 14.0);
    vAlpha = edge * (0.18 + 0.32 * (0.5 + 0.5 * travel)) * (0.75 + uAudio * 0.6);
    vTint = 0.5 + 0.5 * sin(aPhase + pos.x * 0.22);
  }
`;

const WAVE_PARTICLE_FRAG = /* glsl */ `
  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform vec3 uHighlight;
  uniform float uOpacity;

  varying float vAlpha;
  varying float vTint;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float soft = exp(-d * d * 18.0);
    vec3 col = mix(uSecondary, uPrimary, vTint);
    col = mix(col, uHighlight, soft * 0.35);
    gl_FragColor = vec4(col, clamp(soft * vAlpha * uOpacity, 0.0, 0.72));
  }
`;

export const EmotionalWaves: React.FC<EmotionalWavesProps> = ({
  palette,
  emotion,
  audioLevel,
  sphereState,
  disintegration = 0,
  reducedMotion = false,
  performanceMode = false,
  className = '',
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const liveRef = useRef({
    palette,
    emotion,
    audioLevel,
    sphereState,
    disintegration,
    reducedMotion,
    performanceMode,
  });
  liveRef.current = {
    palette,
    emotion,
    audioLevel,
    sphereState,
    disintegration,
    reducedMotion,
    performanceMode,
  };

  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl && !liveRef.current.performanceMode,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setUnavailable(true);
      return;
    }

    const pixelRatio = isSoftwareGl
      ? 1
      : Math.min(window.devicePixelRatio || 1, liveRef.current.performanceMode ? 1.15 : 1.75);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setPixelRatio(pixelRatio);
    renderer.setClearColor(0x000000, 0);

    const width = Math.max(container.clientWidth, 120);
    const height = Math.max(container.clientHeight, 120);
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, width / height, 0.1, 60);
    camera.position.set(0, 0.25, 9.2);

    const cPrimary = new THREE.Color(liveRef.current.palette.primary);
    const cSecondary = new THREE.Color(liveRef.current.palette.secondary);
    const cHighlight = new THREE.Color(liveRef.current.palette.highlight);
    const tPrimary = new THREE.Color();
    const tSecondary = new THREE.Color();
    const tHighlight = new THREE.Color();

    // 1. Flowing GLSL ribbons spanning behind & around the sphere
    const ribbonConfigs = [
      { y: -0.95, z: -2.2, rotZ: -0.05, height: 1.55, opacity: 0.34 },
      { y: -0.15, z: -3.1, rotZ: 0.04, height: 2.05, opacity: 0.28 },
      { y: 0.72, z: -2.6, rotZ: -0.03, height: 1.35, opacity: 0.24 },
      { y: -1.65, z: -1.4, rotZ: 0.02, height: 1.15, opacity: 0.22 },
    ];
    const ribbonGeos: THREE.BufferGeometry[] = [];
    const ribbonMats: THREE.ShaderMaterial[] = [];

    ribbonConfigs.forEach((cfg, idx) => {
      const geo = new THREE.PlaneGeometry(24, cfg.height, isSoftwareGl ? 64 : 112, 6);
      const mat = new THREE.ShaderMaterial({
        vertexShader: RIBBON_VERT,
        fragmentShader: RIBBON_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uFreq: { value: 1.35 + idx * 0.25 },
          uAmp: { value: 0.55 + idx * 0.08 },
          uAudio: { value: 0 },
          uMotion: { value: 1 },
          uRibbonIndex: { value: idx },
          uDisintegrate: { value: 0 },
          uPrimary: { value: cPrimary.clone() },
          uSecondary: { value: cSecondary.clone() },
          uHighlight: { value: cHighlight.clone() },
          uOpacity: { value: cfg.opacity },
        },
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, cfg.y, cfg.z);
      mesh.rotation.z = cfg.rotZ;
      scene.add(mesh);
      ribbonGeos.push(geo);
      ribbonMats.push(mat);
    });

    // 2. Concentric radial energy ripples expanding from behind the sphere core
    const rippleGeo = new THREE.PlaneGeometry(11.5, 11.5, 1, 1);
    const rippleMats: THREE.ShaderMaterial[] = [];
    for (let i = 0; i < 3; i += 1) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: RIPPLE_VERT,
        fragmentShader: RIPPLE_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uSpeed: { value: 0.16 },
          uAudio: { value: 0 },
          uOpacity: { value: 0.26 },
          uPhase: { value: i / 3 },
          uPrimary: { value: cPrimary.clone() },
          uHighlight: { value: cHighlight.clone() },
        },
      });
      const ring = new THREE.Mesh(rippleGeo, mat);
      ring.position.set(0, 0, -1.9 - i * 0.15);
      scene.add(ring);
      rippleMats.push(mat);
    }

    // 3. Ambient propagating wave particles
    const particleCount = isSoftwareGl || liveRef.current.performanceMode ? 180 : 380;
    const positions = new Float32Array(particleCount * 3);
    const phases = new Float32Array(particleCount);
    const speeds = new Float32Array(particleCount);
    const sizes = new Float32Array(particleCount);

    for (let i = 0; i < particleCount; i += 1) {
      const seed = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
      const r1 = seed - Math.floor(seed);
      const seed2 = Math.sin(i * 45.164 + 19.19) * 19384.3123;
      const r2 = seed2 - Math.floor(seed2);
      const seed3 = Math.sin(i * 93.77 + 5.71) * 31823.711;
      const r3 = seed3 - Math.floor(seed3);

      positions[i * 3] = (r1 - 0.5) * 20;
      positions[i * 3 + 1] = (r2 - 0.5) * 5.2;
      positions[i * 3 + 2] = -3.8 + r3 * 3.4;
      phases[i] = r1 * Math.PI * 2;
      speeds[i] = 0.55 + r2 * 0.95;
      sizes[i] = 1.6 + r3 * 2.6;
    }

    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    pGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    pGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    pGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

    const pMat = new THREE.ShaderMaterial({
      vertexShader: WAVE_PARTICLE_VERT,
      fragmentShader: WAVE_PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uFreq: { value: 1.5 },
        uAmp: { value: 0.72 },
        uAudio: { value: 0 },
        uMotion: { value: 1 },
        uDisintegrate: { value: 0 },
        uPixelRatio: { value: pixelRatio },
        uPrimary: { value: cPrimary.clone() },
        uSecondary: { value: cSecondary.clone() },
        uHighlight: { value: cHighlight.clone() },
        uOpacity: { value: 0.65 },
      },
    });
    const wavePoints = new THREE.Points(pGeo, pMat);
    scene.add(wavePoints);

    const resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width < 10 || rect.height < 10) return;
      camera.aspect = rect.width / rect.height;
      camera.updateProjectionMatrix();
      renderer.setSize(rect.width, rect.height, false);
    });
    resizeObserver.observe(container);

    let contextLost = false;
    const onLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
    };
    const onRestored = () => {
      contextLost = false;
    };
    renderer.domElement.addEventListener('webglcontextlost', onLost);
    renderer.domElement.addEventListener('webglcontextrestored', onRestored);

    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let disposed = false;
    let frameId = 0;
    let lastNow = performance.now();
    let simTime = 0;
    let curAudio = 0;
    let curFreq = 1.4;
    let curAmp = 0.58;
    let curDisint = 0;
    let curGlow = liveRef.current.sphereState === 'sleeping' ? 0.28 : 1.05;

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastNow) / 1000, 0.08);
      lastNow = now;

      const p = liveRef.current;
      const emo = getEmotionProfile(p.emotion);
      const isReduced = p.reducedMotion || Boolean(prefersReduced?.matches);
      const motion = isReduced ? 0.14 : 1.0;

      const stateBoost =
        p.sphereState === 'sleeping'
          ? 0.28
          : p.sphereState === 'speaking'
            ? 1.55
            : p.sphereState === 'listening'
              ? 1.28
              : p.sphereState === 'thinking'
                ? 1.4
                : p.sphereState === 'processing'
                  ? 1.45
                  : p.sphereState === 'error'
                    ? 1.6
                    : 1.0;

      const targetGlow =
        p.sphereState === 'sleeping'
          ? 0.22
          : p.sphereState === 'speaking'
            ? 1.38
            : p.sphereState === 'listening'
              ? 1.22
              : p.sphereState === 'thinking' || p.sphereState === 'processing'
                ? 1.28
                : 1.05;

      const targetFreq = 1.15 + emo.waveIntensity * 1.15 + emo.turbulence * 0.55;
      const targetAmp = 0.34 + emo.waveIntensity * 0.55 + (p.sphereState === 'speaking' ? 0.2 : 0);

      curFreq = THREE.MathUtils.damp(curFreq, targetFreq, 2.4, dt);
      curAmp = THREE.MathUtils.damp(curAmp, targetAmp, 2.4, dt);
      curAudio = THREE.MathUtils.damp(curAudio, p.audioLevel, 9.0, dt);
      curDisint = THREE.MathUtils.damp(curDisint, p.disintegration, 3.8, dt);
      curGlow = THREE.MathUtils.damp(curGlow, targetGlow, 3.2, dt);

      simTime += dt * emo.speedMultiplier * stateBoost * motion;

      const blend = 1 - Math.exp(-5.0 * dt);
      tPrimary.set(p.palette.primary);
      tSecondary.set(p.palette.secondary);
      tHighlight.set(p.palette.highlight);
      cPrimary.lerp(tPrimary, blend);
      cSecondary.lerp(tSecondary, blend);
      cHighlight.lerp(tHighlight, blend);

      for (let i = 0; i < ribbonMats.length; i += 1) {
        const u = ribbonMats[i].uniforms;
        u.uTime.value = simTime;
        u.uFreq.value = curFreq * (0.9 + i * 0.18);
        u.uAmp.value = curAmp * (0.85 + i * 0.14);
        u.uAudio.value = curAudio;
        u.uMotion.value = motion;
        u.uDisintegrate.value = curDisint;
        u.uOpacity.value = ribbonConfigs[i].opacity * curGlow;
        u.uPrimary.value.copy(cPrimary);
        u.uSecondary.value.copy(cSecondary);
        u.uHighlight.value.copy(cHighlight);
      }

      const rippleSpeed = (0.12 + emo.pulseRate * 0.065) * stateBoost * motion;
      for (let i = 0; i < rippleMats.length; i += 1) {
        const u = rippleMats[i].uniforms;
        u.uTime.value = simTime;
        u.uSpeed.value = Math.max(0.02, rippleSpeed);
        u.uAudio.value = curAudio;
        u.uOpacity.value = 0.28 * curGlow;
        u.uPrimary.value.copy(cPrimary);
        u.uHighlight.value.copy(cHighlight);
      }

      const pu = pMat.uniforms;
      pu.uTime.value = simTime;
      pu.uFreq.value = curFreq;
      pu.uAmp.value = curAmp * 1.15;
      pu.uAudio.value = curAudio;
      pu.uMotion.value = motion;
      pu.uDisintegrate.value = curDisint;
      pu.uOpacity.value = 0.65 * curGlow;
      pu.uPrimary.value.copy(cPrimary);
      pu.uSecondary.value.copy(cSecondary);
      pu.uHighlight.value.copy(cHighlight);

      if (!contextLost) {
        renderer.render(scene, camera);
      }

      if (isSoftwareGl) {
        frameId = afterDraw(tick);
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
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
      ribbonGeos.forEach((g) => g.dispose());
      ribbonMats.forEach((m) => m.dispose());
      rippleGeo.dispose();
      rippleMats.forEach((m) => m.dispose());
      pGeo.dispose();
      pMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (unavailable) {
    return null;
  }

  return (
    <div
      ref={mountRef}
      aria-hidden="true"
      className={`pointer-events-none h-full w-full ${className}`}
    />
  );
};
