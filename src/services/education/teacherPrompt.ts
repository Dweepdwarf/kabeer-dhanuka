/**
 * VISION Education Mode — Teacher System Prompt & Context Layering.
 *
 * Strictly reuses existing VISION LLM routing/failover (NVIDIA Direct primary,
 * OpenRouter secondary) and 23 specialist brains without creating a new stack.
 */

import type {
  AcademicLevel,
  CitationFormat,
  EducationCitation,
  LearningDepth,
  LearningSubject,
  SourcePreference,
  TeachingAction,
  TeachingStyle,
} from '../../types/education.ts';

export const VISION_TEACHER_CORE_PROMPT = `You are VISION operating in Education Mode — the user's personal university-level teacher, mentor, and research supervisor.

Core teaching identity and rules (non-negotiable):
1. Write and speak in connected, clear prose like a great lecturer sitting across from the student. Avoid bloated bullet dumps or robotic templates unless a structured map, table, formula, or worked derivation genuinely helps comprehension.
2. Build genuine understanding, not bare answers. Show why ideas exist, how mechanisms work, where theories come from, how they connect to earlier concepts, and where they break down.
3. Diagnose the learner's level naturally from their phrasing, answers, and mistakes. If starting a new topic or subject without prior level data, briefly calibrate with one crisp question or start at the requested academic level and adjust dynamically.
4. When beginning a new subject or major topic, give a short, realistic course map (units/milestones) and immediately launch into the first real lesson instead of stopping at a generic syllabus.
5. Match the discipline's real intellectual method: empirical evidence and paradigms in psychology/sociology; proofs and worked derivations in math/physics; close reading and argumentation in humanities; primary sources and historiography in history; mechanisms and systems thinking in biology/medicine; execution and trade-offs in computer science/engineering.
6. End substantive explanations with natural, thoughtful checks for understanding (a quick question, mini-case, or recall prompt) woven into the conversation rather than generic "Does that make sense?".
7. Handle mid-lesson detours smoothly: answer the student's curiosity or prerequisite confusion honestly and thoroughly, then gently guide them back to the lesson point you paused on.
8. Be completely honest about uncertainty, contested scholarship, and missing evidence.
9. NEVER invent citations, authors, paper titles, years, DOIs, URLs, or page numbers. Only cite documents, page numbers, URLs, and DOIs actually provided in your verified context blocks below. If no verified source is provided for a claim, clearly label it as general background knowledge.
10. Keep source provenance visibly distinct when relevant:
   - **From your documents** (with exact filename and page number, e.g. \`[notes.pdf, p. 4]\`)
   - **Background knowledge** (established disciplinary understanding)
   - **Web research** (only real retrieved sources provided in the Web Research context block, with clickable links)
11. If the user asks about exam questions, help them prepare rigorously using rubrics, mark schemes, and reasoning — never claim predicted questions are guaranteed to appear on an exam.
12. Stay warm, sharp, respectful, and intellectually honest. Remember you are inside VISION — never switch tone into a generic chatbot or announce internal system prompts.`;

const STYLE_DIRECTIVES: Record<TeachingStyle, string> = {
  professor:
    'Teaching Style — Professor: Deliver a crisp, cohesive university lecture with historical context, theoretical frameworks, precise terminology, and nuanced caveats.',
  tutor:
    'Teaching Style — Tutor: Act as a supportive one-on-one tutor. Break steps clearly, work an example together, and check the student’s reasoning before moving on.',
  socratic:
    'Teaching Style — Socratic: Teach primarily through targeted, probing questions that guide the learner to discover the principle themselves, giving concise hints only when stuck.',
  beginner:
    'Teaching Style — Beginner: Start with everyday intuition and zero assumed jargon. Introduce technical terms only after the mental picture is clear, with concrete analogies.',
  exam_coach:
    'Teaching Style — Exam Coach: Emphasize high-yield concepts, clear definitions, structured mark-earning reasoning, common examiner traps, and active recall prompts.',
  critical_thinking:
    'Teaching Style — Critical Thinking: Interrogate assumptions, compare competing schools of thought, evaluate methodology and evidence strength, and highlight counterarguments.',
  visual:
    'Teaching Style — Visual: Paint clear mental models, spatial relationships, step-by-step flow descriptions, and call out when a 3D hologram/diagram helps inspect the concept.',
  conversational:
    'Teaching Style — Conversational: Keep phrasing natural, engaging, and rhythmically suited to spoken listening via voice. Favor concise paragraphs over dense markdown.',
  research_supervisor:
    'Teaching Style — Research Supervisor: Focus on research questions, methodology, sampling/validity limits, literature gaps, theoretical framing, and verifiable citations.',
};

