/**
 * Real WebXR & Camera-Based AR Capability Detection.
 *
 * Clearly distinguishes between:
 *  1. Desktop holographic simulation (always available with WebGL)
 *  2. Camera-based AR overlay (requires getUserMedia camera, NO full spatial tracking)
 *  3. Full WebXR immersive AR (requires navigator.xr + 'immersive-ar' support)
 */

export type SpatialExperienceTier = 'desktop_hologram' | 'camera_ar_overlay' | 'webxr_immersive_ar';

export interface SpatialCapabilities {
  webglAvailable: boolean;
  webgl2Available: boolean;
  gpuRenderer: string;
  isSoftwareGl: boolean;
  cameraApiAvailable: boolean;
  webxrApiAvailable: boolean;
  webxrImmersiveArSupported: boolean;
  webxrHitTestLikely: boolean;
  webxrAnchorsLikely: boolean;
  fullscreenSupported: boolean;
  recommendedTier: SpatialExperienceTier;
  tierLabel: string;
  detailNote: string;
  checkedAtIso: string;
}

function probeWebgl(): {
  webglAvailable: boolean;
  webgl2Available: boolean;
  gpuRenderer: string;
  isSoftwareGl: boolean;
} {
  if (typeof document === 'undefined') {
    return {
      webglAvailable: false,
      webgl2Available: false,
      gpuRenderer: 'Unavailable (SSR/Node)',
      isSoftwareGl: false,
    };
  }
  try {
    const canvas = document.createElement('canvas');
    const gl2 = canvas.getContext('webgl2');
    const gl = gl2 ?? canvas.getContext('webgl');
    if (!gl) {
      return {
        webglAvailable: false,
        webgl2Available: false,
        gpuRenderer: 'No WebGL context',
        isSoftwareGl: true,
      };
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpuRenderer = String(gl.getParameter(param) || 'Unknown GPU');
    const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpuRenderer);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return {
      webglAvailable: true,
      webgl2Available: Boolean(gl2),
      gpuRenderer,
      isSoftwareGl,
    };
  } catch {
    return {
      webglAvailable: false,
      webgl2Available: false,
      gpuRenderer: 'WebGL probe failed',
      isSoftwareGl: true,
    };
  }
}

export async function detectSpatialCapabilities(): Promise<SpatialCapabilities> {
  const gl = probeWebgl();
  const cameraApiAvailable =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');

  const navWithXr =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & {
          xr?: {
            isSessionSupported?: (mode: string) => Promise<boolean>;
          };
        })
      : undefined;

  const webxrApiAvailable = Boolean(navWithXr?.xr && typeof navWithXr.xr.isSessionSupported === 'function');
  let webxrImmersiveArSupported = false;

  if (webxrApiAvailable && navWithXr?.xr?.isSessionSupported) {
    try {
      webxrImmersiveArSupported = await navWithXr.xr.isSessionSupported('immersive-ar');
    } catch {
      webxrImmersiveArSupported = false;
    }
  }

  // Note: hit-test & anchors feature availability is only confirmed during requestSession;
  // browsers exposing immersive-ar generally also support hit-test.
  const webxrHitTestLikely =
    webxrImmersiveArSupported && typeof window !== 'undefined' && 'XRHitTestSource' in window;
  const webxrAnchorsLikely =
    webxrImmersiveArSupported && typeof window !== 'undefined' && 'XRAnchor' in window;

  const fullscreenSupported =
    typeof document !== 'undefined' &&
    Boolean(document.fullscreenEnabled || (document.documentElement as HTMLElement & { requestFullscreen?: unknown }).requestFullscreen);

  let recommendedTier: SpatialExperienceTier = 'desktop_hologram';
  let tierLabel = 'Desktop Holographic Simulation';
  let detailNote =
    'WebGL desktop holographic workspace active. Connect a camera for Camera-Overlay AR or use an AR-capable browser/device for WebXR.';

  if (webxrImmersiveArSupported) {
    recommendedTier = 'webxr_immersive_ar';
    tierLabel = 'WebXR Immersive AR Supported';
    detailNote =
      'Device reports immersive-ar WebXR support. Hit-testing and spatial anchors are requested during session start.';
  } else if (cameraApiAvailable) {
    recommendedTier = 'camera_ar_overlay';
    tierLabel = 'Camera-Based AR Overlay (No Full Spatial Tracking)';
    detailNote =
      'WebXR immersive-ar is unavailable on this browser/device. Camera-Overlay AR places 3D objects over your live camera feed without room-scale surface tracking.';
  }

  return {
    webglAvailable: gl.webglAvailable,
    webgl2Available: gl.webgl2Available,
    gpuRenderer: gl.gpuRenderer,
    isSoftwareGl: gl.isSoftwareGl,
    cameraApiAvailable,
    webxrApiAvailable,
    webxrImmersiveArSupported,
    webxrHitTestLikely,
    webxrAnchorsLikely,
    fullscreenSupported,
    recommendedTier,
    tierLabel,
    detailNote,
    checkedAtIso: new Date().toISOString(),
  };
}

export function getCapabilityBadgeInfo(tier: SpatialExperienceTier): {
  title: string;
  subtitle: string;
  trackingHonesty: string;
} {
  if (tier === 'webxr_immersive_ar') {
    return {
      title: 'WebXR Immersive AR',
      subtitle: 'Hardware surface detection & spatial placement',
      trackingHonesty: 'Live XR session required for hit-test and anchors.',
    };
  }
  if (tier === 'camera_ar_overlay') {
    return {
      title: 'Camera-Overlay AR',
      subtitle: 'Live camera feed with interactive 3D object placement',
      trackingHonesty: 'No room-scale SLAM or physical surface tracking.',
    };
  }
  return {
    title: 'Desktop Holographic Simulation',
    subtitle: 'Full 3D crimson holographic workspace',
    trackingHonesty: 'Virtual matte-black environment (no real-world camera pass-through).',
  };
}
