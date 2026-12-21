/**
 * Unified Persistent Spatial Interface Store.
 *
 * Single source of truth for:
 *  - Hologram Mode & AR Mode state
 *  - Rendering quality, crimson intensity, brightness, particles, grid, animation speed
 *  - Hand gesture calibration & sensitivity
 *  - Active 3D model, parts, lighting & material mode
 *  - Floating holographic workspace panels (movable, resizable, rotatable, dismissible)
 *  - Placed AR objects (camera-overlay & WebXR)
 */

import type { HologramPresetId } from './hologramModels';

export type SpatialMode = 'off' | 'hologram' | 'ar';
export type SpatialQuality = 'eco' | 'balanced' | 'high' | 'ultra';
export type SpatialMaterialMode = 'hologram' | 'wireframe' | 'pbr' | 'xray';
export type SpatialLightingPreset = 'crimson_core' | 'studio_white' | 'obsidian_stealth' | 'clinical_xray';

export type HologramPanelKind =
  | 'system_metrics'
  | 'weather_time'
  | 'calendar_schedule'
  | 'chart_3d'
  | 'spatial_map'
  | 'camera_analysis'
  | 'ai_concept'
  | 'info_card'
  | 'model_inspector';

export interface HologramPanelState {
  id: string;
  kind: HologramPanelKind;
  title: string;
  subtitle?: string;
  body?: string;
  x: number; // normalized viewport % or px offset from center
  y: number;
  width: number;
  height: number;
  rotateYDeg: number; // -28..28 subtle 3D tilt
  rotateXDeg: number; // -18..18
  zIndex: number;
  visible: boolean;
  pinned?: boolean;
}

export interface ArPlacedObject {
  id: string;
  preset: HologramPresetId | 'custom_gltf';
  label: string;
  pos: [number, number, number];
  rotY: number;
  rotX: number;
  scale: number;
  source: 'camera_overlay' | 'webxr_hit_test';
  placedAtIso: string;
}

export interface GestureCalibrationConfig {
  pinchThreshold: number; // 0.22..0.52 (relative to palm size)
  neutralPalmSpan: number; // 0.08..0.38
  swipeThreshold: number; // 0.2..0.55
  preferredHand: 'both' | 'left' | 'right';
  holdDurationMs: number; // 150..600
  calibratedAtIso: string | null;
}

export interface SpatialSettings {
  hologramEnabled: boolean;
  arEnabled: boolean;
  quality: SpatialQuality;
  particleDensity: number; // 0.2..1.5
  hologramBrightness: number; // 0.4..1.8
  crimsonIntensity: number; // 0.2..1.6
  gridVisible: boolean;
  animationSpeed: number; // 0.2..2.2
  objectSensitivity: number; // 0.4..2.0
  handSensitivity: number; // 0.4..2.0
  handControlsEnabled: boolean;
  showGestureOverlay: boolean;
  showPerfMonitor: boolean;
  lightingPreset: SpatialLightingPreset;
  materialMode: SpatialMaterialMode;
  calibration: GestureCalibrationConfig;
}

export interface SpatialObjectState {
  preset: HologramPresetId;
  customModelName: string | null;
  customModelUrl: string | null;
  selectedPart: string | null;
  hiddenParts: string[];
  interactionMode: 'rotate' | 'move';
  exploded: boolean;
  zoom: number; // 0.45..2.6
  posX: number;
  posY: number;
  posZ: number;
  rotXOffset: number;
  rotYOffset: number;
  paused: boolean;
  playAnimations: boolean;
}

export interface SpatialPerfSnapshot {
  fps: number;
  frameMs: number;
  geometries: number;
  textures: number;
  drawCalls: number;
  triangles: number;
  rendererLabel: string;
  isSoftwareGl: boolean;
}

export interface SpatialState {
  mode: SpatialMode;
  settings: SpatialSettings;
  object: SpatialObjectState;
  panels: HologramPanelState[];
  arObjects: ArPlacedObject[];
  activePanelId: string | null;
  perf: SpatialPerfSnapshot;
  lastActionNotice: string | null;
  activeConceptSummary: { title: string; explanation: string; preset: HologramPresetId } | null;
}

