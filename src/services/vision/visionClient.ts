import type { VisionAnalysisResponse } from '../../types/vision.ts';
import { optionalAuthHeaders } from '../../lib/firebase';

export interface VisionAnalyzeRequest {
  prompt: string;
  imageDataUrl: string;
  localContext?: string;
}

export async function analyzeVisionFrame(
  payload: VisionAnalyzeRequest,
): Promise<VisionAnalysisResponse> {
  const authHeaders = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
  const res = await fetch('/api/vision/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as Partial<VisionAnalysisResponse> & {
    error?: string;
    code?: string;
  };

  if (!res.ok || !data.ok) {
    const err = new Error(data.error || `Vision analysis failed (HTTP ${res.status}).`) as Error & {
      code?: string;
      status?: number;
    };
    err.code = data.code;
    err.status = res.status;
    throw err;
  }

  return data as VisionAnalysisResponse;
}
