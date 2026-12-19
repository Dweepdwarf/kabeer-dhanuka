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
  if (/\b(switch|use|enable|disable|turn on|turn off|stop|cancel|open|start|close|don't use)\b/.test(lower)) {
    return 'reversible';
  }
  return 'info';
}

/**
 * Deterministic natural-language voice & text command interpreter covering all 12 categories.
 * Never treats ambiguous speech as authorization for destructive, financial, or external actions.
 */
export function interpretVoiceControlCommand(raw: string): VoiceCommandResult {
  const text = raw.trim();
  const lower = text.toLowerCase().replace(/^jarvis[,:\s]+/, '').trim();
  if (!lower) return { matched: false };

  const safetyLevel = classifySafety(lower);

  // Guard high-risk commands strictly
  if (safetyLevel === 'financial_or_security') {
    return {
      matched: true,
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
      category: 'computer_operations',
      safetyLevel,
      requiresConfirmation: true,
      reply:
        'I cannot perform destructive system or file deletions from a voice command. Please verify what you want to remove manually.',
    };
  }

  // 1. Task cancellation
  if (/\b(stop (?:the )?(?:current )?task|cancel (?:the )?(?:current )?task|abort task|stop working)\b/.test(lower)) {
    return {
      matched: true,
      category: 'task_cancellation',
      safetyLevel: 'reversible',
      uiAction: { type: 'cancel_task' },
      reply: 'Cancelling any active background orchestration task now.',
    };
  }

  // 2. Model information & status
  if (/\b(which model|what model|current model|model are you using)\b/.test(lower)) {
    return {
      matched: true,
      category: 'model_info',
      safetyLevel: 'info',
      reason: 'model_info_lookup',
    };
  }
  if (/\b(system status|multi[- ]brain status|brain status|which brains)\b/.test(lower)) {
    return {
      matched: true,
      category: 'system_status',
      safetyLevel: 'info',
      reason: 'system_status_lookup',
    };
  }

  // 3. Model switching & cost rules
  if (/\b(don'?t use paid models|free models only|only free models|no paid models|enable free mode)\b/.test(lower)) {
    return {
      matched: true,
      category: 'model_switching',
      safetyLevel: 'reversible',
      settingsPatch: { freeOnly: true, allowPaidFallback: false, routingPriority: 'free' },
      reply: 'Done. Restricted model routing to free OpenRouter models only and disabled paid fallback.',
    };
  }
  if (/\b(allow paid fallback|enable paid fallback)\b/.test(lower)) {
    return {
      matched: true,
      category: 'model_switching',
      safetyLevel: 'reversible',
      settingsPatch: { allowPaidFallback: true, freeOnly: false },
      reply: 'Paid fallback is now enabled when a free model is unavailable.',
    };
  }
  if (/\b(switch back to automatic|automatic mode|auto routing|enable auto routing)\b/.test(lower)) {
    return {
      matched: true,
      category: 'model_switching',
      safetyLevel: 'reversible',
      settingsPatch: { autoRouting: true, routingMode: 'auto', routingPriority: 'balanced' },
      reply: 'Returned to automatic multi-brain model selection (balanced priority).',
    };
  }
  if (/\b(strongest reasoning model|best reasoning model|highest quality model|use strongest model)\b/.test(lower)) {
    return {
      matched: true,
      category: 'model_switching',
      safetyLevel: 'reversible',
      settingsPatch: { autoRouting: true, routingMode: 'auto', routingPriority: 'quality' },
      brainOverride: 'reasoning',
      reply: 'Prioritising your highest-quality reasoning model for upcoming tasks.',
    };
  }
  if (/\b(faster model|fastest model|speed mode|low latency)\b/.test(lower)) {
    return {
      matched: true,
      category: 'model_switching',
      safetyLevel: 'reversible',
      settingsPatch: { autoRouting: true, routingPriority: 'speed' },
      reply: 'Switched dynamic routing preference to speed for faster replies.',
    };
  }
  if (/\b(cheapest suitable model|cheapest model|save credits|lowest cost)\b/.test(lower)) {
    return {
      matched: true,
      category: 'model_switching',
      safetyLevel: 'reversible',
      settingsPatch: { autoRouting: true, routingPriority: 'cost' },
      reply: 'Switched dynamic routing preference to lowest cost while preserving required capabilities.',
    };
  }
  if (/\bfree coding model\b/.test(lower)) {
    return {
      matched: true,
      category: 'model_switching',
      safetyLevel: 'reversible',
      settingsPatch: { freeOnly: true, allowPaidFallback: false, routingPriority: 'free' },
      brainOverride: 'coding',
      reply: 'Routing coding requests strictly to the best available free coding model in your OpenRouter catalogue.',
    };
  }

  // 4. Two-model comparison
  if (/\b(use two models|compare (?:their )?answers|compare two models|ask two models)\b/.test(lower)) {
    return {
      matched: true,
      category: 'task_execution',
      safetyLevel: 'reversible',
      settingsPatch: { compareModelsEnabled: true },
      uiAction: { type: 'compare_models', prompt: text },
      reply: 'Multi-model comparison enabled. I will evaluate the top two compatible models and synthesize a unified conclusion.',
    };
  }

  // 5. Explicit brain selection
  const brainMatch = lower.match(
    /\buse (?:your |my )?(reasoning|fast|research|coding|vision|writing|memory|planning|computer|communication|teaching|business) (?:brain|agent|mode)\b/,
  );
  if (brainMatch) {
    const brain = brainMatch[1] as BrainId;
    return {
      matched: true,
      category: 'agent_selection',
      safetyLevel: 'reversible',
      brainOverride: brain,
      reply: `Focused on the ${brain.charAt(0).toUpperCase() + brain.slice(1)} Brain for this request while keeping JARVIS’s unified voice.`,
    };
  }

  // 6. Camera control & visual inspection
  if (/\b(analyse|analyze|what(?:'s| is) in front of|what does) (?:the |my )?camera\b/.test(lower)) {
    return {
      matched: true,
      category: 'camera_control',
      safetyLevel: 'reversible',
      brainOverride: 'vision',
      uiAction: { type: 'analyze_camera', prompt: text },
      reply: 'Switching to Vision Brain to inspect your live camera frame.',
    };
  }
  if (/\b(open vision|show camera|start camera)\b/.test(lower)) {
    return {
      matched: true,
      category: 'camera_control',
      safetyLevel: 'reversible',
      uiAction: { type: /\bstart\b/.test(lower) ? 'start_camera' : 'open_vision' },
      reply: /\bstart\b/.test(lower)
        ? 'Opening Live Vision Mode and requesting camera permission.'
        : 'Opening Live Vision Mode.',
    };
  }
  if (/\b(stop camera|turn off camera|close camera)\b/.test(lower)) {
    return {
      matched: true,
      category: 'camera_control',
      safetyLevel: 'reversible',
      uiAction: { type: 'stop_camera' },
      reply: 'Camera stopped and video tracks released.',
    };
  }

  // 7. Settings shortcut
  if (/\b(open model settings|model intelligence|model settings|open router settings)\b/.test(lower)) {
    return {
      matched: true,
      category: 'settings_change',
      safetyLevel: 'reversible',
      uiAction: { type: 'open_settings_models' },
      reply: 'Opening the Model Intelligence centre in Settings.',
    };
  }

  return { matched: false, category: 'task_execution' as VoiceCommandCategory };
}
