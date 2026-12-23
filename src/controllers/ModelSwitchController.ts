/**
 * Dedicated ModelSwitchController State Machine.
 *
 * Manages multi-turn natural-language & voice-driven switching between
 * Online (OpenRouter live catalogue) and Offline (local Ollama / llama.cpp).
 *
 * Pure TypeScript with dependency injection so it can be thoroughly tested
 * with node:test without browser APIs or network calls.
 */

export type ModelSwitchState =
  | 'idle'
  | 'awaiting_mode'
  | 'awaiting_model'
  | 'searching_catalogue'
  | 'awaiting_disambiguation'
  | 'awaiting_confirmation'
  | 'switching'
  | 'verifying'
  | 'completed'
  | 'failed';

export type SwitchConfirmPolicy = 'always' | 'ambiguous_only' | 'never_exact';

export interface SwitchCandidate {
  id: string;
  name: string;
  provider: string;
  mode: 'online' | 'offline';
  isFree?: boolean;
  contextLength?: number | null;
}

export interface SwitchMatchResponse {
  kind: 'exact' | 'single' | 'ambiguous' | 'not_found';
  candidates: SwitchCandidate[];
  message: string;
}

export interface SwitchApplyResult {
  ok: boolean;
  verified: boolean;
  mode: 'online' | 'offline';
  modelId: string;
  modelName?: string;
  error?: string;
}

export interface ModelSwitchDependencies {
  searchModels: (query: string, mode: 'online' | 'offline') => Promise<SwitchMatchResponse>;
  applyAndVerifySwitch: (target: { mode: 'online' | 'offline'; modelId: string }) => Promise<SwitchApplyResult>;
  getConfirmPolicy: () => SwitchConfirmPolicy;
  getDefaultOfflineModel: () => string;
  isStreaming: () => boolean;
  onStateChange?: (state: ModelSwitchState, targetMode: 'online' | 'offline' | null) => void;
  now?: () => number;
}

export interface ModelSwitchTurnOutcome {
  handled: boolean;
  state: ModelSwitchState;
  reply?: string;
  switched?: { mode: 'online' | 'offline'; modelId: string; modelName?: string };
}

const SESSION_TIMEOUT_MS = 90_000;
const DEDUPE_WINDOW_MS = 1_500;

export class ModelSwitchController {
  private state: ModelSwitchState = 'idle';
  private pendingMode: 'online' | 'offline' | null = null;
  private candidates: SwitchCandidate[] = [];
  private selectedCandidate: SwitchCandidate | null = null;
  private lastActivityMs = 0;
  private lastUtterance = '';
  private lastUtteranceMs = 0;

  private readonly deps: ModelSwitchDependencies;

  constructor(deps: ModelSwitchDependencies) {
    this.deps = deps;
  }

  getState(): ModelSwitchState {
    this.expireIfStale();
    return this.state;
  }

  getPendingCandidates(): SwitchCandidate[] {
    return [...this.candidates];
  }

