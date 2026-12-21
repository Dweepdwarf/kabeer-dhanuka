/**
 * VISION Education Mode — Document Ingestion, OCR, Structure Preservation & Local Retrieval.
 *
 * Reuses:
 *  - `tesseract.js` (already installed in VISION) for image OCR
 *  - `computeDeterministicEmbedding` & `cosineSimilarity` from `src/services/memory/localEmbeddings.ts`
 *
 * Supports: PDF, DOCX, PPTX, XLSX, TXT, MD, CSV, images (PNG/JPG/WEBP/BMP/TIFF).
 * Honestly flags unreadable/scanned pages or low OCR confidence — never fabricates text.
 */

import JSZip from 'jszip';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import type {
  DocumentChunk,
  DocumentCollectionAnalysis,
  EducationDocument,
  SupportedDocType,
} from '../../types/education.ts';
import {
  computeDeterministicEmbedding,
  cosineSimilarity,
} from '../memory/localEmbeddings.ts';

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

const EXT_TO_TYPE: Record<string, SupportedDocType> = {
  pdf: 'pdf',
  docx: 'docx',
  pptx: 'pptx',
  xlsx: 'xlsx',
  xls: 'xlsx',
  txt: 'txt',
  md: 'md',
  markdown: 'md',
  csv: 'csv',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  bmp: 'image',
  tif: 'image',
  tiff: 'image',
};

export function detectSupportedDocType(filename: string, mimeType = ''): SupportedDocType | null {
  const safeName = filename.trim().toLowerCase();
  const ext = safeName.includes('.') ? safeName.split('.').pop() || '' : '';
  if (EXT_TO_TYPE[ext]) return EXT_TO_TYPE[ext];
  const m = mimeType.toLowerCase();
  if (m.includes('pdf')) return 'pdf';
  if (m.includes('wordprocessingml')) return 'docx';
  if (m.includes('presentationml')) return 'pptx';
  if (m.includes('spreadsheetml') || m.includes('ms-excel')) return 'xlsx';
  if (m.includes('csv')) return 'csv';
  if (m.includes('markdown')) return 'md';
  if (m.startsWith('text/plain')) return 'txt';
  if (m.startsWith('image/')) return 'image';
  return null;
}

export function sanitizeUploadFilename(raw: string): string {
  const base = raw.replace(/[\\/]/g, ' ').replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim();
  return (base || 'uploaded-document').slice(0, 140);
}

interface ExtractedPage {
  pageNumber: number;
  sectionLabel: string;
  text: string;
  isTable: boolean;
  ocrConfidence?: number | null;
}

export interface ProcessDocumentResult {
  pageCount: number;
  chunks: DocumentChunk[];
  unreadablePages: number[];
  warnings: string[];
  ocrUsed: boolean;
  tableCount: number;
  summary: string;
  headings: string[];
}

