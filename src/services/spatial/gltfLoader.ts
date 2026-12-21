/**
 * Real GLB / GLTF Model Loader for VISION Spatial Interface.
 *
 * Uses Three.js GLTFLoader to import real user-supplied .glb / .gltf assets,
 * normalize scale & pivot, expose selectable parts, play embedded animations,
 * switch rendering styles (hologram / wireframe / pbr / xray), and dispose
 * every geometry, material, and texture cleanly.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import type { HologramStyleOptions } from './hologramModels';

export type Supported3DFormat = 'glb' | 'gltf' | 'obj' | 'stl';

export function detect3DFormat(nameOrUrl: string): Supported3DFormat {
  const clean = nameOrUrl.split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.obj')) return 'obj';
  if (clean.endsWith('.stl')) return 'stl';
  if (clean.endsWith('.gltf')) return 'gltf';
  return 'glb';
}

export interface LoadedGltfAsset {
  group: THREE.Group;
  format: Supported3DFormat;
  partMap: Map<string, THREE.Object3D>;
  partLabels: Array<{ id: string; label: string; description: string }>;
  animationNames: string[];
  hasAnimations: boolean;
  setActiveAnimation: (name: string | null) => void;
  setAnimationPlaying: (playing: boolean) => void;
  update: (elapsedSec: number, dt: number, explodeFactor: number) => void;
  highlightPart: (partId: string | null) => void;
  setHiddenParts: (hiddenIds: string[]) => void;
  applyStyle: (style: HologramStyleOptions) => void;
  dispose: () => void;
}

interface OriginalMatSnapshot {
  color: THREE.Color;
  emissive: THREE.Color;
  emissiveIntensity: number;
  opacity: number;
  transparent: boolean;
  wireframe: boolean;
  metalness: number;
  roughness: number;
  depthWrite: boolean;
}

export async function loadGltfAsset(
  url: string,
  options?: {
    fileName?: string;
    targetRadius?: number;
    onProgress?: (percent: number) => void;
  },
): Promise<LoadedGltfAsset> {
  const targetRadius = options?.targetRadius ?? 2.2;
  const format = detect3DFormat(options?.fileName || url);

  let root: THREE.Group;
  let clips: THREE.AnimationClip[] = [];

  if (format === 'obj') {
    const loader = new OBJLoader();
    root = await new Promise<THREE.Group>((resolve, reject) => {
      loader.load(
        url,
        (obj) => {
          obj.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.material = new THREE.MeshStandardMaterial({
                color: 0xdc2626,
                emissive: 0x991b1b,
                emissiveIntensity: 0.42,
                roughness: 0.3,
                metalness: 0.5,
                transparent: true,
                opacity: 0.85,
                side: THREE.DoubleSide,
              });
            }
          });
          resolve(obj);
        },
        (evt) => {
          if (evt.total > 0 && options?.onProgress) {
            options.onProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
          }
        },
        (err) => {
          const msg = err instanceof Error ? err.message : 'Unable to parse OBJ file.';
          reject(new Error(`OBJ load failed: ${msg}`));
        },
      );
    });
  } else if (format === 'stl') {
    const loader = new STLLoader();
    root = await new Promise<THREE.Group>((resolve, reject) => {
      loader.load(
        url,
        (geometry) => {
          geometry.computeVertexNormals();
          const mesh = new THREE.Mesh(
            geometry,
            new THREE.MeshStandardMaterial({
              color: 0xdc2626,
              emissive: 0x991b1b,
              emissiveIntensity: 0.45,
              roughness: 0.28,
              metalness: 0.55,
              transparent: true,
              opacity: 0.86,
              side: THREE.DoubleSide,
            }),
          );
          mesh.name = options?.fileName?.replace(/\.stl$/i, '') || 'STL_Mesh';
          const group = new THREE.Group();
          group.add(mesh);
          resolve(group);
        },
        (evt) => {
          if (evt.total > 0 && options?.onProgress) {
            options.onProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
          }
        },
        (err) => {
          const msg = err instanceof Error ? err.message : 'Unable to parse STL file.';
          reject(new Error(`STL load failed: ${msg}`));
        },
      );
    });
  } else {
    const loader = new GLTFLoader();
    const gltf = await new Promise<Awaited<ReturnType<GLTFLoader['loadAsync']>>>((resolve, reject) => {
      loader.load(
        url,
        (res) => resolve(res),
        (evt) => {
          if (evt.total > 0 && options?.onProgress) {
            options.onProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
          }
        },
        (err) => {
          const msg = err instanceof Error ? err.message : 'Unable to parse GLB/GLTF file.';
          reject(new Error(`GLTF load failed: ${msg}`));
        },
      );
    });
    root = gltf.scene;
    clips = gltf.animations ?? [];
  }
  const wrapper = new THREE.Group();
  wrapper.add(root);

  // Normalize scale and center at origin
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scale = targetRadius / maxDim;
  root.scale.setScalar(scale);
  root.position.set(-center.x * scale, -center.y * scale, -center.z * scale);

  const partMap = new Map<string, THREE.Object3D>();
  const partLabels: Array<{ id: string; label: string; description: string }> = [];
  const basePositions = new Map<THREE.Object3D, THREE.Vector3>();
  const explodeDirs = new Map<THREE.Object3D, THREE.Vector3>();
  const origMats = new Map<THREE.MeshStandardMaterial, OriginalMatSnapshot>();

  const modelCenter = new THREE.Vector3(0, 0, 0);
  const meshBox = new THREE.Box3();
  const meshCenter = new THREE.Vector3();

  let meshCounter = 0;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    meshCounter += 1;
    const rawName = obj.name?.trim() || `Part_${meshCounter}`;
    const partId = partMap.has(rawName) ? `${rawName}_${meshCounter}` : rawName;
    obj.userData.partId = partId;
    partMap.set(partId, obj);
    partLabels.push({
      id: partId,
      label: rawName.replace(/[_-]+/g, ' '),
      description: `Mesh node from imported GLTF/GLB asset (${obj.geometry?.attributes?.position?.count ?? 0} vertices).`,
    });

    basePositions.set(obj, obj.position.clone());
    meshBox.setFromObject(obj);
    meshBox.getCenter(meshCenter);
    const dir = meshCenter.sub(modelCenter);
    if (dir.lengthSq() < 1e-4) dir.set(0, 0.4, 0);
    else dir.normalize().multiplyScalar(0.65);
    explodeDirs.set(obj, dir);

    // Clone materials so highlighting one mesh doesn't leak to sibling meshes sharing a material
    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map((m) => m.clone());
    } else if (obj.material) {
      obj.material = obj.material.clone();
    }

    const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of matList) {
      if (m instanceof THREE.MeshStandardMaterial && !origMats.has(m)) {
        origMats.set(m, {
          color: m.color.clone(),
          emissive: m.emissive.clone(),
          emissiveIntensity: m.emissiveIntensity,
          opacity: m.opacity,
          transparent: m.transparent,
          wireframe: m.wireframe,
          metalness: m.metalness,
          roughness: m.roughness,
          depthWrite: m.depthWrite,
        });
      }
    }
  });

  // Embedded animations (from GLTF/GLB when available)
  const animationNames = clips.map((c, idx) => c.name || `Clip ${idx + 1}`);
  const mixer = clips.length > 0 ? new THREE.AnimationMixer(root) : null;
  let activeAction: THREE.AnimationAction | null = null;
  let playing = true;

  const setActiveAnimation = (name: string | null) => {
    if (!mixer || clips.length === 0) return;
    mixer.stopAllAction();
    if (!name) {
      activeAction = null;
      return;
    }
    const idx = animationNames.indexOf(name);
    const clip = idx >= 0 ? clips[idx] : clips[0];
    if (!clip) return;
    activeAction = mixer.clipAction(clip);
    activeAction.reset();
    activeAction.play();
    activeAction.paused = !playing;
  };

  if (animationNames.length > 0) {
    setActiveAnimation(animationNames[0]);
  }

  let activeHighlight: string | null = null;
  let activeStyle: HologramStyleOptions = {
    materialMode: 'pbr',
    crimsonIntensity: 1.0,
    brightness: 1.0,
  };

  const scratchTarget = new THREE.Vector3();

  const refreshMaterials = () => {
    const mode = activeStyle.materialMode;
    const crimsonGain = Math.max(0.2, activeStyle.crimsonIntensity);
    const brightGain = Math.max(0.3, activeStyle.brightness);

    for (const [id, obj] of partMap.entries()) {
      if (!(obj instanceof THREE.Mesh)) continue;
      const selected = activeHighlight !== null && id === activeHighlight;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!(m instanceof THREE.MeshStandardMaterial)) continue;
        const orig = origMats.get(m);
        if (!orig) continue;

        if (mode === 'pbr') {
          m.wireframe = orig.wireframe;
          m.transparent = orig.transparent;
          m.opacity = orig.opacity;
          m.color.copy(orig.color);
          m.emissive.copy(selected ? new THREE.Color(0xf8fafc) : orig.emissive);
          m.emissiveIntensity = selected ? 0.5 : orig.emissiveIntensity * brightGain;
          m.metalness = orig.metalness;
          m.roughness = orig.roughness;
          m.depthWrite = orig.depthWrite;
        } else if (mode === 'wireframe') {
          m.wireframe = true;
          m.transparent = true;
          m.opacity = selected ? 1.0 : 0.72;
          m.color.setHex(selected ? 0xffffff : 0xef4444);
          m.emissive.setHex(selected ? 0xffffff : 0xdc2626);
          m.emissiveIntensity = (selected ? 0.95 : 0.55 * crimsonGain) * brightGain;
          m.depthWrite = true;
        } else if (mode === 'xray') {
          m.wireframe = false;
          m.transparent = true;
          m.opacity = selected ? 0.85 : 0.24;
          m.color.setHex(selected ? 0xffffff : 0xf87171);
          m.emissive.setHex(selected ? 0xffffff : 0xdc2626);
          m.emissiveIntensity = (selected ? 0.9 : 0.5 * crimsonGain) * brightGain;
          m.depthWrite = false;
        } else {
          // hologram
          m.wireframe = false;
          m.transparent = true;
          m.opacity = selected ? 0.96 : 0.76;
          m.color.setHex(selected ? 0xffffff : 0xdc2626);
          m.emissive.setHex(selected ? 0xffffff : 0x991b1b);
          const dim = activeHighlight && !selected ? 0.42 : 1.0;
          m.emissiveIntensity = (selected ? 0.85 : 0.48 * dim * crimsonGain) * brightGain;
          m.metalness = 0.5;
          m.roughness = 0.28;
          m.depthWrite = true;
        }
      }
    }
  };

  return {
    group: wrapper,
    format,
    partMap,
    partLabels,
    animationNames,
    hasAnimations: clips.length > 0,
    setActiveAnimation,
    setAnimationPlaying(nextPlaying: boolean) {
      playing = nextPlaying;
      if (activeAction) activeAction.paused = !playing;
    },
    update(_elapsedSec: number, dt: number, explodeFactor: number) {
      if (mixer && playing) {
        mixer.update(Math.min(0.05, dt));
      }
      if (explodeFactor > 0.001 || explodeDirs.size > 0) {
        for (const [obj, base] of basePositions.entries()) {
          const dir = explodeDirs.get(obj);
          if (!dir) continue;
          scratchTarget.copy(base).addScaledVector(dir, explodeFactor);
          obj.position.lerp(scratchTarget, 0.14);
        }
      }
    },
    highlightPart(partId: string | null) {
      activeHighlight = partId;
      refreshMaterials();
    },
    setHiddenParts(hiddenIds: string[]) {
      const hidden = new Set(hiddenIds);
      for (const [id, obj] of partMap.entries()) {
        obj.visible = !hidden.has(id);
      }
    },
    applyStyle(style: HologramStyleOptions) {
      activeStyle = style;
      refreshMaterials();
    },
    dispose() {
      if (mixer) {
        mixer.stopAllAction();
        mixer.uncacheRoot(root);
      }
      const disposedGeo = new Set<THREE.BufferGeometry>();
      const disposedMat = new Set<THREE.Material>();
      const disposedTex = new Set<THREE.Texture>();

      const disposeTex = (t: unknown) => {
        if (t instanceof THREE.Texture && !disposedTex.has(t)) {
          disposedTex.add(t);
          t.dispose();
        }
      };

      wrapper.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
          if (obj.geometry && !disposedGeo.has(obj.geometry)) {
            disposedGeo.add(obj.geometry);
            obj.geometry.dispose();
          }
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (!m || disposedMat.has(m)) continue;
            disposedMat.add(m);
            const rec = m as unknown as Record<string, unknown>;
            for (const key of [
              'map',
              'normalMap',
              'roughnessMap',
              'metalnessMap',
              'emissiveMap',
              'aoMap',
              'alphaMap',
            ]) {
              disposeTex(rec[key]);
            }
            m.dispose();
          }
        }
      });
    },
  };
}
