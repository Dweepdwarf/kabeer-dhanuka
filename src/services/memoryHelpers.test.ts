import test from 'node:test';
import assert from 'node:assert/strict';
import {
  containsSensitiveSecret,
  detectProjectContinuationIntent,
  findMatchingMemory,
  formatEmotionalMemoryContext,
  formatMemoriesForPrompt,
  formatProjectContinuityContext,
  isSensitivePersonalDetail,
  scoreWeightedMemory,
  selectMatchingProject,
  selectRelevantMemories,
  validateMemoryInput,
} from './memoryHelpers.ts';

test('containsSensitiveSecret catches API keys, passwords, tokens, and cards', () => {
  assert.equal(containsSensitiveSecret('My API key is sk-abcdefghijklmnop123456').hasSecret, true);
  assert.equal(containsSensitiveSecret('AIzaSyFakeKeyValue1234567890abcdef').hasSecret, true);
  assert.equal(containsSensitiveSecret('My password is supersecretpassword').hasSecret, true);
  assert.equal(containsSensitiveSecret('My favorite color is deep crimson').hasSecret, false);
  assert.equal(containsSensitiveSecret('Building a desktop companion with React').hasSecret, false);
});

test('isSensitivePersonalDetail flags private health/address/contact info without blocking normal preferences', () => {
  assert.equal(isSensitivePersonalDetail('personal', 'Medical note', 'I have asthma and take an inhaler'), true);
  assert.equal(isSensitivePersonalDetail('personal', 'Home address', 'I live at 42 Oak Street'), true);
  assert.equal(isSensitivePersonalDetail('personal', 'Birthday', 'My date of birth is May 12'), true);
  assert.equal(isSensitivePersonalDetail('preferences', 'Response style', 'Prefer concise direct replies'), false);
  assert.equal(isSensitivePersonalDetail('projects', 'JARVIS UI', 'Using matte black and purple sphere'), false);
});

test('validateMemoryInput blocks secrets and flags sensitive details requiring confirmation', () => {
  const blocked = validateMemoryInput({
    category: 'reference',
    title: 'Key',
    content: 'api key = sk-1234567890abcdef123456',
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.code, 'SECRET_BLOCKED');
  }

  const needsConfirm = validateMemoryInput({
    category: 'personal',
    title: 'Phone',
    content: 'My phone number is +1 555 234 5678',
  });
  assert.equal(needsConfirm.ok, true);
  if (needsConfirm.ok) {
    assert.equal(needsConfirm.requiresSensitiveConfirmation, true);
  }

  const confirmed = validateMemoryInput({
    category: 'personal',
    title: 'Phone',
    content: 'My phone number is +1 555 234 5678',
    confirmSensitive: true,
  });
  assert.equal(confirmed.ok, true);
  if (confirmed.ok) {
    assert.equal(confirmed.requiresSensitiveConfirmation, false);
  }
});

test('selectRelevantMemories retrieves only matching notes and respects budget', () => {
  const memories = [
    {
      id: '1',
      category: 'preferences' as const,
      title: 'Coffee order',
      content: 'Prefers iced oat latte with no sugar.',
      sourceLabel: 'Chat',
      updatedAt: 'Today',
    },
    {
      id: '2',
      category: 'projects' as const,
      title: 'JARVIS Desktop Companion',
      content: 'Building a personal AI desktop companion.',
      projectGoal: 'Voice + memory assistant on Windows 11',
      projectDecisions: 'Use Neon PostgreSQL with local SQLite and Drizzle ORM',
      projectProgress: 'Phase 1 OpenRouter chat completed',
      projectNextSteps: 'Verify Phase 2 memory retrieval',
      sourceLabel: 'Chat',
      updatedAt: 'Today',
    },
    {
      id: '3',
      category: 'tasks' as const,
      title: 'Grocery list',
      content: 'Buy bananas and spinach.',
      sourceLabel: 'Manual',
      updatedAt: 'Today',
    },
  ];

  const coffeeHits = selectRelevantMemories(memories, 'What coffee should I order?');
  assert.equal(coffeeHits.length, 1);
  assert.equal(coffeeHits[0].id, '1');

  const projectHits = selectRelevantMemories(memories, 'What are the next steps for my JARVIS project?');
  assert.equal(projectHits[0].id, '2');

  const formatted = formatMemoriesForPrompt(projectHits);
  assert.match(formatted, /Goal: Voice \+ memory assistant/);
  assert.match(formatted, /Next steps: Verify Phase 2 memory retrieval/);

  const unrelated = selectRelevantMemories(memories, 'Quantum tunneling equation');
  assert.equal(unrelated.length, 0);
});

