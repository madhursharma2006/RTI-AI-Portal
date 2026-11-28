import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizePublicTimeline } from '../lib/track.js';
import { normalizeAiAnalysis, ruleBasedAnalyze } from '../lib/ai.js';

// --- Finding A: sanitizePublicTimeline ---

test('sanitizePublicTimeline strips rejection reasons, officer names, AI info, and precedent IDs', () => {
  const internal = [
    { at: '2026-11-01T10:00:00.000Z', status: 'submitted', note: 'Application received', internalId: 1 },
    { at: '2026-11-01T10:00:00.000Z', status: 'under_review', note: 'Routed to Finance & Treasury by AI triage (rules, 25% confidence)' },
    { at: '2026-11-02T10:00:00.000Z', status: 'under_review', note: 'Routed to Public Works based on similar past RTI RTI-2025-0003' },
    { at: '2026-11-03T10:00:00.000Z', status: 'responded', note: 'Response approved and sent by PIO, Dr. Secret Officer' },
    { at: '2026-11-04T10:00:00.000Z', status: 'rejected', note: 'Rejected: Contains personal bank details under Sec 8(1)(j)' },
  ];

  const pub = sanitizePublicTimeline(internal);
  assert.equal(pub.length, 5);

  const serialized = JSON.stringify(pub);
  assert.doesNotMatch(serialized, /25%|confidence|rules|RTI-2025-0003|Dr\. Secret Officer|bank details|8\(1\)\(j\)|internalId/i);

  assert.deepEqual(pub, [
    { at: '2026-11-01T10:00:00.000Z', status: 'submitted', note: 'Application received' },
    { at: '2026-11-01T10:00:00.000Z', status: 'under_review', note: 'Assigned to department for review' },
    { at: '2026-11-02T10:00:00.000Z', status: 'under_review', note: 'Assigned to department for review' },
    { at: '2026-11-03T10:00:00.000Z', status: 'responded', note: 'Response issued' },
    { at: '2026-11-04T10:00:00.000Z', status: 'rejected', note: 'Application rejected' },
  ]);
});

test('sanitizePublicTimeline preserves Section 6(3) transfer milestone and chronological ordering', () => {
  const internal = [
    { at: '2026-11-05T12:00:00.000Z', status: 'responded', note: 'Response approved and sent by PIO, Health' },
    { at: '2026-11-01T08:00:00.000Z', status: 'submitted', note: 'Application received' },
    { at: '2026-11-02T09:00:00.000Z', status: 'under_review', note: 'Transferred from Finance & Treasury to Health & Family Welfare under Section 6(3)' },
  ];

  const pub = sanitizePublicTimeline(internal);
  assert.deepEqual(pub, [
    { at: '2026-11-01T08:00:00.000Z', status: 'submitted', note: 'Application received' },
    { at: '2026-11-02T09:00:00.000Z', status: 'under_review', note: 'Transferred under Section 6(3)' },
    { at: '2026-11-05T12:00:00.000Z', status: 'responded', note: 'Response issued' },
  ]);
  assert.doesNotMatch(JSON.stringify(pub), /Finance & Treasury|Health & Family Welfare|PIO/);
});

test('sanitizePublicTimeline handles non-arrays and malformed entries safely', () => {
  assert.deepEqual(sanitizePublicTimeline(null), []);
  assert.deepEqual(sanitizePublicTimeline('bad'), []);
  assert.deepEqual(sanitizePublicTimeline({}), []);

  const messy = [
    null,
    'string',
    [],
    { status: 'submitted', note: 'missing timestamp' },
    { at: 'not-a-date', status: 'submitted', note: 'bad timestamp' },
    { at: '2026-11-01T08:00:00.000Z', status: 'weird_status', note: 12345 },
  ];
  assert.deepEqual(sanitizePublicTimeline(messy), [
    { at: '2026-11-01T08:00:00.000Z', status: 'under_review', note: 'Assigned to department for review' },
  ]);
});

// --- Finding B: normalizeAiAnalysis ---

