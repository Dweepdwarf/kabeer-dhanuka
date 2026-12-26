export type NavSection =
  | 'browser'
  | 'home'
  | 'chat'
  | 'education'
  | 'vision'
  | 'spatial'
  | 'automation'
  | 'integrations'
  | 'creative'
  | 'conversations'
  | 'memory'
  | 'intelligence'
  | 'agents'
  | 'tools'
  | 'projects'
  | 'activity'
  | 'diagnostics'
  | 'connect'
  | 'studio'
  | 'notifications'
  | 'settings';

export type SphereState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'processing'
  | 'interrupted'
  | 'sleeping'
  | 'error';

export type EmotionKey =
  | 'neutral'
  | 'happiness'
  | 'sadness'
  | 'anger'
  | 'fear'
  | 'disgust'
  | 'surprise'
  | 'curiosity'
  | 'excitement'
  | 'amusement'
  | 'empathy'
  | 'confidence'
  | 'calmness'
  | 'confusion'
  | 'frustration'
  | 'focus'
  | 'determination'
  | 'thinking'
  | 'concern'
  | 'sleepiness'
  | 'pride'
  | 'playfulness'
  | 'analytical';

export interface EmotionTransitionRule {
  to: EmotionKey;
  condition: string;
}

export interface EmotionSpherePhysics {
  /** Multiplier relative to base sphere size (>1 expands, <1 contracts) */
  expansionModifier: number;
  /** Inward gravitational pull toward core (>0 tightens/concentrates, <0 spreads outward) */
  inwardBias: number;
  /** Subtle radial separation between particles (e.g., disgust aversion) */
  particleSpread: number;
  /** 0 = irregular/wandering orbits, 1 = crisp symmetrical precision */
  orbitalRegularity: number;
  /** Amplitude of rhythmic core/shell pulsing */
  pulseAmplitude: number;
  /** Subtle luminance multiplier (e.g., sleepiness dims, excitement/surprise brightens) */
  brightnessModifier: number;
  /** Orbital rotation speed modifier independent of particle turbulence */
  orbitSpeedModifier: number;
}

export interface EmotionProfile {
  key: EmotionKey;
  label: string;
  category: 'default' | 'primary' | 'expressive';
  description: string;
  /** Rich hex palette applied strictly to the 3D atomic sphere */
  primary: string;
  secondary: string;
  highlight: string;
  core: string;
  orbit: string;
  /** Subtle motion modifiers */
  speedMultiplier: number;
  turbulence: number;
  pulseRate: number;
  waveIntensity: number;
  /** 1. Clear psychological and conversational definition */
  definition: string;
  /** 2. Conditions under which JARVIS should recognise it */
  recognitionConditions: string[];
  /** 3. Behavioural characteristics */
  behavioralCharacteristics: string[];
  /** 4. Conversational tone */
  conversationalTone: string;
  /** 5. Empathy and logical reasoning rules */
  empathyAndReasoningRules: string[];
  /** 6. Sphere colour and visual behaviour description */
  sphereVisualBehavior: string;
  /** 7. Particle and orbital animation characteristics description */
  animationCharacteristics: string;
  /** 8. Transition rules */
  transitionRules: EmotionTransitionRule[];
  /** 9. Examples of appropriate responses */
  exampleResponses: string[];
  /** Physical parameters consumed by the 3D atomic sphere */
  physics: EmotionSpherePhysics;
  /** Natural-language synonyms/aliases for direct user switch commands */
  aliases: string[];
}

export type EmotionSource = 'autonomous' | 'user_command' | 'baseline';

export interface EmotionAnalysis {
  /** User's detected emotional state (separated from JARVIS's response style) */
  userEmotion: EmotionKey;
  /** Secondary emotions detected in mixed emotional states */
  userSecondaryEmotions: EmotionKey[];
  /** Emotion/expressive style JARVIS responds with and shows on the sphere */
  jarvisEmotion: EmotionKey;
  /** 0..1 confidence score for emotional classification */
  confidence: number;
  /** Whether emotion came from autonomous reasoning, direct user command, or neutral baseline */
  source: EmotionSource;
  /** Brief plain-language explanation of the choice or transition */
  reason?: string;
  /** Previous emotion before this transition */
  transitionedFrom?: EmotionKey;
  /** If true, user explicitly requested returning to autonomous mode */
  resetToAuto?: boolean;
}

