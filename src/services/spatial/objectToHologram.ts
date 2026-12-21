/**
 * Maps real detected physical objects & animals to interactive 3D hologram
 * presets from VISION's procedural library.
 *
 * Honest mapping rule: never claims single-frame webcam 3D reconstruction
 * (photogrammetry / NeRF). Clearly marks each result as an exact schematic
 * preset or a closest-category interactive model.
 */

import type { HologramPresetId } from './hologramModels';

export interface ObjectHologramMatch {
  detectedLabel: string;
  preset: HologramPresetId;
  matchQuality: 'direct-schematic' | 'category-fallback';
  title: string;
  explanation: string;
}

const MATCH_TABLE: Array<{
  keywords: RegExp;
  preset: HologramPresetId;
  matchQuality: 'direct-schematic' | 'category-fallback';
  title: string;
  explanation: string;
}> = [
  {
    keywords: /\b(brain|cerebrum|cerebellum|hippocampus|cortex|skull|head)\b/,
    preset: 'human_brain',
    matchQuality: 'direct-schematic',
    title: 'Human Brain Schematic',
    explanation: 'Matched to the interactive layered brain hologram with selectable lobes, cerebellum, brainstem, and limbic core.',
  },
  {
    keywords: /\b(person|human|man|woman|boy|girl|skeleton|body)\b/,
    preset: 'human_anatomy',
    matchQuality: 'direct-schematic',
    title: 'Human Anatomy Schematic',
    explanation: 'Matched to the interactive anatomical torso model with internal organs.',
  },
  {
    keywords: /\b(laptop|computer|cell\s*phone|phone|keyboard|mouse|tv|monitor|electronics|remote)\b/,
    preset: 'neural_network',
    matchQuality: 'category-fallback',
    title: 'Computing / Network Architecture',
    explanation: 'Category-level hologram representing electronic/computing architecture. Import a custom .GLB/.OBJ/.STL for exact geometry.',
  },
  {
    keywords: /\b(car|truck|bus|motorcycle|bicycle|train|airplane|engine|gear|clock|machine)\b/,
    preset: 'mechanical',
    matchQuality: 'category-fallback',
    title: 'Mechanical Assembly Schematic',
    explanation: 'Category-level planetary gearset hologram for mechanical/vehicle inspection. Import a custom .GLB/.OBJ/.STL for exact geometry.',
  },
  {
    keywords: /\b(dog|cat|bird|horse|cow|sheep|elephant|bear|zebra|giraffe|animal|pet)\b/,
    preset: 'human_skeleton',
    matchQuality: 'category-fallback',
    title: 'Vertebrate Structural Reference',
    explanation: 'Closest procedural structural reference available locally. Upload a species-specific .GLB/.OBJ/.STL model for exact animal anatomy.',
  },
  {
    keywords: /\b(bottle|cup|glass|vase|bowl|molecule|chemical|water|medicine)\b/,
    preset: 'molecule',
    matchQuality: 'category-fallback',
    title: 'Molecular Lattice Concept',
    explanation: 'Category-level molecular structure hologram linked to the detected container/substance.',
  },
  {
    keywords: /\b(book|chart|graph|paper|notebook|board|economic|market|sales)\b/,
    preset: 'economic_graph',
    matchQuality: 'category-fallback',
    title: '3D Analytical Chart',
    explanation: 'Interactive 3D multi-series data visualization generated for study and inspection.',
  },
  {
    keywords: /\b(chair|table|desk|building|house|tower|architecture|bed|couch)\b/,
    preset: 'architecture',
    matchQuality: 'category-fallback',
    title: 'Structural Framework Schematic',
    explanation: 'Category-level structural wireframe hologram. Import a custom .GLB/.OBJ/.STL for exact furniture or building geometry.',
  },
  {
    keywords: /\b(globe|ball|sphere|orange|apple|sports\s*ball|earth|planet)\b/,
    preset: 'planet',
    matchQuality: 'category-fallback',
    title: 'Planetary Layered Sphere',
    explanation: 'Matched to the cutaway layered sphere hologram for spherical object inspection.',
  },
];

export function matchObjectToHologram(detectedLabel: string): ObjectHologramMatch | null {
  const norm = detectedLabel.trim().toLowerCase();
  if (!norm) return null;
  for (const row of MATCH_TABLE) {
    if (row.keywords.test(norm)) {
      return {
        detectedLabel,
        preset: row.preset,
        matchQuality: row.matchQuality,
        title: row.title,
        explanation: row.explanation,
      };
    }
  }
  return null;
}
