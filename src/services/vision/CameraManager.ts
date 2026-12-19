import type {
  CameraControlValues,
  CameraDeviceInfo,
  CameraHardwareCapabilities,
  CameraStatus,
  ResolutionPreset,
} from '../../types/vision';

const RESOLUTION_MAP: Record<Exclude<ResolutionPreset, 'auto' | 'max'>, { width: number; height: number }> = {
  '360p': { width: 640, height: 360 },
  '480p': { width: 854, height: 480 },
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
};

function classifyCameraKind(label: string): CameraDeviceInfo['kind'] {
  const lower = label.toLowerCase();
  if (/obs|virtual|snap camera|droidcam|iriun|manycam/.test(lower)) return 'virtual';
  if (/usb|webcam|logitech|razer|elgato|external|c920|c922|brio|hd pro/.test(lower)) return 'usb';
  if (/integrated|built-in|facetime|internal|laptop|webcam/.test(lower)) return 'integrated';
  return 'unknown';
}

function mapMediaError(err: unknown): { code: string; message: string } {
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name: string }).name);
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return {
        code: 'PERMISSION_DENIED',
        message: 'Camera permission was denied. Allow camera access in your browser site settings and try again.',
      };
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return {
        code: 'NO_CAMERA',
        message: 'No webcam was found. Connect a camera and click Refresh devices.',
      };
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return {
        code: 'CAMERA_OCCUPIED',
        message: 'Camera is currently in use by another application (such as Zoom, Teams, or OBS). Close it and retry.',
      };
    }
    if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
      return {
        code: 'OVERCONSTRAINED',
        message: 'Selected resolution or frame rate is not supported by this camera. Try Auto or 720p.',
      };
    }
    if (name === 'SecurityError') {
      return {
        code: 'INSECURE_CONTEXT',
        message: 'Camera access requires HTTPS or localhost.',
      };
    }
  }
  return {
    code: 'CAMERA_ERROR',
    message: err instanceof Error ? err.message : 'Unable to start camera stream.',
  };
}

export interface CameraManagerListener {
  onStatus?: (status: CameraStatus, error: string | null) => void;
  onDevicesChanged?: (devices: CameraDeviceInfo[]) => void;
  onStreamChanged?: (stream: MediaStream | null, secondaryStream: MediaStream | null) => void;
  onCapabilitiesChanged?: (caps: CameraHardwareCapabilities) => void;
}

export class CameraManager {
  private primaryStream: MediaStream | null = null;
  private secondaryStream: MediaStream | null = null;
  private status: CameraStatus = 'idle';
  private lastError: string | null = null;
  private devices: CameraDeviceInfo[] = [];
  private capabilities: CameraHardwareCapabilities = {};
  private listeners = new Set<CameraManagerListener>();
  private deviceChangeBound: (() => void) | null = null;
  private activePrimaryId = '';
  private activeSecondaryId = '';

  constructor() {
    if (typeof navigator !== 'undefined' && navigator.mediaDevices) {
      this.deviceChangeBound = () => {
        void this.handleDeviceChange();
      };
      navigator.mediaDevices.addEventListener('devicechange', this.deviceChangeBound);
    }
  }

