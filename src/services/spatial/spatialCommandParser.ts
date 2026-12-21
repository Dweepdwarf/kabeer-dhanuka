/**
 * Deterministic L0 Spatial Voice & Text Command Parser.
 *
 * Maps natural commands directly to VISION's hologram & AR actions
 * without adding latency or creating a duplicate LLM. Complex open-ended
 * requests fall through to Nemotron via OpenRouter (/api/v2/spatial/interpret
 * or normal chat stream with spatial brain context).
 */

import type { HologramPresetId } from './hologramModels';
import type { HologramPanelKind, SpatialLightingPreset, SpatialMaterialMode } from './spatialStore';

export type SpatialCommandAction =
  | { type: 'enter_hologram' }
  | { type: 'exit_spatial' }
  | { type: 'enter_ar' }
  | { type: 'show_preset'; preset: HologramPresetId; explode?: boolean; conceptTitle?: string }
  | { type: 'rotate'; dx?: number; dy?: number }
  | { type: 'zoom'; direction: 'in' | 'out' | 'reset'; amount?: number }
  | { type: 'move'; dx?: number; dy?: number }
  | { type: 'explode'; value: boolean }
  | { type: 'reset_object' }
  | { type: 'pause'; value: boolean }
  | { type: 'set_material'; material: SpatialMaterialMode }
  | { type: 'set_lighting'; lighting: SpatialLightingPreset }
  | { type: 'toggle_grid'; value?: boolean }
  | { type: 'toggle_panel'; kind: HologramPanelKind; visible?: boolean }
  | { type: 'hide_all_panels' }
  | { type: 'set_hand_controls'; enabled: boolean }
  | { type: 'start_vision_camera' }
  | { type: 'stop_vision_camera' }
  | { type: 'pause_perception' }
  | { type: 'resume_perception' }
  | { type: 'set_camera_preview'; visible: boolean }
  | { type: 'highlight_part'; query: string }
  | { type: 'hologram_from_detected' }
  | { type: 'emergency_shutdown' };

export interface ParsedSpatialCommand {
  matched: boolean;
  action?: SpatialCommandAction;
  reply?: string;
}

const PRESET_PATTERNS: Array<{ re: RegExp; preset: HologramPresetId; label: string }> = [
  { re: /\b(human\s+brain|brain|cerebrum|cerebellum|lobes?)\b/, preset: 'human_brain', label: 'Human Brain' },
  { re: /\b(solar\s+system|planets?\s+orbit|saturn|jupiter|orbits?)\b/, preset: 'solar_system', label: 'Solar System' },
  { re: /\b(economic\s+(?:graph|chart|model)|economy\s+graph|3d\s+(?:bar\s+)?chart|market\s+graph)\b/, preset: 'economic_graph', label: '3D Economic Graph' },
  { re: /\b(psycholog(?:y|ical)|mind\s+model|cognitive\s+model|subconscious|psyche)\b/, preset: 'psychology_model', label: 'Psychology Mind Model' },
  { re: /\b(human\s+skeleton|skeleton|bones?|skull|ribcage|spine)\b/, preset: 'human_skeleton', label: 'Human Skeleton' },
  { re: /\b(nervous\s+system|spinal\s+cord|peripheral\s+nerves?)\b/, preset: 'nervous_system', label: 'Nervous System' },
  { re: /\b(human\s+anatomy|anatomy|organs?|heart|lungs?|liver|stomach)\b/, preset: 'human_anatomy', label: 'Human Anatomy' },
  { re: /\b(planetary\s+layers|planet\s+core|earth\s+layers|mantle|globe)\b/, preset: 'planet', label: 'Planetary Layers' },
  { re: /\b(atom|atomic\s+structure|electron\s+shell|nucleus)\b/, preset: 'atom', label: 'Atomic Structure' },
  { re: /\b(molecule|molecular|benzene|chemistry|chemical\s+lattice)\b/, preset: 'molecule', label: 'Molecular Lattice' },
  { re: /\b(neural\s+network|deep\s+learning|perceptron|ai\s+network)\b/, preset: 'neural_network', label: 'Neural Network' },
  { re: /\b(math\s+(?:graph|surface|concept)|wave\s+surface|equation\s+plot|3d\s+math)\b/, preset: 'math_graph', label: '3D Math Surface' },
  { re: /\b(gear(?:set)?|mechanical|planetary\s+gear|engine\s+gear|machine)\b/, preset: 'mechanical', label: 'Planetary Gearset' },
  { re: /\b(tower|architecture|building\s+structure|skyscraper)\b/, preset: 'architecture', label: 'Structural Tower' },
];

