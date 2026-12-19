import jsQR from 'jsqr';
import type {
  BoundingBox,
  ColorShapeResult,
  ColorSwatch,
  DecodedCode,
  OcrResult,
  ShapeObservation,
} from '../../types/vision.ts';

const NAMED_COLORS: Array<{ name: string; r: number; g: number; b: number }> = [
  { name: 'Black', r: 18, g: 18, b: 22 },
  { name: 'Charcoal', r: 58, g: 60, b: 68 },
  { name: 'Grey', r: 128, g: 128, b: 132 },
  { name: 'Silver', r: 192, g: 196, b: 200 },
  { name: 'White', r: 242, g: 242, b: 244 },
  { name: 'Red', r: 214, g: 52, b: 56 },
  { name: 'Crimson', r: 152, g: 28, b: 42 },
  { name: 'Orange', r: 230, g: 126, b: 34 },
  { name: 'Yellow', r: 241, g: 196, b: 15 },
  { name: 'Beige', r: 212, g: 188, b: 152 },
  { name: 'Brown', r: 112, g: 72, b: 44 },
  { name: 'Green', r: 46, g: 174, b: 88 },
  { name: 'Forest Green', r: 28, g: 102, b: 54 },
  { name: 'Teal', r: 24, g: 156, b: 162 },
  { name: 'Blue', r: 48, g: 112, b: 226 },
  { name: 'Navy', r: 26, g: 48, b: 112 },
  { name: 'Purple', r: 124, g: 58, b: 237 },
  { name: 'Pink', r: 224, g: 98, b: 164 },
];

const SHORTENER_HOSTS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'ow.ly',
  'is.gd',
  'cutt.ly',
  'rb.gy',
  'shorturl.at',
]);

function toHex(r: number, g: number, b: number): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

function nearestColorName(r: number, g: number, b: number): string {
  let best = 'Neutral';
  let bestDist = Infinity;
  for (const c of NAMED_COLORS) {
    const d = (r - c.r) ** 2 + (g - c.g) ** 2 + (b - c.b) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = c.name;
    }
  }
  return best;
}

/**
 * Computes dominant colours, brightness/contrast levels, texture roughness hint,
 * and basic geometric shape observations from an RGBA ImageData frame.
 */
