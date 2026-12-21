/**
 * Shared offscreen canvas frame sampler so multiple vision modules reuse a single
 * decoded video frame per cycle with zero redundant GPU->CPU readbacks.
 */
export class FrameCaptureService {
  private workCanvas: HTMLCanvasElement | null = null;
  private workCtx: CanvasRenderingContext2D | null = null;
  private snapCanvas: HTMLCanvasElement | null = null;
  private snapCtx: CanvasRenderingContext2D | null = null;
  private mpCanvas: HTMLCanvasElement | null = null;
  private mpCtx: CanvasRenderingContext2D | null = null;
  private lastSampleGrid: Float32Array | null = null;

  private ensureCanvas(
    existing: HTMLCanvasElement | null,
    existingCtx: CanvasRenderingContext2D | null,
    width: number,
    height: number,
  ): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    const canvas = existing ?? document.createElement('canvas');
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx =
      existingCtx ??
      canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Could not acquire 2D canvas context for frame sampling.');
    }
    return { canvas, ctx };
  }

  captureImageData(
    video: HTMLVideoElement,
    maxWidth = 320,
    mirror = false,
  ): ImageData | null {
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      return null;
    }
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const width = Math.max(16, Math.round(video.videoWidth * scale));
    const height = Math.max(12, Math.round(video.videoHeight * scale));
    const { canvas, ctx } = this.ensureCanvas(this.workCanvas, this.workCtx, width, height);
    this.workCanvas = canvas;
    this.workCtx = ctx;

    ctx.save();
    if (mirror) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, width, height);
    ctx.restore();

    return ctx.getImageData(0, 0, width, height);
  }

  /**
   * Draws the current decoded video frame onto an offscreen canvas with guaranteed
   * non-zero dimensions so MediaPipe calculators never receive a 0x0 ROI texture.
   */
  captureFrameCanvas(
    video: HTMLVideoElement,
    maxWidth = 640,
  ): { canvas: HTMLCanvasElement; width: number; height: number } | null {
    if (
      !video ||
      !video.isConnected ||
      video.readyState < 2 ||
      video.paused ||
      video.ended ||
      !Number.isFinite(video.videoWidth) ||
      !Number.isFinite(video.videoHeight) ||
      video.videoWidth < 2 ||
      video.videoHeight < 2
    ) {
      return null;
    }
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const width = Math.max(2, Math.round(video.videoWidth * scale));
    const height = Math.max(2, Math.round(video.videoHeight * scale));
    const { canvas, ctx } = this.ensureCanvas(this.mpCanvas, this.mpCtx, width, height);
    this.mpCanvas = canvas;
    this.mpCtx = ctx;

    ctx.drawImage(video, 0, 0, width, height);
    return { canvas, width, height };
  }

  /**
   * Computes a lightweight normalized luminance grid delta (0..1) against the previous frame.
   */
  computeSceneChangeScore(imageData: ImageData): number {
    const cols = 16;
    const rows = 12;
    const grid = new Float32Array(cols * rows);
    const data = imageData.data;
    const cellW = Math.max(1, Math.floor(imageData.width / cols));
    const cellH = Math.max(1, Math.floor(imageData.height / rows));

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        let sum = 0;
        let count = 0;
        const startX = c * cellW;
        const startY = r * cellH;
        const stepX = Math.max(1, Math.floor(cellW / 3));
        const stepY = Math.max(1, Math.floor(cellH / 3));
        for (let y = startY; y < Math.min(imageData.height, startY + cellH); y += stepY) {
          for (let x = startX; x < Math.min(imageData.width, startX + cellW); x += stepX) {
            const idx = (y * imageData.width + x) * 4;
            sum += 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
            count++;
          }
        }
        grid[r * cols + c] = count > 0 ? sum / (count * 255) : 0;
      }
    }

    if (!this.lastSampleGrid) {
      this.lastSampleGrid = grid;
      return 0;
    }

    let diffSum = 0;
    for (let i = 0; i < grid.length; i++) {
      diffSum += Math.abs(grid[i] - this.lastSampleGrid[i]);
    }
    this.lastSampleGrid = grid;
    return Math.min(1, diffSum / (grid.length * 0.22));
  }

  resetChangeBaseline(): void {
    this.lastSampleGrid = null;
  }

  /**
   * Exports a capped JPEG snapshot data URL strictly for explicit user-requested OCR or Cloud VQA.
   */
  exportSnapshotDataUrl(
    video: HTMLVideoElement,
    options?: { maxWidth?: number; quality?: number; mirror?: boolean; maxBytes?: number },
  ): { dataUrl: string; width: number; height: number; approxBytes: number } | null {
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      return null;
    }
    const maxWidth = options?.maxWidth ?? 1024;
    const mirror = options?.mirror ?? false;
    const maxBytes = options?.maxBytes ?? 2_800_000;
    let quality = options?.quality ?? 0.82;

    const scale = Math.min(1, maxWidth / video.videoWidth);
    const width = Math.max(32, Math.round(video.videoWidth * scale));
    const height = Math.max(24, Math.round(video.videoHeight * scale));
    const { canvas, ctx } = this.ensureCanvas(this.snapCanvas, this.snapCtx, width, height);
    this.snapCanvas = canvas;
    this.snapCtx = ctx;

    ctx.save();
    if (mirror) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, width, height);
    ctx.restore();

    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    let approxBytes = Math.round((dataUrl.length * 3) / 4);

    // Step down JPEG quality gracefully if snapshot exceeds byte cap
    while (approxBytes > maxBytes && quality > 0.4) {
      quality = Math.max(0.35, quality - 0.14);
      dataUrl = canvas.toDataURL('image/jpeg', quality);
      approxBytes = Math.round((dataUrl.length * 3) / 4);
    }

    return { dataUrl, width, height, approxBytes };
  }

  dispose(): void {
    this.workCanvas = null;
    this.workCtx = null;
    this.snapCanvas = null;
    this.snapCtx = null;
    this.mpCanvas = null;
    this.mpCtx = null;
    this.lastSampleGrid = null;
  }
}
