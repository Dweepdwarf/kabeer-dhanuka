import type {
  BrainId,
  VoiceCommandCategory,
  VoiceCommandResult,
  VoiceSafetyLevel,
} from '../../types/multiBrain.ts';

function classifySafety(lower: string): VoiceSafetyLevel {
  if (/\b(buy|purchase|pay|transfer|bank|card|password|api key|delete all|wipe|reset credentials)\b/.test(lower)) {
    return 'financial_or_security';
  }
  if (/\b(delete|remove|destroy|overwrite|uninstall|shutdown|restart pc)\b/.test(lower)) {
    return 'destructive';
  }
  if (/\b(send (?:an? )?(?:email|message|whatsapp|tweet|dm)|submit|publish|post online|reply to)\b/.test(lower)) {
    return 'external_communication';
  }
  if (/\b(switch|use|enable|disable|turn on|turn off|stop|cancel|open|go to|show|start|close|take|don't use)\b/.test(lower)) {
    return 'reversible';
  }
  return 'info';
}

interface NavCommandRule {
  pattern: RegExp;
  section?: 'home' | 'vision' | 'creative' | 'conversations' | 'memory' | 'agents' | 'intelligence' | 'activity' | 'settings';
  settingsTab?: string;
  label: string;
}

const FAST_NAV_COMMANDS: NavCommandRule[] = [
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?home\b/, section: 'home', label: 'Home' },
  { pattern: /\b(?:open|go to|show|switch to)\s+(?:the\s+)?creative\s+studio\b|\b(?:open|go to|show)\s+(?:the\s+)?creative\b/, section: 'creative', label: 'Creative Studio' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?conversations?|chat\s+history\b/, section: 'conversations', label: 'Conversations' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?memory(?:\s+centre|\s+center|\s+panel)?\b/, section: 'memory', label: 'Memory' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?agents?\b/, section: 'agents', label: 'Agents' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?intelligence(?:\s+panel)?\b/, section: 'intelligence', label: 'Intelligence' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?activity(?:\s+log)?\b/, section: 'activity', label: 'Activity' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?voice\s+(?:studio|settings|intelligence)\b/, settingsTab: 'voice-intel', label: 'Voice Intelligence' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?(?:model\s+settings|model\s+intelligence|model\s+centre|model\s+center|openrouter\s+settings)\b/, settingsTab: 'models', label: 'Model Intelligence' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?sphere\s+(?:studio|appearance)\b/, settingsTab: 'studio', label: 'Sphere Appearance Studio' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?settings\b/, section: 'settings', label: 'Settings' },
];