export interface SphereStateProfile {
  key: SphereState;
  label: string;
  statusLine: string;
  description: string;
  speedMultiplier: number;
  expansion: number;
  inwardPull: number;
  coreBrightness: number;
  connectionOpacity: number;
  waveStrength: number;
  orbitSpeed: number;
  dimFactor: number;
}

export type ParticleQuality = 'low' | 'balanced' | 'high' | 'ultra';

export type ListeningMode = 'push-to-talk' | 'conversation' | 'wake-word';

export type VoiceLanguage = 'auto' | 'en-GB' | 'en-IN' | 'hi-IN' | 'ur-PK' | 'as-IN';

export type VoiceTransportMode = 'idle' | 'browser-voice' | 'local-whisper';

export type VoiceSessionStatus =
  | 'inactive'
  | 'connecting'
  | 'standby-wake'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'interrupted'
  | 'error'
  | 'offline';

export type MicPermissionState = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unsupported';

export type MicPrivacyState =
  | 'wake-standby'
  | 'conversation-active'
  | 'disabled'
  | 'permission-denied'
  | 'unavailable';

export type VoiceOutputProvider = 'elevenlabs' | 'kokoro' | 'python-piper' | 'native' | 'browser';

export type SpeakingStyleId =
  | 'neutral'
  | 'calm'
  | 'confident'
  | 'analytical'
  | 'curious'
  | 'excited'
  | 'empathetic'
  | 'concerned'
  | 'serious'
  | 'frustrated'
  | 'playful'
  | 'reassuring'
  | 'authoritative'
  | 'urgent'
  | 'cinematic';

export interface VoiceEffectsSettings {
  enabled: boolean;
  rawBypass: boolean;
  lowShelfDb: number;
  lowMidDb: number;
  presenceDb: number;
  metallicTexture: number;
  deEssAmount: number;
  compressionAmount: number;
  spatialMix: number;
  normalizeLoudness: boolean;
}

export interface EmotionalVoiceModulation {
  /** Signal A: User's detected emotional context (separate from JARVIS's response and sphere) */
  userEmotionalContext: EmotionKey;
  /** Signal B: JARVIS's internal response intention driving tone and vocal delivery */
  jarvisResponseIntention: EmotionKey;
  /** Signal C: Visual sphere expression (may intentionally mirror or stay restrained) */
  sphereExpression: EmotionKey;
  /** Subtle rate multiplier relative to user's preferred speech pace */
  rateMultiplier: number;
  /** Subtle pitch shift around 1.0 (never exaggerated) */
  pitch: number;
  /** Subtle volume multiplier relative to user's master voice volume */
  volumeMultiplier: number;
  /** Natural pause duration after completing an utterance (ms) */
  pauseAfterMs: number;
  /** Qualitative delivery descriptors for live voice instruction & settings preview */
  warmth: 'low' | 'balanced' | 'warm' | 'soft';
  energy: 'calm' | 'low' | 'steady' | 'measured-high';
  deliveryStyle: string;
}

export type SphereColorMode =
  | 'automatic'
  | 'single'
  | 'dual'
  | 'multi'
  | 'gradient'
  | 'custom'
  | 'emotion';

export type SphereGradientMode = 'radial' | 'linear' | 'animated';

export type SphereColorHarmony =
  | 'monochromatic'
  | 'complementary'
  | 'analogous'
  | 'triadic'
  | 'tetradic'
  | 'split-complementary'
  | 'custom';

export type SpherePriorityLevel =
  | 'command'
  | 'locked'
  | 'saved'
  | 'autonomous'
  | 'default';

