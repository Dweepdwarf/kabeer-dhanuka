/**
 * Independent Animal Recognition Module for VISION.
 *
 * Filters and tracks real object-detector outputs corresponding to known
 * COCO animal categories (dogs, cats, birds, horses, cattle, sheep, wildlife),
 * counts visible animals by species, tracks movement, and explicitly reports
 * uncertainty when confidence is low. Never fabricates detections or claims
 * veterinary/health diagnoses from camera labels alone.
 */

import type { DetectedAnimal, DetectedObject } from '../../types/vision';

interface AnimalCategoryMeta {
  species: string;
  group: DetectedAnimal['animalGroup'];
  aliases: string[];
}

const ANIMAL_CATALOG: AnimalCategoryMeta[] = [
  { species: 'dog', group: 'domestic', aliases: ['dog', 'puppy', 'hound', 'canine'] },
  { species: 'cat', group: 'domestic', aliases: ['cat', 'kitten', 'feline'] },
  { species: 'bird', group: 'bird', aliases: ['bird', 'parrot', 'pigeon', 'eagle', 'crow', 'sparrow', 'owl'] },
  { species: 'horse', group: 'livestock', aliases: ['horse', 'pony', 'stallion', 'mare'] },
  { species: 'cow', group: 'livestock', aliases: ['cow', 'cattle', 'bull', 'calf'] },
  { species: 'sheep', group: 'livestock', aliases: ['sheep', 'lamb'] },
  { species: 'elephant', group: 'wildlife', aliases: ['elephant'] },
  { species: 'bear', group: 'wildlife', aliases: ['bear'] },
  { species: 'zebra', group: 'wildlife', aliases: ['zebra'] },
  { species: 'giraffe', group: 'wildlife', aliases: ['giraffe'] },
];

export function matchAnimalCategory(label: string): AnimalCategoryMeta | null {
  const norm = label.trim().toLowerCase();
  if (!norm) return null;
  for (const entry of ANIMAL_CATALOG) {
    if (entry.aliases.some((alias) => norm === alias || norm.includes(alias))) {
      return entry;
    }
  }
  return null;
}

export function classifyUncertainty(confidence: number): DetectedAnimal['uncertainty'] {
  if (confidence >= 0.72) return 'high-confidence';
  if (confidence >= 0.48) return 'moderate';
  return 'uncertain';
}

export interface AnimalSummary {
  animals: DetectedAnimal[];
  totalCount: number;
  countsBySpecies: Record<string, number>;
  disclaimer: string;
}

export class AnimalRecognitionService {
  private lastSummary: AnimalSummary = {
    animals: [],
    totalCount: 0,
    countsBySpecies: {},
    disclaimer: 'Local COCO labels identify general animal classes only; confirm specific breeds or health concerns externally.',
  };

  reset(): void {
    this.lastSummary = {
      animals: [],
      totalCount: 0,
      countsBySpecies: {},
      disclaimer: this.lastSummary.disclaimer,
    };
  }

  getLastSummary(): AnimalSummary {
    return this.lastSummary;
  }

  process(objects: DetectedObject[], minConfidence = 0.35): AnimalSummary {
    const animals: DetectedAnimal[] = [];
    const countsBySpecies: Record<string, number> = {};

    for (const obj of objects) {
      if (obj.confidence < minConfidence) continue;
      const meta = matchAnimalCategory(obj.label);
      if (!meta) continue;

      countsBySpecies[meta.species] = (countsBySpecies[meta.species] ?? 0) + 1;
      animals.push({
        id: obj.trackId || obj.id,
        species: meta.species,
        rawLabel: obj.label,
        animalGroup: meta.group,
        confidence: obj.confidence,
        uncertainty: classifyUncertainty(obj.confidence),
        bbox: obj.bbox,
        positionLabel: obj.positionLabel,
        movementState: obj.movementState ?? 'new',
        movementDirection: obj.movementDirection ?? 'still',
        lastSeenMs: obj.lastSeenMs ?? Date.now(),
      });
    }

    this.lastSummary = {
      animals,
      totalCount: animals.length,
      countsBySpecies,
      disclaimer: 'Local COCO labels identify general animal classes only; confirm specific breeds or health concerns externally.',
    };
    return this.lastSummary;
  }

  answerQuestion(question: string): string | null {
    const q = question.toLowerCase().trim();
    if (!/\b(animal|pet|dog|cat|bird|cow|horse|sheep|wildlife|elephant|bear|zebra|giraffe)\b/.test(q)) {
      return null;
    }
    const { animals, totalCount, countsBySpecies } = this.lastSummary;
    if (totalCount === 0) {
      return 'I do not currently detect any animals in the camera frame. Make sure background perception and animal recognition are enabled with good lighting.';
    }
    const parts = Object.entries(countsBySpecies).map(
      ([sp, count]) => `${count} ${count === 1 ? sp : `${sp}s`}`,
    );
    const uncertainCount = animals.filter((a) => a.uncertainty === 'uncertain').length;
    const moving = animals.filter((a) => a.movementState === 'moving');
    const uncertaintyNote =
      uncertainCount > 0
        ? ` Note: ${uncertainCount} detection${uncertainCount === 1 ? ' is' : 's are'} low-confidence and could be a false positive.`
        : '';
    const moveNote =
      moving.length > 0
        ? ` Currently moving: ${moving.map((m) => `${m.species} (${m.movementDirection})`).join(', ')}.`
        : ' All detected animals appear stationary.';
    return `Locally I detect ${parts.join(', ')} (${totalCount} total).${moveNote}${uncertaintyNote} I cannot reliably identify exact breeds or medical conditions from local camera labels.`;
  }
}