const CAM = String.raw`(?:(?:the|my|your|this|a)\s+)?(?:web\s?cam(?:era)?|camera)`;
const CAM_ON_RE = new RegExp(
  String.raw`\b(?:(?:turn|switch|power|put|bring|fire)\s+(?:on|up)\s+${CAM}|(?:turn|switch|power)\s+${CAM}\s+on\b|(?:start|open|activate|enable|launch|wake up)\s+${CAM})`,
);
const CAM_OFF_RE = new RegExp(
  String.raw`\b(?:(?:turn|switch|power|shut)\s+off\s+${CAM}|(?:turn|switch|power|shut)\s+${CAM}\s+off\b|(?:stop|close|deactivate|disable|kill|end)\s+${CAM})`,
);
/** Phrases that are unambiguously about looking through the camera. */
const LOOK_STRONG_RES: RegExp[] = [
  /(?:क्या|कौन सी चीज़) (?:दिख रहा है|दिख रही है)|(?:मेरी|मेरे) (?:मेज|डेस्क|कमरा|टेबल) (?:को )?देखो/,
  /\b(?:kya dikh raha hai|kya dikh rahi hai|meri desk dekho|mera desk dekho)\b/,
  /\bwhat\s+(?:do|can|could)\s+you\s+see\b/,
  /\bwhat\s+(?:are|were)\s+you\s+(?:seeing|looking at)\b/,
  /\bwhat(?:'s| is)\s+in\s+front\s+of\s+(?:you|me|the\s+camera)\b/,
  /\b(?:describe|tell me about)\s+(?:what(?:'s| is)\s+in\s+front|what\s+you\s+(?:see|can see)|the\s+scene|my\s+(?:desk|room|surroundings|table))/,
  /\b(?:look|have a look|take a look)\s+at\s+(?:my\s+)?(?:desk|room|table|surroundings|workspace|the\s+camera|what\s+i(?:'m| am)\s+(?:holding|showing))/,
  /\b(?:look|have a look|take a look)\s+(?:through|into|via)\s+(?:the\s+)?camera\b/,
  /\bread\s+(?:what(?:'s| is)|what\s+it)\s+(?:written|printed)\b/,
  /\bwhat\s+am\s+i\s+(?:holding|wearing|showing)\b/,
  /\b(?:analy[sz]e|scan)\s+(?:the\s+|this\s+|my\s+)?(?:camera|frame|scene)\b/,
  /\bwhat\s+does\s+(?:the\s+)?camera\s+(?:see|show)\b/,
];
/** Ambiguous phrases that only mean "use the camera" while the camera is already on. */
const LOOK_WEAK_RES: RegExp[] = [
  /\b(?:look|have a look|take a look)\s+at\s+(?:this|that|these|those|it)\b/,
  /\bwhat(?:'s| is)\s+(?:this|that)\b/,
  /\bwhat\s+are\s+(?:these|those)\b/,
  /\btell me what\s+(?:this|that)\s+is\b/,
  /\bidentify\s+(?:this|that)\b/,
  /\bread\s+(?:this|that|it|the\s+(?:page|text|label|sign|document))\b/,
  /\bwhat\s+does\s+(?:this|that|it)\s+say\b/,
  /\bdescribe\s+(?:this|that|it)\b/,
];

export type CameraIntent = 'start' | 'stop' | 'look' | 'start_and_look' | null;

/**
 * Pure, testable camera-intent classifier.
 * Weak visual phrases ("what is this?") are only treated as camera questions when the camera is already on,
 * so ordinary questions are never hijacked.
 */
export function classifyCameraIntent(lower: string, cameraActive: boolean): CameraIntent {
  const wantsOff = CAM_OFF_RE.test(lower) || /(?:कैमरा|कैमरे) (?:बंद|ऑफ) करो|\bcamera (?:off|band) (?:karo|kar do)\b/.test(lower);
  if (wantsOff) return 'stop';
  const wantsOn = CAM_ON_RE.test(lower) || /(?:कैमरा|कैमरे) (?:चालू|ऑन) करो|\bcamera (?:on|chalu) (?:karo|kar do)\b/.test(lower);
  const strongLook = LOOK_STRONG_RES.some((re) => re.test(lower));
  const weakLook = cameraActive && LOOK_WEAK_RES.some((re) => re.test(lower));
  const wantsLook = strongLook || weakLook || (wantsOn && /\b(?:look|see|describe|read|what)\b/.test(lower.replace(CAM_ON_RE, '')));
  if (wantsOn && wantsLook) return 'start_and_look';
  if (wantsOn) return 'start';
  if (wantsLook) return 'look';
  return null;
}

/**
 * Deterministic L0 Voice & Text Command Registry.
 * Executes instant local navigation, camera, speech, and safety-gated routing controls
 * with zero cloud LLM latency.
 */
export function interpretVoiceControlCommand(
  raw: string,
  ctx?: { cameraActive?: boolean },
): VoiceCommandResult {
  const text = raw.trim();
  const lower = text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/^jarvis[,:\s]+/, '')
    .trim();
  if (!lower) return { matched: false };

  const safetyLevel = classifySafety(lower);

  // Guard high-risk commands strictly
  if (safetyLevel === 'financial_or_security') {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'computer_operations',
      safetyLevel,
      requiresConfirmation: true,
      reply:
        'That request touches financial or security-sensitive actions, which I will not run from a voice command alone. Please confirm and complete it directly in the relevant settings screen.',
    };
  }
  if (safetyLevel === 'external_communication') {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'computer_operations',
      safetyLevel,
      requiresConfirmation: true,
      reply:
        'External messaging and submissions are not connected and always require your explicit confirmation before anything is sent.',
    };
  }
  if (safetyLevel === 'destructive' && !/\b(stop|cancel)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'computer_operations',
      safetyLevel,
      requiresConfirmation: true,
      reply:
        'I cannot perform destructive system or file deletions from a voice command. Please verify what you want to remove manually.',
    };
  }

  // 0. Stop speaking / mute output immediately
  if (/^(stop speaking|stop talking|be quiet|silence|hush|mute voice|shut up)$/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_cancellation',
      safetyLevel: 'reversible',
      uiAction: { type: 'stop_speaking' },
      reply: 'Paused speaking.',
    };
  }

  // 1. Task cancellation
  if (/\b(stop (?:the )?(?:current )?task|cancel (?:the )?(?:current )?task|abort task|stop working)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_cancellation',
      safetyLevel: 'reversible',
      uiAction: { type: 'cancel_task' },
      reply: 'Cancelling any active background orchestration task now.',
    };
  }

  // 2. Fast L0 in-app navigation
  for (const rule of FAST_NAV_COMMANDS) {
    if (rule.pattern.test(lower)) {
      if (rule.settingsTab) {
        return {
          matched: true,
          complexityLevel: 0,
          category: rule.settingsTab === 'models' ? 'settings_change' : 'navigation',
          safetyLevel: 'reversible',
          uiAction:
            rule.settingsTab === 'models'
              ? { type: 'open_settings_models' }
              : { type: 'open_settings_tab', tab: rule.settingsTab },
          reply: `Opening ${rule.label}.`,
        };
      }
      if (rule.section) {
        return {
          matched: true,
          complexityLevel: 0,
          category: 'navigation',
          safetyLevel: 'reversible',
          uiAction: { type: 'navigate', section: rule.section },
          reply: `Opening ${rule.label}.`,
        };
      }
    }
  }

  // 3. Model information & status
  if (/\b(which model|what model|current model|model are you using|show model status)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'model_info',
      safetyLevel: 'info',
      reason: 'model_info_lookup',
    };
  }
  if (/\b(system status|multi[- ]brain status|brain status|which brains|jarvis status)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'system_status',
      safetyLevel: 'info',
      reason: 'system_status_lookup',
    };
  }

  // 4. Cost & routing policy toggles (autonomous system respects Free-Only by default)
  if (/\b(don'?t use paid models|free models only|only free models|no paid models|enable free mode)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'model_switching',
      safetyLevel: 'reversible',
      settingsPatch: { freeOnly: true, allowPaidFallback: false, routingPriority: 'free' },
      reply: 'Done. Restricted model routing to free OpenRouter models only and disabled paid fallback.',
    };
  }
  if (/\b(allow paid fallback|enable paid fallback)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'model_switching',
      safetyLevel: 'reversible',
      settingsPatch: { allowPaidFallback: true, freeOnly: false },
      reply: 'Paid fallback is now enabled when a free model is unavailable.',
    };
  }
  if (/\b(switch back to automatic|automatic mode|auto routing|enable auto routing)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'model_switching',
      safetyLevel: 'reversible',
      settingsPatch: { autoRouting: true, routingMode: 'auto', routingPriority: 'free' },
      reply: 'Returned to autonomous multi-brain model management with Free-Only protection.',
    };
  }
  if (/\b(strongest reasoning model|best reasoning model|highest quality model|use strongest model)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'model_switching',
      safetyLevel: 'reversible',
      settingsPatch: { autoRouting: true, routingMode: 'auto', routingPriority: 'quality' },
      brainOverride: 'reasoning',
      reply: 'Routing upcoming complex tasks through the Advanced Reasoning Brain.',
    };
  }
  if (/\b(faster model|fastest model|speed mode|low latency)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'model_switching',
      safetyLevel: 'reversible',
      settingsPatch: { autoRouting: true, routingPriority: 'speed' },
      brainOverride: 'fast',
      reply: 'Prioritising the Fast Primary Brain for lowest response latency.',
    };
  }
  if (/\b(cheapest suitable model|cheapest model|save credits|lowest cost)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'model_switching',
      safetyLevel: 'reversible',
      settingsPatch: { autoRouting: true, routingPriority: 'cost' },
      reply: 'Switched dynamic routing priority to lowest cost while preserving required capabilities.',
    };
  }
  if (/\bfree coding model\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'model_switching',
      safetyLevel: 'reversible',
      settingsPatch: { freeOnly: true, allowPaidFallback: false, routingPriority: 'free' },
      brainOverride: 'coding',
      reply: 'Routing coding requests strictly to the best available free coding model in your OpenRouter catalogue.',
    };
  }

  // 5. Two-model comparison
  if (/\b(use two models|compare (?:their )?answers|compare two models|ask two models)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 4,
      category: 'task_execution',
      safetyLevel: 'reversible',
      settingsPatch: { compareModelsEnabled: true },
      uiAction: { type: 'compare_models', prompt: text },
      reply: 'Multi-model comparison enabled. I will evaluate the top two compatible models and synthesize a unified conclusion.',
    };
  }

  // 6. Explicit brain focus mode
  const brainMatch = lower.match(
    /\b(?:use|switch to) (?:your |my |the )?(reasoning|fast|research|coding|vision|writing|memory|planning|computer|communication|teaching|business|creative|audio) (?:brain|agent|mode)\b/,
  );
  if (brainMatch) {
    const brain = brainMatch[1] as BrainId;
    return {
      matched: true,
      complexityLevel: 0,
      category: 'agent_selection',
      safetyLevel: 'reversible',
      brainOverride: brain,
      reply: `Focused on the ${brain.charAt(0).toUpperCase() + brain.slice(1)} Brain for this request while keeping JARVIS’s unified voice.`,
    };
  }

  // 7. Camera control, snapshot & visual inspection
  const cameraIntent = classifyCameraIntent(lower, ctx?.cameraActive === true);
  if (cameraIntent === 'stop') {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'camera_control',
      safetyLevel: 'reversible',
      uiAction: { type: 'stop_camera' },
      reply: 'Camera deactivated.',
    };
  }
  if (cameraIntent === 'start') {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'camera_control',
      safetyLevel: 'reversible',
      uiAction: { type: 'start_camera' },
      reply: 'Activating the camera.',
    };
  }
  if (cameraIntent === 'look' || cameraIntent === 'start_and_look') {
    return {
      matched: true,
      complexityLevel: 2,
      category: 'camera_control',
      safetyLevel: 'reversible',
      brainOverride: 'vision',
      uiAction: {
        type: 'analyze_camera',
        prompt: text,
        startIfNeeded: cameraIntent === 'start_and_look' || LOOK_STRONG_RES.some((re) => re.test(lower)),
      },
      reply: 'Looking through the camera.',
    };
  }
  if (/\b(take (?:a )?screenshot|capture frame|snap (?:a )?photo|capture snapshot)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'camera_control',
      safetyLevel: 'reversible',
      uiAction: { type: 'take_screenshot' },
      reply: 'Opening Vision and capturing a snapshot if the camera is active.',
    };
  }
  if (/\b(open vision|show camera|go to vision)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'camera_control',
      safetyLevel: 'reversible',
      uiAction: { type: 'open_vision' },
      reply: 'Opening Live Vision Mode.',
    };
  }

  // 8. Settings shortcut fallback
  if (/\b(model intelligence|open router settings)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'settings_change',
      safetyLevel: 'reversible',
      uiAction: { type: 'open_settings_models' },
      reply: 'Opening the Model Intelligence Centre in Settings.',
    };
  }

  return { matched: false, category: 'task_execution' as VoiceCommandCategory };
}