  reset(): void {
    this.state = 'idle';
    this.pendingMode = null;
    this.candidates = [];
    this.selectedCandidate = null;
    this.lastActivityMs = 0;
    this.deps.onStateChange?.('idle', null);
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private setState(next: ModelSwitchState): void {
    this.state = next;
    this.lastActivityMs = this.now();
    this.deps.onStateChange?.(next, this.pendingMode);
  }

  private expireIfStale(): void {
    if (
      this.state !== 'idle' &&
      this.state !== 'completed' &&
      this.state !== 'failed' &&
      this.now() - this.lastActivityMs > SESSION_TIMEOUT_MS
    ) {
      this.reset();
    }
  }

  async handleInput(rawInput: string, opts?: { viaVoice?: boolean }): Promise<ModelSwitchTurnOutcome> {
    this.expireIfStale();
    const text = rawInput.trim();
    if (!text) return { handled: false, state: this.state };

    const lower = text.toLowerCase().replace(/^jarvis[,:\s]+/, '').replace(/[.!?]+$/, '').trim();
    const ts = this.now();

    // Prevent duplicate switches from repeated speech recognition finals
    if (opts?.viaVoice && lower === this.lastUtterance && ts - this.lastUtteranceMs < DEDUPE_WINDOW_MS) {
      return { handled: true, state: this.state, reply: undefined };
    }
    this.lastUtterance = lower;
    this.lastUtteranceMs = ts;

    // 1. Cancel active switch flow from any pending state
    if (
      (this.state === 'awaiting_mode' ||
        this.state === 'awaiting_model' ||
        this.state === 'awaiting_disambiguation' ||
        this.state === 'awaiting_confirmation') &&
      /^(cancel|never mind|nevermind|stop|abort|forget it|exit)$/.test(lower)
    ) {
      this.reset();
      return { handled: true, state: 'idle', reply: 'Model switch cancelled. Keeping your current model.' };
    }

    // 2. Continue active multi-turn dialogue
    if (this.state === 'awaiting_mode') {
      if (/\b(offline|local|qwen)\b/.test(lower)) {
        this.pendingMode = 'offline';
        this.setState('awaiting_model');
        if (/\bqwen\b/.test(lower)) {
          return this.resolveAndMaybeSwitch(lower.replace(/\b(switch to|use|go back to)\s*/g, '').trim() || 'qwen', 'offline');
        }
        return {
          handled: true,
          state: 'awaiting_model',
          reply: `Offline mode selected. Which local model would you like to use? Say "default" for ${this.deps.getDefaultOfflineModel()}.`,
        };
      }
      if (/\b(online|cloud|openrouter)\b/.test(lower)) {
        this.pendingMode = 'online';
        this.setState('awaiting_model');
        return {
          handled: true,
          state: 'awaiting_model',
          reply: 'Which model would you like me to use?',
        };
      }
      return {
        handled: true,
        state: 'awaiting_mode',
        reply: 'Please say Online or Offline — or say Cancel to keep your current model.',
      };
    }

    if (this.state === 'awaiting_model') {
      const mode = this.pendingMode ?? 'online';
      const query = mode === 'offline' && /^(default|recommended|yes|any)$/.test(lower)
        ? this.deps.getDefaultOfflineModel()
        : text.trim();
      return this.resolveAndMaybeSwitch(query, mode);
    }

    if (this.state === 'awaiting_disambiguation') {
      const numMatch = /\b([1-6])\b/.exec(lower);
      if (numMatch) {
        const idx = Number(numMatch[1]) - 1;
        if (this.candidates[idx]) {
          this.selectedCandidate = this.candidates[idx];
          return this.executeSwitch(this.selectedCandidate);
        }
      }
      const pickedByText = this.candidates.find(
        (c) =>
          c.id.toLowerCase() === lower ||
          c.name.toLowerCase() === lower ||
          c.id.toLowerCase().includes(lower) ||
          c.name.toLowerCase().includes(lower),
      );
      if (pickedByText) {
        this.selectedCandidate = pickedByText;
        return this.executeSwitch(pickedByText);
      }
      return {
        handled: true,
        state: 'awaiting_disambiguation',
        reply: `Please pick a number (1–${this.candidates.length}) or say the model name, or say Cancel.`,
      };
    }

    if (this.state === 'awaiting_confirmation' && this.selectedCandidate) {
      if (/^(yes|yeah|yep|confirm|sure|go ahead|do it|ok|okay|switch)$/.test(lower)) {
        return this.executeSwitch(this.selectedCandidate);
      }
      if (/^(no|nope|don't|dont|cancel|stop|keep current)$/.test(lower)) {
        this.reset();
        return { handled: true, state: 'idle', reply: 'Cancelled. Keeping your active model.' };
      }
      return {
        handled: true,
        state: 'awaiting_confirmation',
        reply: `Confirm switching to ${this.selectedCandidate.name} (${this.selectedCandidate.id})? Say Yes or No.`,
      };
    }

    // 3. Fresh entry triggers (when idle/completed/failed)
    // Generic open-ended trigger -> ask Online vs Offline
    if (/^(switch model|change model|change your ai|switch ai|use another model|change ai)$/.test(lower)) {
      if (this.deps.isStreaming()) {
        return {
          handled: true,
          state: this.state,
          reply: 'Hold on — I am finishing the current response. Ask me again in a second to switch models.',
        };
      }
      this.pendingMode = null;
      this.candidates = [];
      this.selectedCandidate = null;
      this.setState('awaiting_mode');
      return {
        handled: true,
        state: 'awaiting_mode',
        reply: 'Certainly. Would you like to use Online or Offline intelligence?',
      };
    }

    // Direct mode switches
    if (/^(switch to offline|go offline|use offline|offline mode|use local model|switch to local)$/.test(lower)) {
      if (this.deps.isStreaming()) {
        return {
          handled: true,
          state: this.state,
          reply: 'Please wait for the active reply to finish before switching to Offline mode.',
        };
      }
      this.pendingMode = 'offline';
      const defaultLocal = this.deps.getDefaultOfflineModel();
      return this.executeSwitch({
        id: defaultLocal,
        name: defaultLocal,
        provider: 'ollama-local',
        mode: 'offline',
      });
    }

    if (/^(switch to online|go online|use online|online mode|use cloud)$/.test(lower)) {
      if (this.deps.isStreaming()) {
        return {
          handled: true,
          state: this.state,
          reply: 'Please wait for the active reply to finish before switching to Online mode.',
        };
      }
      this.pendingMode = 'online';
      this.setState('awaiting_model');
      return {
        handled: true,
        state: 'awaiting_model',
        reply: 'Switching to Online intelligence. Which model would you like me to use?',
      };
    }

    // Direct named model switches: "switch to GPT", "use Claude Sonnet", "go back to Qwen", "switch to openai/gpt-4o"
    const directMatch = /^(?:switch to|change to|use|go back to|set model to)\s+(.+)$/.exec(lower);
    if (directMatch) {
      const target = directMatch[1].trim();
      // Ignore unrelated commands handled elsewhere (e.g. brains, apps, themes, colors, workspaces)
      if (
        /\b(brain|agent|theme|color|colour|palette|home|chat|settings|memory|education|integrations|connect|alerts|spotify|chrome|vscode|notepad|discord|whatsapp|instagram|gmail|youtube|github|notion)\b/.test(
          target,
        )
      ) {
        return { handled: false, state: this.state };
      }

      if (this.deps.isStreaming()) {
        return {
          handled: true,
          state: this.state,
          reply: 'Wait until the current response finishes before switching models.',
        };
      }

      const inferredMode: 'online' | 'offline' =
        /\b(offline|local|qwen3\.5|qwen)\b/.test(target) && !target.includes('/')
          ? 'offline'
          : 'online';

      this.pendingMode = inferredMode;
      return this.resolveAndMaybeSwitch(target, inferredMode);
    }

    return { handled: false, state: this.state };
  }

  private async resolveAndMaybeSwitch(
    query: string,
    mode: 'online' | 'offline',
  ): Promise<ModelSwitchTurnOutcome> {
    this.setState('searching_catalogue');
    let match: SwitchMatchResponse;
    try {
      match = await this.deps.searchModels(query, mode);
    } catch (err) {
      this.setState('failed');
      return {
        handled: true,
        state: 'failed',
        reply: err instanceof Error ? err.message : `Unable to search ${mode} model catalogue right now.`,
      };
    }

    if (match.kind === 'not_found' || match.candidates.length === 0) {
      this.reset();
      return {
        handled: true,
        state: 'failed',
        reply: match.message || `No matching ${mode} model found for "${query}".`,
      };
    }

    if (match.kind === 'ambiguous' && match.candidates.length > 1) {
      this.candidates = match.candidates.slice(0, 6);
      this.setState('awaiting_disambiguation');
      const list = this.candidates
        .map((c, idx) => `${idx + 1}. ${c.name} (${c.id})`)
        .join('\n');
      return {
        handled: true,
        state: 'awaiting_disambiguation',
        reply: `I found multiple matching ${mode} models for "${query}":\n${list}\nReply with a number (1–${this.candidates.length}) or say Cancel.`,
      };
    }

    const picked = match.candidates[0];
    this.selectedCandidate = picked;
    const policy = this.deps.getConfirmPolicy();
    const needsConfirm =
      policy === 'always' ||
      (policy === 'ambiguous_only' && match.kind !== 'exact');

    if (needsConfirm) {
      this.setState('awaiting_confirmation');
      return {
        handled: true,
        state: 'awaiting_confirmation',
        reply: `I found ${picked.name} (${picked.id}) in ${mode === 'online' ? 'OpenRouter' : 'your local runtime'}. Confirm switch? Say Yes or No.`,
      };
    }

    return this.executeSwitch(picked);
  }

  private async executeSwitch(candidate: SwitchCandidate): Promise<ModelSwitchTurnOutcome> {
    this.setState('switching');
    this.setState('verifying');
    try {
      const result = await this.deps.applyAndVerifySwitch({
        mode: candidate.mode,
        modelId: candidate.id,
      });
      if (!result.ok) {
        this.setState('failed');
        this.reset();
        return {
          handled: true,
          state: 'failed',
          reply: result.error || `Failed to switch to ${candidate.id}. Your previous model remains active.`,
        };
      }
      this.setState('completed');
      const label = result.modelName || candidate.name || result.modelId;
      const modeTag = result.mode === 'offline' ? 'Offline (Local)' : 'Online';
      const reply = result.verified
        ? `Switched to ${modeTag}: ${label} (${result.modelId}) and verified ready.`
        : `Switched to ${modeTag}: ${label} (${result.modelId}). Note: verification ping was unavailable.`;
      this.reset();
      return {
        handled: true,
        state: 'completed',
        reply,
        switched: { mode: result.mode, modelId: result.modelId, modelName: label },
      };
    } catch (err) {
      this.setState('failed');
      this.reset();
      return {
        handled: true,
        state: 'failed',
        reply: err instanceof Error ? err.message : `Model switch failed.`,
      };
    }
  }
}