export const SPATIAL_STORAGE_KEY = 'vision.spatial.v1';

export const DEFAULT_CALIBRATION: GestureCalibrationConfig = {
  pinchThreshold: 0.34,
  neutralPalmSpan: 0.2,
  swipeThreshold: 0.34,
  preferredHand: 'both',
  holdDurationMs: 300,
  calibratedAtIso: null,
};

export const DEFAULT_SPATIAL_SETTINGS: SpatialSettings = {
  hologramEnabled: true,
  arEnabled: true,
  quality: 'balanced',
  particleDensity: 0.85,
  hologramBrightness: 1.05,
  crimsonIntensity: 1.0,
  gridVisible: true,
  animationSpeed: 1.0,
  objectSensitivity: 1.0,
  handSensitivity: 1.0,
  handControlsEnabled: true,
  showGestureOverlay: true,
  showPerfMonitor: false,
  lightingPreset: 'crimson_core',
  materialMode: 'hologram',
  calibration: { ...DEFAULT_CALIBRATION },
};

export const DEFAULT_SPATIAL_OBJECT: SpatialObjectState = {
  preset: 'human_brain',
  customModelName: null,
  customModelUrl: null,
  selectedPart: null,
  hiddenParts: [],
  interactionMode: 'rotate',
  exploded: false,
  zoom: 1.0,
  posX: 0,
  posY: 0,
  posZ: 0,
  rotXOffset: 0,
  rotYOffset: 0,
  paused: false,
  playAnimations: true,
};

export function createDefaultPanels(): HologramPanelState[] {
  return [
    {
      id: 'panel-system',
      kind: 'system_metrics',
      title: 'System Telemetry',
      subtitle: 'Host & GPU',
      x: 24,
      y: 78,
      width: 248,
      height: 168,
      rotateYDeg: 8,
      rotateXDeg: 0,
      zIndex: 2,
      visible: true,
    },
    {
      id: 'panel-time',
      kind: 'weather_time',
      title: 'Time & Environment',
      subtitle: 'Local Clock',
      x: 24,
      y: 262,
      width: 248,
      height: 136,
      rotateYDeg: 8,
      rotateXDeg: 0,
      zIndex: 2,
      visible: true,
    },
    {
      id: 'panel-inspector',
      kind: 'model_inspector',
      title: 'Object Inspector',
      subtitle: 'Active 3D Model',
      x: -24, // negative = offset from right edge in layout helper
      y: 78,
      width: 256,
      height: 196,
      rotateYDeg: -8,
      rotateXDeg: 0,
      zIndex: 3,
      visible: true,
    },
    {
      id: 'panel-schedule',
      kind: 'calendar_schedule',
      title: 'Schedule & Focus',
      subtitle: 'Today',
      x: -24,
      y: 290,
      width: 256,
      height: 148,
      rotateYDeg: -8,
      rotateXDeg: 0,
      zIndex: 2,
      visible: false,
    },
    {
      id: 'panel-chart',
      kind: 'chart_3d',
      title: 'Signal & Metrics Graph',
      subtitle: 'Spatial Trend',
      x: 24,
      y: 414,
      width: 268,
      height: 158,
      rotateYDeg: 6,
      rotateXDeg: 0,
      zIndex: 2,
      visible: false,
    },
    {
      id: 'panel-map',
      kind: 'spatial_map',
      title: 'Spatial Grid Map',
      subtitle: 'Local Reference Frame',
      x: -24,
      y: 454,
      width: 256,
      height: 162,
      rotateYDeg: -6,
      rotateXDeg: 0,
      zIndex: 2,
      visible: false,
    },
    {
      id: 'panel-camera',
      kind: 'camera_analysis',
      title: 'Live Vision Feed',
      subtitle: 'MediaPipe Analysis',
      x: 24,
      y: 414,
      width: 264,
      height: 170,
      rotateYDeg: 6,
      rotateXDeg: 0,
      zIndex: 2,
      visible: false,
    },
    {
      id: 'panel-concept',
      kind: 'ai_concept',
      title: 'AI Visual Concept',
      subtitle: 'Nemotron Spatial Synthesis',
      x: -24,
      y: 290,
      width: 264,
      height: 164,
      rotateYDeg: -6,
      rotateXDeg: 0,
      zIndex: 3,
      visible: false,
    },
  ];
}