test('normalizeAiAnalysis preserves valid AI output cleanly', () => {
  const fallback = ruleBasedAnalyze({ subject: 'Hospital medicine stock', description: 'Please share vaccine stock at clinic' });
  const raw = {
    departmentId: 'health',
    category: 'Medical Supplies',
    priority: 'normal',
    summary: 'Requests medicine and vaccine stock details at the clinic.',
    keywords: ['medicine', 'vaccine', 'clinic'],
    confidence: 88,
    exemptionFlag: null,
    isValidRequest: true,
    extraUntrustedField: 'ignored',
  };

  const out = normalizeAiAnalysis(raw, fallback);
  assert.deepEqual(out, {
    departmentId: 'health',
    category: 'Medical Supplies',
    priority: 'normal',
    summary: 'Requests medicine and vaccine stock details at the clinic.',
    keywords: ['medicine', 'vaccine', 'clinic'],
    confidence: 88,
    exemptionFlag: null,
    isValidRequest: true,
    engine: 'claude',
  });
  assert.equal('extraUntrustedField' in out, false);
});

test('normalizeAiAnalysis falls back safely for null, arrays, primitives, and invalid departmentId', () => {
  const fallback = ruleBasedAnalyze({ subject: 'Road pothole repair', description: 'Status of road tender and contractor' });

  for (const bad of [null, undefined, [], 'string', 42, { departmentId: 'unknown_dept', keywords: 'bad' }]) {
    const out = normalizeAiAnalysis(bad, fallback);
    assert.deepEqual(out, fallback);
    assert.equal(out.engine, 'rules');
  }
});

test('normalizeAiAnalysis guarantees keywords is always an array of <= 6 bounded strings', () => {
  const fallback = ruleBasedAnalyze({ subject: 'Road repair tender', description: 'Contractor details for highway bridge' });

  for (const badKeywords of ['road, tender', null, 123, { a: 'road' }]) {
    const out = normalizeAiAnalysis({ departmentId: 'works', keywords: badKeywords }, fallback);
    assert.ok(Array.isArray(out.keywords));
    assert.deepEqual(out.keywords, fallback.keywords);
  }

  const mixed = normalizeAiAnalysis(
    {
      departmentId: 'works',
      keywords: ['  road ', 123, null, '', '   ', 'pothole', 'bridge', 'tender', 'contractor', 'highway', 'extra'],
    },
    fallback
  );
  assert.deepEqual(mixed.keywords, ['road', 'pothole', 'bridge', 'tender', 'contractor', 'highway']);

  const allBadElements = normalizeAiAnalysis({ departmentId: 'works', keywords: [123, null, {}] }, fallback);
  assert.deepEqual(allBadElements.keywords, []);

  const longKw = normalizeAiAnalysis({ departmentId: 'works', keywords: ['k'.repeat(100)] }, fallback);
  assert.equal(longKw.keywords[0].length, 40);
});

test('normalizeAiAnalysis clamps confidence and sanitizes priority, category, summary, exemptionFlag, and isValidRequest', () => {
  const fallback = ruleBasedAnalyze({ subject: 'Police arrest custody record', description: 'Emergency detention custody details' });

  const badTypes = normalizeAiAnalysis(
    {
      departmentId: 'police',
      category: '   ',
      priority: 'URGENT',
      summary: { text: 'obj' },
      confidence: 'high',
      exemptionFlag: 999,
      isValidRequest: 'false',
    },
    fallback
  );
  assert.equal(badTypes.category, fallback.category);
  assert.equal(badTypes.priority, 'urgent'); // fallback was urgent
  assert.equal(badTypes.summary, fallback.summary);
  assert.equal(badTypes.confidence, fallback.confidence);
  assert.equal(badTypes.exemptionFlag, fallback.exemptionFlag);
  assert.equal(badTypes.isValidRequest, fallback.isValidRequest);
  assert.equal(badTypes.engine, 'claude');

  assert.equal(normalizeAiAnalysis({ departmentId: 'police', confidence: -25 }, fallback).confidence, 0);
  assert.equal(normalizeAiAnalysis({ departmentId: 'police', confidence: 250 }, fallback).confidence, 100);
  assert.equal(normalizeAiAnalysis({ departmentId: 'police', confidence: 73.6 }, fallback).confidence, 74);
  assert.equal(normalizeAiAnalysis({ departmentId: 'police', confidence: Number.NaN }, fallback).confidence, fallback.confidence);
  assert.equal(normalizeAiAnalysis({ departmentId: 'police', confidence: Infinity }, fallback).confidence, fallback.confidence);

  const blankExemption = normalizeAiAnalysis({ departmentId: 'police', exemptionFlag: '   ' }, fallback);
  assert.equal(blankExemption.exemptionFlag, null);
});