test('findMatchingMemory matches existing memories for updates instead of duplicating', () => {
  const existing = [
    { id: 'm1', category: 'preferences' as const, title: 'Favorite Color', content: 'Blue' },
    { id: 'm2', category: 'projects' as const, title: 'JARVIS Desktop Companion', content: 'Phase 1' },
  ];

  assert.equal(
    findMatchingMemory(
      { category: 'preferences', title: 'favorite color', content: 'Deep crimson' },
      existing,
    )?.id,
    'm1',
  );

  assert.equal(
    findMatchingMemory(
      { category: 'projects', title: 'JARVIS Desktop Companion App', content: 'Phase 2' },
      existing,
    )?.id,
    'm2',
  );

  assert.equal(
    findMatchingMemory(
      { category: 'tasks', title: 'Buy headphones', content: 'Sony XM5' },
      existing,
    ),
    null,
  );
});

test('detectProjectContinuationIntent and selectMatchingProject resume the right project', () => {
  assert.equal(detectProjectContinuationIntent('Continue my project'), true);
  assert.equal(detectProjectContinuationIntent('Where did we leave off on the desktop app?'), true);
  assert.equal(detectProjectContinuationIntent('Tell me a joke about cats'), false);

  const nowIso = new Date().toISOString();
  const projects = [
    {
      id: 'p1',
      name: 'Voice Companion',
      purpose: 'Desktop assistant with OpenRouter',
      requirements: 'Windows 11 support',
      goals: 'Seamless voice UX',
      decisions: 'Use Neon PostgreSQL',
      problems: 'Mic permissions',
      previousAttempts: 'Tested browser API',
      currentProgress: 'Memory rebuild complete',
      nextSteps: 'Run verification tests',
      versionNumber: 3,
      status: 'active',
      tasks: [
        { title: 'Build schema', status: 'completed', priority: 'high', notes: '' },
        { title: 'Verify isolation', status: 'pending', priority: 'high', notes: '' },
      ],
      memories: [{ title: 'Key note', content: 'Keep 22 emotional states', memoryType: 'decision' }],
      lastAccessedAtIso: nowIso,
    },
    {
      id: 'p2',
      name: 'Recipe Organizer',
      purpose: 'Family cookbook web app',
      requirements: 'Search by ingredient',
      goals: 'Save weekend dishes',
      decisions: '',
      problems: '',
      previousAttempts: '',
      currentProgress: 'Wireframe drafted',
      nextSteps: 'Pick font pairing',
      versionNumber: 1,
      status: 'active',
      tasks: [],
      memories: [],
      lastAccessedAtIso: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(),
    },
  ];

  const resumed = selectMatchingProject(projects, 'Continue my project');
  assert.equal(resumed?.id, 'p1');
  const recipe = selectMatchingProject(projects, 'What is next on my Recipe Organizer?');
  assert.equal(recipe?.id, 'p2');

  const block = formatProjectContinuityContext(resumed!);
  assert.match(block, /Voice Companion/);
  assert.match(block, /Completed tasks \(1\): Build schema/);
  assert.match(block, /Pending tasks \(1\): Verify isolation/);
});

test('formatEmotionalMemoryContext frames cues as tentative and excludes unapproved low-evidence patterns', () => {
  const empty = formatEmotionalMemoryContext([], [
    {
      observation: 'Once asked for brief answers',
      preferredResponseStyle: 'Keep replies short',
      userApproved: false,
      evidenceCount: 1,
    },
  ]);
  assert.equal(empty, '');

  const block = formatEmotionalMemoryContext(
    [
      {
        userEmotionCue: 'frustration',
        responseIntention: 'calmness',
        contextSummary: 'Appeared frustrated while debugging build errors',
        confidence: 0.6,
      },
    ],
    [
      {
        observation: 'Prefers direct steps when debugging',
        preferredResponseStyle: 'Give direct, practical steps',
        userApproved: true,
        evidenceCount: 2,
      },
    ],
  );
  assert.match(block, /tentative observations/i);
  assert.match(block, /NEVER permanent psychological labels/i);
  assert.match(block, /Give direct, practical steps/);
});

test('scoreWeightedMemory boosts higher-importance and frequently retrieved matching items', () => {
  const nowIso = new Date().toISOString();
  const low = scoreWeightedMemory({
    title: 'Neon PostgreSQL setup',
    content: 'Database notes',
    importance: 0.3,
    retrievalCount: 0,
    updatedAtIso: nowIso,
    query: 'Neon PostgreSQL',
  });
  const high = scoreWeightedMemory({
    title: 'Neon PostgreSQL setup',
    content: 'Database notes',
    importance: 0.95,
    retrievalCount: 8,
    updatedAtIso: nowIso,
    query: 'Neon PostgreSQL',
  });
  assert.ok(high > low);
});
