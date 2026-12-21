import React, { useState } from 'react';
import { Camera, CameraOff, Orbit, Power, ScanEye } from 'lucide-react';
import type { SpatialState } from '../../services/spatial/spatialStore';
import { spatialStore } from '../../services/spatial/spatialStore';
import type { SpatialManipulationState, VisionFrameSnapshot } from '../../types/vision';
import { HologramViewport } from '../spatial/HologramViewport';
import { ARViewport } from '../spatial/ARViewport';

interface SpatialWorkspaceProps {
  spatial: SpatialState;
  spatialManipulation?: SpatialManipulationState | null;
  visionSnapshot: VisionFrameSnapshot | null;
  cameraStream: MediaStream | null;
  cameraActive: boolean;
  onStartCamera: () => Promise<void> | void;
  onStopCamera: () => void;
  onEmergencyShutdown: () => void;
}

export const SpatialWorkspace: React.FC<SpatialWorkspaceProps> = ({
  spatial,
  spatialManipulation,
  visionSnapshot,
  cameraStream,
  cameraActive,
  onStartCamera,
  onStopCamera,
  onEmergencyShutdown,
}) => {
  const [viewMode, setViewMode] = useState<'hologram' | 'ar'>(
    spatial.mode === 'ar' ? 'ar' : 'hologram',
  );

  const handleSwitchMode = (next: 'hologram' | 'ar') => {
    setViewMode(next);
    spatialStore.setMode(next, next === 'ar' ? 'AR Mode activated' : 'Hologram Mode activated');
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#050507]">
      {/* Studio Toolbar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] bg-[#07070A] px-5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => handleSwitchMode('hologram')}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition ${
              viewMode === 'hologram'
                ? 'bg-[#DC2626]/14 text-[#F2F2F5]'
                : 'text-[#8B8B96] hover:bg-white/[0.04] hover:text-[#E4E4EA]'
            }`}
          >
            <Orbit className={`h-3.5 w-3.5 ${viewMode === 'hologram' ? 'text-[#EF4444]' : 'text-[#6E6E7A]'}`} />
            <span>Hologram 3D</span>
          </button>
          <button
            type="button"
            onClick={() => handleSwitchMode('ar')}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition ${
              viewMode === 'ar'
                ? 'bg-[#DC2626]/14 text-[#F2F2F5]'
                : 'text-[#8B8B96] hover:bg-white/[0.04] hover:text-[#E4E4EA]'
            }`}
          >
            <ScanEye className={`h-3.5 w-3.5 ${viewMode === 'ar' ? 'text-[#EF4444]' : 'text-[#6E6E7A]'}`} />
            <span>AR &amp; Camera Overlay</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => (cameraActive ? onStopCamera() : void onStartCamera())}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition ${
              cameraActive
                ? 'border-emerald-500/35 bg-emerald-950/30 text-emerald-200 hover:bg-emerald-950/50'
                : 'border-white/[0.08] bg-[#0B0B0F] text-[#A1A1AA] hover:border-white/[0.16] hover:text-[#F2F2F5]'
            }`}
          >
            {cameraActive ? <CameraOff className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{cameraActive ? 'Stop Camera' : 'Enable Camera'}</span>
          </button>
          <button
            type="button"
            onClick={onEmergencyShutdown}
            title="Stop camera and reset spatial session"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC2626]/40 bg-[#DC2626]/12 px-2.5 py-1 text-[11.5px] font-medium text-red-200 transition hover:bg-[#DC2626]/22"
          >
            <Power className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Stop</span>
          </button>
        </div>
      </header>

      {/* Embedded Spatial Canvas */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {viewMode === 'hologram' ? (
          <HologramViewport
            embedded
            spatial={spatial}
            spatialManipulation={spatialManipulation}
            visionSnapshot={visionSnapshot}
            cameraActive={cameraActive}
            onToggleCamera={() => (cameraActive ? onStopCamera() : void onStartCamera())}
            onOpenAr={() => handleSwitchMode('ar')}
            onEmergencyShutdown={onEmergencyShutdown}
          />
        ) : (
          <ARViewport
            embedded
            spatial={spatial}
            cameraStream={cameraStream}
            cameraActive={cameraActive}
            onStartCamera={onStartCamera}
            onStopCamera={onStopCamera}
            onBackToHologram={() => handleSwitchMode('hologram')}
            onEmergencyShutdown={onEmergencyShutdown}
            onClose={() => handleSwitchMode('hologram')}
          />
        )}
      </div>
    </div>
  );
};