export type SphereLayerKey =
  | 'core'
  | 'innerParticles'
  | 'middleParticles'
  | 'outerParticles'
  | 'orbitalRings'
  | 'orbitalParticles'
  | 'connectingLines'
  | 'floatingParticles'
  | 'highlights'
  | 'outerGlow'
  | 'energyWaves'
  | 'envLighting';

export interface SphereLayerConfig {
  color: string;
  brightness: number; // 0.0 to 2.0
  saturation: number; // 0.0 to 1.8
  opacity: number; // 0.0 to 1.0
  glowIntensity: number; // 0.0 to 2.0
  density: number; // 0.0 to 1.0
  speed: number; // 0.0 to 2.5
  rotation: number; // 0.0 to 2.5
  animationIntensity: number; // 0.0 to 2.0
  transitionDuration: number; // 0.1 to 3.0 seconds
}

export interface SphereCustomPalette {
  primary: string;
  secondary: string;
  highlight: string;
  core: string;
  orbit: string;
}

export interface SavedSpherePalette {
  id: string;
  name: string;
  description?: string;
  mode?: SphereColorMode;
  harmony?: SphereColorHarmony;
  palette: SphereCustomPalette;
  gradientStops?: string[];
  gradientMode?: SphereGradientMode;
  layers?: Partial<Record<SphereLayerKey, Partial<SphereLayerConfig>>>;
  reasoning?: string;
  createdAtIso?: string;
}

export interface SphereAppearanceConfig {
  mode: SphereColorMode;
  locked: boolean;
  priority: SpherePriorityLevel;
  activePaletteName: string;
  harmony: SphereColorHarmony;
  gradientMode: SphereGradientMode;
  gradientStops: string[];
  gradientSpeed: number; // 0.1 to 2.5
  glowIntensity: number; // 0.2 to 2.0
  particleDensity: number; // 0.2 to 1.0
  orbitalSpeed: number; // 0.2 to 2.5
  animationIntensity: number; // 0.2 to 2.0
  transitionSpeed: number; // 0.2 to 2.5
  performanceMode: boolean;
  layers: Record<SphereLayerKey, SphereLayerConfig>;
  blendEmotion: EmotionKey | null;
  blendAmount: number; // 0.0 to 1.0
  lastReasoning: string;
}

export type InterfaceDensity = 'comfortable' | 'compact';

export interface JarvisSettings {
  // Interface Appearance
  accentColor: string;
  interfaceDensity: InterfaceDensity;
  autoFadeHomeReply: boolean;
  sidebarCollapsed: boolean;
  // Live Date & Time
  showClockOnHome: boolean;
  clockFormat: '12h' | '24h';
  clockShowSeconds: boolean;
  clockShowDate: boolean;
  clockTimeZone: string; // '' = auto system timezone
  // Appearance & Sphere Studio
  sphereSize: number; // 0.7 to 1.35
  animationSpeed: number; // 0.4 to 1.8
  sphereBrightness: number; // 0.55 to 1.35
  sphereOpacity: number; // 0.45 to 1.0
  sphereEnergyPulse: number; // 0.3 to 1.8
  sphereColorMode: SphereColorMode;
  sphereCustomPalette: SphereCustomPalette;
  sphereAppearance: SphereAppearanceConfig;
  savedPalettes: SavedSpherePalette[];
  particleQuality: ParticleQuality;
  reducedMotion: boolean;
  // Emotion system
  defaultEmotion: EmotionKey;
  autoExpressiveTransitions: boolean;
  // Mouse control
  mouseSensitivity: number; // 0.2 to 2.0
  cursorFollowEnabled: boolean;
  sphereLocked: boolean;
  rememberPosition: boolean;
  // Hand gesture & camera placeholders
  cameraPermissionGranted: boolean;
  cameraPreviewSimulated: boolean;
  handTrackingEnabled: boolean;
  gestureSensitivity: number; // 0.2 to 2.0
  motionStabilization: number; // 0.2 to 1.0
  // Voice & Conversation preferences
  listeningMode: ListeningMode;
  masterMicEnabled: boolean;
  wakeWordEnabled: boolean;
  wakePhrases: string[];
  sleepCommands: string[];
  chimeEnabled: boolean;
  speechPace: number; // 0.7 to 1.4
  voiceVolume: number; // 0.0 to 1.0
  preferredLanguage: VoiceLanguage;
  autoLanguageDetection: boolean;
  speechInterruptionEnabled: boolean;
  autoResponsePlayback: boolean;
  inactivityTimeoutSec: number; // 10 to 180
  listeningSensitivity: number; // 0.2 to 1.0
  emotionalVoiceDelivery: boolean;
  selectedMicId: string;
  selectedVoiceUri: string;
  voiceEnabled: boolean;
  voiceOutputProvider: VoiceOutputProvider;
  nativeVoiceProfileId: string;
  defaultSpeakingStyle: SpeakingStyleId;
  voicePitchSemitones: number; // -3 to +3 semitones
  voiceExpressiveness: number; // 0.0 to 1.0
  voiceIntensity: number; // 0.75 to 1.2
  hinglishSwitching: boolean;
  voiceEffects: VoiceEffectsSettings;
  // Floating & Startup
  floatingCompactSize: number; // 110 to 210 px
  launchOnStartupPlaceholder: boolean;
  startMinimizedPlaceholder: boolean;
}

