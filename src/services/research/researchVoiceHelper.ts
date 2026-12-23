/**
 * Natural-language voice & text command parser for JARVIS Global Search & Intelligence Engine.
 * Maps commands cleanly to Web Search, News, Academic Papers, Page Reading,
 * Shopping & Product Discovery, and Deep Investigation, plus expressive voice mood cues.
 */

import type { EmotionKey } from '../../types/jarvis';
import type { NewsCategory } from './researchTypes';

export type ResearchIntent =
  | { kind: 'web_search'; query: string }
  | { kind: 'news'; category: NewsCategory; customTopic?: string }
  | { kind: 'academic'; query: string; openAccessOnly?: boolean }
  | { kind: 'shopping'; query: string; budgetInr?: number | null }
  | { kind: 'read_page'; url: string }
  | { kind: 'investigate'; question: string };

function extractBudget(raw: string): number | null {
  const clean = raw.replace(/,/g, '');
  const m = /(?:under|below|within|less\s+than|up\s*to)\s*(?:₹|rs\.?|inr)?\s*(\d{1,7}(?:\.\d+)?)\s*(k)?\b/i.exec(clean);
  if (!m) return null;
  const num = Number.parseFloat(m[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  const value = Math.round(m[2] ? num * 1000 : num);
  return value >= 100 ? value : null;
}

export function parseResearchVoiceCommand(raw: string): ResearchIntent | null {
  const text = (raw || '').trim();
  if (!text || text.length < 6) return null;

  // 1. Read explicit URL
  const urlMatch = /(https?:\/\/[^\s"'<>]+)/i.exec(text);
  if (urlMatch && /\b(read|explain|summari[sz]e|open|analy[sz]e|check)\b/i.test(text)) {
    return { kind: 'read_page', url: urlMatch[1].replace(/[.,;)]+$/, '') };
  }

  // 2. Shopping & product comparison commands (Indian-prioritized INR budget support)
  const hasBudget = /\b(?:under|below|within|budget|less\s+than|up\s*to)\s*(?:₹|rs\.?|inr)?\s*[\d,.]+\s*k?\b/i.test(text);
  const shoppingKeyword = /\b(buy|shop|product|laptop|phone|smartphone|microwave|washing machine|fridge|refrigerator|tv|television|headphones|earbuds|monitor|printer|tablet|ac|air conditioner|mixer|vacuum|appliance|price of|best\s+.+\s+under)\b/i.test(text);
  if (hasBudget && (shoppingKeyword || /\b(find|search|show|recommend|compare|suggest)\b/i.test(text))) {
    const cleaned = text
      .replace(/^(?:please\s+)?(?:find|search|show|recommend|compare|suggest|look for)\s+(?:me\s+)?(?:a|an|the|best|good|top)?\s*/i, '')
      .replace(/[?.!]+$/, '')
      .trim();
    return { kind: 'shopping', query: cleaned, budgetInr: extractBudget(text) };
  }

  // 3. Academic papers / free open-access research lookup
  const openAccessMatch =
    /(?:find|get|search|look up)\s+(?:a\s+)?(?:free|open[- ]access|pdf)\s+(?:version|paper|copy)\s+(?:of|for|on)\s+(.+)$/i.exec(text);
  if (openAccessMatch?.[1]) {
    return { kind: 'academic', query: openAccessMatch[1].trim().replace(/[?.!]+$/, ''), openAccessOnly: true };
  }
  const academicMatch =
    /^(?:find|search|look up|get)\s+(?:academic\s+|research\s+|peer[- ]reviewed\s+)?papers?\s+(?:on|about|for)\s+(.+)$/i.exec(text) ||
    /^(?:search\s+)?(?:arxiv|pubmed|openalex|crossref|europe\s*pmc|biorxiv|medrxiv|doaj)\s+(?:for\s+)?(.+)$/i.exec(text);
  if (academicMatch?.[1]) {
    return { kind: 'academic', query: academicMatch[1].trim().replace(/[?.!]+$/, '') };
  }

  // 4. News commands (including Assam & Northeast India + expanded categories)
  if (/\b(?:latest|breaking|today'?s?|recent)\s+(?:[a-z&]+\s+){0,2}(?:news|headlines|updates)\b/i.test(text) || /\bnews\s+(?:about|from|in|on)\b/i.test(text)) {
    const low = text.toLowerCase();
    if (low.includes('assam') || low.includes('northeast') || low.includes('guwahati')) {
      return { kind: 'news', category: 'assam' };
    }
    if (low.includes('politic') || low.includes('election') || low.includes('parliament') || low.includes('governance')) {
      return { kind: 'news', category: 'politics' };
    }
    if (low.includes('cyber') || low.includes('hacking') || low.includes('security breach')) {
      return { kind: 'news', category: 'cybersecurity' };
    }
    if (low.includes('space') || low.includes('nasa') || low.includes('isro') || low.includes('astronom')) {
      return { kind: 'news', category: 'space' };
    }
    if (low.includes('climate') || low.includes('environment')) {
      return { kind: 'news', category: 'environment' };
    }
    if (low.includes('health') || low.includes('medical') || low.includes('medicine')) {
      return { kind: 'news', category: 'health' };
    }
    if (low.includes('india') || low.includes('indian')) {
      return { kind: 'news', category: 'india' };
    }
    if (low.includes('science') || low.includes('discover')) {
      return { kind: 'news', category: 'science' };
    }
    if (low.includes('psycholog') || low.includes('mental health')) {
      return { kind: 'news', category: 'psychology' };
    }
    if (low.includes('educat')) {
      return { kind: 'news', category: 'education' };
    }
    if (low.includes('business') || low.includes('industry')) {
      return { kind: 'news', category: 'business' };
    }
    if (low.includes('econom') || low.includes('market') || low.includes('finance')) {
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

  // 5. Deep investigation / compare / reliable sources
  const investigateMatch =
    /^(?:please\s+)?(?:research|investigate)\s+(?:this\s+topic[:\s-]*)?(.+)$/i.exec(text) ||
    /^(?:please\s+)?compare\s+(.+\s+(?:and|vs\.?|versus|with)\s+.+)$/i.exec(text) ||
    /^(?:please\s+)?find\s+reliable\s+sources\s+(?:on|about|for)\s+(.+)$/i.exec(text);
  if (investigateMatch?.[1] && investigateMatch[1].trim().length >= 3) {
    return { kind: 'investigate', question: investigateMatch[1].trim().replace(/[?.!]+$/, '') };
  }

  // 6. Explicit web search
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