function stripXmlTags(xml: string): string {
  return xml
    .replace(/<a:br\s*\/?>/gi, '\n')
    .replace(/<\/a:p>/gi, '\n')
    .replace(/<\/w:p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractHeadings(text: string): string[] {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const headings: string[] = [];
  for (const line of lines) {
    if (headings.length >= 16) break;
    if (/^#{1,4}\s+/.test(line)) {
      headings.push(line.replace(/^#{1,4}\s+/, '').slice(0, 90));
    } else if (/^(?:unit|chapter|module|section|part|lecture|week)\s+\d+/i.test(line) && line.length < 95) {
      headings.push(line.slice(0, 90));
    } else if (line.length >= 4 && line.length <= 68 && /^[A-Z0-9][A-Za-z0-9\s:&,\-()]+$/.test(line) && !line.endsWith('.')) {
      headings.push(line);
    }
  }
  return Array.from(new Set(headings)).slice(0, 12);
}

function chunkPageText(page: ExtractedPage, docId: string, maxChars = 1100): DocumentChunk[] {
  const raw = page.text.trim();
  if (!raw) return [];
  const parts: string[] = [];
  if (raw.length <= maxChars) {
    parts.push(raw);
  } else {
    const paragraphs = raw.split(/\n{2,}/);
    let buf = '';
    for (const p of paragraphs) {
      if ((buf + '\n\n' + p).length <= maxChars) {
        buf = buf ? `${buf}\n\n${p}` : p;
      } else {
        if (buf) parts.push(buf);
        if (p.length <= maxChars) {
          buf = p;
        } else {
          // Slide window with small overlap
          for (let i = 0; i < p.length; i += maxChars - 140) {
            parts.push(p.slice(i, i + maxChars));
          }
          buf = '';
        }
      }
    }
    if (buf) parts.push(buf);
  }

  return parts.map((text, idx) => ({
    id: `${docId}-p${page.pageNumber}-c${idx + 1}`,
    docId,
    pageNumber: page.pageNumber,
    sectionLabel: page.sectionLabel,
    text: text.trim(),
    isTable: page.isTable || (text.includes('|') && text.split('\n').length >= 3),
    ocrConfidence: page.ocrConfidence ?? null,
    embedding: computeDeterministicEmbedding(text),
  }));
}

async function parsePdf(buffer: Buffer): Promise<{ pages: ExtractedPage[]; warnings: string[]; unreadablePages: number[] }> {
  const warnings: string[] = [];
  const unreadablePages: number[] = [];
  const pages: ExtractedPage[] = [];

  const mod = (await import('pdf-parse')) as unknown as {
    default?: (buf: Buffer) => Promise<{ text: string; numpages?: number }>;
    PDFParse?: new (opts: { data: Uint8Array }) => {
      getText: () => Promise<{ text: string; pages?: Array<{ num: number; text: string }> }>;
      destroy?: () => Promise<void>;
    };
  };

  if (typeof mod.PDFParse === 'function') {
    const parser = new mod.PDFParse({ data: new Uint8Array(buffer) });
    try {
      const res = await parser.getText();
      if (Array.isArray(res.pages) && res.pages.length > 0) {
        for (const p of res.pages) {
          const text = (p.text || '').trim();
          const pageNum = typeof p.num === 'number' ? p.num : pages.length + 1;
          if (text.length < 15) {
            unreadablePages.push(pageNum);
          } else {
            pages.push({ pageNumber: pageNum, sectionLabel: `Page ${pageNum}`, text, isTable: false });
          }
        }
      } else {
        const splitPages = (res.text || '').split(/\f+/);
        splitPages.forEach((raw, i) => {
          const text = raw.trim();
          if (text.length < 15) unreadablePages.push(i + 1);
          else pages.push({ pageNumber: i + 1, sectionLabel: `Page ${i + 1}`, text, isTable: false });
        });
      }
    } finally {
      await parser.destroy?.().catch(() => {});
    }
  } else {
    const fn = mod.default ?? (mod as unknown as (buf: Buffer) => Promise<{ text: string; numpages?: number }>);
    const res = await fn(buffer);
    const total = Math.max(1, res.numpages || 1);
    const rawPages = (res.text || '').split(/\f+/);
    const pageTexts =
      rawPages.length > 1
        ? rawPages
        : total > 1 && res.text.trim().length > 0
          ? splitTextEvenly(res.text.trim(), total)
          : [res.text || ''];
    pageTexts.forEach((raw, i) => {
      const text = raw.trim();
      if (text.length < 15) unreadablePages.push(i + 1);
      else pages.push({ pageNumber: i + 1, sectionLabel: `Page ${i + 1}`, text, isTable: false });
    });
  }

  if (pages.length === 0) {
    warnings.push(
      'No embedded text found in this PDF. It appears to be scanned or image-only. Upload page images (PNG/JPG) so local OCR can read them.',
    );
  } else if (unreadablePages.length > 0) {
    warnings.push(
      `${unreadablePages.length} page(s) contained little or no selectable text (likely scanned images/diagrams): ${unreadablePages.slice(0, 12).join(', ')}.`,
    );
  }
  return { pages, warnings, unreadablePages };
}

function splitTextEvenly(text: string, parts: number): string[] {
  const out: string[] = [];
  const step = Math.ceil(text.length / parts);
  for (let i = 0; i < parts; i += 1) {
    out.push(text.slice(i * step, (i + 1) * step));
  }
  return out;
}

async function parseDocx(buffer: Buffer): Promise<{ pages: ExtractedPage[]; warnings: string[]; unreadablePages: number[]; tableCount: number }> {
  const warnings: string[] = [];
  const unreadablePages: number[] = [];
  const htmlRes = await mammoth.convertToHtml({ buffer });
  const textRes = await mammoth.extractRawText({ buffer });
  const tableMatches = htmlRes.value.match(/<table[\s>]/gi);
  const tableCount = tableMatches ? tableMatches.length : 0;

  // Convert HTML lightly into readable text while preserving table pipes
  const structured = htmlRes.value
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, _lvl, inner) => `\n\n## ${stripXmlTags(inner)}\n`)
    .replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_, row) => {
      const cells = Array.from(String(row).matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)).map((m) =>
        stripXmlTags(m[1]),
      );
      return cells.length > 0 ? `\n| ${cells.join(' | ')} |` : '';
    })
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const finalText = structured || textRes.value.trim();
  if (!finalText) {
    unreadablePages.push(1);
    warnings.push('This DOCX file contains no extractable text.');
    return { pages: [], warnings, unreadablePages, tableCount };
  }

  // Approximate logical pages (~2200 chars each) so page citations remain useful
  const approxPages = Math.max(1, Math.ceil(finalText.length / 2200));
  const chunks = approxPages > 1 ? splitTextEvenly(finalText, approxPages) : [finalText];
  const pages: ExtractedPage[] = chunks.map((t, i) => ({
    pageNumber: i + 1,
    sectionLabel: `Section ${i + 1}`,
    text: t.trim(),
    isTable: t.includes('| ') && t.includes(' |'),
  }));
  if (htmlRes.messages?.length) {
    warnings.push(`DOCX parser noted ${htmlRes.messages.length} formatting conversion detail(s).`);
  }
  return { pages, warnings, unreadablePages, tableCount };
}