export interface FloatingPosition {
  x: number;
  y: number;
}

export interface ChatSourceItem {
  title: string;
  url: string;
  domain: string;
  snippet?: string;
  publishedAt?: string | null;
  sourceEngine?: string;
  recency?: 'recent' | 'older' | 'undated';
  credibility?: string;
}

export type UnifiedIntentCategory =
  | 'general_conversation'
  | 'live_web_search'
  | 'breaking_news'
  | 'regional_news'
  | 'shopping'
  | 'academic_research'
  | 'scientific_research'
  | 'education'
  | 'fact_check'
  | 'technology'
  | 'comparison'
  | 'travel_local'
  | 'finance'
  | 'entertainment'
  | 'visual_search'
  | 'document_research';

export interface ChatDiscoveryLink {
  id: string;
  name: string;
  url: string;
  note?: string;
}

export interface ChatNewsCard {
  id: string;
  title: string;
  url: string;
  publisher: string;
  publishedAt: string | null;
  recency: 'recent' | 'older' | 'undated';
  summary: string;
  category: string;
  categoryLabel: string;
  classification?: string;
  clusterSize?: number;
  imageUrl?: string | null;
}

export interface ChatProductCard {
  id: string;
  title: string;
  url: string;
  retailer: string;
  brand?: string | null;
  imageUrl?: string | null;
  snippet: string;
  priceInr: number | null;
  priceDisplay: string;
  priceVerified: boolean;
  rating?: number | null;
  reviewCount?: number | null;
  color?: string | null;
  material?: string | null;
  style?: string | null;
  size?: string | null;
  withinBudget: boolean | null;
  sourceEngine: string;
}

export interface ChatPaperCard {
  id: string;
  title: string;
  authors: string[];
  year: number | null;
  publishedAt: string | null;
  venue: string;
  source: string;
  abstract: string | null;
  doi: string | null;
  citationCount: number | null;
  openAccess: boolean;
  url: string;
  pdfUrl: string | null;
  publicationType: 'peer_reviewed' | 'preprint' | 'review' | 'meta_analysis' | 'other';
  peerReviewed: boolean;
}

export interface ChatComparisonData {
  title: string;
  columns: string[];
  rows: Array<{ aspect: string; values: string[] }>;
  prosCons?: Array<{ name: string; pros: string[]; cons: string[] }>;
  recommendation?: string;
}

export interface ChatDeepResearchMeta {
  question: string;
  subtopics: string[];
  stages: Array<{ step: string; detail: string; count?: number }>;
  confidence: 'high' | 'moderate' | 'low' | 'insufficient';
  sourceCount: number;
  uniqueDomains: number;
  peerReviewedCount: number;
  preprintCount: number;
  disagreements: string[];
  limitations: string[];
}

