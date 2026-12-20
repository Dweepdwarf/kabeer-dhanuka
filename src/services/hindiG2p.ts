/**
 * Pure TypeScript Devanagari -> IPA G2P converter + Hinglish code-switching
 * segmenter targeting Kokoro-82M-v1.0-ONNX's exact tokenizer vocabulary.
 *
 * Verified against tokenizer.json:
 * Supported Hindi IPA tokens include:
 *   ə ɑ ɪ i ʊ u e ɛ o ɔ ː ˈ ˌ ̃ (U+0303)
 *   p b t d ʈ ɖ k ɡ ʰ ʧ ʤ m n ɳ ɲ ŋ f s z ʃ ʂ h x ɣ l ɾ ɽ ʋ j w
 *
 * Note: ASCII 'g' is NOT in Kokoro's vocab; voiced velar stop MUST be 'ɡ' (U+0261).
 */

export interface SpeechSegment {
  lang: 'en-gb' | 'hi';
  text: string;
}

const DEVANAGARI_RE = /[\u0900-\u097F]/;
const SEGMENT_RE = /([\u0900-\u097F]+(?:\s+[\u0900-\u097F]+)*)/g;

const VOWELS_INDEPENDENT: Record<string, string> = {
  'अ': 'ə',
  'आ': 'ɑː',
  'इ': 'ɪ',
  'ई': 'iː',
  'उ': 'ʊ',
  'ऊ': 'uː',
  'ऋ': 'ɾɪ',
  'ए': 'eː',
  'ऐ': 'ɛː',
  'ओ': 'oː',
  'औ': 'ɔː',
  'ऑ': 'ɔː',
  'ॲ': 'æ',
};

const VOWEL_MATRAS: Record<string, string> = {
  'ा': 'ɑː',
  'ि': 'ɪ',
  'ी': 'iː',
  'ु': 'ʊ',
  'ू': 'uː',
  'ृ': 'ɾɪ',
  'े': 'eː',
  'ै': 'ɛː',
  'ो': 'oː',
  'ौ': 'ɔː',
  'ॉ': 'ɔː',
  'ॅ': 'æ',
};

const CONSONANTS: Record<string, string> = {
  'क': 'k',
  'ख': 'kʰ',
  'ग': 'ɡ',
  'घ': 'ɡʰ',
  'ङ': 'ŋ',
  'च': 'ʧ',
  'छ': 'ʧʰ',
  'ज': 'ʤ',
  'झ': 'ʤʰ',
  'ञ': 'ɲ',
  'ट': 'ʈ',
  'ठ': 'ʈʰ',
  'ड': 'ɖ',
  'ढ': 'ɖʰ',
  'ण': 'ɳ',
  'त': 't',
  'थ': 'tʰ',
  'द': 'd',
  'ध': 'dʰ',
  'न': 'n',
  'प': 'p',
  'फ': 'pʰ',
  'ब': 'b',
  'भ': 'bʰ',
  'म': 'm',
  'य': 'j',
  'र': 'ɾ',
  'ल': 'l',
  'व': 'ʋ',
  'श': 'ʃ',
  'ष': 'ʂ',
  'स': 's',
  'ह': 'h',
  'ळ': 'l',
  // Precomposed nuqta consonants
  'क़': 'q',
  'ख़': 'x',
  'ग़': 'ɣ',
  'ज़': 'z',
  'ड़': 'ɽ',
  'ढ़': 'ɽʰ',
  'फ़': 'f',
  'य़': 'j',
};

const NUQTA_MAP: Record<string, string> = {
  'क': 'q',
  'ख': 'x',
  'ग': 'ɣ',
  'ज': 'z',
  'ड': 'ɽ',
  'ढ': 'ɽʰ',
  'फ': 'f',
};

const HINDI_DIGITS: Record<string, string> = {
  '०': 'शून्य',
  '१': 'एक',
  '२': 'दो',
  '३': 'तीन',
  '४': 'चार',
  '५': 'पांच',
  '६': 'छह',
  '७': 'सात',
  '८': 'आठ',
  '९': 'नौ',
};

const VIRAMA = '\u094D';
const NUQTA = '\u093C';
const ANUSVARA = '\u0902';
const CHANDRABINDU = '\u0901';
const VISARGA = '\u0903';

function isConsonant(ch: string | undefined): boolean {
  return Boolean(ch && ch in CONSONANTS);
}

/**
 * Picks homorganic nasal for anusvara before a following stop consonant.
 */
