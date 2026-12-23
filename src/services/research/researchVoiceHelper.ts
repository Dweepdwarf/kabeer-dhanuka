/**
 * Natural-language voice & text command parser for VISION's Live Research Engine.
 * Maps commands cleanly to Web Search, News, Academic Papers, Page Reading,
 * and Deep Investigation, plus expressive voice emotion cues.
 */

import type { EmotionKey } from '../../types/jarvis';
import type { NewsCategory } from './researchTypes';

export type ResearchIntent =
  | { kind: 'web_search'; query: string }
  | { kind: 'news'; category: NewsCategory; customTopic?: string }
  | { kind: 'academic'; query: string }
  | { kind: 'read_page'; url: string }
  | { kind: 'investigate'; question: string };

export function parseResearchVoiceCommand(raw: string): ResearchIntent | null {
  const text = (raw || '').trim();
  if (!text || text.length < 6) return null;

  // 1. Read explicit URL
  const urlMatch = /(https?:\/\/[^\s"'<>]+)/i.exec(text);
  if (urlMatch && /\b(read|explain|summari[sz]e|open|analy[sz]e|check)\b/i.test(text)) {
    return { kind: 'read_page', url: urlMatch[1].replace(/[.,;)]+$/, '') };
  }

  // 2. Academic papers / peer-reviewed research
  const academicMatch =
    /^(?:find|search|look up|get)\s+(?:academic\s+|research\s+|peer[- ]reviewed\s+)?papers?\s+(?:on|about|for)\s+(.+)$/i.exec(text) ||
    /^(?:search\s+)?(?:arxiv|pubmed|openalex|crossref)\s+(?:for\s+)?(.+)$/i.exec(text);
  if (academicMatch?.[1]) {
    return { kind: 'academic', query: academicMatch[1].trim().replace(/[?.!]+$/, '') };
  }

  // 3. News commands (including Assam & Northeast India)
  if (/\b(?:latest|breaking|today'?s?|recent)\s+(?:news|headlines|updates)\b/i.test(text) || /\bnews\s+(?:about|from|in|on)\b/i.test(text)) {
    const low = text.toLowerCase();
    if (low.includes('assam') || low.includes('northeast') || low.includes('guwahati')) {
      return { kind: 'news', category: 'assam' };
    }
    if (low.includes('india') || low.includes('indian')) {
      return { kind: 'news', category: 'india' };
    }
    if (low.includes('science') || low.includes('discover')) {
      return { kind: 'news', category: 'science' };
    }
    if (low.includes('psycholog')) {
      return { kind: 'news', category: 'psychology' };
    }
    if (low.includes('educat')) {
      return { kind: 'news', category: 'education' };
    }
    if (low.includes('econom') || low.includes('business') || low.includes('market')) {
      return { kind: 'news', category: 'economics' };
    }
    if (low.includes('ai') || low.includes('tech')) {
      return { kind: 'news', category: 'ai_tech' };
    }
    const topicMatch = /\bnews\s+(?:about|on)\s+(.+)$/i.exec(text);
    if (topicMatch?.[1]) {
      return { kind: 'news', category: 'custom', customTopic: topicMatch[1].trim().replace(/[?.!]+$/, '') };
    }
    return { kind: 'news', category: 'breaking' };
  }

  // 4. Deep investigation / compare / reliable sources
  const investigateMatch =
    /^(?:please\s+)?(?:research|investigate)\s+(?:this\s+topic[:\s-]*)?(.+)$/i.exec(text) ||
    /^(?:please\s+)?compare\s+(.+\s+(?:and|vs\.?|versus|with)\s+.+)$/i.exec(text) ||
    /^(?:please\s+)?find\s+reliable\s+sources\s+(?:on|about|for)\s+(.+)$/i.exec(text);
  if (investigateMatch?.[1] && investigateMatch[1].trim().length >= 3) {
    return { kind: 'investigate', question: investigateMatch[1].trim().replace(/[?.!]+$/, '') };
  }

  // 5. Explicit web search
  const webMatch =
    /^(?:please\s+)?search\s+(?:the\s+web|online|internet)\s+(?:for|about)\s+(.+)$/i.exec(text) ||
    /^(?:please\s+)?find\s+the\s+latest\s+(?:information|info|details)\s+(?:about|on)\s+(.+)$/i.exec(text);
  if (webMatch?.[1]) {
    return { kind: 'web_search', query: webMatch[1].trim().replace(/[?.!]+$/, '') };
  }

  return null;
}

export function mapResearchMoodToEmotion(
  mood: 'calm' | 'curiosity' | 'storytelling' | 'teaching' | 'neutral',
): EmotionKey {
  switch (mood) {
    case 'curiosity':
      return 'curiosity';
    case 'teaching':
      return 'focus';
    case 'storytelling':
      return 'empathy';
    case 'calm':
      return 'calmness';
    default:
      return 'neutral';
  }
}

export function cleanTextForSpokenResearch(raw: string): string {
  return raw
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\[\d+\]/g, '')
    .replace(/\bdoi:\s*\S+/gi, '')
    .replace(/[*_`#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