async function parsePptx(buffer: Buffer): Promise<{ pages: ExtractedPage[]; warnings: string[]; unreadablePages: number[] }> {
  const warnings: string[] = [];
  const unreadablePages: number[] = [];
  const pages: ExtractedPage[] = [];
  const zip = await JSZip.loadAsync(buffer);
  const slideFiles = Object.keys(zip.files)
    .filter((f) => /^ppt\/slides\/slide\d+\.xml$/i.test(f))
    .sort((a, b) => {
      const na = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      const nb = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      return na - nb;
    });

  for (const slidePath of slideFiles) {
    const slideNum = parseInt(slidePath.match(/slide(\d+)\.xml/i)?.[1] || '1', 10);
    const xml = await zip.files[slidePath].async('string');
    const text = stripXmlTags(xml);
    // Check speaker notes too
    const notesPath = `ppt/notesSlides/notesSlide${slideNum}.xml`;
    let notesText = '';
    if (zip.files[notesPath]) {
      notesText = stripXmlTags(await zip.files[notesPath].async('string'));
    }
    const combined = [text, notesText ? `Speaker notes: ${notesText}` : ''].filter(Boolean).join('\n\n').trim();
    if (!combined || combined.length < 4) {
      unreadablePages.push(slideNum);
    } else {
      pages.push({
        pageNumber: slideNum,
        sectionLabel: `Slide ${slideNum}`,
        text: combined,
        isTable: /<a:tbl[\s>]/i.test(xml),
      });
    }
  }
  if (unreadablePages.length > 0) {
    warnings.push(`Slide(s) with no readable text (possibly image-only): ${unreadablePages.join(', ')}.`);
  }
  return { pages, warnings, unreadablePages };
}

function parseXlsx(buffer: Buffer): { pages: ExtractedPage[]; warnings: string[]; unreadablePages: number[]; tableCount: number } {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const pages: ExtractedPage[] = [];
  const warnings: string[] = [];
  const unreadablePages: number[] = [];
  let tableCount = 0;

  wb.SheetNames.forEach((sheetName, idx) => {
    const sheet = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<Array<string | number | boolean | null>>(sheet, {
      header: 1,
      defval: '',
    });
    const nonEmpty = rows.filter((r) => r.some((cell) => String(cell ?? '').trim() !== ''));
    if (nonEmpty.length === 0) {
      unreadablePages.push(idx + 1);
      return;
    }
    tableCount += 1;
    const limited = nonEmpty.slice(0, 220);
    if (nonEmpty.length > 220) {
      warnings.push(`Sheet "${sheetName}" had ${nonEmpty.length} rows; indexed first 220 rows for retrieval.`);
    }
    const mdLines = limited.map((row) => `| ${row.map((c) => String(c ?? '').trim().slice(0, 120)).join(' | ')} |`);
    pages.push({
      pageNumber: idx + 1,
      sectionLabel: `Sheet: ${sheetName}`,
      text: mdLines.join('\n'),
      isTable: true,
    });
  });

  return { pages, warnings, unreadablePages, tableCount };
}

function parseCsvOrText(buffer: Buffer, type: 'csv' | 'txt' | 'md'): { pages: ExtractedPage[]; warnings: string[]; unreadablePages: number[]; tableCount: number } {
  const raw = buffer.toString('utf8').replace(/\r\n/g, '\n').trim();
  if (!raw) {
    return { pages: [], warnings: ['File is empty.'], unreadablePages: [1], tableCount: 0 };
  }
  const isTable = type === 'csv';
  const approxPages = Math.max(1, Math.ceil(raw.length / 2600));
  const parts = approxPages > 1 ? splitTextEvenly(raw, approxPages) : [raw];
  const pages: ExtractedPage[] = parts.map((t, i) => ({
    pageNumber: i + 1,
    sectionLabel: type === 'csv' ? `Table part ${i + 1}` : `Page ${i + 1}`,
    text: t.trim(),
    isTable,
  }));
  return { pages, warnings: [], unreadablePages: [], tableCount: isTable ? 1 : 0 };
}