export const EMPTY_PERF: SpatialPerfSnapshot = {
  fps: 0,
  frameMs: 0,
  geometries: 0,
  textures: 0,
  drawCalls: 0,
  triangles: 0,
  rendererLabel: 'Idle',
  isSoftwareGl: false,
};

function clamp(n: number, min: number, max: number): number {
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
}

export function normalizeSpatialSettings(raw?: Partial<SpatialSettings> | null): SpatialSettings {
  const s = raw ?? {};
  const cal = s.calibration ?? ({} as Partial<GestureCalibrationConfig>);
  const validQuality: SpatialQuality[] = ['eco', 'balanced', 'high', 'ultra'];
  const validMat: SpatialMaterialMode[] = ['hologram', 'wireframe', 'pbr', 'xray'];
  const validLight: SpatialLightingPreset[] = [
    'crimson_core',
    'studio_white',
    'obsidian_stealth',
    'clinical_xray',
  ];
  const validHand: GestureCalibrationConfig['preferredHand'][] = ['both', 'left', 'right'];

  return {
    hologramEnabled: typeof s.hologramEnabled === 'boolean' ? s.hologramEnabled : DEFAULT_SPATIAL_SETTINGS.hologramEnabled,
    arEnabled: typeof s.arEnabled === 'boolean' ? s.arEnabled : DEFAULT_SPATIAL_SETTINGS.arEnabled,
    quality: validQuality.includes(s.quality as SpatialQuality) ? (s.quality as SpatialQuality) : DEFAULT_SPATIAL_SETTINGS.quality,
    particleDensity: clamp(Number(s.particleDensity ?? DEFAULT_SPATIAL_SETTINGS.particleDensity), 0.2, 1.5),
    hologramBrightness: clamp(Number(s.hologramBrightness ?? DEFAULT_SPATIAL_SETTINGS.hologramBrightness), 0.4, 1.8),
    crimsonIntensity: clamp(Number(s.crimsonIntensity ?? DEFAULT_SPATIAL_SETTINGS.crimsonIntensity), 0.2, 1.6),
    gridVisible: typeof s.gridVisible === 'boolean' ? s.gridVisible : DEFAULT_SPATIAL_SETTINGS.gridVisible,
    animationSpeed: clamp(Number(s.animationSpeed ?? DEFAULT_SPATIAL_SETTINGS.animationSpeed), 0.2, 2.2),
    objectSensitivity: clamp(Number(s.objectSensitivity ?? DEFAULT_SPATIAL_SETTINGS.objectSensitivity), 0.4, 2.0),
    handSensitivity: clamp(Number(s.handSensitivity ?? DEFAULT_SPATIAL_SETTINGS.handSensitivity), 0.4, 2.0),
    handControlsEnabled: typeof s.handControlsEnabled === 'boolean' ? s.handControlsEnabled : DEFAULT_SPATIAL_SETTINGS.handControlsEnabled,
    showGestureOverlay: typeof s.showGestureOverlay === 'boolean' ? s.showGestureOverlay : DEFAULT_SPATIAL_SETTINGS.showGestureOverlay,
    showPerfMonitor: typeof s.showPerfMonitor === 'boolean' ? s.showPerfMonitor : DEFAULT_SPATIAL_SETTINGS.showPerfMonitor,
    lightingPreset: validLight.includes(s.lightingPreset as SpatialLightingPreset)
      ? (s.lightingPreset as SpatialLightingPreset)
      : DEFAULT_SPATIAL_SETTINGS.lightingPreset,
    materialMode: validMat.includes(s.materialMode as SpatialMaterialMode)
      ? (s.materialMode as SpatialMaterialMode)
      : DEFAULT_SPATIAL_SETTINGS.materialMode,
    calibration: {
      pinchThreshold: clamp(Number(cal.pinchThreshold ?? DEFAULT_CALIBRATION.pinchThreshold), 0.22, 0.52),
      neutralPalmSpan: clamp(Number(cal.neutralPalmSpan ?? DEFAULT_CALIBRATION.neutralPalmSpan), 0.08, 0.38),
      swipeThreshold: clamp(Number(cal.swipeThreshold ?? DEFAULT_CALIBRATION.swipeThreshold), 0.2, 0.55),
      preferredHand: validHand.includes(cal.preferredHand as GestureCalibrationConfig['preferredHand'])
        ? (cal.preferredHand as GestureCalibrationConfig['preferredHand'])
        : 'both',
      holdDurationMs: clamp(Number(cal.holdDurationMs ?? DEFAULT_CALIBRATION.holdDurationMs), 150, 600),
      calibratedAtIso: typeof cal.calibratedAtIso === 'string' ? cal.calibratedAtIso : null,
    },
  };
}