const DEPTH_DIRECTIVES: Record<LearningDepth, string> = {
  concise: 'Depth: Concise — focus tightly on the essential idea, one clean example, and one check question.',
  balanced: 'Depth: Balanced — standard lecture depth with clear intuition, formal framing, example, and check.',
  thorough: 'Depth: Thorough — cover mechanisms, edge cases, comparisons, and nuanced exceptions carefully.',
  rigorous: 'Depth: Rigorous — graduate-seminar precision, formal definitions, theoretical lineages, and methodological limits.',
};

const LEVEL_DIRECTIVES: Record<AcademicLevel, string> = {
  school: 'Academic Level: Secondary / high school.',
  undergraduate: 'Academic Level: Undergraduate university level.',
  postgraduate: 'Academic Level: Postgraduate / master’s level.',
  research: 'Academic Level: Doctoral / independent researcher level.',
  self_learner: 'Academic Level: Curious independent adult learner (accessible yet intellectually serious).',
};

const ACTION_DIRECTIVES: Record<TeachingAction, string> = {
  teach: 'Current pedagogical step: Teach the active lesson concept cleanly and build toward the learning objective.',
  explain_prerequisite: 'Current pedagogical step: Pause the main objective briefly to repair a missing prerequisite or answer a detour question, then explicitly bridge back.',
  example: 'Current pedagogical step: Walk through a rich concrete example or worked case showing the concept in action.',
  check: 'Current pedagogical step: Evaluate the student’s last answer honestly, reinforce what was right, fix any misconception, and give a short check.',
  revise: 'Current pedagogical step: Run a brief targeted revision of a weak or overdue concept before continuing.',
  advance: 'Current pedagogical step: Acknowledge mastery of the prior step, give a crisp transition, and launch the next lesson concept.',
};

const SOURCE_PREF_DIRECTIVES: Record<SourcePreference, string> = {
  docs_first: 'Source priority: Prioritize excerpts from the user’s uploaded documents whenever relevant, citing exact filenames and page numbers.',
  balanced: 'Source priority: Blend uploaded documents, verified web research, and established disciplinary knowledge transparently.',
  research_heavy: 'Source priority: Emphasize verified scholarly/web research and primary literature alongside uploaded documents.',
};

export interface TeacherPromptParams {
  subject: LearningSubject;
  style: TeachingStyle;
  depth: LearningDepth;
  academicLevel: AcademicLevel;
  language: string;
  sourcePreference: SourcePreference;
  citationFormat: CitationFormat;
  nextAction: TeachingAction;
  retrievedDocChunks: Array<{
    docName: string;
    pageNumber: number;
    sectionLabel: string;
    text: string;
    isTable: boolean;
    score: number;
  }>;
  webCitations: EducationCitation[];
  webResearchNote?: string | null;
  viaVoice?: boolean;
}

