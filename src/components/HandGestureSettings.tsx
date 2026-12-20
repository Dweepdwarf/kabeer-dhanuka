import React, { useEffect, useState } from 'react';
import { Hand } from 'lucide-react';
import { visionOrchestrator, type VisionState } from '../services/vision/VisionOrchestrator';
import type { GestureBinding, JarvisSettings } from '../types/jarvis';
import { CameraPreview } from './CameraPreview';

interface HandGestureSettingsProps {
  settings: JarvisSettings;
  gestures: GestureBinding[];
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onToggleGesture: (id: string) => void;
}

export const HandGestureSettings: React.FC<HandGestureSettingsProps> = ({
  settings,
  gestures,
  onUpdateSettings,
  onToggleGesture,
}) => {
  const [visionState, setVisionState] = useState<VisionState>(() => visionOrchestrator.getState());
  const [calibratedNote, setCalibratedNote] = useState<string | null>(null);

  useEffect(() => visionOrchestrator.subscribe(setVisionState), []);

  const handsEnabled = visionState.settings.modules.handTracking;
  const gestureActions = visionState.settings.gestureActionsEnabled;
  const activeHand = visionState.snapshot.hands[0];

  const handleCalibrate = () => {
    if (visionState.status !== 'active') {
      setCalibratedNote('Start the camera above first so JARVIS can sample your live hand scale.');
      return;
    }
    if (!activeHand) {
      setCalibratedNote('Hold one open hand clearly in front of the camera and retry.');
      return;
    }
    setCalibratedNote(
      `Live hand verified (${activeHand.handedness}, gesture: ${activeHand.gesture}, rotation: ${activeHand.palmRotationDeg}°).`,
    );
    window.setTimeout(() => setCalibratedNote(null), 4500);
  };

  return (
    <div className="space-y-6">
      <CameraPreview />

      {/* Real MediaPipe Tracking controls */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-[14px] font-medium text-[#F2F2F5]">
              Real-time MediaPipe hand tracking
            </h3>
            <p className="mt-1 text-[12px] text-[#8B8B96]">
              Tracks up to two hands (21 landmarks each) locally on-device with GPU-to-CPU fallback.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={handsEnabled}
            onClick={() => {
              visionOrchestrator.toggleModule('handTracking', !handsEnabled);
              visionOrchestrator.toggleModule('gestureRecognition', !handsEnabled);
              onUpdateSettings({ handTrackingEnabled: !handsEnabled });
            }}
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
              handsEnabled ? 'bg-[#7C3AED]' : 'bg-white/[0.12]'
            }`}
          >
            <span
              className={`absolute top-1 left-1 h-4 w-4 rounded-full bg-[#F2F2F5] transition-transform ${
                handsEnabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-white/[0.06] pt-4">
          <div>
            <div className="text-[13px] font-medium text-[#F2F2F5]">Allow gesture actions</div>
            <p className="mt-0.5 text-[12px] text-[#8B8B96]">
              When enabled, safe gestures (open palm, peace, thumbs up, stop) can pulse the sphere or toggle voice. Destructive actions are never triggered by gestures.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={gestureActions}
            onClick={() =>
              visionOrchestrator.updateSettings({ gestureActionsEnabled: !gestureActions })
            }
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
              gestureActions ? 'bg-[#7C3AED]' : 'bg-white/[0.12]'
            }`}
          >
            <span
              className={`absolute top-1 left-1 h-4 w-4 rounded-full bg-[#F2F2F5] transition-transform ${
                gestureActions ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 border-t border-white/[0.06] pt-4">
          <label className="block">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-[#A1A1AA]">Tracking stability</span>
              <span className="font-mono text-[#F2F2F5] tabular-nums">
                {Math.round(visionState.settings.trackingStability * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.2}
              max={0.95}
              step={0.05}
              value={visionState.settings.trackingStability}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                visionOrchestrator.updateSettings({ trackingStability: v });
                onUpdateSettings({ motionStabilization: v });
              }}
              className="mt-3 w-full"
            />
          </label>

          <label className="block">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-[#A1A1AA]">Movement sensitivity</span>
              <span className="font-mono text-[#F2F2F5] tabular-nums">
                {settings.gestureSensitivity.toFixed(2)}×
              </span>
            </div>
            <input
              type="range"
              min={0.3}
              max={2.0}
              step={0.05}
              value={settings.gestureSensitivity}
              onChange={(e) =>
                onUpdateSettings({ gestureSensitivity: parseFloat(e.target.value) })
              }
              className="mt-3 w-full"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-4">
          <span className="inline-flex items-center gap-2 text-[12px] text-[#A1A1AA]">
            <Hand className="h-3.5 w-3.5 text-[#A78BFA]" />
            {calibratedNote ??
              (activeHand
                ? `Live: ${activeHand.handedness} hand · ${activeHand.gesture} (${Math.round(activeHand.gestureConfidence * 100)}%)`
                : 'No hand currently in frame. Finger snapping requires audio fusion and is not enabled.')}
          </span>
          <button
            type="button"
            onClick={handleCalibrate}
            className="rounded-lg border border-white/[0.1] bg-[#14141B] px-3.5 py-1.5 text-[12px] font-medium text-[#F2F2F5] transition-colors hover:border-white/[0.2] whitespace-nowrap shrink-0"
          >
            Verify live hand
          </button>
        </div>
      </div>

      {/* Gesture mapping list */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.06]">
          <h3 className="text-[14px] font-medium text-[#F2F2F5]">Gesture mappings</h3>
        </div>
        <div className="divide-y divide-white/[0.06]">
          {gestures.map((g) => (
            <div
              key={g.id}
              className="flex items-center justify-between gap-4 px-5 py-3.5"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span className="font-medium text-[#F2F2F5]">{g.gesture}</span>
                  <span aria-hidden="true" className="text-[#40404A]">
                    ·
                  </span>
                  <span className="text-[#C4B5FD]">{g.action}</span>
                </div>
                <p className="mt-0.5 text-[12px] text-[#5C5C66]">{g.description}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={g.enabled}
                aria-label={`Toggle ${g.gesture}`}
                onClick={() => onToggleGesture(g.id)}
                className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                  g.enabled ? 'bg-[#7C3AED]' : 'bg-white/[0.12]'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[#F2F2F5] transition-transform ${
                    g.enabled ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