export function analyzeColorAndShape(imageData: ImageData): ColorShapeResult {
  const { data, width, height } = imageData;
  const stride = Math.max(1, Math.floor((width * height) / 4800));
  const buckets = new Map<string, { rSum: number; gSum: number; bSum: number; count: number }>();

  let lumSum = 0;
  let lumSqSum = 0;
  let samples = 0;

  for (let i = 0; i < width * height; i += stride) {
    const idx = i * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];

    const qr = Math.floor(r / 32) * 32 + 16;
    const qg = Math.floor(g / 32) * 32 + 16;
    const qb = Math.floor(b / 32) * 32 + 16;
    const key = `${qr},${qg},${qb}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.rSum += r;
      existing.gSum += g;
      existing.bSum += b;
      existing.count++;
    } else {
      buckets.set(key, { rSum: r, gSum: g, bSum: b, count: 1 });
    }

    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    lumSum += lum;
    lumSqSum += lum * lum;
    samples++;
  }

  const totalCount = Math.max(1, samples);
  const topBuckets = [...buckets.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const dominantColors: ColorSwatch[] = topBuckets.map((bk) => {
    const r = Math.round(bk.rSum / bk.count);
    const g = Math.round(bk.gSum / bk.count);
    const b = Math.round(bk.bSum / bk.count);
    return {
      name: nearestColorName(r, g, b),
      hex: toHex(r, g, b),
      rgb: { r, g, b },
      percentage: Math.round((bk.count / totalCount) * 100),
    };
  });

  const meanLum = lumSum / totalCount;
  const variance = Math.max(0, lumSqSum / totalCount - meanLum * meanLum);
  const stdDev = Math.sqrt(variance);

  const brightnessLevel: ColorShapeResult['brightnessLevel'] =
    meanLum < 52 ? 'dark' : meanLum < 105 ? 'dim' : meanLum < 190 ? 'balanced' : 'bright';
  const contrastLevel: ColorShapeResult['contrastLevel'] =
    stdDev < 34 ? 'low' : stdDev < 62 ? 'medium' : 'high';

  // Edge density for texture & simple geometric blob detection on a small grayscale grid
  const gw = Math.min(48, width);
  const gh = Math.min(36, height);
  const gray = new Float32Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    const sy = Math.floor((y / gh) * height);
    for (let x = 0; x < gw; x++) {
      const sx = Math.floor((x / gw) * width);
      const idx = (sy * width + sx) * 4;
      gray[y * gw + x] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    }
  }

  let edgeCount = 0;
  const edgeMask = new Uint8Array(gw * gh);
  for (let y = 1; y < gh - 1; y++) {
    for (let x = 1; x < gw - 1; x++) {
      const gx = Math.abs(gray[y * gw + x + 1] - gray[y * gw + x - 1]);
      const gy = Math.abs(gray[(y + 1) * gw + x] - gray[(y - 1) * gw + x]);
      if (gx + gy > 46) {
        edgeMask[y * gw + x] = 1;
        edgeCount++;
      }
    }
  }

  const edgeDensity = edgeCount / Math.max(1, (gw - 2) * (gh - 2));
  const textureHint: ColorShapeResult['textureHint'] =
    edgeDensity < 0.08 ? 'smooth' : edgeDensity < 0.2 ? 'textured' : 'cluttered';

  // Lightweight connected-component shape heuristics on high-contrast edge cells
  const shapes: ShapeObservation[] = [];
  const visited = new Uint8Array(gw * gh);
  const minCells = 12;
  const maxShapes = 5;

  for (let y = 1; y < gh - 1 && shapes.length < maxShapes; y++) {
    for (let x = 1; x < gw - 1 && shapes.length < maxShapes; x++) {
      const start = y * gw + x;
      if (!edgeMask[start] || visited[start]) continue;

      const queue: number[] = [start];
      visited[start] = 1;
      let count = 0;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;

      while (queue.length > 0) {
        const cur = queue.pop()!;
        const cx = cur % gw;
        const cy = Math.floor(cur / gw);
        count++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 1 || nx >= gw - 1 || ny < 1 || ny >= gh - 1) continue;
            const nIdx = ny * gw + nx;
            if (edgeMask[nIdx] && !visited[nIdx]) {
              visited[nIdx] = 1;
              queue.push(nIdx);
            }
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const boxArea = bw * bh;
      const areaRatio = boxArea / (gw * gh);
      if (count < minCells || areaRatio < 0.025 || areaRatio > 0.85) continue;

      const aspect = bw / Math.max(1, bh);
      const fillRatio = count / Math.max(1, boxArea);
      let shape: ShapeObservation['shape'];
      if (aspect > 4.2 || aspect < 0.24) {
        shape = 'line';
      } else if (fillRatio < 0.28 && aspect >= 0.72 && aspect <= 1.38) {
        shape = 'circle';
      } else if (aspect >= 0.82 && aspect <= 1.22) {
        shape = 'square';
      } else if (fillRatio < 0.36 && bw >= 6 && bh >= 6) {
        shape = 'triangle';
      } else {
        shape = 'rectangle';
      }

      shapes.push({
        shape,
        confidence: shape === 'line' ? 0.65 : 0.48,
        bbox: {
          x: minX / gw,
          y: minY / gh,
          width: bw / gw,
          height: bh / gh,
        },
        areaRatio: Number(areaRatio.toFixed(3)),
      });
    }
  }

  return {
    dominantColors,
    brightnessLevel,
    contrastLevel,
    textureHint,
    shapes,
    analyzedAtIso: new Date().toISOString(),
  };
}

/**
 * Validates decoded QR/barcode URLs strictly without auto-opening them.
 */
export function evaluateScannedCodeSafety(rawValue: string): {
  isUrl: boolean;
  safeUrl: string | null;
  securityWarnings: string[];
} {
  const trimmed = rawValue.trim();
  const warnings: string[] = [];

  if (/^(javascript|data|vbscript|file|blob):/i.test(trimmed)) {
    warnings.push('Blocked unsafe executable or local URI scheme.');
    return { isUrl: true, safeUrl: null, securityWarnings: warnings };
  }

  let parsed: URL | null = null;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      parsed = new URL(trimmed);
    } catch {
      warnings.push('Malformed URL syntax.');
      return { isUrl: true, safeUrl: null, securityWarnings: warnings };
    }
  } else {
    return { isUrl: false, safeUrl: null, securityWarnings: warnings };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    warnings.push(`Disallowed protocol: ${parsed.protocol}`);
    return { isUrl: true, safeUrl: null, securityWarnings: warnings };
  }

  if (parsed.protocol === 'http:') {
    warnings.push('Unencrypted HTTP link (not HTTPS).');
  }
  if (parsed.username || parsed.password || trimmed.includes('@')) {
    warnings.push('URL contains embedded userinfo (@) which may mask the true destination.');
  }
  const host = parsed.hostname.toLowerCase();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) {
    warnings.push('Link points directly to an IP address instead of a domain name.');
  }
  if (host.includes('xn--')) {
    warnings.push('Domain uses punycode (possible lookalike characters).');
  }
  if (SHORTENER_HOSTS.has(host)) {
    warnings.push('Shortened URL hides the final destination.');
  }

  return {
    isUrl: true,
    safeUrl: parsed.toString(),
    securityWarnings: warnings,
  };
}

interface NativeBarcodeResult {
  format?: string;
  rawValue?: string;
  boundingBox?: { x: number; y: number; width: number; height: number };
}

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<NativeBarcodeResult[]>;
}

/**
 * Decodes QR codes reliably across all browsers via jsQR, and also uses the native
 * BarcodeDetector API when available for EAN-13, Code 128, UPC, DataMatrix, etc.
 */
export async function scanCodesFromImageData(
  imageData: ImageData,
  video?: HTMLVideoElement | null,
): Promise<DecodedCode[]> {
  const results: DecodedCode[] = [];
  const seenValues = new Set<string>();
  const nowIso = new Date().toISOString();

  // 1) jsQR (works in every browser)
  try {
    const qr = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'dontInvert',
    });
    if (qr && qr.data) {
      seenValues.add(qr.data);
      const pts = [
        qr.location.topLeftCorner,
        qr.location.topRightCorner,
        qr.location.bottomRightCorner,
        qr.location.bottomLeftCorner,
      ];
      const minX = Math.max(0, Math.min(...pts.map((p) => p.x)) / imageData.width);
      const minY = Math.max(0, Math.min(...pts.map((p) => p.y)) / imageData.height);
      const maxX = Math.min(1, Math.max(...pts.map((p) => p.x)) / imageData.width);
      const maxY = Math.min(1, Math.max(...pts.map((p) => p.y)) / imageData.height);
      const safety = evaluateScannedCodeSafety(qr.data);

      results.push({
        id: `code-qr-${qr.data.slice(0, 12)}-${Date.now()}`,
        format: 'QR_CODE',
        rawValue: qr.data,
        bbox: { x: minX, y: minY, width: Math.max(0.02, maxX - minX), height: Math.max(0.02, maxY - minY) },
        isUrl: safety.isUrl,
        safeUrl: safety.safeUrl,
        securityWarnings: safety.securityWarnings,
        detectedAtIso: nowIso,
      });
    }
  } catch {
    // ignore single-frame decode error
  }

  // 2) Native BarcodeDetector (Chromium/Edge/Windows WebView) for barcodes
  const DetectorCtor = (globalThis as unknown as { BarcodeDetector?: new (opts?: { formats?: string[] }) => NativeBarcodeDetector }).BarcodeDetector;
  if (DetectorCtor && video && video.readyState >= 2) {
    try {
      const detector = new DetectorCtor({
        formats: ['qr_code', 'ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'data_matrix'],
      });
      const detected = await detector.detect(video);
      for (const item of detected) {
        const val = item.rawValue?.trim();
        if (!val || seenValues.has(val)) continue;
        seenValues.add(val);
        const safety = evaluateScannedCodeSafety(val);
        let bbox: BoundingBox | null = null;
        if (item.boundingBox && video.videoWidth > 0 && video.videoHeight > 0) {
          bbox = {
            x: Math.max(0, item.boundingBox.x / video.videoWidth),
            y: Math.max(0, item.boundingBox.y / video.videoHeight),
            width: Math.min(1, item.boundingBox.width / video.videoWidth),
            height: Math.min(1, item.boundingBox.height / video.videoHeight),
          };
        }
        results.push({
          id: `code-${item.format ?? 'bar'}-${val.slice(0, 12)}-${Date.now()}`,
          format: (item.format ?? 'BARCODE').toUpperCase(),
          rawValue: val,
          bbox,
          isUrl: safety.isUrl,
          safeUrl: safety.safeUrl,
          securityWarnings: safety.securityWarnings,
          detectedAtIso: nowIso,
        });
      }
    } catch {
      // Browser may not support specific formats
    }
  }

  return results;
}

/**
 * Lazy on-device OCR service backed by Tesseract.js.
 * Does not persist recognized text automatically.
 */
class OcrServiceImpl {
  private worker: { recognize: (img: string | HTMLCanvasElement) => Promise<{ data: { text: string; confidence: number } }>; terminate: () => Promise<unknown> } | null = null;
  private currentLang: string | null = null;
  private busy = false;

  isBusy(): boolean {
    return this.busy;
  }

  async recognizeImage(source: HTMLCanvasElement | string, language = 'eng'): Promise<OcrResult> {
    if (this.busy) {
      throw new Error('OCR is already running on a previous frame.');
    }
    this.busy = true;
    const startMs = performance.now();
    try {
      const lang = ['eng', 'hin', 'eng+hin'].includes(language) ? language : 'eng';
      if (!this.worker || this.currentLang !== lang) {
        await this.terminate();
        const tesseract = await import('tesseract.js');
        const worker = await tesseract.createWorker(lang);
        this.worker = worker as unknown as typeof this.worker;
        this.currentLang = lang;
      }

      const { data } = await this.worker!.recognize(source);
      const rawText = (data.text ?? '').replace(/\r/g, '').trim();
      const lines = rawText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);

      const paragraphs = rawText
        .split(/\n{2,}/)
        .map((p) => p.replace(/\n+/g, ' ').trim())
        .filter(Boolean);

      const headings = lines.filter(
        (l) => l.length >= 3 && l.length <= 56 && !/[.!?]$/.test(l) && (l === l.toUpperCase() || /^[A-Z][A-Za-z0-9\s:&-]+$/.test(l)),
      ).slice(0, 6);

      // Lightweight table heuristic: lines with 2+ multi-space / tab / pipe delimiters
      const possibleTables: string[][] = [];
      for (const line of lines) {
        if (line.includes('|')) {
          const cols = line.split('|').map((c) => c.trim()).filter(Boolean);
          if (cols.length >= 2) possibleTables.push(cols);
        } else if (/\t|\s{3,}/.test(line)) {
          const cols = line.split(/\t|\s{3,}/).map((c) => c.trim()).filter(Boolean);
          if (cols.length >= 2) possibleTables.push(cols);
        }
      }

      const wordCount = rawText ? rawText.split(/\s+/).filter(Boolean).length : 0;

      return {
        text: rawText,
        confidence: Math.round(Math.max(0, Math.min(100, data.confidence ?? 0))),
        language: lang,
        paragraphs,
        headings,
        possibleTables: possibleTables.slice(0, 12),
        wordCount,
        elapsedMs: Math.round(performance.now() - startMs),
        analyzedAtIso: new Date().toISOString(),
      };
    } finally {
      this.busy = false;
    }
  }

  async terminate(): Promise<void> {
    if (this.worker) {
      try {
        await this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
      this.currentLang = null;
    }
  }
}

export const ocrService = new OcrServiceImpl();