async function parseImageWithOcr(buffer: Buffer): Promise<{ pages: ExtractedPage[]; warnings: string[]; unreadablePages: number[] }> {
  const warnings: string[] = [];
  const unreadablePages: number[] = [];
  const Tesseract = await import('tesseract.js');
  const result = await Tesseract.recognize(buffer, 'eng');
  const text = (result?.data?.text || '').trim();
  const confidence = typeof result?.data?.confidence === 'number' ? Math.round(result.data.confidence) : null;

  if (!text || text.length < 6) {
    unreadablePages.push(1);
    warnings.push('OCR found very little readable text. Handwriting, blurry photos, or diagrams may need clearer scans.');
    return { pages: [], warnings, unreadablePages };
  }
  if (confidence !== null && confidence < 65) {
    warnings.push(
      `OCR confidence is low (${confidence}%). Review extracted passages carefully — handwritten notes or skewed scans can introduce errors.`,
    );
  }
  return {
    pages: [
      {
        pageNumber: 1,
        sectionLabel: confidence !== null ? `OCR Page 1 (${confidence}% conf.)` : 'OCR Page 1',
        text,
        isTable: false,
        ocrConfidence: confidence,
      },
    ],
    warnings,
    unreadablePages,
  };
}

export async function processUploadedDocument(params: {
  docId: string;
  type: SupportedDocType;
  buffer: Buffer;
  onStatus?: (status: 'reading' | 'ocr') => void;
}): Promise<ProcessDocumentResult> {
  const { docId, type, buffer, onStatus } = params;
  onStatus?.('reading');

  let pages: ExtractedPage[] = [];
  let warnings: string[] = [];
  let unreadablePages: number[] = [];
  let ocrUsed = false;
  let tableCount = 0;

  if (type === 'pdf') {
    const r = await parsePdf(buffer);
    pages = r.pages;
    warnings = r.warnings;
    unreadablePages = r.unreadablePages;
  } else if (type === 'docx') {
    const r = await parseDocx(buffer);
    pages = r.pages;
    warnings = r.warnings;
    unreadablePages = r.unreadablePages;
    tableCount = r.tableCount;
  } else if (type === 'pptx') {
    const r = await parsePptx(buffer);
    pages = r.pages;
    warnings = r.warnings;
    unreadablePages = r.unreadablePages;
  } else if (type === 'xlsx') {
    const r = parseXlsx(buffer);
    pages = r.pages;
    warnings = r.warnings;
    unreadablePages = r.unreadablePages;
    tableCount = r.tableCount;
  } else if (type === 'csv' || type === 'txt' || type === 'md') {
    const r = parseCsvOrText(buffer, type);
    pages = r.pages;
    warnings = r.warnings;
    unreadablePages = r.unreadablePages;
    tableCount = r.tableCount;
  } else if (type === 'image') {
    onStatus?.('ocr');
    ocrUsed = true;
    const r = await parseImageWithOcr(buffer);
    pages = r.pages;
    warnings = r.warnings;
    unreadablePages = r.unreadablePages;
  }

  const allText = pages.map((p) => p.text).join('\n\n');
  const chunks: DocumentChunk[] = [];
  for (const page of pages) {
    chunks.push(...chunkPageText(page, docId));
  }
  if (tableCount === 0) {
    tableCount = chunks.filter((c) => c.isTable).length;
  }

  const pageCount = Math.max(
    pages.reduce((m, p) => Math.max(m, p.pageNumber), 0),
    unreadablePages.reduce((m, p) => Math.max(m, p), 0),
    1,
  );
  const headings = extractHeadings(allText);
  const summarySource = allText.replace(/\s+/g, ' ').trim();
  const summary =
    summarySource.length > 0
      ? summarySource.slice(0, 280) + (summarySource.length > 280 ? '…' : '')
      : 'No readable text extracted from this document.';

  return {
    pageCount,
    chunks,
    unreadablePages,
    warnings,
    ocrUsed,
    tableCount,
    summary,
    headings,
  };
}

export interface RetrievedDocChunk {
  docId: string;
  docName: string;
  pageNumber: number;
  sectionLabel: string;
  text: string;
  isTable: boolean;
  ocrConfidence: number | null;
  score: number;
}