export function parseSpatialCommand(raw: string): ParsedSpatialCommand {
  const preLower = raw.trim().toLowerCase().replace(/[.!?,;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!preLower) return { matched: false };

  // Continuous VISION Camera commands must be checked BEFORE stripping "vision " wake prefix
  if (/^(?:(?:hey|ok)\s+(?:jarvis|vision)\s+)?(?:(?:start|open|enable|activate|turn\s+on)\s+(?:the\s+)?vision\s+camera|vision\s+camera)$/.test(preLower)) {
    return {
      matched: true,
      action: { type: 'start_vision_camera' },
      reply: 'Starting continuous VISION Camera perception in the background. Preview remains hidden until you say "Show camera".',
    };
  }
  if (/^(?:(?:hey|ok)\s+(?:jarvis|vision)\s+)?(?:stop|close|disable|deactivate|turn\s+off|kill)\s+(?:the\s+)?vision\s+camera$/.test(preLower)) {
    return {
      matched: true,
      action: { type: 'stop_vision_camera' },
      reply: 'Stopped VISION Camera and released the camera stream.',
    };
  }

  const lower = raw
    .trim()
    .toLowerCase()
    .replace(/^(?:hey\s+|ok\s+)?(?:jarvis|vision)[,:\s]+/, '')
    .trim();

  if (!lower) return { matched: false };

  if (/\bpause\s+(?:the\s+)?(?:vision\s+)?perception\b/.test(lower)) {
    return {
      matched: true,
      action: { type: 'pause_perception' },
      reply: 'Paused background perception.',
    };
  }
  if (/\bresume\s+(?:the\s+)?(?:vision\s+)?perception\b/.test(lower)) {
    return {
      matched: true,
      action: { type: 'resume_perception' },
      reply: 'Resumed background perception.',
    };
  }
  if (/^(?:show|display|open)\s+(?:the\s+)?camera(?:\s+feed|\s+preview)?$/.test(lower)) {
    return {
      matched: true,
      action: { type: 'set_camera_preview', visible: true },
      reply: 'Showing camera preview.',
    };
  }
  if (/^(?:hide|conceal|minimize|close)\s+(?:the\s+)?camera(?:\s+feed|\s+preview)?$/.test(lower)) {
    return {
      matched: true,
      action: { type: 'set_camera_preview', visible: false },
      reply: 'Camera preview hidden. Background perception continues if active.',
    };
  }

  // Highlight a specific anatomical/model part (e.g. "highlight the hippocampus")
  const highlightMatch = lower.match(/\b(?:highlight|focus\s+on|select)\s+(?:the\s+)?([a-z][a-z\s_-]{2,36})$/);
  if (highlightMatch) {
    const partQuery = highlightMatch[1].trim();
    return {
      matched: true,
      action: { type: 'highlight_part', query: partQuery },
      reply: `Highlighting ${partQuery} on the active 3D model.`,
    };
  }

  // Generate hologram from currently visible detected object or animal
  if (/\b(?:show|create|generate|project|turn)\s+(?:me\s+)?(?:a\s+)?hologram\s+(?:of\s+)?(?:that|this|what\s+i(?:'m|\s+am)\s+holding|detected\s+object)\b/.test(lower)) {
    return {
      matched: true,
      action: { type: 'hologram_from_detected' },
      reply: 'Matching the currently detected object to an interactive 3D hologram.',
    };
  }

  // Emergency shutdown
  if (/\b(emergency\s+shutdown|kill\s+(?:camera|spatial|hologram)|shut\s+down\s+spatial)\b/.test(lower)) {
    return {
      matched: true,
      action: { type: 'emergency_shutdown' },
      reply: 'Emergency shutdown engaged. Hologram, AR, and camera processing stopped.',
    };
  }

  // Close hologram / AR
  if (/\b(close|exit|hide|stop|turn\s+off|deactivate)\s+(?:the\s+)?(hologram|holographic\s+mode|spatial\s+mode|ar|augmented\s+reality)\b/.test(lower)) {
    return {
      matched: true,
      action: { type: 'exit_spatial' },
      reply: 'Closing the spatial workspace and returning to the sphere.',
    };
  }

  // Enter AR / put into AR
  if (/\b(put\s+(?:(?:this|the)\s+)?(?:object|model|it|this)?\s*into\s+ar|enter\s+ar|open\s+ar|start\s+ar|activate\s+ar|augmented\s+reality\s+mode|ar\s+mode)\b/.test(lower)) {
    return {
      matched: true,
      action: { type: 'enter_ar' },
      reply: 'Switching into Augmented Reality mode. I will detect WebXR support or open Camera-Overlay AR.',
    };
  }

  // Activate hologram mode
  if (/\b(activate|open|start|enter|enable|show|turn\s+on)\s+(?:the\s+)?(hologram(?:\s+mode)?|holographic\s+(?:mode|workspace|interface)|spatial\s+(?:mode|workspace|interface))\b/.test(lower)) {
    return {
      matched: true,
      action: { type: 'enter_hologram' },
      reply: 'Activating crimson holographic workspace.',
    };
  }

  // Show internal structure / explode / reassemble
  if (/\b(internal\s+structure|explode|exploded\s+view|open\s+it\s+up|dissect|cutaway|inside\s+it|show\s+inside)\b/.test(lower)) {
    return {
      matched: true,
      action: { type: 'explode', value: true },
      reply: 'Expanding the model into exploded view to reveal its internal structure.',
    };
  }
  if (/\b(reassemble|collapse\s+view|put\s+it\s+back\s+together|unexplode|close\s+layers)\b/.test(lower)) {
    return {
      matched: true,
      action: { type: 'explode', value: false },
      reply: 'Reassembling the 3D model.',
    };
  }

  // Show specific 3D model (e.g. "Show me a human brain", "Visualize the solar system")
  const hasShowIntent = /\b(show|display|visualize|visualise|load|render|explain|open|create|pull\s+up)\b/.test(lower);
  if (hasShowIntent) {
    for (const item of PRESET_PATTERNS) {
      if (item.re.test(lower)) {
        const explode = /\b(internal|inside|structure|explode|layers?)\b/.test(lower);
        return {
          matched: true,
          action: { type: 'show_preset', preset: item.preset, explode, conceptTitle: item.label },
          reply: `Displaying the interactive 3D ${item.label}${explode ? ' in exploded view' : ''}.`,
        };
      }
    }
  }

  // Direct manipulation commands
  if (/\brotate(?:\s+it)?\s+left\b/.test(lower)) {
    return { matched: true, action: { type: 'rotate', dy: -0.85 }, reply: 'Rotating left.' };
  }
  if (/\brotate(?:\s+it)?\s+right\b/.test(lower)) {
    return { matched: true, action: { type: 'rotate', dy: 0.85 }, reply: 'Rotating right.' };
  }
  if (/\brotate(?:\s+it)?\s+up\b/.test(lower)) {
    return { matched: true, action: { type: 'rotate', dx: -0.45 }, reply: 'Tilting upward.' };
  }
  if (/\brotate(?:\s+it)?\s+down\b/.test(lower)) {
    return { matched: true, action: { type: 'rotate', dx: 0.45 }, reply: 'Tilting downward.' };
  }
  if (/\b(rotate(?:\s+it)?|spin(?:\s+it)?|turn\s+it)\b/.test(lower)) {
    return { matched: true, action: { type: 'rotate', dy: 1.05 }, reply: 'Rotating the 3D object.' };
  }

  if (/\b(zoom\s+in|closer|scale\s+up|bigger|enlarge)\b/.test(lower)) {
    return { matched: true, action: { type: 'zoom', direction: 'in', amount: 0.25 }, reply: 'Zooming in.' };
  }
  if (/\b(zoom\s+out|further|farther|scale\s+down|smaller|shrink)\b/.test(lower)) {
    return { matched: true, action: { type: 'zoom', direction: 'out', amount: 0.25 }, reply: 'Zooming out.' };
  }

  if (/\bmove(?:\s+it)?\s+(?:to\s+the\s+)?left\b/.test(lower)) {
    return { matched: true, action: { type: 'move', dx: -0.8 }, reply: 'Moving object left.' };
  }
  if (/\bmove(?:\s+it)?\s+(?:to\s+the\s+)?right\b/.test(lower)) {
    return { matched: true, action: { type: 'move', dx: 0.8 }, reply: 'Moving object right.' };
  }
  if (/\bmove(?:\s+it)?\s+up\b/.test(lower)) {
    return { matched: true, action: { type: 'move', dy: 0.55 }, reply: 'Moving object up.' };
  }
  if (/\bmove(?:\s+it)?\s+down\b/.test(lower)) {
    return { matched: true, action: { type: 'move', dy: -0.55 }, reply: 'Moving object down.' };
  }

  if (/\b(reset\s+(?:object|position|view|hologram)|center\s+(?:it|the\s+object))\b/.test(lower)) {
    return { matched: true, action: { type: 'reset_object' }, reply: 'Resetting object position, rotation, and scale.' };
  }

  // Materials & grid
  if (/\bwireframe(?:\s+mode)?\b/.test(lower)) {
    return { matched: true, action: { type: 'set_material', material: 'wireframe' }, reply: 'Switched to wireframe rendering.' };
  }
  if (/\bx-?ray(?:\s+mode)?\b/.test(lower)) {
    return { matched: true, action: { type: 'set_material', material: 'xray' }, reply: 'Switched to X-ray translucent material.' };
  }
  if (/\b(pbr|solid|realistic)\s+(?:mode|material)\b/.test(lower)) {
    return { matched: true, action: { type: 'set_material', material: 'pbr' }, reply: 'Switched to physically based reflective material.' };
  }
  if (/\b(hide|disable)\s+(?:the\s+)?grid\b/.test(lower)) {
    return { matched: true, action: { type: 'toggle_grid', value: false }, reply: 'Holographic grid hidden.' };
  }
  if (/\b(show|enable)\s+(?:the\s+)?grid\b/.test(lower)) {
    return { matched: true, action: { type: 'toggle_grid', value: true }, reply: 'Holographic grid visible.' };
  }

  // Floating panels
  if (/\b(hide|close)\s+all\s+panels\b/.test(lower)) {
    return { matched: true, action: { type: 'hide_all_panels' }, reply: 'Dismissed all floating holographic panels.' };
  }
  if (/\b(show|open)\s+(?:the\s+)?(system|telemetry)\s+panel\b/.test(lower)) {
    return { matched: true, action: { type: 'toggle_panel', kind: 'system_metrics', visible: true }, reply: 'Showing system telemetry panel.' };
  }
  if (/\b(show|open)\s+(?:the\s+)?(weather|time|clock)\s+panel\b/.test(lower)) {
    return { matched: true, action: { type: 'toggle_panel', kind: 'weather_time', visible: true }, reply: 'Showing time and environment panel.' };
  }
  if (/\b(show|open)\s+(?:the\s+)?(calendar|schedule)\s+panel\b/.test(lower)) {
    return { matched: true, action: { type: 'toggle_panel', kind: 'calendar_schedule', visible: true }, reply: 'Showing schedule panel.' };
  }
  if (/\b(show|open)\s+(?:the\s+)?(chart|graph)\s+panel\b/.test(lower)) {
    return { matched: true, action: { type: 'toggle_panel', kind: 'chart_3d', visible: true }, reply: 'Showing spatial chart panel.' };
  }
  if (/\b(show|open)\s+(?:the\s+)?(map|radar)\s+panel\b/.test(lower)) {
    return { matched: true, action: { type: 'toggle_panel', kind: 'spatial_map', visible: true }, reply: 'Showing spatial map panel.' };
  }
  if (/\b(show|open)\s+(?:the\s+)?camera\s+panel\b/.test(lower)) {
    return { matched: true, action: { type: 'toggle_panel', kind: 'camera_analysis', visible: true }, reply: 'Showing live camera analysis panel.' };
  }

  // Gesture controls
  if (/\b(pause|disable|stop)\s+(?:hand\s+)?gestures?\b/.test(lower)) {
    return { matched: true, action: { type: 'set_hand_controls', enabled: false }, reply: 'Hand gesture control paused.' };
  }
  if (/\b(resume|enable|start)\s+(?:hand\s+)?gestures?\b/.test(lower)) {
    return { matched: true, action: { type: 'set_hand_controls', enabled: true }, reply: 'Hand gesture control enabled.' };
  }

  return { matched: false };
}

export function isLikelySpatialRequest(raw: string): boolean {
  const lower = raw.toLowerCase();
  return /\b(hologram|holographic|spatial|3d|ar\b|augmented reality|rotate|zoom|internal structure|human brain|solar system|economic graph|psychology)\b/.test(lower);
}
