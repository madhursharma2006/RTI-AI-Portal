import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS,
  readJsonObject,
  validateLoginPayload,
  validateRegisterPayload,
  validateAnalyzePayload,
  validateSearchQuery,
  validateCreateRtiPayload,
  validateOfficerPatchPayload,
} from '../lib/validation.js';

function jsonReq(bodyText, extraHeaders = {}) {
  return new Request('http://localhost/api/test', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...extraHeaders },
    body: bodyText,
  });
}

test('readJsonObject rejects malformed JSON, null, arrays, primitives, and oversized payloads', async () => {
  for (const bad of ['{not-json', '', 'null', '[]', '[1,2]', '"hello"', '123', 'true']) {
    const res = await readJsonObject(jsonReq(bad));
    assert.equal(res.ok, false, `expected failure for ${bad}`);
    assert.equal(res.status, 400);
  }

  const big = JSON.stringify({ text: 'a'.repeat(LIMITS.MAX_JSON_BYTES + 1) });
  const bigRes = await readJsonObject(jsonReq(big));
  assert.equal(bigRes.ok, false);
  assert.equal(bigRes.status, 413);

  const valid = await readJsonObject(jsonReq('{"a":1}'));
  assert.deepEqual(valid, { ok: true, data: { a: 1 } });
});

test('validateLoginPayload checks string types, empty strings, and max lengths', () => {
  assert.equal(validateLoginPayload(null).ok, false);
  assert.equal(validateLoginPayload([]).ok, false);
  assert.equal(validateLoginPayload({ email: 123, password: 'abc' }).ok, false);
  assert.equal(validateLoginPayload({ email: 'a@b.com', password: { x: 1 } }).ok, false);
  assert.equal(validateLoginPayload({ email: '   ', password: 'abc' }).ok, false);
  assert.equal(validateLoginPayload({ email: 'a@b.com', password: '' }).ok, false);
  assert.equal(validateLoginPayload({ email: 'a'.repeat(LIMITS.EMAIL_MAX + 1), password: 'abc' }).ok, false);
  assert.equal(validateLoginPayload({ email: 'a@b.com', password: 'p'.repeat(LIMITS.PASSWORD_MAX + 1) }).ok, false);

  const ok = validateLoginPayload({ email: ' Citizen@Example.COM ', password: 'secret' });
  assert.deepEqual(ok, { ok: true, data: { email: 'citizen@example.com', password: 'secret' } });
});

test('validateRegisterPayload checks types, whitespace, and min/max bounds', () => {
  assert.equal(validateRegisterPayload({ name: 123, email: 'a@b.com', password: 'secret1' }).ok, false);
  assert.equal(validateRegisterPayload({ name: 'Ada', email: ['a@b.com'], password: 'secret1' }).ok, false);
  assert.equal(validateRegisterPayload({ name: 'Ada', email: 'a@b.com', password: [1, 2, 3, 4, 5, 6] }).ok, false);
  assert.equal(validateRegisterPayload({ name: '   ', email: 'a@b.com', password: 'secret1' }).ok, false);
  assert.equal(validateRegisterPayload({ name: 'Ada', email: 'bad-email', password: 'secret1' }).ok, false);
  assert.equal(validateRegisterPayload({ name: 'Ada', email: 'a@b.com', password: '12345' }).ok, false);
  assert.equal(validateRegisterPayload({ name: 'a'.repeat(LIMITS.NAME_MAX + 1), email: 'a@b.com', password: 'secret1' }).ok, false);
  assert.equal(validateRegisterPayload({ name: 'Ada', email: 'a@b.com', password: 'p'.repeat(LIMITS.PASSWORD_MAX + 1) }).ok, false);

  const ok = validateRegisterPayload({ name: ' Ada ', email: 'Ada@Example.COM', password: 'secret1' });
  assert.deepEqual(ok, { ok: true, data: { name: 'Ada', email: 'ada@example.com', password: 'secret1' } });
});

test('validateAnalyzePayload enforces string type, ready threshold, and max length', () => {
  assert.equal(validateAnalyzePayload({ text: 12345 }).ok, false);
  assert.equal(validateAnalyzePayload({ text: [] }).ok, false);
  assert.equal(validateAnalyzePayload({}).ok, false);
  assert.equal(validateAnalyzePayload({ text: 'x'.repeat(LIMITS.ANALYZE_TEXT_MAX + 1) }).ok, false);

  assert.deepEqual(validateAnalyzePayload({ text: '   short   ' }), {
    ok: true,
    data: { ready: false, text: 'short' },
  });
  assert.deepEqual(validateAnalyzePayload({ text: 'x'.repeat(LIMITS.ANALYZE_TEXT_MIN) }), {
    ok: true,
    data: { ready: true, text: 'x'.repeat(LIMITS.ANALYZE_TEXT_MIN) },
  });
  assert.equal(validateAnalyzePayload({ text: 'x'.repeat(LIMITS.ANALYZE_TEXT_MAX) }).ok, true);
});

test('validateSearchQuery enforces max query length', () => {
  assert.deepEqual(validateSearchQuery('  hospital  '), { ok: true, data: { q: 'hospital' } });
  assert.equal(validateSearchQuery('q'.repeat(LIMITS.SEARCH_QUERY_MAX)).ok, true);
  assert.equal(validateSearchQuery('q'.repeat(LIMITS.SEARCH_QUERY_MAX + 1)).ok, false);
});

