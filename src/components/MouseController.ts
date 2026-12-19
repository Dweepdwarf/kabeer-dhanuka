import { useCallback, useEffect, useRef, useState } from 'react';
import type { FloatingPosition } from '../types/jarvis';

const STORAGE_KEY = 'jarvis.floating.position.v1';

export interface UseMouseControllerOptions {
  initialPosition?: FloatingPosition;
  size: number;
  sensitivity: number;
  locked: boolean;
  rememberPosition: boolean;
  onExpand?: () => void;
  onPositionCommit?: (pos: FloatingPosition) => void;
}

function clampPosition(pos: FloatingPosition, size: number): FloatingPosition {
  const pad = 16;
  const maxX = Math.max(pad, window.innerWidth - size - pad);
  const maxY = Math.max(pad, window.innerHeight - size - pad);
  return {
    x: Math.min(Math.max(pad, pos.x), maxX),
    y: Math.min(Math.max(pad, pos.y), maxY),
  };
}

export function loadSavedFloatingPosition(size: number): FloatingPosition {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FloatingPosition>;
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
        return clampPosition({ x: parsed.x, y: parsed.y }, size);
      }
    }
  } catch {
    // Ignore storage access failures
  }
  return clampPosition(
    {
      x: Math.max(24, window.innerWidth - size - 40),
      y: Math.max(24, window.innerHeight - size - 56),
    },
    size,
  );
}

export function clearSavedFloatingPosition(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function useMouseController({
  size,
  sensitivity,
  locked,
  rememberPosition,
  onExpand,
  onPositionCommit,
}: UseMouseControllerOptions) {
  const [position, setPosition] = useState<FloatingPosition>(() =>
    loadSavedFloatingPosition(size),
  );
  const [isDragging, setIsDragging] = useState(false);

  const dragOriginRef = useRef<{
    pointerX: number;
    pointerY: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);

  const latestPosRef = useRef(position);
  latestPosRef.current = position;

  // Keep inside viewport on resize
  useEffect(() => {
    const onResize = () => {
      setPosition((prev) => clampPosition(prev, size));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [size]);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      dragOriginRef.current = {
        pointerX: e.clientX,
        pointerY: e.clientY,
        startX: latestPosRef.current.x,
        startY: latestPosRef.current.y,
        moved: false,
      };
      if (!locked) {
        setIsDragging(true);
      }
    },
    [locked],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const origin = dragOriginRef.current;
      if (!origin || locked) return;
      const dx = (e.clientX - origin.pointerX) * sensitivity;
      const dy = (e.clientY - origin.pointerY) * sensitivity;
      if (Math.hypot(dx, dy) > 4) {
        origin.moved = true;
      }
      setPosition(clampPosition({ x: origin.startX + dx, y: origin.startY + dy }, size));
    },
    [locked, sensitivity, size],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const origin = dragOriginRef.current;
      if (!origin) return;
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured
      }
      dragOriginRef.current = null;
      setIsDragging(false);

      if (origin.moved && rememberPosition) {
        try {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(latestPosRef.current));
        } catch {
          // Ignore storage quota errors
        }
        onPositionCommit?.(latestPosRef.current);
      }
    },
    [rememberPosition, onPositionCommit],
  );

  const handleDoubleClick = useCallback(() => {
    onExpand?.();
  }, [onExpand]);

  const resetPosition = useCallback(() => {
    const next = clampPosition(
      {
        x: Math.max(24, window.innerWidth - size - 40),
        y: Math.max(24, window.innerHeight - size - 56),
      },
      size,
    );
    setPosition(next);
    if (rememberPosition) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
    }
    onPositionCommit?.(next);
  }, [size, rememberPosition, onPositionCommit]);

  return {
    position,
    isDragging,
    resetPosition,
    handlers: {
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
      onPointerCancel: handlePointerUp,
      onDoubleClick: handleDoubleClick,
    },
  };
}