export interface ChatPaperDetailCard {
  title: string;
  authors: string[];
  year: number | null;
  venue: string;
  doi: string | null;
  url: string;
  pdfUrl: string | null;
  publicationType: string;
  peerReviewed: boolean;
  accessLevel: string;
  accessNote: string;
  researchQuestion: string;
  methodology: string;
  keyFindings: string[];
  limitations: string[];
  plainLanguageExplanation: string;
}

export interface ChatRichResult {
  intent: UnifiedIntentCategory;
  modeLabel?: string;
  deepResearch?: ChatDeepResearchMeta;
  news?: {
    label: string;
    items: ChatNewsCard[];
    categories: Array<{ id: string; label: string; count: number }>;
    sourcesChecked: string[];
  };
  shopping?: {
    query: string;
    budgetInr: number | null;
    merchantsQueried: string[];
    blockedMerchants: string[];
    products: ChatProductCard[];
    retailerLinks: ChatDiscoveryLink[];
    honestyNote: string;
  };
  academic?: {
    query: string;
    yearFrom?: number | null;
    yearTo?: number | null;
    discipline?: string | null;
    papers: ChatPaperCard[];
    discoveryLinks: ChatDiscoveryLink[];
    sourcesQueried: string[];
    peerReviewedCount: number;
    preprintCount: number;
    reviewCount: number;
  };
  comparison?: ChatComparisonData;
  paperDetail?: ChatPaperDetailCard;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  emotion?: EmotionKey;
  state?: SphereState;
  simulatedNote?: string;
  source?: 'simulation' | 'openrouter' | 'local';
  modelLabel?: string;
  task?: string;
  agent?: string;
  usedFallback?: boolean;
  isError?: boolean;
  memoryNote?: string;
  emotionAnalysis?: EmotionAnalysis;
  viaVoice?: boolean;
  language?: string;
  goalPlan?: GoalPlan;
  collaboration?: AgentCollaborationPlan;
  qualityReview?: QualityReview;
  transparency?: TransparencyBlock;
  sources?: ChatSourceItem[];
  searchNotice?: string | null;
  richResult?: ChatRichResult | null;
}

export interface ConversationThread {
  id: string;
  title: string;
  updatedAt: string;
  preview: string;
  messages: ChatMessage[];
}

export type MemoryCategory =
  | 'personal'
  | 'preferences'
  | 'conversations'
  | 'projects'
  | 'tasks'
  | 'reference';

export type MemorySourceType = 'explicit' | 'auto_extracted' | 'inferred' | 'migrated' | 'imported';

export type MemoryConflictStatus = 'none' | 'conflict' | 'resolved';

export type MemoryTableName =
  | 'memories'
  | 'personal_memories'
  | 'project_memories'
  | 'knowledge_memories'
  | 'user_preferences'
  | 'projects'
  | 'emotional_context_memories';

export interface MemoryItem {
  id: string;
  category: MemoryCategory;
  title: string;
  content: string;
  updatedAt: string;
  updatedAtIso?: string;
  createdAtIso?: string;
  sourceLabel: string;
  sourceType?: MemorySourceType;
  inferenceReason?: string;
  isSensitive?: boolean;
  userApproved?: boolean;
  importance?: number;
  retrievalCount?: number;
  version?: number;
  conflictStatus?: MemoryConflictStatus;
  conflictingWithId?: string | null;
  projectGoal?: string;
  projectDecisions?: string;
  projectProgress?: string;
  projectNextSteps?: string;
  confidence?: number;
  memoryTable?: MemoryTableName;
}

export interface PendingSensitiveMemory {
  category: MemoryCategory;
  title: string;
  content: string;
  projectGoal?: string;
  projectDecisions?: string;
  projectProgress?: string;
  projectNextSteps?: string;
  reason?: string;
}

export interface MemorySettings {
  autoMemoryExtraction: boolean;
  emotionalMemoryEnabled?: boolean;
  retentionDaysShortTerm?: number;
}