function resolveAnusvara(nextConsonant: string | undefined): string {
  if (!nextConsonant) return 'n';
  if ('कखगघङ'.includes(nextConsonant)) return 'ŋ';
  if ('चछजझञ'.includes(nextConsonant)) return 'ɲ';
  if ('टठडढण'.includes(nextConsonant)) return 'ɳ';
  if ('पफबभम'.includes(nextConsonant)) return 'm';
  return 'n';
}

interface ParsedUnit {
  ipa: string;
  hasExplicitVowel: boolean;
  isHalant: boolean;
  isConsonantUnit: boolean;
  vowelStr: string;
  nasalTail: string;
}

/**
 * Converts a single Devanagari word to Kokoro-compatible IPA with Hindi
 * schwa deletion rules (word-final + standard medial VCəCV syncope).
 */
export function devanagariWordToIpa(rawWord: string): string {
  const word = rawWord.replace(/[०-९]/g, (d) => HINDI_DIGITS[d] ?? d);
  const chars = Array.from(word);
  const units: ParsedUnit[] = [];

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '।') {
      units.push({
        ipa: '.',
        hasExplicitVowel: true,
        isHalant: false,
        isConsonantUnit: false,
        vowelStr: '',
        nasalTail: '',
      });
      continue;
    }

    if (ch in VOWELS_INDEPENDENT) {
      let vowel = VOWELS_INDEPENDENT[ch];
      let nasal = '';
      if (chars[i + 1] === CHANDRABINDU) {
        vowel += '\u0303';
        i++;
      } else if (chars[i + 1] === ANUSVARA) {
        nasal = resolveAnusvara(chars[i + 2]);
        i++;
      } else if (chars[i + 1] === VISARGA) {
        nasal = 'h';
        i++;
      }
      units.push({
        ipa: vowel,
        hasExplicitVowel: true,
        isHalant: false,
        isConsonantUnit: false,
        vowelStr: '',
        nasalTail: nasal,
      });
      continue;
    }

    if (isConsonant(ch)) {
      let consIpa = CONSONANTS[ch];
      // Check nuqta combining mark
      if (chars[i + 1] === NUQTA) {
        consIpa = NUQTA_MAP[ch] ?? consIpa;
        i++;
      }

      let hasExplicitVowel = false;
      let isHalant = false;
      let vowelStr = 'ə'; // inherent schwa
      let nasalTail = '';

      const next = chars[i + 1];
      if (next === VIRAMA) {
        isHalant = true;
        vowelStr = '';
        i++;
      } else if (next && next in VOWEL_MATRAS) {
        hasExplicitVowel = true;
        vowelStr = VOWEL_MATRAS[next];
        i++;
      }

      // Optional nasalization / visarga immediately following
      const after = chars[i + 1];
      if (after === CHANDRABINDU) {
        if (vowelStr) vowelStr += '\u0303';
        i++;
      } else if (after === ANUSVARA) {
        nasalTail = resolveAnusvara(chars[i + 2]);
        i++;
      } else if (after === VISARGA) {
        nasalTail = 'h';
        i++;
      }

      units.push({
        ipa: consIpa,
        hasExplicitVowel,
        isHalant,
        isConsonantUnit: true,
        vowelStr,
        nasalTail,
      });
      continue;
    }

    // Punctuation or combining marks left over
    if (/[.,!?;:]/.test(ch)) {
      units.push({
        ipa: ch,
        hasExplicitVowel: true,
        isHalant: false,
        isConsonantUnit: false,
        vowelStr: '',
        nasalTail: '',
      });
    }
  }

  // Apply Hindi schwa deletion:
  // 1. Word-final inherent schwa on consonant units drops when word has >=2 syllables
  const consonantCount = units.filter((u) => u.isConsonantUnit).length;
  if (consonantCount >= 2) {
    const last = units[units.length - 1];
    if (last && last.isConsonantUnit && !last.hasExplicitVowel && !last.isHalant && !last.nasalTail) {
      last.vowelStr = '';
    }
  }

  // 2. Medial schwa deletion in VCəCV context (common Hindi syncope, e.g., समझना -> səməʤnɑː)
  for (let i = 1; i < units.length - 1; i++) {
    const prev = units[i - 1];
    const curr = units[i];
    const next = units[i + 1];
    if (
      curr.isConsonantUnit &&
      !curr.hasExplicitVowel &&
      !curr.isHalant &&
      !curr.nasalTail &&
      curr.vowelStr === 'ə' &&
      !prev.isHalant &&
      (prev.hasExplicitVowel || prev.vowelStr !== '') &&
      next.isConsonantUnit &&
      (next.hasExplicitVowel || (next.vowelStr !== '' && !next.isHalant))
    ) {
      // Avoid dropping schwa immediately after word-initial consonant if next is word-final
      const isLastExplicitOrLong = next.hasExplicitVowel;
      if (isLastExplicitOrLong && i < units.length - 1) {
        curr.vowelStr = '';
      }
    }
  }

  let out = '';
  for (const u of units) {
    out += u.ipa + u.vowelStr + u.nasalTail;
  }

  // Place gentle primary stress on first syllable for multi-syllable words
  if (consonantCount >= 2 && out.length > 2 && !out.startsWith('.')) {
    return `ˈ${out}`;
  }
  return out;
}