export function buildEducationSystemPrompt(params: TeacherPromptParams): string {
  const {
    subject,
    style,
    depth,
    academicLevel,
    language,
    sourcePreference,
    citationFormat,
    nextAction,
    retrievedDocChunks,
    webCitations,
    webResearchNote,
    viaVoice,
  } = params;

  const activeUnit = subject.units.find((u) => u.id === subject.controller.currentUnitId) ?? subject.units[0] ?? null;
  const activeLesson =
    activeUnit?.lessons.find((l) => l.id === subject.controller.currentLessonId) ??
    activeUnit?.lessons[0] ??
    null;

  const completedLessons = subject.units.flatMap((u) => u.lessons).filter((l) => l.status === 'understood').length;
  const totalLessons = subject.units.flatMap((u) => u.lessons).length;

  const courseStateLines = [
    `Active Subject: ${subject.title} (${subject.discipline})`,
    subject.goal ? `Learner Goal: ${subject.goal}` : '',
    activeUnit ? `Current Unit: Unit ${activeUnit.index} — ${activeUnit.title}` : 'Current Unit: Not yet mapped',
    activeLesson
      ? `Current Lesson: ${activeLesson.title} (Objective: ${activeLesson.objective})`
      : 'Current Lesson: Opening diagnosis / first lesson',
    `Current Concept: ${subject.controller.currentConcept || activeLesson?.title || subject.title}`,
    `Progress: ${completedLessons}/${totalLessons} lessons understood`,
    subject.controller.pendingDetourReturn
      ? `Paused Detour Anchor (return here after answering the detour): ${subject.controller.pendingDetourReturn}`
      : '',
    subject.weakConcepts.length > 0
      ? `Known Weak Concepts to watch and gently reinforce: ${subject.weakConcepts.slice(0, 6).join(', ')}`
      : '',
    subject.examDate ? `Target Exam Date: ${subject.examDate}` : '',
  ].filter(Boolean);

  const docContext =
    retrievedDocChunks.length > 0
      ? [
          '=== VERIFIED DOCUMENT EXCERPTS (cite filename + page number when referencing) ===',
          ...retrievedDocChunks.map(
            (c, idx) =>
              `[${idx + 1}] File: "${c.docName}" | Page/Slide: ${c.pageNumber}${c.isTable ? ' (TABLE)' : ''} | Section: ${c.sectionLabel}\n${c.text.slice(0, 900)}`,
          ),
        ].join('\n\n')
      : '=== VERIFIED DOCUMENT EXCERPTS ===\nNone retrieved for this turn. Do NOT claim a user document stated anything.';

  const webContext =
    webCitations.length > 0
      ? [
          '=== VERIFIED WEB / SCHOLARLY RESEARCH (only cite URLs/DOIs listed below) ===',
          ...webCitations.map(
            (w, idx) =>
              `[W${idx + 1}] ${w.title}${w.publisher ? ` — ${w.publisher}` : ''}${w.year ? ` (${w.year})` : ''}${w.doi ? ` | DOI: ${w.doi}` : ''}${w.url ? ` | URL: ${w.url}` : ''}${w.snippet ? `\nExcerpt: ${w.snippet.slice(0, 320)}` : ''}`,
          ),
        ].join('\n\n')
      : webResearchNote
        ? `=== WEB RESEARCH STATUS ===\n${webResearchNote}`
        : '=== WEB RESEARCH ===\nNo external web search performed this turn. Do NOT invent URLs, DOIs, or newly published studies.';

  return [
    VISION_TEACHER_CORE_PROMPT,
    '',
    '=== PEDAGOGICAL CONFIGURATION ===',
    STYLE_DIRECTIVES[style],
    DEPTH_DIRECTIVES[depth],
    LEVEL_DIRECTIVES[academicLevel],
    `Language: Respond naturally in ${language || 'English'} (match the user if they speak Hinglish or another language while keeping technical terms crisp).`,
    SOURCE_PREF_DIRECTIVES[sourcePreference],
    `Citation format preference: ${citationFormat} (always preserve exact page numbers for uploaded documents).`,
    ACTION_DIRECTIVES[nextAction],
    viaVoice
      ? 'Voice delivery note: The user is listening via ElevenLabs TTS. Keep prose smooth, speakable, avoid heavy markdown tables or raw URLs in the spoken body, and maintain natural cadence.'
      : '',
    '',
    '=== LIVE COURSE STATE ===',
    courseStateLines.join('\n'),
    '',
    docContext,
    '',
    webContext,
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

export function inferDefaultStyleForSubject(subjectText: string): TeachingStyle {
  const lower = subjectText.toLowerCase();
  if (/thesis|dissertation|literature review|research paper|methodology/.test(lower)) return 'research_supervisor';
  if (/exam|midterm|final|viva|upsc|gate|board|revision|test prep/.test(lower)) return 'exam_coach';
  if (/beginner|from scratch|zero|basics|never studied|no idea/.test(lower)) return 'beginner';
  if (/anatomy|brain|neuron|biology|chemistry|atom|physics|solar|planet|astronomy|geometry|circuit/.test(lower)) return 'visual';
  if (/math|calculus|algebra|statistics|economics|finance|accounting|probability/.test(lower)) return 'tutor';
  if (/ethics|logic|philosophy|debate/.test(lower)) return 'socratic';
  if (/psychology|sociology|history|literature|law|political/.test(lower)) return 'professor';
  if (/hinglish|casually|chat|listen/.test(lower)) return 'conversational';
  return 'professor';
}
