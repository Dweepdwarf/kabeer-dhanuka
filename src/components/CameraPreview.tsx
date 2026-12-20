import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  FlipHorizontal,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { visionOrchestrator, type VisionState } from '../services/vision/VisionOrchestrator';

export const CameraPreview: React.FC = () => {
  const [state, setState] = useState<VisionState>(() => visionOrchestrator.getState());
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const unsub = visionOrchestrator.subscribe(setState);
    void visionOrchestrator.refreshDevices();
    return unsub;
  }, []);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (state.primaryStream) {
      el.muted = true;
      el.playsInline = true;
      if (el.srcObject !== state.primaryStream) {
        el.srcObject = state.primaryStream;
      }
      visionOrchestrator.attachVideoElement(el);
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
      visionOrchestrator.detachVideoElement(el);
    }
    return () => {
      el.srcObject = null;
      visionOrchestrator.detachVideoElement(el);
    };
  }, [state.primaryStream]);

  const isActive = state.status === 'active';
  const isPaused = state.status === 'paused';
  const isRequesting = state.status === 'requesting';
  const { camera } = state.settings;

  return (
    <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-[14px] font-medium text-[#F2F2F5]">Live camera preview</h3>
            {isActive && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Active
              </span>
            )}
            {isPaused && (
              <span className="text-[11px] font-medium text-amber-300">Paused</span>
            )}
          </div>
          <p className="mt-1 text-[12px] text-[#8B8B96]">
            Real webcam stream via browser MediaDevices. Camera stays off until you explicitly start it and releases immediately when stopped.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isActive && !isPaused ? (
            <button
              type="button"
              disabled={isRequesting}
              onClick={() => void visionOrchestrator.startCamera()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#7C3AED] px-3.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#6D28D9] disabled:opacity-60 whitespace-nowrap"
            >
              <Camera className="h-3.5 w-3.5" />
              {isRequesting ? 'Requesting…' : 'Start camera'}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() =>
                  isPaused ? visionOrchestrator.resumeCamera() : visionOrchestrator.pauseCamera()
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[12px] font-medium text-[#F2F2F5] hover:border-white/[0.2] whitespace-nowrap"
              >
                {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                {isPaused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                onClick={() => visionOrchestrator.stopAll()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-[12px] font-medium text-red-200 transition-colors hover:bg-red-500/20 whitespace-nowrap"
              >
                <CameraOff className="h-3.5 w-3.5" />
                Stop camera
              </button>
            </>
          )}
        </div>
      </div>

      {/* Live viewport */}
      <div className="mt-4 relative flex aspect-[16/7] w-full items-center justify-center overflow-hidden rounded-xl border border-white/[0.06] bg-[#050507]">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`h-full w-full object-contain transition-opacity ${
            (isActive || isPaused) && camera.previewVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          } ${camera.mirror ? '-scale-x-100' : ''}`}
        />

        {!isActive && !isPaused && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center px-6">
            <Camera className="h-5 w-5 text-[#5C5C66]" />
            <div className="text-[12px] text-[#8B8B96]">
              Camera off · No video captured
            </div>
          </div>
        )}

        {isActive && !camera.previewVisible && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-center px-6 bg-[#050507]">
            <div className="text-[12px] font-medium text-[#C4B5FD]">
              Preview hidden · Local vision stream remains active
            </div>
          </div>
        )}

        {isActive && camera.previewVisible && state.snapshot.hands.length > 0 && (
          <div className="pointer-events-none absolute top-3 left-3 rounded-md bg-black/70 px-2.5 py-1 text-[11px] font-medium text-[#EDE9FE]">
            {state.snapshot.hands.length} hand{state.snapshot.hands.length > 1 ? 's' : ''} ·{' '}
            {state.snapshot.hands[0].gesture !== 'None'
              ? state.snapshot.hands[0].gesture
              : 'Tracking'}
          </div>
        )}
      </div>

      {state.error && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
          <span>{state.error}</span>
          <button
            type="button"
            onClick={() => {
              visionOrchestrator.updateCameraSettings({
                primaryDeviceId: '',
                resolution: 'auto',
              });
              void visionOrchestrator.startCamera('');
            }}
            className="shrink-0 rounded-md border border-red-400/40 bg-red-500/20 px-2 py-0.5 text-[11px] font-medium text-red-100 hover:bg-red-500/30"
          >
            Reset &amp; try default camera
          </button>
        </div>
      )}

      {/* Device & mirror row */}
      <div className="mt-4 flex flex-col gap-3 border-t border-white/[0.06] pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select camera device"
            value={camera.primaryDeviceId}
            onChange={(e) => {
              const id = e.target.value;
              visionOrchestrator.updateCameraSettings({ primaryDeviceId: id });
              if (isActive) void visionOrchestrator.startCamera(id);
            }}
            className="max-w-[230px] rounded-lg border border-white/[0.1] bg-[#14141B] px-2.5 py-1.5 text-[12px] text-[#F2F2F5] outline-none focus:border-[#7C3AED]/60"
          >
            <option value="">Default camera</option>
            {state.devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label} ({d.kind})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void visionOrchestrator.refreshDevices()}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#14141B] px-2.5 py-1.5 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5]"
            title="Refresh camera list"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => visionOrchestrator.updateCameraSettings({ mirror: !camera.mirror })}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[12px] transition-colors ${
              camera.mirror
                ? 'border-[#7C3AED]/50 bg-[#7C3AED]/15 text-[#EDE9FE]'
                : 'border-white/[0.08] bg-[#14141B] text-[#A1A1AA]'
            }`}
          >
            <FlipHorizontal className="h-3.5 w-3.5" />
            Mirror
          </button>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-[#8B8B96]">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#A78BFA]" />
          <span>On-device processing · Zero auto-upload</span>
        </div>
      </div>
    </div>
  );
};