test('validateCreateRtiPayload enforces types, boundaries, and strict booleans for bpl/urgent', () => {
  const validSubject = 'Road repair status';
  const validDesc = 'Please share tender and contractor details for road work.';

  assert.equal(validateCreateRtiPayload({ subject: 12345678, description: validDesc }).ok, false);
  assert.equal(validateCreateRtiPayload({ subject: validSubject, description: ['x'] }).ok, false);
  assert.equal(validateCreateRtiPayload({ subject: '   abc   ', description: validDesc }).ok, false);
  assert.equal(validateCreateRtiPayload({ subject: 'a'.repeat(LIMITS.SUBJECT_MAX + 1), description: validDesc }).ok, false);
  assert.equal(validateCreateRtiPayload({ subject: validSubject, description: '   short   ' }).ok, false);
  assert.equal(validateCreateRtiPayload({ subject: validSubject, description: 'd'.repeat(LIMITS.DESCRIPTION_MAX + 1) }).ok, false);

  // Strict boolean checks for bpl and urgent
  assert.equal(validateCreateRtiPayload({ subject: validSubject, description: validDesc, bpl: 'false' }).ok, false);
  assert.equal(validateCreateRtiPayload({ subject: validSubject, description: validDesc, bpl: 1 }).ok, false);
  assert.equal(validateCreateRtiPayload({ subject: validSubject, description: validDesc, urgent: 'false' }).ok, false);

  assert.deepEqual(
    validateCreateRtiPayload({
      subject: `  ${'s'.repeat(LIMITS.SUBJECT_MIN)}  `,
      description: `  ${'d'.repeat(LIMITS.DESCRIPTION_MIN)}  `,
    }),
    {
      ok: true,
      data: {
        subject: 's'.repeat(LIMITS.SUBJECT_MIN),
        description: 'd'.repeat(LIMITS.DESCRIPTION_MIN),
        bpl: false,
        urgent: false,
      },
    }
  );
  assert.equal(
    validateCreateRtiPayload({ subject: validSubject, description: validDesc, bpl: true, urgent: false }).data.bpl,
    true
  );
});

test('validateOfficerPatchPayload rejects invalid actions, types, and oversized payloads', () => {
  assert.equal(validateOfficerPatchPayload({ action: 'delete_all' }, 'health').ok, false);
  assert.equal(validateOfficerPatchPayload({ action: 123 }, 'health').ok, false);

  // save_draft
  assert.equal(validateOfficerPatchPayload({ action: 'save_draft', draft: { obj: 1 } }, 'health').ok, false);
  assert.equal(validateOfficerPatchPayload({ action: 'save_draft', draft: 999 }, 'health').ok, false);
  assert.equal(validateOfficerPatchPayload({ action: 'save_draft', draft: 'x'.repeat(LIMITS.DRAFT_MAX + 1) }, 'health').ok, false);
  assert.deepEqual(validateOfficerPatchPayload({ action: 'save_draft', draft: '' }, 'health'), {
    ok: true,
    data: { action: 'save_draft', draft: '' },
  });

  // approve
  assert.equal(validateOfficerPatchPayload({ action: 'approve', finalResponse: 12345 }, 'health').ok, false);
  assert.equal(validateOfficerPatchPayload({ action: 'approve', finalResponse: '   too short   ' }, 'health').ok, false);
  assert.equal(validateOfficerPatchPayload({ action: 'approve', finalResponse: 'r'.repeat(LIMITS.RESPONSE_MAX + 1) }, 'health').ok, false);
  assert.equal(validateOfficerPatchPayload({ action: 'approve', finalResponse: 'r'.repeat(LIMITS.RESPONSE_MIN) }, 'health').ok, true);

  // reject
  assert.equal(validateOfficerPatchPayload({ action: 'reject', reason: ['bad'] }, 'health').ok, false);
  assert.equal(validateOfficerPatchPayload({ action: 'reject', reason: '   short   ' }, 'health').ok, false);
  assert.equal(validateOfficerPatchPayload({ action: 'reject', reason: 'r'.repeat(LIMITS.REASON_MAX + 1) }, 'health').ok, false);
  assert.equal(validateOfficerPatchPayload({ action: 'reject', reason: 'Section 8(1)(j) personal data' }, 'health').ok, true);

  // transfer
  assert.equal(validateOfficerPatchPayload({ action: 'transfer', departmentId: 'health' }, 'health').ok, false);
  assert.equal(validateOfficerPatchPayload({ action: 'transfer', departmentId: 'nonexistent' }, 'health').ok, false);
  assert.equal(validateOfficerPatchPayload({ action: 'transfer', departmentId: 123 }, 'health').ok, false);
  assert.deepEqual(validateOfficerPatchPayload({ action: 'transfer', departmentId: 'works' }, 'health'), {
    ok: true,
    data: { action: 'transfer', departmentId: 'works' },
  });

  // regenerate
  assert.deepEqual(validateOfficerPatchPayload({ action: 'regenerate' }, 'health'), {
    ok: true,
    data: { action: 'regenerate' },
  });
});
