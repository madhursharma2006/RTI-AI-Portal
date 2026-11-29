import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import {
  validateCreateAppealPayload,
  validateWritingAssistantPayload,
} from '../lib/validation.js';
import {
  hasValidMagicBytes,
  readDocumentFile,
} from '../lib/documents.js';
import {
  APPEAL_GROUNDS,
  checkAppealEligibility,
} from '../lib/appeals.js';
import { getMiddlewareRedirect } from '../lib/route-guard.js';

test('AUDIT-03: hasValidMagicBytes verifies PDF, JPEG, and PNG file headers strictly', () => {
  const validPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj');
  const validJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const htmlSpoof = Buffer.from('<html><script>alert(1)</script></html>');

  assert.equal(hasValidMagicBytes('application/pdf', validPdf), true);
  assert.equal(hasValidMagicBytes('image/jpeg', validJpg), true);
  assert.equal(hasValidMagicBytes('image/png', validPng), true);

  assert.equal(hasValidMagicBytes('application/pdf', htmlSpoof), false);
  assert.equal(hasValidMagicBytes('image/png', validJpg), false);
  assert.equal(hasValidMagicBytes('image/jpeg', validPdf), false);
  assert.equal(hasValidMagicBytes('text/html', htmlSpoof), false);
});

test('AUDIT-03: readDocumentFile rejects sibling prefix path traversal', async () => {
  const siblingDirPath = path.join(process.cwd(), 'uploads', 'documents_evil', 'secret.pdf');
  await assert.rejects(() => readDocumentFile(siblingDirPath), /Invalid file path/);
});

test('AUDIT-04: validateCreateAppealPayload enforces valid APPEAL_GROUNDS IDs', () => {
  const basePayload = {
    applicationId: 'RTI-2026-0001',
    grounds: APPEAL_GROUNDS[0].id,
    description: 'More than twenty characters of detailed appeal reasoning here.',
    reliefSought: 'Provide complete information within 7 days.',
  };

  const valid = validateCreateAppealPayload(basePayload);
  assert.equal(valid.ok, true);
  assert.equal(valid.data.grounds, APPEAL_GROUNDS[0].id);

  const invalidGround = validateCreateAppealPayload({
    ...basePayload,
    grounds: 'arbitrary_invalid_ground',
  });
  assert.equal(invalidGround.ok, false);
  assert.match(invalidGround.error, /invalid grounds/i);
});

test('AUDIT-04: checkAppealEligibility enforces citizen ownership, single appeal, and statutory eligibility', () => {
  const citizen = { id: 'u_1', role: 'citizen' };
  const otherCitizen = { id: 'u_2', role: 'citizen' };
  const officer = { id: 'u_off', role: 'officer', departmentId: 'health' };

  const futureDue = new Date(Date.now() + 10 * 86400000).toISOString();
  const pastDue = new Date(Date.now() - 2 * 86400000).toISOString();

  // Ineligible when under_review and not overdue
  assert.equal(
    checkAppealEligibility({ id: 'RTI-1', userId: 'u_1', status: 'under_review', dueDate: futureDue }, citizen).eligible,
    false
  );

  // Eligible when under_review and overdue
  assert.equal(
    checkAppealEligibility({ id: 'RTI-1', userId: 'u_1', status: 'under_review', dueDate: pastDue }, citizen).eligible,
    true
  );

  // Eligible when responded or rejected
  assert.equal(
    checkAppealEligibility({ id: 'RTI-1', userId: 'u_1', status: 'responded', dueDate: futureDue }, citizen).eligible,
    true
  );
  assert.equal(
    checkAppealEligibility({ id: 'RTI-1', userId: 'u_1', status: 'rejected', dueDate: futureDue }, citizen).eligible,
    true
  );

  // Blocked for duplicate appeal, non-owner citizen, or officer
  assert.equal(
    checkAppealEligibility(
      { id: 'RTI-1', userId: 'u_1', status: 'responded', dueDate: futureDue, firstAppeal: { id: 'APP-1' } },
      citizen
    ).eligible,
    false
  );
  assert.equal(
    checkAppealEligibility({ id: 'RTI-1', userId: 'u_1', status: 'responded', dueDate: futureDue }, otherCitizen).eligible,
    false
  );
  assert.equal(
    checkAppealEligibility({ id: 'RTI-1', userId: 'u_1', status: 'responded', dueDate: futureDue }, officer).eligible,
    false
  );
});

test('validateWritingAssistantPayload validates bounds cleanly', () => {
  assert.equal(validateWritingAssistantPayload({ text: 'short' }).ok, false);
  assert.equal(validateWritingAssistantPayload({ text: 'a'.repeat(4001) }).ok, false);
  assert.equal(validateWritingAssistantPayload({ text: 'Please provide tender details for road repair work.' }).ok, true);
});

test('getMiddlewareRedirect guards protected routes cleanly', () => {
  assert.equal(getMiddlewareRedirect('/appeals', null, true), '/login');
  assert.equal(getMiddlewareRedirect('/notifications', null, true), '/login');
  assert.equal(getMiddlewareRedirect('/profile', null, true), '/login');
  assert.equal(getMiddlewareRedirect('/appeals', { uid: 'u_1', role: 'citizen' }, true), null);
});
