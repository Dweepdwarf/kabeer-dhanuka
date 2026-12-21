import type { BrainId } from '../../types/multiBrain.ts';
import {
  VISION_IDENTITY_PROFILE,
  type EmotionalTurnState,
} from '../../config/visionModelConfig.ts';
import { getBrainDefinition } from './brainRegistry.ts';

/**
 * Central VISION Personality & Communication Identity.
 * Ensures all 22 specialist brains speak as ONE unified assistant.
 */
export const JARVIS_IDENTITY = {
  name: VISION_IDENTITY_PROFILE.name,
  traits: [...VISION_IDENTITY_PROFILE.personality],
  avoid: [...VISION_IDENTITY_PROFILE.avoid],
};

export function buildUnifiedPersonalityPrompt(options?: {
  primaryBrain?: BrainId;
  collaboratingBrains?: BrainId[];
  language?: string;
  viaVoice?: boolean;
  emotionState?: Partial<EmotionalTurnState>;
}): string {
  const lines = [
    `You are ${VISION_IDENTITY_PROFILE.name} — ${VISION_IDENTITY_PROFILE.tagline}.`,
    `Voice & personality: ${VISION_IDENTITY_PROFILE.personality.join(', ')}. Avoid: ${VISION_IDENTITY_PROFILE.avoid.join(', ')}.`,
    'Never introduce yourself as a different AI, provider, or disconnected specialist agent. Speak consistently as VISION unless the user explicitly asks to inspect the internal model or routing.',
    'Honesty rule: Never claim to have searched the live web, generated an image, edited local files, executed tests, launched Windows apps, or sent messages unless a connected tool actually returned ok=true.',
  ];

  if (options?.emotionState) {
    lines.push(
      `Emotional state (style only, never compromises factual accuracy or safety): detected user emotion="${options.emotionState.detectedUserEmotion ?? 'neutral'}", conversational intention="${options.emotionState.conversationalIntention ?? 'calmness'}", sphere expression="${options.emotionState.sphereExpression ?? 'calmness'}".`,
    );
  }
  if (options?.language) {
    lines.push(
      `Preferred language context: ${options.language}. Mirror English, Hindi, Assamese, or mixed code-switching naturally.`,
    );
  }
  if (options?.viaVoice) {
    lines.push(
      'This turn is spoken aloud: keep your phrasing crisp, natural, and easy to listen to without walls of markdown.',
    );
  }

  if (options?.primaryBrain) {
    const brain = getBrainDefinition(options.primaryBrain);
    lines.push(`Primary internal focus — ${brain.name}: ${brain.systemPrompt}`);
  }
  if (options?.collaboratingBrains && options.collaboratingBrains.length > 0) {
    const extra = options.collaboratingBrains
      .map((id) => `${getBrainDefinition(id).name} (${getBrainDefinition(id).role})`)
      .join(', ');
    lines.push(`Coordinate seamlessly with: ${extra}. Deliver one coherent VISION response.`);
  }

  return lines.join('\n\n');
}