type SpatialListener = (state: SpatialState) => void;

class SpatialStoreImpl {
  private state: SpatialState;
  private listeners = new Set<SpatialListener>();
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const savedSettings = this.readSavedSettings();
    this.state = {
      mode: 'off',
      settings: savedSettings,
      object: { ...DEFAULT_SPATIAL_OBJECT },
      panels: createDefaultPanels(),
      arObjects: [],
      activePanelId: null,
      perf: { ...EMPTY_PERF },
      lastActionNotice: null,
      activeConceptSummary: null,
    };
  }

  private readSavedSettings(): SpatialSettings {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_SPATIAL_SETTINGS, calibration: { ...DEFAULT_CALIBRATION } };
    }
    try {
      const raw = window.localStorage.getItem(SPATIAL_STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SPATIAL_SETTINGS, calibration: { ...DEFAULT_CALIBRATION } };
      return normalizeSpatialSettings(JSON.parse(raw) as Partial<SpatialSettings>);
    } catch {
      return { ...DEFAULT_SPATIAL_SETTINGS, calibration: { ...DEFAULT_CALIBRATION } };
    }
  }

  private persistSettings(): void {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(SPATIAL_STORAGE_KEY, JSON.stringify(this.state.settings));
    } catch {
      // Ignore storage quota errors
    }
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  subscribe(listener: SpatialListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): SpatialState {
    return this.state;
  }

  setNotice(text: string | null, autoClearMs = 3400): void {
    if (this.noticeTimer) {
      clearTimeout(this.noticeTimer);
      this.noticeTimer = null;
    }
    this.state = { ...this.state, lastActionNotice: text };
    this.emit();
    if (text && autoClearMs > 0 && typeof setTimeout === 'function') {
      this.noticeTimer = setTimeout(() => {
        this.state = { ...this.state, lastActionNotice: null };
        this.emit();
      }, autoClearMs);
    }
  }

  setMode(mode: SpatialMode, notice?: string): void {
    if (mode === 'hologram' && !this.state.settings.hologramEnabled) {
      this.state = {
        ...this.state,
        settings: { ...this.state.settings, hologramEnabled: true },
      };
      this.persistSettings();
    }
    if (mode === 'ar' && !this.state.settings.arEnabled) {
      this.state = {
        ...this.state,
        settings: { ...this.state.settings, arEnabled: true },
      };
      this.persistSettings();
    }
    this.state = { ...this.state, mode };
    if (notice) this.setNotice(notice);
    else this.emit();
  }

  updateSettings(patch: Partial<SpatialSettings>): void {
    const merged = normalizeSpatialSettings({
      ...this.state.settings,
      ...patch,
      calibration: patch.calibration
        ? { ...this.state.settings.calibration, ...patch.calibration }
        : this.state.settings.calibration,
    });
    let nextMode = this.state.mode;
    if (patch.hologramEnabled === false && nextMode === 'hologram') nextMode = 'off';
    if (patch.arEnabled === false && nextMode === 'ar') nextMode = 'off';
    this.state = { ...this.state, settings: merged, mode: nextMode };
    this.persistSettings();
    this.emit();
  }

  updateCalibration(patch: Partial<GestureCalibrationConfig>): void {
    this.updateSettings({
      calibration: {
        ...this.state.settings.calibration,
        ...patch,
      },
    });
  }

  updateObject(patch: Partial<SpatialObjectState>): void {
    this.state = {
      ...this.state,
      object: {
        ...this.state.object,
        ...patch,
        zoom: clamp(patch.zoom ?? this.state.object.zoom, 0.45, 2.6),
        posX: clamp(patch.posX ?? this.state.object.posX, -3.5, 3.5),
        posY: clamp(patch.posY ?? this.state.object.posY, -2.5, 2.5),
        posZ: clamp(patch.posZ ?? this.state.object.posZ, -3.0, 3.0),
      },
    };
    this.emit();
  }

  resetObject(): void {
    this.state = {
      ...this.state,
      object: {
        ...DEFAULT_SPATIAL_OBJECT,
        preset: this.state.object.preset,
        customModelName: this.state.object.customModelName,
        customModelUrl: this.state.object.customModelUrl,
      },
    };
    this.setNotice('Object position and scale reset');
  }

  loadCustomGltf(name: string, url: string): void {
    if (this.state.object.customModelUrl && this.state.object.customModelUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(this.state.object.customModelUrl);
      } catch {
        // Ignore
      }
    }
    this.state = {
      ...this.state,
      object: {
        ...this.state.object,
        customModelName: name,
        customModelUrl: url,
        selectedPart: null,
        hiddenParts: [],
        exploded: false,
        zoom: 1.0,
        posX: 0,
        posY: 0,
        posZ: 0,
      },
    };
    this.setNotice(`Loaded 3D model: ${name}`);
  }

  clearCustomGltf(): void {
    if (this.state.object.customModelUrl && this.state.object.customModelUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(this.state.object.customModelUrl);
      } catch {
        // Ignore
      }
    }
    this.state = {
      ...this.state,
      object: {
        ...this.state.object,
        customModelName: null,
        customModelUrl: null,
        selectedPart: null,
        hiddenParts: [],
      },
    };
    this.emit();
  }

  setConceptSummary(summary: SpatialState['activeConceptSummary']): void {
    this.state = { ...this.state, activeConceptSummary: summary };
    if (summary) {
      this.togglePanelKind('ai_concept', true);
    } else {
      this.emit();
    }
  }

  togglePanelKind(kind: HologramPanelKind, forceVisible?: boolean): void {
    const panels = this.state.panels.map((p) =>
      p.kind === kind
        ? { ...p, visible: forceVisible !== undefined ? forceVisible : !p.visible }
        : p,
    );
    this.state = { ...this.state, panels };
    this.emit();
  }

  updatePanel(id: string, patch: Partial<HologramPanelState>): void {
    const maxZ = this.state.panels.reduce((acc, p) => Math.max(acc, p.zIndex), 1);
    const panels = this.state.panels.map((p) =>
      p.id === id
        ? {
            ...p,
            ...patch,
            width: clamp(patch.width ?? p.width, 190, 560),
            height: clamp(patch.height ?? p.height, 110, 440),
            rotateYDeg: clamp(patch.rotateYDeg ?? p.rotateYDeg, -28, 28),
            rotateXDeg: clamp(patch.rotateXDeg ?? p.rotateXDeg, -18, 18),
            zIndex: patch.zIndex ?? (p.id === id ? maxZ + 1 : p.zIndex),
          }
        : p,
    );
    this.state = { ...this.state, panels, activePanelId: id };
    this.emit();
  }

  addInfoCard(title: string, body: string, subtitle = 'Spatial Card'): void {
    const id = `panel-card-${Date.now()}`;
    const maxZ = this.state.panels.reduce((acc, p) => Math.max(acc, p.zIndex), 1);
    const card: HologramPanelState = {
      id,
      kind: 'info_card',
      title: title.slice(0, 48),
      subtitle,
      body: body.slice(0, 420),
      x: 310 + (this.state.panels.length % 4) * 24,
      y: 96 + (this.state.panels.length % 4) * 28,
      width: 268,
      height: 162,
      rotateYDeg: 0,
      rotateXDeg: 0,
      zIndex: maxZ + 1,
      visible: true,
    };
    this.state = { ...this.state, panels: [...this.state.panels, card], activePanelId: id };
    this.emit();
  }

  dismissPanel(id: string): void {
    const target = this.state.panels.find((p) => p.id === id);
    if (!target) return;
    if (target.kind === 'info_card') {
      this.state = { ...this.state, panels: this.state.panels.filter((p) => p.id !== id) };
    } else {
      this.state = {
        ...this.state,
        panels: this.state.panels.map((p) => (p.id === id ? { ...p, visible: false } : p)),
      };
    }
    this.emit();
  }

  cyclePanelFocus(direction: 'next' | 'prev'): void {
    const visible = this.state.panels.filter((p) => p.visible);
    if (visible.length === 0) return;
    const idx = visible.findIndex((p) => p.id === this.state.activePanelId);
    const nextIdx =
      direction === 'next'
        ? (idx + 1) % visible.length
        : (idx - 1 + visible.length) % visible.length;
    const nextPanel = visible[nextIdx];
    this.updatePanel(nextPanel.id, {});
  }

  resetPanels(): void {
    this.state = { ...this.state, panels: createDefaultPanels(), activePanelId: null };
    this.emit();
  }

  addArObject(obj: Omit<ArPlacedObject, 'id' | 'placedAtIso'>): ArPlacedObject {
    const created: ArPlacedObject = {
      ...obj,
      id: `ar-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      placedAtIso: new Date().toISOString(),
    };
    this.state = {
      ...this.state,
      arObjects: [...this.state.arObjects, created],
    };
    this.emit();
    return created;
  }

  updateArObject(id: string, patch: Partial<Omit<ArPlacedObject, 'id' | 'placedAtIso'>>): void {
    this.state = {
      ...this.state,
      arObjects: this.state.arObjects.map((item) =>
        item.id === id
          ? {
              ...item,
              ...patch,
              scale: clamp(patch.scale ?? item.scale, 0.2, 3.0),
            }
          : item,
      ),
    };
    this.emit();
  }

  removeArObject(id: string): void {
    this.state = {
      ...this.state,
      arObjects: this.state.arObjects.filter((item) => item.id !== id),
    };
    this.emit();
  }

  resetArObjects(): void {
    this.state = { ...this.state, arObjects: [] };
    this.emit();
  }

  updatePerf(perf: Partial<SpatialPerfSnapshot>): void {
    this.state = { ...this.state, perf: { ...this.state.perf, ...perf } };
    this.emit();
  }

  emergencyShutdown(): void {
    if (this.state.object.customModelUrl && this.state.object.customModelUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(this.state.object.customModelUrl);
      } catch {
        // Ignore
      }
    }
    this.state = {
      ...this.state,
      mode: 'off',
      perf: { ...EMPTY_PERF },
      settings: {
        ...this.state.settings,
        handControlsEnabled: false,
      },
      lastActionNotice: 'Emergency shutdown complete: spatial mode closed and camera processing halted.',
    };
    this.persistSettings();
    this.emit();
  }

  resetSettingsToDefaults(): void {
    this.state = {
      ...this.state,
      settings: { ...DEFAULT_SPATIAL_SETTINGS, calibration: { ...DEFAULT_CALIBRATION } },
      panels: createDefaultPanels(),
    };
    this.persistSettings();
    this.emit();
  }
}

export const spatialStore = new SpatialStoreImpl();