export interface ProjectTaskRecord {
  id: string;
  projectId: string;
  title: string;
  status: 'pending' | 'in_progress' | 'completed';
  priority: 'low' | 'medium' | 'high';
  notes: string;
  completedAtIso?: string | null;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface ProjectMemoryRecord {
  id: string;
  projectId: string;
  title: string;
  content: string;
  memoryType: 'decision' | 'requirement' | 'problem' | 'attempt' | 'progress' | 'note';
  importance: number;
  confidence: number;
  sourceType: MemorySourceType;
  sourceLabel: string;
  retrievalCount: number;
  version: number;
  conflictStatus: MemoryConflictStatus;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface ProjectRecord {
  id: string;
  name: string;
  purpose: string;
  requirements: string;
  goals: string;
  decisions: string;
  filesResources: string[];
  problems: string;
  previousAttempts: string;
  currentProgress: string;
  nextSteps: string;
  versionNumber: number;
  status: 'active' | 'paused' | 'completed' | 'archived';
  lastAccessedAtIso: string;
  createdAtIso: string;
  updatedAtIso: string;
  tasks: ProjectTaskRecord[];
  memories: ProjectMemoryRecord[];
}

export interface PersonalMemoryRecord {
  id: string;
  categorySlug: string;
  title: string;
  content: string;
  memoryKind: 'fact' | 'goal' | 'workflow' | 'instruction' | 'detail';
  isSensitive: boolean;
  userApproved: boolean;
  importance: number;
  confidence: number;
  sourceType: MemorySourceType;
  sourceLabel: string;
  inferenceReason?: string | null;
  retrievalCount: number;
  version: number;
  conflictStatus: MemoryConflictStatus;
  conflictingWithId?: string | null;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface KnowledgeMemoryRecord {
  id: string;
  categorySlug: string;
  title: string;
  content: string;
  knowledgeType: 'note' | 'research' | 'explanation' | 'reference' | 'concept' | 'summary';
  sourceReference?: string | null;
  summary?: string | null;
  importance: number;
  confidence: number;
  sourceType: MemorySourceType;
  sourceLabel: string;
  retrievalCount: number;
  version: number;
  conflictStatus: MemoryConflictStatus;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface UserPreferenceRecord {
  id: string;
  preferenceKey: string;
  category: 'communication' | 'learning' | 'emotional' | 'workflow' | 'general';
  label: string;
  value: string;
  rationale?: string | null;
  userApproved: boolean;
  importance: number;
  confidence: number;
  sourceType: MemorySourceType;
  sourceLabel: string;
  retrievalCount: number;
  version: number;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface EmotionalContextMemoryRecord {
  id: string;
  conversationId?: string | null;
  projectId?: string | null;
  /** Signal A: uncertain conversational cue */
  userEmotionCue: EmotionKey;
  userSecondaryEmotions: EmotionKey[];
  /** Signal B: JARVIS response intention */
  responseIntention: EmotionKey;
  /** Signal C: visual sphere expression */
  sphereExpression: EmotionKey;
  contextSummary: string;
  supportStyle?: string | null;
  wasHelpful?: boolean | null;
  isSensitive: boolean;
  isUncertainObservation: boolean;
  confidence: number;
  sourceType: MemorySourceType;
  expiresAtIso: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface EmotionalInteractionPatternRecord {
  id: string;
  patternKey: string;
  observation: string;
  preferredResponseStyle: string;
  evidenceCount: number;
  confidence: number;
  userApproved: boolean;
  dismissed: boolean;
  lastObservedAtIso: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface ConversationSummaryRecord {
  id: string;
  title: string;
  summary?: string | null;
  activeTask?: string | null;
  activeGoal?: string | null;
  temporaryInstructions?: string | null;
  recentSubjects: string[];
  emotionalTone?: string | null;
  status: string;
  messageCount: number;
  expiresAtIso?: string | null;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface MemoryVersionRecord {
  id: string;
  memoryTable: string;
  memoryId: string;
  versionNumber: number;
  snapshot: Record<string, unknown>;
  changeReason: string;
  changedBy: string;
  createdAtIso: string;
}

export interface MemoryTimelineEntry {
  id: string;
  memoryTable: MemoryTableName;
  category: string;
  title: string;
  preview: string;
  sourceType: MemorySourceType;
  sourceLabel: string;
  importance: number;
  retrievalCount: number;
  version: number;
  conflictStatus: MemoryConflictStatus;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface MemoryConflictRecord {
  memoryTable: MemoryTableName;
  currentId: string;
  currentTitle: string;
  currentContent: string;
  currentUpdatedAtIso: string;
  conflictingId: string;
  conflictingTitle: string;
  conflictingContent: string;
  conflictingUpdatedAtIso: string;
}

export interface MemoryCentreSnapshot {
  settings: {
    autoMemoryExtraction: boolean;
    emotionalMemoryEnabled: boolean;
    retentionDaysShortTerm: number;
  };
  counts: {
    personal: number;
    conversations: number;
    projects: number;
    projectTasksPending: number;
    knowledge: number;
    preferences: number;
    emotionalContext: number;
    emotionalPatterns: number;
    conflicts: number;
    legacy: number;
  };
  personalMemories: PersonalMemoryRecord[];
  knowledgeMemories: KnowledgeMemoryRecord[];
  userPreferences: UserPreferenceRecord[];
  projects: ProjectRecord[];
  conversations: ConversationSummaryRecord[];
  emotionalContextMemories: EmotionalContextMemoryRecord[];
  emotionalInteractionPatterns: EmotionalInteractionPatternRecord[];
  recentlyAdded: MemoryTimelineEntry[];
  frequentlyRetrieved: MemoryTimelineEntry[];
  timeline: MemoryTimelineEntry[];
  conflicts: MemoryConflictRecord[];
  categories: Array<{ id: string; slug: string; label: string; description: string; kind: string; isSystem: boolean }>;
}

export type AgentStatus = 'Active' | 'Local Ready' | 'Planned' | 'Standby' | 'Awaiting Integration';

export interface AgentActivityEntry {
  id: string;
  summary: string;
  timestamp: string;
}

export interface AgentProfile {
  id: string;
  name: string;
  iconKey:
    | 'sparkles'
    | 'search'
    | 'book'
    | 'mail'
    | 'globe'
    | 'check'
    | 'monitor'
    | 'eye'
    | 'code'
    | 'briefcase'
    | 'database'
    | 'palette'
    | 'graduation';
  description: string;
  status: AgentStatus;
  plannedCapability: string;
  tools?: string[];
  currentTask?: string;
  samplePrompt?: string;
  history: AgentActivityEntry[];
}

export interface ActivityEvent {
  id: string;
  kind:
    | 'interaction'
    | 'emotion'
    | 'state'
    | 'voice'
    | 'floating'
    | 'settings'
    | 'tool'
    | 'project'
    | 'agent'
    | 'error';
  title: string;
  detail: string;
  timestamp: string;
  emotion?: EmotionKey;
}

export interface OsReminder {
  id: string;
  title: string;
  dueAtMs: number;
  triggered: boolean;
  createdAtMs: number;
}

export interface OsNote {
  id: string;
  title: string;
  content: string;
  updatedAtIso: string;
}

export interface OsTodo {
  id: string;
  title: string;
  done: boolean;
  priority: 'low' | 'medium' | 'high';
  createdAtIso: string;
}

export interface GestureBinding {
  id: string;
  gesture: string;
  action: string;
  description: string;
  enabled: boolean;
}

// --- Autonomous Intelligence Architecture 1.0 ---

export type AutonomousTaskStatus =
  | 'queued'
  | 'awaiting_approval'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type AutonomousTaskKind =
  | 'research'
  | 'planning'
  | 'analysis'
  | 'document'
  | 'project_review'
  | 'quality_check'
  | 'reminder';

export type GoalCategory =
  | 'immediate_task'
  | 'long_term_project'
  | 'preference'
  | 'unfinished_work'
  | 'optional_improvement';

export type ApprovalRiskLevel = 'none' | 'sensitive' | 'external' | 'destructive' | 'security';

export interface CapabilityItem {
  key: string;
  label: string;
  available: boolean;
  runtime: 'browser' | 'server' | 'future-native';
  detail: string;
}

export interface SelfAwarenessSnapshot {
  online: boolean;
  openRouterConfigured: boolean;
  connectedModel: string;
  fallbackModel: string | null;
  localTtsReady: boolean;
  localTtsEngine: string;
  micPrivacyState: MicPrivacyState;
  micActive: boolean;
  wakeStandbyActive: boolean;
  masterMicEnabled: boolean;
  sphereState: SphereState;
  emotion: EmotionKey;
  availableAgents: string[];
  unavailableAgents: string[];
  availableTools: CapabilityItem[];
  runningTasksCount: number;
  awaitingApprovalCount: number;
  failedTasksCount: number;
  limitations: string[];
  capturedAtIso: string;
}

export interface SituationalContext {
  activeSection: NavSection;
  activeThreadTitle?: string | null;
  activeProjectName?: string | null;
  ongoingTaskTitle?: string | null;
  isAuthenticated: boolean;
  openRouterConfigured: boolean;
  online: boolean;
  recentErrorsCount?: number;
}

export interface AgentCollaborator {
  agent: string;
  role: string;
  inputNeeded: string;
}

export interface AgentCollaborationPlan {
  leadAgent: string;
  collaborators: AgentCollaborator[];
  multiAgent: boolean;
  coordinationReason: string;
  conflictGuard: string;
}

export interface GoalPlanStep {
  id: string;
  title: string;
  agent: string;
  requiresApproval: boolean;
  approvalReason?: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
}

export interface GoalPlan {
  id: string;
  objective: string;
  category: GoalCategory;
  essentialQuestions: string[];
  steps: GoalPlanStep[];
  collaboration: AgentCollaborationPlan;
  requiresApproval: boolean;
  riskLevel: ApprovalRiskLevel;
  approvalReason?: string;
  createdAtIso: string;
}

export interface QualityReview {
  relevant: 'pass' | 'warn';
  groundedInCapabilities: 'pass' | 'warn';
  taskComplete: 'pass' | 'partial' | 'unknown';
  missedRequirements: string[];
  toolsExecuted: string[];
  errorsDetected: string[];
  improvementNote: string;
  checkedAtIso: string;
}

export interface TransparencyBlock {
  knows: string[];
  infers: string[];
  uncertain: string[];
  doingNow: string[];
  completed: string[];
  requiresApproval: string[];
}

export interface AutonomousTaskRecord {
  id: string;
  title: string;
  prompt: string;
  kind: AutonomousTaskKind;
  status: AutonomousTaskStatus;
  progressNote: string;
  agent: string;
  collaborators: string[];
  requiresApproval: boolean;
  approvalReason?: string;
  riskLevel: ApprovalRiskLevel;
  delaySeconds?: number;
  createdAtIso: string;
  startedAtIso?: string;
  finishedAtIso?: string;
  dueAtIso?: string;
  executionModel?: string;
  resultSummary?: string;
  qualityReview?: QualityReview;
  error?: string;
  cancelledByUser?: boolean;
}

export interface ProactiveInsight {
  id: string;
  kind:
    | 'incomplete_task'
    | 'execution_failure'
    | 'improvement'
    | 'missing_info'
    | 'background_complete'
    | 'approval_needed';
  title: string;
  detail: string;
  requiresApproval: boolean;
  relatedTaskId?: string;
  createdAtIso: string;
}

export interface SelfImprovementProposal {
  id: string;
  category: 'recurring_error' | 'workflow' | 'integration' | 'task_failure' | 'interface';
  title: string;
  evidence: string;
  recommendation: string;
  approvalRequired: true;
  requiresBackupAndTests: true;
  createdAtIso: string;
}

export interface ClientSituationalState {
  online: boolean;
  activeSection: NavSection;
  activeThreadTitle?: string | null;
  micPrivacyState: MicPrivacyState;
  micActive: boolean;
  wakeStandbyActive: boolean;
  masterMicEnabled: boolean;
  sphereState: SphereState;
  emotion: EmotionKey;
}
