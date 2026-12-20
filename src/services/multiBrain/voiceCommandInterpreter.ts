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
  { pattern: /\b(?:open|go to|show|switch to|check|view|let'?s check|display)\s+(?:the\s+|my\s+)?(?:memory(?:\s+centre|\s+center|\s+panel|\s+notes?)?|saved\s+(?:info|information|memories|notes?)|memories)\b|\bwhat\s+(?:do\s+)?you\s+remember(?:\s+about\s+me)?\b|\bshow\s+me\s+what\s+you\s+remember\b/, section: 'memory', label: 'Memory' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?agents?\b/, section: 'agents', label: 'Agents' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?intelligence(?:\s+panel)?\b/, section: 'intelligence', label: 'Intelligence' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?activity(?:\s+log)?\b/, section: 'activity', label: 'Activity' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?voice\s+(?:studio|settings|intelligence)\b/, settingsTab: 'voice-intel', label: 'Voice Intelligence' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?(?:model\s+settings|model\s+intelligence|model\s+centre|model\s+center|openrouter\s+settings)\b/, settingsTab: 'models', label: 'Model Intelligence' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?sphere\s+(?:studio|appearance)\b/, settingsTab: 'studio', label: 'Sphere Appearance Studio' },
  { pattern: /\b(open|go to|show|switch to)\s+(?:the\s+)?settings\b/, section: 'settings', label: 'Settings' },
];

/**
 * Deterministic L0 Voice & Text Command Registry.
 * Executes instant local navigation, camera, speech, and safety-gated routing controls
 * with zero cloud LLM latency.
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
  if (/\b(take (?:a )?screenshot|capture (?:a )?(?:frame|snapshot|photo)|snap (?:a )?photo)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'camera_control',
      safetyLevel: 'reversible',
      uiAction: { type: 'take_screenshot' },
      reply: 'Capturing a snapshot if the camera is active.',
    };
  }
  if (
    /\b(what (?:can|do) you see|describe (?:what(?:'s| is) in front of me|(?:the |this )?(?:scene|view|frame))|analyse (?:this|the|my)?\s*(?:camera|frame|scene|image|view)?|analyze (?:this|the|my)?\s*(?:camera|frame|scene|image|view)?|read (?:the |this )?text(?:\s+on\s+(?:that|the|this)\s+screen)?|look at (?:this|my)\s*(?:object|thing|screen|page|document|hand)?|can you recogni[sz]e this|what(?:'s| is) in front of (?:me|my camera)|track my hand)\b/.test(
      lower,
    )
  ) {
    return {
      matched: true,
      complexityLevel: 2,
      category: 'camera_control',
      safetyLevel: 'reversible',
      brainOverride: 'vision',
      uiAction: { type: 'analyze_camera', prompt: text },
      reply: 'Checking your live camera frame now.',
    };
  }
  if (
    /\b(open vision|show camera|start (?:the |your )?(?:camera|webcam|vision)|turn on (?:the |your )?(?:camera|webcam|vision)|switch on (?:the |your )?(?:camera|webcam|vision)|enable (?:the |your )?(?:camera|webcam|vision)|activate (?:the |your )?(?:camera|webcam|vision)|open (?:the )?camera|look around|go to vision)\b/.test(
      lower,
    )
  ) {
    const startsCamera = /\b(start|turn on|switch on|enable|activate|look around|open (?:the )?camera)\b/.test(lower);
    return {
      matched: true,
      complexityLevel: 0,
      category: 'camera_control',
      safetyLevel: 'reversible',
      uiAction: { type: startsCamera ? 'start_camera' : 'open_vision' },
      reply: startsCamera
        ? 'Requesting camera access now.'
        : 'Opening Live Vision Mode.',
    };
  }
  if (
    /\b(stop (?:the )?(?:camera|webcam|vision)|turn off (?:the )?(?:camera|webcam|vision)|switch off (?:the )?(?:camera|webcam|vision)|disable (?:the )?(?:camera|webcam|vision)|deactivate (?:the )?(?:camera|webcam|vision)|close (?:the )?(?:camera|webcam|vision))\b/.test(
      lower,
    )
  ) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'camera_control',
      safetyLevel: 'reversible',
      uiAction: { type: 'stop_camera' },
      reply: 'Camera stopped and video tracks released.',
    };
  }

  // 7b. Interactive 3D Hologram commands
  if (/\b(close|hide|exit|stop|dismiss)\s+(?:the\s+)?hologram\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'close_hologram' },
      reply: 'Closing the hologram display.',
    };
  }
  if (/\b(explode|disassemble|expand|separate)\s+(?:it|the\s+hologram|the\s+model|parts)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'control_hologram', op: 'explode' },
      reply: 'Expanding the hologram into exploded view.',
    };
  }
  if (/\b(reassemble|put it back|collapse|assemble)\s*(?:it|the\s+hologram|the\s+model)?\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'control_hologram', op: 'reassemble' },
      reply: 'Reassembling the hologram.',
    };
  }
  if (/\b(zoom in|enlarge|make it bigger)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'control_hologram', op: 'zoom_in' },
      reply: 'Zooming in.',
    };
  }
  if (/\b(zoom out|shrink|make it smaller)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'control_hologram', op: 'zoom_out' },
      reply: 'Zooming out.',
    };
  }
  if (/\brotate\s+(?:it|left|the\s+hologram)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'control_hologram', op: /\bright\b/.test(lower) ? 'rotate_right' : 'rotate_left' },
      reply: 'Rotating the hologram.',
    };
  }
  if (/\breset\s+(?:the\s+)?(?:hologram|view|model)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'control_hologram', op: 'reset' },
      reply: 'Resetting hologram view.',
    };
  }
  if (/\bshow\s+all\s+parts\b|\bunhide\s+(?:all\s+)?parts\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'control_hologram', op: 'show_all_parts' },
      reply: 'Showing all hologram parts.',
    };
  }
  if (/\bhide\s+(?:the\s+)?(selected|that|this|skull|spine|ribcage|pelvis|brain|heart|lungs|liver|stomach|nucleus|orbital_[123]|sun|earth|mars|jupiter|saturn|spinal cord|crust|mantle|atmosphere|moon|floors|exoskeleton|core)\b/.test(lower)) {
    const hm = lower.match(/\bhide\s+(?:the\s+)?(selected|that|this|skull|spine|ribcage|pelvis|brain|heart|lungs|liver|stomach|nucleus|orbital_[123]|sun|earth|mars|jupiter|saturn|spinal cord|crust|mantle|atmosphere|moon|floors|exoskeleton|core)\b/);
    const rawPart = hm?.[1] ?? 'selected';
    const partId = rawPart === 'selected' || rawPart === 'that' || rawPart === 'this'
      ? '__selected__'
      : rawPart.replace(/\s+/g, '_');
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'control_hologram', op: 'hide_part', part: partId },
      reply: partId === '__selected__' ? 'Hiding the selected part.' : `Hiding ${rawPart}.`,
    };
  }
  if (/\bshow\s+(?:me\s+)?(?:the\s+)?(skull|spine|ribcage|pelvis|brain|heart|lungs|liver|stomach|nucleus|sun|earth|mars|jupiter|saturn|spinal cord)\b/.test(lower)) {
    const partMatch = lower.match(/\b(skull|spine|ribcage|pelvis|brain|heart|lungs|liver|stomach|nucleus|sun|earth|mars|jupiter|saturn|spinal cord)\b/);
    const rawPart = partMatch?.[1] ?? '';
    const partId = rawPart.replace(/\s+/g, '_');
    const impliedPreset = ['skull', 'spine', 'ribcage', 'pelvis'].includes(rawPart)
      ? 'human_skeleton'
      : ['heart', 'lungs', 'liver', 'stomach'].includes(rawPart)
        ? 'human_anatomy'
        : rawPart === 'spinal cord'
          ? 'nervous_system'
          : rawPart === 'nucleus'
            ? 'atom'
            : ['sun', 'earth', 'mars', 'jupiter', 'saturn'].includes(rawPart)
              ? 'solar_system'
              : undefined;
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'control_hologram', op: 'highlight', part: `${impliedPreset ?? ''}:${partId}` },
      reply: `Highlighting ${rawPart}.`,
    };
  }
  // Bare "hologram" opens the workspace and asks what to visualise
  if (/^(?:open\s+)?hologram(?:\s+mode|\s+workspace)?$/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'open_hologram', askWhatToVisualize: true },
      reply: 'Hologram workspace is open. What would you like me to visualise — an atom, solar system, human skeleton, heart, brain, neural network, or 3D diagram?',
    };
  }
  if (
    /\b(?:holographic\s+(?:brain|heart|skeleton|atom|solar\s+system|molecule|tower)|3d\s+(?:heart|brain|diagram|skeleton|anatomy|atom|planet|molecule|gear)|show(?:\s+me)?|open|display|launch|generate)\b.*\b(hologram|human\s+skeleton|human\s+anatomy|nervous\s+system|solar\s+system|atomic\s+structure|atom\s+model|molecule|molecular\s+structure|neural\s+network|planetary\s+layers|math\s+graph|gear\s+assembly|3d\s+tower|brain|heart|diagram)\b|\b(holographic\s+brain|3d\s+heart|3d\s+diagram)\b/.test(
      lower,
    )
  ) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'open_hologram', preset: lower },
      reply: 'Opening interactive 3D hologram.',
    };
  }

  // 7c. Air Drawing & Digital Diagram commands
  if (/\b(start|open|enable|turn on)\s+(?:the\s+)?(?:air\s+drawing|drawing\s+board|diagram\s+board|whiteboard)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'start_air_drawing' },
      reply: 'Air drawing board is open. Raise your index finger to draw in the air, or draw with mouse/touch.',
    };
  }
  if (/\b(stop|close|exit|turn off)\s+(?:the\s+)?(?:air\s+drawing|drawing\s+board|diagram\s+board|whiteboard)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'stop_air_drawing' },
      reply: 'Closing air drawing board.',
    };
  }
  if (/\b(draw\s+a\s+circle|add\s+a\s+circle)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'diagram_action', op: 'add_circle' },
      reply: 'Added a circle to the diagram board.',
    };
  }
  if (/\b(draw\s+a\s+(?:rectangle|box|square)|add\s+a\s+(?:rectangle|box|square))\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'diagram_action', op: 'add_rectangle' },
      reply: 'Added a rectangle to the diagram board.',
    };
  }
  if (/\b(make\s+an\s+arrow|draw\s+an\s+arrow|add\s+an\s+arrow)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'diagram_action', op: 'add_arrow' },
      reply: 'Added an arrow to the diagram board.',
    };
  }
  if (/\b(create|make|draw)\s+(?:a\s+)?flowchart\b|\bcreate\s+a\s+diagram\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'diagram_action', op: 'create_flowchart' },
      reply: 'Created a starter diagram on the board.',
    };
  }
  if (/\b(create|make|draw)\s+(?:a\s+)?mind\s*map\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'diagram_action', op: 'create_mindmap' },
      reply: 'Created a mind map on the board.',
    };
  }
  if (/\b(create|make|draw)\s+(?:a\s+)?graph\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'diagram_action', op: 'create_graph' },
      reply: 'Created a graph template on the board.',
    };
  }
  if (/\b(create|make|draw)\s+(?:a\s+)?scientific\s+diagram\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'diagram_action', op: 'create_scientific' },
      reply: 'Created a scientific cell diagram on the board.',
    };
  }
  if (/\bconnect\s+(?:these\s+)?(?:two\s+)?(?:objects|shapes|nodes|boxes)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'diagram_action', op: 'connect_last_two' },
      reply: 'Connected the last two shapes with an arrow.',
    };
  }
  if (/\b(undo\s+that|undo\s+last|undo)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'diagram_action', op: 'undo' },
      reply: 'Undid the last drawing element.',
    };
  }
  if (/\bclear\s+(?:the\s+)?(?:board|drawing|diagram|canvas)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'diagram_action', op: 'clear' },
      reply: 'Cleared the diagram board.',
    };
  }
  if (/\b(convert\s+this\s+into\s+a\s+(?:proper\s+)?digital\s+diagram|straighten\s+(?:the\s+)?(?:shapes|drawing)|clean\s+up\s+(?:the\s+)?diagram)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'diagram_action', op: 'convert' },
      reply: 'Converting recognized freehand strokes into clean digital shapes.',
    };
  }
  if (/\bsave\s+(?:this\s+)?diagram\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'diagram_action', op: 'save' },
      reply: 'Exporting your diagram as SVG.',
    };
  }

  // 7d. Local Object Finding
  if (/\b(find\s+my\s+|where\s+did\s+i\s+put\s+my\s+|where\s+is\s+my\s+|identify\s+this|what\s+am\s+i\s+holding)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'camera_control',
      safetyLevel: 'info',
      uiAction: { type: 'find_object', query: text },
      reply: 'Checking live local detections now.',
    };
  }

  // 7e. YouTube / Media Voice Controls
  if (/\b(pause\s+(?:the\s+)?video|resume\s+(?:the\s+)?video|play\s+(?:the\s+)?video)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'media_control', op: 'toggle_play' },
      reply: 'Toggling playback.',
    };
  }
  if (/\b(skip\s+forward|fast\s+forward|seek\s+forward)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'media_control', op: 'seek_forward' },
      reply: 'Seeking forward.',
    };
  }
  if (/\b(rewind|skip\s+back|go\s+back\s+10)\b/.test(lower)) {
    return {
      matched: true,
      complexityLevel: 0,
      category: 'task_execution',
      safetyLevel: 'reversible',
      uiAction: { type: 'media_control', op: 'seek_back' },
      reply: 'Rewinding.',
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
