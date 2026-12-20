import React, { useState } from 'react';
import { Lock, Maximize2, Mic, Unlock } from 'lucide-react';
import { getEmotionProfile } from '../controllers/EmotionController';
import { getSphereStateProfile } from '../controllers/SphereStateController';
import type { EmotionKey, FloatingPosition, JarvisSettings, SphereState } from '../types/jarvis';
import { useMouseController } from './MouseController';
import { AtomicSphere } from './sphere/AtomicSphere';

interface FloatingAssistantProps {
  emotion: EmotionKey;
  sphereState: SphereState;
  audioLevel: number;
  settings: JarvisSettings;
  onExpand: () => void;
  onToggleLock: () => void;
  onTriggerVoice: () => void;
  onPositionSaved: (pos: FloatingPosition) => void;
}

export const FloatingAssistant: React.FC<FloatingAssistantProps> = ({
  emotion,
  sphereState,
  audioLevel,
  settings,
  onExpand,
  onToggleLock,
  onTriggerVoice,
  onPositionSaved,
}) => {
  const [hovered, setHovered] = useState(false);
  const size = settings.floatingCompactSize;

  const { position, isDragging, handlers } = useMouseController({
    size,
    sensitivity: settings.mouseSensitivity,
    locked: settings.sphereLocked,
    rememberPosition: settings.rememberPosition,
    onExpand,
    onPositionCommit: onPositionSaved,
  });

  const emoProfile = getEmotionProfile(emotion);
  const stateProfile = getSphereStateProfile(sphereState);

  return (
    <div className="fixed inset-0 z-50 bg-[#050507]/95 flex items-center justify-center">
      {/* Subtle quiet center note explaining browser preview boundary */}
      <div className="pointer-events-none max-w-md px-6 text-center select-none">
        <p className="text-[15px] font-medium text-[#F2F2F5] tracking-[0.01em]">
          Compact floating preview
        </p>
        <p className="mt-2 text-[13px] leading-relaxed text-[#8B8B96]">
          Drag the sphere to position it anywhere inside this window, or double-click to return to the full workspace. System-wide floating above Chrome or other Windows apps will be provided by the future Tauri or Electron desktop host.
        </p>
        <button
          type="button"
          onClick={onExpand}
          className="pointer-events-auto mt-6 inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#0B0B0F] px-4 py-2 text-[12px] font-medium text-[#F2F2F5] transition-colors hover:border-white/[0.2] hover:bg-[#14141B]"
        >
          <Maximize2 className="h-3.5 w-3.5" />
          Return to Workspace
        </button>
      </div>

      {/* Draggable frameless compact sphere */}
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        {...handlers}
        style={{
          transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
          width: `${size}px`,
          height: `${size}px`,
          position: 'fixed',
          top: 0,
          left: 0,
          touchAction: 'none',
        }}
        className={`group select-none ${
          settings.sphereLocked
            ? 'cursor-default'
            : isDragging
              ? 'cursor-grabbing'
              : 'cursor-grab'
        }`}
        aria-label="Draggable compact JARVIS sphere"
      >
        <AtomicSphere
          emotion={emotion}
          state={sphereState}
          sizeMultiplier={1.08}
          animationSpeed={settings.animationSpeed}
          brightness={settings.sphereBrightness}
          sphereOpacity={settings.sphereOpacity}
          energyPulse={settings.sphereEnergyPulse}
          colorMode={settings.sphereColorMode}
          customPalette={settings.sphereCustomPalette}
          appearance={settings.sphereAppearance}
          performanceMode={settings.sphereAppearance?.performanceMode}
          particleQuality="balanced"
          reducedMotion={settings.reducedMotion}
          mouseSensitivity={settings.mouseSensitivity}
          cursorFollow={!isDragging}
          audioLevel={audioLevel}
          variant="compact"
        />

        {/* Subtle contextual control bar appearing on hover */}
        <div
          className={`absolute -bottom-11 left-1/2 -translate-x-1/2 flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#0B0B0F]/95 px-2 py-1 transition-opacity duration-150 ${
            hovered || isDragging ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={onTriggerVoice}
            title="Start or stop voice conversation"
            aria-label="Toggle voice conversation"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8B8B96] transition-colors hover:bg-white/[0.06] hover:text-[#F2F2F5]"
          >
            <Mic className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleLock}
            title={settings.sphereLocked ? 'Unlock sphere position' : 'Lock sphere position'}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8B8B96] transition-colors hover:bg-white/[0.06] hover:text-[#F2F2F5]"
          >
            {settings.sphereLocked ? (
              <Lock className="h-3.5 w-3.5 text-[#A78BFA]" />
            ) : (
              <Unlock className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onExpand}
            title="Expand full interface"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8B8B96] transition-colors hover:bg-white/[0.06] hover:text-[#F2F2F5]"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Quiet label shown only while dragging/hovering */}
        <div
          className={`pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] text-[#8B8B96] transition-opacity duration-150 ${
            hovered || isDragging ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {stateProfile.label} · {emoProfile.label}
          {settings.sphereLocked ? ' · Locked' : ''}
        </div>
      </div>
    </div>
  );
};