  subscribe(listener: CameraManagerListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  destroy(): void {
    this.stopAll();
    if (this.deviceChangeBound && typeof navigator !== 'undefined' && navigator.mediaDevices) {
      navigator.mediaDevices.removeEventListener('devicechange', this.deviceChangeBound);
    }
    this.listeners.clear();
  }

  isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
    );
  }

  getStatus(): CameraStatus {
    return this.status;
  }

  getError(): string | null {
    return this.lastError;
  }

  getDevices(): CameraDeviceInfo[] {
    return [...this.devices];
  }

  getCapabilities(): CameraHardwareCapabilities {
    return { ...this.capabilities };
  }

  getPrimaryStream(): MediaStream | null {
    return this.primaryStream;
  }

  getSecondaryStream(): MediaStream | null {
    return this.secondaryStream;
  }

  getActualResolutionLabel(): string {
    const track = this.primaryStream?.getVideoTracks()[0];
    if (!track) return '—';
    const settings = track.getSettings();
    const w = settings.width ?? 0;
    const h = settings.height ?? 0;
    const fps = settings.frameRate ? Math.round(settings.frameRate) : 0;
    if (!w || !h) return 'Active';
    return fps ? `${w}×${h} @ ${fps}fps` : `${w}×${h}`;
  }

  async queryPermissionState(): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return 'unknown';
    try {
      const result = await navigator.permissions.query({
        name: 'camera' as PermissionName,
      });
      return result.state;
    } catch {
      return 'unknown';
    }
  }

  async enumerateCameras(): Promise<CameraDeviceInfo[]> {
    if (!this.isSupported() || !navigator.mediaDevices.enumerateDevices) {
      this.devices = [];
      return [];
    }
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = all.filter((d) => d.kind === 'videoinput');
      this.devices = videoInputs.map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Camera ${idx + 1}`,
        kind: classifyCameraKind(d.label || ''),
        groupId: d.groupId || '',
      }));
      this.emitDevices();
      return [...this.devices];
    } catch {
      return [...this.devices];
    }
  }

  private buildVideoConstraints(controls: CameraControlValues, deviceId: string): MediaTrackConstraints {
    const constraints: MediaTrackConstraints = {};
    if (deviceId) {
      constraints.deviceId = { exact: deviceId };
    } else {
      constraints.facingMode = 'user';
    }

    if (controls.resolution === 'max') {
      constraints.width = { ideal: 3840 };
      constraints.height = { ideal: 2160 };
    } else if (controls.resolution !== 'auto') {
      const target = RESOLUTION_MAP[controls.resolution];
      constraints.width = { ideal: target.width };
      constraints.height = { ideal: target.height };
    }

    if (controls.frameRate > 0) {
      constraints.frameRate = { ideal: controls.frameRate, max: Math.max(controls.frameRate, 30) };
    }
    return constraints;
  }

  async startPrimary(
    controls: CameraControlValues,
  ): Promise<{ ok: true; stream: MediaStream } | { ok: false; code: string; error: string }> {
    if (!this.isSupported()) {
      const error = 'This browser does not support webcam capture (getUserMedia unavailable).';
      this.setStatus('error', error);
      return { ok: false, code: 'UNSUPPORTED', error };
    }

    this.stopPrimaryOnly();
    this.setStatus('requesting', null);

    try {
      const constraints: MediaStreamConstraints = {
        audio: false,
        video: this.buildVideoConstraints(controls, controls.primaryDeviceId),
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      this.primaryStream = stream;

      const track = stream.getVideoTracks()[0];
      if (track) {
        const settings = track.getSettings();
        this.activePrimaryId = settings.deviceId ?? controls.primaryDeviceId;
        track.addEventListener('ended', () => {
          if (this.primaryStream === stream) {
            this.primaryStream = null;
            this.setStatus('disconnected', 'Camera disconnected unexpectedly.');
            this.emitStreams();
          }
        });
        this.readCapabilities(track);
        void this.applyHardwareAdjustments(controls);
      }

      await this.enumerateCameras();
      this.setStatus('active', null);
      this.emitStreams();
      return { ok: true, stream };
    } catch (err) {
      // Retry once with looser constraints if exact deviceId/resolution failed
      if (
        controls.resolution !== 'auto' &&
        err &&
        typeof err === 'object' &&
        (err as { name?: string }).name === 'OverconstrainedError'
      ) {
        try {
          const fallbackStream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: controls.primaryDeviceId
              ? { deviceId: { ideal: controls.primaryDeviceId } }
              : true,
          });
          this.primaryStream = fallbackStream;
          const track = fallbackStream.getVideoTracks()[0];
          if (track) {
            this.activePrimaryId = track.getSettings().deviceId ?? '';
            this.readCapabilities(track);
          }
          await this.enumerateCameras();
          this.setStatus('active', null);
          this.emitStreams();
          return { ok: true, stream: fallbackStream };
        } catch (fallbackErr) {
          const mapped = mapMediaError(fallbackErr);
          this.setStatus('error', mapped.message);
          return { ok: false, code: mapped.code, error: mapped.message };
        }
      }

      const mapped = mapMediaError(err);
      this.setStatus('error', mapped.message);
      return { ok: false, code: mapped.code, error: mapped.message };
    }
  }

  async startSecondary(
    deviceId: string,
    controls: CameraControlValues,
  ): Promise<{ ok: true; stream: MediaStream } | { ok: false; error: string }> {
    this.stopSecondary();
    if (!deviceId || deviceId === this.activePrimaryId) {
      return { ok: false, error: 'Choose a different device for the secondary camera.' };
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          deviceId: { exact: deviceId },
          width: { ideal: 640 },
          height: { ideal: 360 },
          frameRate: { ideal: Math.min(controls.frameRate, 24) },
        },
      });
      this.secondaryStream = stream;
      this.activeSecondaryId = deviceId;
      const track = stream.getVideoTracks()[0];
      if (track) {
        track.addEventListener('ended', () => {
          if (this.secondaryStream === stream) {
            this.secondaryStream = null;
            this.activeSecondaryId = '';
            this.emitStreams();
          }
        });
      }
      this.emitStreams();
      return { ok: true, stream };
    } catch (err) {
      const mapped = mapMediaError(err);
      return {
        ok: false,
        error: `Secondary camera unavailable (${mapped.message}). Some devices only allow one active camera stream at a time.`,
      };
    }
  }

  stopSecondary(): void {
    if (this.secondaryStream) {
      for (const track of this.secondaryStream.getTracks()) {
        track.stop();
      }
      this.secondaryStream = null;
      this.activeSecondaryId = '';
      this.emitStreams();
    }
  }

  pause(): void {
    if (!this.primaryStream) return;
    for (const track of this.primaryStream.getVideoTracks()) {
      track.enabled = false;
    }
    this.setStatus('paused', null);
  }

  resume(): void {
    if (!this.primaryStream) return;
    for (const track of this.primaryStream.getVideoTracks()) {
      track.enabled = true;
    }
    this.setStatus('active', null);
  }

  private stopPrimaryOnly(): void {
    if (this.primaryStream) {
      for (const track of this.primaryStream.getTracks()) {
        track.stop();
      }
      this.primaryStream = null;
      this.activePrimaryId = '';
      this.capabilities = {};
      this.emitCapabilities();
    }
  }

  stopAll(): void {
    this.stopPrimaryOnly();
    this.stopSecondary();
    this.setStatus('idle', null);
    this.emitStreams();
  }

  private readCapabilities(track: MediaStreamTrack): void {
    const raw = (track.getCapabilities?.() ?? {}) as Record<string, unknown>;
    const pickRange = (key: string) => {
      const val = raw[key] as { min?: number; max?: number; step?: number } | undefined;
      if (val && typeof val.min === 'number' && typeof val.max === 'number') {
        return {
          min: val.min,
          max: val.max,
          step: typeof val.step === 'number' && val.step > 0 ? val.step : 1,
        };
      }
      return undefined;
    };

    this.capabilities = {
      width: pickRange('width'),
      height: pickRange('height'),
      frameRate: pickRange('frameRate'),
      brightness: pickRange('brightness'),
      contrast: pickRange('contrast'),
      saturation: pickRange('saturation'),
      exposureCompensation: pickRange('exposureCompensation'),
      focusModes: Array.isArray(raw.focusMode)
        ? (raw.focusMode as string[]).filter((s) => typeof s === 'string')
        : undefined,
      exposureModes: Array.isArray(raw.exposureMode)
        ? (raw.exposureMode as string[]).filter((s) => typeof s === 'string')
        : undefined,
    };
    this.emitCapabilities();
  }

  async applyHardwareAdjustments(controls: CameraControlValues): Promise<void> {
    const track = this.primaryStream?.getVideoTracks()[0];
    if (!track || !track.applyConstraints) return;

    const advanced: Record<string, unknown> = {};
    if (controls.brightness !== null && this.capabilities.brightness) {
      advanced.brightness = controls.brightness;
    }
    if (controls.contrast !== null && this.capabilities.contrast) {
      advanced.contrast = controls.contrast;
    }
    if (controls.saturation !== null && this.capabilities.saturation) {
      advanced.saturation = controls.saturation;
    }
    if (
      controls.focusMode !== 'auto' &&
      this.capabilities.focusModes?.includes(controls.focusMode)
    ) {
      advanced.focusMode = controls.focusMode;
    }
    if (
      controls.exposureMode !== 'auto' &&
      this.capabilities.exposureModes?.includes(controls.exposureMode)
    ) {
      advanced.exposureMode = controls.exposureMode;
    }

    if (Object.keys(advanced).length === 0) return;
    try {
      await track.applyConstraints({
        advanced: [advanced as MediaTrackConstraintSet],
      });
    } catch {
      // Some webcams advertise ranges they reject at runtime; fail softly
    }
  }

  private async handleDeviceChange(): Promise<void> {
    const updated = await this.enumerateCameras();
    if (this.status === 'active' || this.status === 'paused') {
      if (
        this.activePrimaryId &&
        !updated.some((d) => d.deviceId === this.activePrimaryId)
      ) {
        this.stopPrimaryOnly();
        this.setStatus('disconnected', 'Active camera was disconnected.');
        this.emitStreams();
      }
      if (
        this.activeSecondaryId &&
        !updated.some((d) => d.deviceId === this.activeSecondaryId)
      ) {
        this.stopSecondary();
      }
    } else if (this.status === 'disconnected' && updated.length > 0) {
      this.setStatus('idle', 'Camera reconnected. Click Start camera to resume.');
    }
  }

  private setStatus(status: CameraStatus, error: string | null): void {
    this.status = status;
    this.lastError = error;
    for (const l of this.listeners) {
      l.onStatus?.(status, error);
    }
  }

  private emitDevices(): void {
    const copy = [...this.devices];
    for (const l of this.listeners) {
      l.onDevicesChanged?.(copy);
    }
  }

  private emitStreams(): void {
    for (const l of this.listeners) {
      l.onStreamChanged?.(this.primaryStream, this.secondaryStream);
    }
  }

  private emitCapabilities(): void {
    const copy = { ...this.capabilities };
    for (const l of this.listeners) {
      l.onCapabilitiesChanged?.(copy);
    }
  }
}
