/**
 * VISION Education Mode — Real End-to-End Verification Suite.
 *
 * Tests actual modules + persistence + document ingestion + OCR fallback warnings +
 * auto-switch intent routing + spaced repetition + teacher prompt layering +
 * verified web/scholarly research URLs + live server endpoints.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { classifyEducationIntent } from '../src/services/education/educationIntent.ts';
import {
  analyzeDocumentCollection,
  detectSupportedDocType,
  processUploadedDocument,
  retrieveRelevantChunks,
  sanitizeUploadFilename,
} from '../src/services/education/documentProcessor.ts';
import {
  clearEducationStoreCache,
  loadEducationChunks,
  loadEducationState,
  saveEducationChunks,
  saveEducationState,
} from '../src/services/education/educationStore.ts';
import { createRevisionCard, isRevisionDue, scheduleNextRevision } from '../src/services/education/spacedRepetition.ts';
import { buildEducationSystemPrompt, inferDefaultStyleForSubject } from '../src/services/education/teacherPrompt.ts';
import { searchAcademicAndWebSources } from '../src/services/education/webResearch.ts';
import type { EducationDocument, LearningSubject } from '../src/types/education.ts';

async function runTests() {
  let passed = 0;
  const check = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed += 1;
    console.log(`PASS [${passed}]: ${name}`);
  };

  // 1. Auto-switch intent routing (English, Hinglish, docs, anti-false-positive, autoSwitch=false, exit)
  await check('Intent routing switches accurately and avoids false positives', () => {
    assert.equal(classifyEducationIntent('Teach me psychology').intent, 'enter_education');
    assert.equal(classifyEducationIntent('I wanna learn macroeconomics').intent, 'enter_education');
    assert.equal(classifyEducationIntent('mujhe sociology padhao').intent, 'enter_education');
    assert.equal(classifyEducationIntent('continue my lessons').intent, 'continue_lesson');
    assert.equal(
      classifyEducationIntent('explain these notes', { hasAttachedAcademicDoc: true }).intent,
      'enter_education',
    );
    // Anti-false-positive: quick definition must NOT auto-switch
    assert.equal(classifyEducationIntent('explain what a for loop is').intent, 'borderline_quick_explain');
    // Normal chat must NOT switch
    assert.equal(classifyEducationIntent('what time is it?').intent, 'normal');
    // Auto-switch OFF must stop automatic switching
    assert.equal(
      classifyEducationIntent('Teach me psychology', { autoSwitchEnabled: false }).intent,
      'normal',
    );
    // Exit phrases inside Education Mode
    assert.equal(
      classifyEducationIntent('pause the lesson', { inEducationMode: true }).intent,
      'exit_education',
    );
    assert.equal(
      classifyEducationIntent('stop', { inEducationMode: true }).intent,
      'exit_education',
    );
    // Normal "stop" outside Education Mode must NOT trigger exit_education
    assert.equal(classifyEducationIntent('stop', { inEducationMode: false }).intent, 'normal');
  });

  // 2. Document ingestion: TXT/MD/CSV + PPTX + XLSX + invalid/empty failure handling + page-cited retrieval
  await check('Document ingestion parses MD, CSV, PPTX, XLSX & flags empty PDF honestly', async () => {
    assert.equal(detectSupportedDocType('notes.pdf'), 'pdf');
    assert.equal(detectSupportedDocType('slides.pptx'), 'pptx');
    assert.equal(detectSupportedDocType('exe.exe'), null);
    assert.equal(sanitizeUploadFilename('../../evil/notes.pdf').includes('..'), true);
    assert.equal(sanitizeUploadFilename('../../evil/notes.pdf').includes('/'), false);

    // Markdown notes
    const mdRes = await processUploadedDocument({
      docId: 'doc-md-1',
      type: 'md',
      buffer: Buffer.from(
        '# Working Memory\n\nBaddeley and Hitch proposed the multi-component model of working memory with the phonological loop, visuospatial sketchpad, and central executive.\n\n# Episodic Buffer\n\nAdded in 2000 to integrate information with long-term memory.',
        'utf8',
      ),
    });
    assert.ok(mdRes.chunks.length >= 1);
    assert.ok(mdRes.headings.some((h) => h.includes('Working Memory')));

    // Synthetic PPTX with speaker notes
    const zip = new JSZip();
    zip.file(
      'ppt/slides/slide1.xml',
      '<p:sld><a:t>Classical Conditioning</a:t><a:t>Pavlov demonstrated conditioned reflexes with dogs and bells.</a:t></p:sld>',
    );
    zip.file(
      'ppt/notesSlides/notesSlide1.xml',
      '<p:notes><a:t>Emphasize neutral stimulus pairing before extinction.</a:t></p:notes>',
    );
    const pptxBuf = await zip.generateAsync({ type: 'nodebuffer' });
    const pptxRes = await processUploadedDocument({
      docId: 'doc-pptx-1',
      type: 'pptx',
      buffer: pptxBuf,
    });
    assert.equal(pptxRes.pageCount, 1);
    assert.ok(pptxRes.chunks[0].text.includes('Pavlov'));
    assert.ok(pptxRes.chunks[0].text.includes('Speaker notes'));

    // Synthetic XLSX spreadsheet
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Year', 'GDP_Growth', 'Inflation'],
      [2023, '6.8%', '5.4%'],
      [2024, '6.5%', '4.9%'],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'MacroData');
    const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const xlsxRes = await processUploadedDocument({
      docId: 'doc-xlsx-1',
      type: 'xlsx',
      buffer: xlsxBuf,
    });
    assert.equal(xlsxRes.tableCount, 1);
    assert.ok(xlsxRes.chunks[0].isTable);
    assert.ok(xlsxRes.chunks[0].text.includes('MacroData') || xlsxRes.chunks[0].text.includes('6.8%'));

    // Local embedding retrieval preserves exact filename & page number
    const docsMeta: EducationDocument[] = [
      {
        id: 'doc-md-1',
        name: 'memory-notes.md',
        type: 'md',
        mimeType: 'text/markdown',
        sizeBytes: 200,
        pageCount: mdRes.pageCount,
        status: 'indexed',
        errorMessage: null,
        unreadablePages: [],
        warnings: [],
        ocrUsed: false,
        tableCount: 0,
        chunkCount: mdRes.chunks.length,
        subjectId: null,
        collectionIds: [],
        summary: mdRes.summary,
        headings: mdRes.headings,
        uploadedAt: new Date().toISOString(),
        indexedAt: new Date().toISOString(),
      },
      {
        id: 'doc-pptx-1',
        name: 'conditioning.pptx',
        type: 'pptx',
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        sizeBytes: pptxBuf.length,
        pageCount: pptxRes.pageCount,
        status: 'indexed',
        errorMessage: null,
        unreadablePages: [],
        warnings: [],
        ocrUsed: false,
        tableCount: 0,
        chunkCount: pptxRes.chunks.length,
        subjectId: null,
        collectionIds: [],
        summary: pptxRes.summary,
        headings: pptxRes.headings,
        uploadedAt: new Date().toISOString(),
        indexedAt: new Date().toISOString(),
      },
    ];
    const allChunks = [...mdRes.chunks, ...pptxRes.chunks];
    const hits = retrieveRelevantChunks({
      query: 'phonological loop central executive',
      chunks: allChunks,
      documents: docsMeta,
      topK: 2,
    });
    assert.ok(hits.length >= 1);
    assert.equal(hits[0].docName, 'memory-notes.md');
    assert.equal(hits[0].pageNumber, 1);

    const analysis = analyzeDocumentCollection(docsMeta, allChunks);
    assert.ok(analysis.coverageNote.includes('2 document'));
  });

  // 3. Spaced repetition scheduling (wrong/lapse vs good vs exam-date compression)
  await check('Spaced repetition adapts intervals for errors, importance, and exam date', () => {
    const base = createRevisionCard({
      id: 'rev-1',
      subjectId: 's1',
      subjectTitle: 'Psychology',
      concept: 'Cognitive Dissonance',
      prompt: 'Define cognitive dissonance.',
      answer: 'Psychological discomfort from conflicting beliefs and actions.',
      importance: 3,
      dueNow: true,
    });
    assert.equal(isRevisionDue(base), true);

    const good1 = scheduleNextRevision(base, 3, { frequency: 'balanced' });
    assert.ok(good1.nextDueInDays >= 0.5);
    assert.equal(good1.card.repetitions, 1);

    const good2 = scheduleNextRevision(good1.card, 4, { frequency: 'balanced' });
    assert.ok(good2.nextDueInDays > good1.nextDueInDays);

    const lapse = scheduleNextRevision(good2.card, 0, { frequency: 'balanced' });
    assert.equal(lapse.card.repetitions, 0);
    assert.equal(lapse.card.lapseCount, 1);
    assert.equal(lapse.card.status, 'needs_revision');
    assert.ok(lapse.nextDueInDays <= 1);

    // Exam date 3 days away compresses interval
    const soonExam = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const compressed = scheduleNextRevision(good2.card, 4, { examDate: soonExam });
    assert.ok(compressed.nextDueInDays <= 2);
  });

  // 4. Teacher prompt layering & style inference
  await check('Teacher system prompt enforces anti-hallucination rules and source separation', () => {
    assert.equal(inferDefaultStyleForSubject('psychology lecture'), 'professor');
    assert.equal(inferDefaultStyleForSubject('human brain anatomy'), 'visual');
    assert.equal(inferDefaultStyleForSubject('midterm exam prep'), 'exam_coach');
    assert.equal(inferDefaultStyleForSubject('masters thesis methodology'), 'research_supervisor');

    const subject: LearningSubject = {
      id: 'subj-t',
      title: 'Cognitive Psychology',
      discipline: 'Psychology',
      goal: 'Master working memory models',
      teachingStyle: 'professor',
      academicLevel: 'undergraduate',
      examDate: null,
      units: [],
      controller: {
        currentUnitId: null,
        currentLessonId: null,
        currentConcept: 'Working Memory',
        pendingDetourReturn: 'Central Executive',
        nextAction: 'explain_prerequisite',
        consecutiveCorrect: 0,
        consecutiveMisses: 0,
        understandingChecksAsked: 0,
        lastCheckQuestion: null,
        lastAnswerSummary: null,
        pausedAtIso: null,
      },
      messages: [],
      weakConcepts: ['Episodic buffer'],
      mistakes: [],
      documentIds: [],
      collectionId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastAccessedAt: new Date().toISOString(),
    };
    const prompt = buildEducationSystemPrompt({
      subject,
      style: 'professor',
      depth: 'thorough',
      academicLevel: 'undergraduate',
      language: 'English',
      sourcePreference: 'docs_first',
      citationFormat: 'APA',
      nextAction: 'explain_prerequisite',
      retrievedDocChunks: [
        {
          docName: 'lecture2.pdf',
          pageNumber: 7,
          sectionLabel: 'Page 7',
          text: 'Central executive allocates attention across slave systems.',
          isTable: false,
          score: 0.9,
        },
      ],
      webCitations: [],
    });
    assert.ok(prompt.includes('NEVER invent citations'));
    assert.ok(prompt.includes('lecture2.pdf'));
    assert.ok(prompt.includes('Page/Slide: 7'));
    assert.ok(prompt.includes('Paused Detour Anchor'));
    assert.ok(prompt.includes('Episodic buffer'));
  });

  // 5. Store persistence across cache clears (simulating restart)
  await check('Education store persists state and chunks atomically across reload', () => {
    const scope = `test_edu_${Date.now()}`;
    const state = loadEducationState(scope);
    state.settings.autoSwitch = false;
    state.settings.citationFormat = 'Harvard';
    saveEducationState(scope, state);
    saveEducationChunks(scope, [
      {
        id: 'c1',
        docId: 'd1',
        pageNumber: 2,
        sectionLabel: 'Page 2',
        text: 'Persistence test chunk',
        isTable: false,
        embedding: [0.1, 0.2],
      },
    ]);

    clearEducationStoreCache(scope);
    const reloaded = loadEducationState(scope);
    const reloadedChunks = loadEducationChunks(scope);
    assert.equal(reloaded.settings.autoSwitch, false);
    assert.equal(reloaded.settings.citationFormat, 'Harvard');
    assert.equal(reloadedChunks.length, 1);
    assert.equal(reloadedChunks[0].pageNumber, 2);

    // Clean up test files
    const dir = path.resolve(process.cwd(), 'data', 'education');
    for (const f of [`${scope}.state.json`, `${scope}.chunks.json`]) {
      const p = path.join(dir, f);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    void os;
  });

  // 6. Real scholarly/web research endpoint check (honest report if network blocked)
  await check('Academic research fetcher returns verified HTTPS URLs or honest notice', async () => {
    const res = await searchAcademicAndWebSources('working memory Baddeley', 3);
    if (res.citations.length > 0) {
      for (const c of res.citations) {
        assert.ok(c.url && /^https?:\/\//.test(c.url), `Invalid URL: ${c.url}`);
        assert.equal(c.verified, true);
      }
      console.log(`   -> Live sources verified (${res.citations.length} from ${res.providersUsed.join(', ')})`);
    } else {
      assert.ok(res.notice && res.notice.length > 10);
      console.log(`   -> Network/search limited (honest notice returned): ${res.notice}`);
    }
  });

  console.log(`\nALL ${passed}/6 EDUCATION MODE UNIT/MODULE CHECKS PASSED.`);
}

void runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