export function retrieveRelevantChunks(params: {
  query: string;
  chunks: DocumentChunk[];
  documents: EducationDocument[];
  docIdsFilter?: string[];
  topK?: number;
}): RetrievedDocChunk[] {
  const { query, chunks, documents, docIdsFilter, topK = 5 } = params;
  if (!query.trim() || chunks.length === 0) return [];
  const allowed = docIdsFilter && docIdsFilter.length > 0 ? new Set(docIdsFilter) : null;
  const docMap = new Map(documents.map((d) => [d.id, d]));
  const queryVec = computeDeterministicEmbedding(query);
  const queryTerms = query
    .toLowerCase()
    .split(/[^a-z0-9\u0900-\u097f]+/)
    .filter((w) => w.length >= 3);

  const scored: RetrievedDocChunk[] = [];
  for (const chunk of chunks) {
    if (allowed && !allowed.has(chunk.docId)) continue;
    const doc = docMap.get(chunk.docId);
    if (!doc) continue;
    const vecScore = cosineSimilarity(queryVec, chunk.embedding);
    const lower = chunk.text.toLowerCase();
    let lexBonus = 0;
    for (const term of queryTerms) {
      if (lower.includes(term)) lexBonus += 0.08;
    }
    const totalScore = vecScore + Math.min(0.4, lexBonus);
    if (totalScore > 0.08) {
      scored.push({
        docId: chunk.docId,
        docName: doc.name,
        pageNumber: chunk.pageNumber,
        sectionLabel: chunk.sectionLabel,
        text: chunk.text,
        isTable: chunk.isTable,
        ocrConfidence: chunk.ocrConfidence ?? null,
        score: Number(totalScore.toFixed(4)),
      });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

const STOP = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'been', 'were', 'what', 'when',
  'where', 'which', 'their', 'there', 'about', 'into', 'than', 'then', 'they', 'them', 'also',
  'some', 'more', 'most', 'only', 'such', 'does', 'will', 'would', 'could', 'should', 'page',
  'slide', 'chapter', 'section', 'notes', 'study', 'using', 'based', 'between', 'however',
]);

function topTermsForDoc(chunks: DocumentChunk[], limit = 10): string[] {
  const counts = new Map<string, number>();
  for (const c of chunks) {
    const words = c.text.toLowerCase().match(/[a-z]{4,}/g) || [];
    for (const w of words) {
      if (STOP.has(w)) continue;
      counts.set(w, (counts.get(w) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([w]) => w);
}

export function analyzeDocumentCollection(
  documents: EducationDocument[],
  allChunks: DocumentChunk[],
): DocumentCollectionAnalysis {
  const termsByDoc = documents.map((doc) => {
    const docChunks = allChunks.filter((c) => c.docId === doc.id);
    return { doc, terms: topTermsForDoc(docChunks, 12) };
  });

  const termFreq = new Map<string, number>();
  for (const entry of termsByDoc) {
    for (const t of new Set(entry.terms)) {
      termFreq.set(t, (termFreq.get(t) ?? 0) + 1);
    }
  }

  const commonTopics = Array.from(termFreq.entries())
    .filter(([, count]) => count >= Math.min(2, Math.max(1, documents.length)))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([term]) => term);

  const uniqueTopicsByDoc = termsByDoc.map(({ doc, terms }) => ({
    docId: doc.id,
    docName: doc.name,
    topics: terms.filter((t) => (termFreq.get(t) ?? 0) === 1).slice(0, 6),
  }));

  const gaps: string[] = [];
  for (const doc of documents) {
    if (doc.unreadablePages.length > 0) {
      gaps.push(`"${doc.name}" has ${doc.unreadablePages.length} unreadable/image-only page(s).`);
    }
    if (doc.chunkCount === 0) {
      gaps.push(`"${doc.name}" yielded no indexed text chunks.`);
    }
  }
  if (documents.length >= 2 && commonTopics.length === 0) {
    gaps.push('Documents share very little overlapping terminology — check whether they belong to different units or subjects.');
  }

  const overlaps =
    commonTopics.length > 0
      ? commonTopics.map((t) => `"${t}" appears across ${termFreq.get(t)} of ${documents.length} document(s).`)
      : [];

  return {
    analyzedAt: new Date().toISOString(),
    commonTopics,
    uniqueTopicsByDoc,
    gaps,
    overlaps,
    coverageNote: `Analyzed ${documents.length} document(s) and ${allChunks.filter((c) => documents.some((d) => d.id === c.docId)).length} indexed chunk(s).`,
  };
}
