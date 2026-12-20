import fs from 'node:fs';
import path from 'node:path';

const modelDir = path.resolve('.data/stt-models/Xenova/whisper-tiny');
type Transcriber = (audio: Float32Array, options?: Record<string, unknown>) => Promise<{ text: string }>;
let loading: Promise<Transcriber> | null = null;

export function localSpeechInstalled(): boolean {
  return ['config.json', 'tokenizer.json', 'preprocessor_config.json',
    'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx']
    .every((name) => fs.existsSync(path.join(modelDir, name)));
}

export function warmLocalSpeech(): Promise<Transcriber> {
  if (!localSpeechInstalled()) return Promise.reject(new Error('Local speech model is missing.'));
  if (!loading) {
    loading = import('@huggingface/transformers').then(async ({ pipeline }) => {
      const create = pipeline as unknown as (task: string, model: string, options: object) => Promise<Transcriber>;
      return create('automatic-speech-recognition', modelDir.replace(/\\/g, '/'), {
        dtype: 'q8', device: 'cpu', local_files_only: true,
      });
    }).catch((error) => { loading = null; throw error; });
  }
  return loading;
}

export async function transcribeLocalSpeech(pcm: Buffer, language?: string): Promise<string> {
  const audio = new Float32Array(Math.floor(pcm.length / 2));
  for (let i = 0; i < audio.length; i++) audio[i] = pcm.readInt16LE(i * 2) / 32768;
  const transcribe = await warmLocalSpeech();
  const options: Record<string, unknown> = { max_new_tokens: 96, task: 'transcribe' };
  if (language?.startsWith('hi')) options.language = 'hindi';
  else if (language?.startsWith('en')) options.language = 'english';
  const result = await transcribe(audio, options);
  return result.text.trim();
}