/**
 * Converts a Devanagari phrase/sentence into Kokoro-compatible IPA.
 */
export function devanagariToIpa(text: string): string {
  const tokens = text
    .replace(/।/g, ' . ')
    .replace(/॥/g, ' . ')
    .split(/\s+/)
    .filter(Boolean);

  const out: string[] = [];
  for (const tok of tokens) {
    if (DEVANAGARI_RE.test(tok)) {
      const m = tok.match(/^([("'“]*)([\u0900-\u097F]+)([.,!?;:)"'”]*)$/);
      if (m) {
        const [, pre, core, post] = m;
        out.push(`${pre}${devanagariWordToIpa(core)}${post}`);
      } else {
        out.push(devanagariWordToIpa(tok));
      }
    } else {
      out.push(tok);
    }
  }
  return out.join(' ').replace(/\s+([.,!?;:])/g, '$1').trim();
}

/**
 * Splits text into contiguous English (Latin) and Hindi (Devanagari) runs for
 * true code-switching synthesis.
 */
export function splitCodeSwitchedSegments(text: string): SpeechSegment[] {
  const clean = text.trim();
  if (!clean) return [];

  if (!DEVANAGARI_RE.test(clean)) {
    return [{ lang: 'en-gb', text: clean }];
  }

  const segments: SpeechSegment[] = [];
  let cursor = 0;

  for (const match of clean.matchAll(SEGMENT_RE)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const before = clean.slice(cursor, start).trim();
    if (before) {
      // Keep standalone punctuation attached to preceding segment if any
      if (/^[.,!?;:…]+$/.test(before) && segments.length > 0) {
        segments[segments.length - 1].text += before;
      } else {
        segments.push({ lang: 'en-gb', text: before });
      }
    }
    const hiText = match[0].trim();
    if (hiText) {
      segments.push({ lang: 'hi', text: hiText });
    }
    cursor = end;
  }

  const tail = clean.slice(cursor).trim();
  if (tail) {
    if (/^[.,!?;:…]+$/.test(tail) && segments.length > 0) {
      segments[segments.length - 1].text += tail;
    } else {
      segments.push({ lang: 'en-gb', text: tail });
    }
  }

  return segments;
}

/**
 * Filters a phoneme string strictly to symbols present in Kokoro-82M's vocab.
 */
const KOKORO_ALLOWED_CHARS_RE =
  /[^$;:,.!?—…"()“” \u0303\u02a3\u02a5\u02a6\u02a8\u1d5d\uab67AIOQSTWY\u1d4aabcdefhijklmnopqrstuvwxyz\u0251\u0250\u0252\u00e6\u03b2\u0254\u0255\u00e7\u0256\u00f0\u02a4\u0259\u025a\u025b\u025c\u025f\u0261\u0265\u0268\u026a\u029d\u026f\u0270\u014b\u0273\u0272\u0274\u00f8\u0278\u03b8\u0153\u0279\u027e\u027b\u0281\u027d\u0282\u0283\u0288\u02a7\u028a\u028b\u028c\u0263\u0264\u03c7\u028e\u0292\u0294\u02c8\u02cc\u02d0\u02b0\u02b2↓→↗↘ᵻ]/g;

export function sanitizeKokoroPhonemes(raw: string): string {
  return raw
    .replace(/g/g, 'ɡ')
    .replace(/r(?![ˈˌ])/g, 'ɹ')
    .replace(/ʲ/g, 'j')
    .replace(/ɬ/g, 'l')
    .replace(KOKORO_ALLOWED_CHARS_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}
