import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDB, mutateDB, writeJsonAtomic, nextRtiId, nextUserId } from '../lib/db.js';
import { checkRateLimit, enforceRateLimit, getClientIp, normalizeIp, RATE_LIMITS } from '../lib/rate-limit.js';
import { createRtiApplication, RtiRouteError, updateOfficerRti } from '../lib/rti-service.js';
import { isReservedDemoEmail } from '../lib/demo.js';
import { getMiddlewareRedirect } from '../lib/route-guard.js';
import { applyOfficerDecision } from '../lib/officer-actions.js';
import { fetchJson } from '../lib/client-fetch.js';

// --- DB-01: Atomic JSON writes, mutex serialization, and safe IDs ---

test('DB-01: mutateDB serializes concurrent writes in an isolated temp file without lost updates', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rti-db-test-'));
  const tmpFile = path.join(tmpDir, 'db.json');
  try {
    writeJsonAtomic(tmpFile, { users: [], records: [] });

    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        mutateDB(async (db) => {
          await new Promise((r) => setTimeout(r, (10 - i) * 2));
          const id = nextRtiId(db);
          db.records.push({ id, subject: `Concurrent RTI ${i}` });
          return id;
        }, tmpFile)
      )
    );

    const finalDb = getDB(tmpFile);
    assert.equal(finalDb.records.length, 10);
    const ids = new Set(finalDb.records.map((r) => r.id));
    assert.equal(ids.size, 10);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DB-01: failed mutator does not corrupt or overwrite target JSON and leaves queue healthy', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rti-db-err-'));
  const tmpFile = path.join(tmpDir, 'db.json');
  try {
    writeJsonAtomic(tmpFile, { users: [{ id: 'u_1' }], records: [] });

    await assert.rejects(
      () =>
        mutateDB(() => {
          throw new Error('simulated failure');
        }, tmpFile),
      /simulated failure/
    );

    await mutateDB((db) => {
      db.users.push({ id: nextUserId(db) });
    }, tmpFile);

    const finalDb = getDB(tmpFile);
    assert.equal(finalDb.users.length, 2);
    assert.notEqual(finalDb.users[0].id, finalDb.users[1].id);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// --- SEC-01: Rate limiting ---

test('SEC-01: checkRateLimit enforces window limits, isolates keys, and resets on expiry', () => {
  const store = new Map();
  const t0 = 1_700_000_000_000;

  for (let i = 1; i <= 3; i++) {
    const r = checkRateLimit({ key: 'login:1.2.3.4', limit: 3, windowMs: 60_000, now: t0, store });
    assert.equal(r.allowed, true);
    assert.equal(r.remaining, 3 - i);
  }

  const blocked = checkRateLimit({ key: 'login:1.2.3.4', limit: 3, windowMs: 60_000, now: t0 + 1000, store });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSec, 59);

  // Separate IP is unaffected
  const otherIp = checkRateLimit({ key: 'login:5.6.7.8', limit: 3, windowMs: 60_000, now: t0 + 1000, store });
  assert.equal(otherIp.allowed, true);

  // Window resets after expiry
  const afterReset = checkRateLimit({ key: 'login:1.2.3.4', limit: 3, windowMs: 60_000, now: t0 + 60_001, store });
  assert.equal(afterReset.allowed, true);
});

test('SEC-01: getClientIp ignores spoofed headers by default and uses rightmost trusted hop when configured', () => {
  const reqSpoofA = new Request('http://localhost/api/auth/login', {
    headers: { 'x-forwarded-for': '203.0.113.10', 'x-real-ip': '203.0.113.11' },
  });
  const reqSpoofB = new Request('http://localhost/api/auth/login', {
    headers: { 'x-forwarded-for': '198.51.100.77' },
  });

  // Default 0 trusted hops ignores forwarding headers
  assert.equal(getClientIp(reqSpoofA, { trustedProxyHops: 0 }), 'direct');
  assert.equal(getClientIp(reqSpoofB, { trustedProxyHops: 0 }), 'direct');

  // 1 trusted proxy extracts proxy-appended rightmost IP, ignoring client spoof prefix
  const behindOneProxy = new Request('http://localhost/api/auth/login', {
    headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.55' },
  });
  assert.equal(getClientIp(behindOneProxy, { trustedProxyHops: 1 }), '203.0.113.55');

  // 2 trusted proxies extract hops[length - 2]
  const behindTwoProxies = new Request('http://localhost/api/auth/login', {
    headers: { 'x-forwarded-for': 'spoofed, 198.51.100.42, 10.0.0.5' },
  });
  assert.equal(getClientIp(behindTwoProxies, { trustedProxyHops: 2 }), '198.51.100.42');

  // Invalid / injected values are rejected
  assert.equal(normalizeIp('127.0.0.1\r\nEvil: true'), null);
  assert.equal(normalizeIp('not-an-ip'), null);
  assert.equal(normalizeIp('::ffff:192.0.2.5'), '192.0.2.5');
});

test('SEC-01: rotating X-Forwarded-For cannot bypass default untrusted rate limits and user scope ignores IP switches', () => {
  const store = new Map();
  for (let i = 0; i < RATE_LIMITS.login.limit; i++) {
    const req = new Request('http://localhost/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': `203.0.113.${i + 1}` },
    });
    assert.equal(enforceRateLimit(req, RATE_LIMITS.login, { trustedProxyHops: 0, store }), null);
  }
  const spoofedFollowUp = new Request('http://localhost/api/auth/login', {
    method: 'POST',
    headers: { 'x-forwarded-for': '198.51.100.250' },
  });
  const blocked = enforceRateLimit(spoofedFollowUp, RATE_LIMITS.login, { trustedProxyHops: 0, store });
  assert.ok(blocked);
  assert.equal(blocked.status, 429);

  // Scoped user quotas ignore client IP changes even behind trusted proxy
  const userStore = new Map();
  for (let i = 0; i < RATE_LIMITS.rtiCreate.limit; i++) {
    const req = new Request('http://localhost/api/rti', {
      method: 'POST',
      headers: { 'x-forwarded-for': `198.51.100.${i + 10}` },
    });
    assert.equal(enforceRateLimit(req, RATE_LIMITS.rtiCreate, { scopeKey: 'user:u_cit_x', trustedProxyHops: 1, store: userStore }), null);
  }
  const ipChangedUserReq = new Request('http://localhost/api/rti', {
    method: 'POST',
    headers: { 'x-forwarded-for': '203.0.113.99' },
  });
  const userBlocked = enforceRateLimit(ipChangedUserReq, RATE_LIMITS.rtiCreate, { scopeKey: 'user:u_cit_x', trustedProxyHops: 1, store: userStore });
  assert.ok(userBlocked);
  assert.equal(userBlocked.status, 429);
});

test('SEC-01: bucket exhaustion prunes expired slots, never clears active limits, caps memory, and recovers on expiry', () => {
  const store = new Map();
  const t0 = 1_700_000_000_000;
  const opts = { limit: 2, windowMs: 60_000, store, maxBuckets: 3 };

  // Exhaust key 'attacker' so it is actively rate-limited
  assert.equal(checkRateLimit({ ...opts, key: 'attacker', now: t0 }).allowed, true);
  assert.equal(checkRateLimit({ ...opts, key: 'attacker', now: t0 }).allowed, true);
  assert.equal(checkRateLimit({ ...opts, key: 'attacker', now: t0 }).allowed, false);

  // Fill remaining 2 slots with active keys
  assert.equal(checkRateLimit({ ...opts, key: 'k2', now: t0 + 100 }).allowed, true);
  assert.equal(checkRateLimit({ ...opts, key: 'k3', now: t0 + 200 }).allowed, true);
  assert.equal(store.size, 3);

  // New unseen keys fail closed without growing beyond maxBuckets or clearing 'attacker'
  const floodRes = checkRateLimit({ ...opts, key: 'flood-new', now: t0 + 300 });
  assert.equal(floodRes.allowed, false);
  assert.equal(floodRes.exhausted, true);
  assert.equal(store.size, 3);

  // Existing blocked key 'attacker' MUST still be blocked (store was NOT cleared!)
  const attackerStillBlocked = checkRateLimit({ ...opts, key: 'attacker', now: t0 + 301 });
  assert.equal(attackerStillBlocked.allowed, false);

  // Once 'attacker' bucket expires at t0 + 60_000, pruning frees its slot and allows a new key
  const recovered = checkRateLimit({ ...opts, key: 'new-after-expiry', now: t0 + 60_000 });
  assert.equal(recovered.allowed, true);
  assert.equal(recovered.exhausted, false);
  assert.equal(store.size, 3);
});

test('SEC-01: enforceRateLimit returns 429 JSON with Retry-After and no internal details', async () => {
  const store = new Map();
  const makeReq = () =>
    new Request('http://localhost/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '203.0.113.5' },
    });

  for (let i = 0; i < RATE_LIMITS.login.limit; i++) {
    assert.equal(enforceRateLimit(makeReq(), RATE_LIMITS.login, { trustedProxyHops: 1, store }), null);
  }
  const res = enforceRateLimit(makeReq(), RATE_LIMITS.login, { trustedProxyHops: 1, store });
  assert.ok(res);
  assert.equal(res.status, 429);
  assert.ok(Number(res.headers.get('retry-after')) >= 1);
  const body = await res.json();
  assert.deepEqual(body, { error: 'Too many requests. Please try again later.' });
});

// --- DB-01 / AI Lock Freedom: Concurrent RTI submissions do not hold DB lock during slow AI calls ---

function createInMemoryRtiRepo(initialRecords = []) {
  const records = structuredClone(initialRecords);
  let seq = records.length;
  let commitLockHeld = false;
  return {
    records,
    isLocked: () => commitLockHeld,
    findRespondedPrecedents: async () => records.filter((r) => r.status === 'responded' && r.finalResponse),
    getDepartmentById: async (id) => ({ id, name: id, emoji: '🏛️' }),
    findRtiApplicationById: async (id) => structuredClone(records.find((r) => r.id === id) || null),
    createRtiApplicationRecord: async ({ draftSeed, rawDraft, draftPlaceholder }) => {
      commitLockHeld = true;
      try {
        seq += 1;
        const id = `RTI-${new Date().getFullYear()}-${String(seq).padStart(4, '0')}`;
        const created = {
          ...structuredClone(draftSeed),
          id,
          draft: typeof rawDraft === 'string' ? rawDraft.replaceAll(draftPlaceholder, id) : '',
        };
        records.push(created);
        return structuredClone(created);
      } finally {
        commitLockHeld = false;
      }
    },
    applyOfficerDecisionTx: async ({ recordId, user, rawPayload, preparedRegenerate, validatePayloadFn, checkAccessFn, onError }) => {
      const r = records.find((x) => x.id === recordId);
      if (!r) throw onError(404, 'Not found');
      if (preparedRegenerate && r.departmentId !== preparedRegenerate.expectedDepartmentId) {
        throw onError(409, 'Application department changed while regenerating draft. Please retry.');
      }
      if (!checkAccessFn(r, user)) throw onError(404, 'Not found');
      if (r.status !== 'under_review') throw onError(400, 'This application is already closed.');
      const validated = validatePayloadFn(rawPayload, r.departmentId);
      if (!validated.ok) throw onError(400, validated.error);
      if (validated.data.action === 'transfer') {
        r.departmentId = validated.data.departmentId;
      } else if (validated.data.action === 'regenerate') {
        r.draft = preparedRegenerate.draftText;
      }
      return { record: structuredClone(r), message: 'Updated' };
    },
  };
}

test('DB-01: createRtiApplication keeps repo commit lock free during slow AI calls and serializes concurrent submissions cleanly', async () => {
  const repo = createInMemoryRtiRepo();
  const citizen = { id: 'u_cit_real', name: 'Test Citizen', email: 'real@example.com', role: 'citizen' };
  const slowAnalyze = async ({ subject }) => {
    await new Promise((r) => setTimeout(r, 90));
    return {
      departmentId: 'water',
      category: 'water',
      priority: 'normal',
      summary: subject,
      keywords: ['water'],
      confidence: 90,
      exemptionFlag: null,
      isValidRequest: true,
      engine: 'mock',
    };
  };
  const slowDraft = async ({ rti }) => {
    await new Promise((r) => setTimeout(r, 90));
    return `Draft reply for ${rti.id}: ${rti.subject}`;
  };

  const start = Date.now();
  const p1 = createRtiApplication({
    repo,
    user: citizen,
    subject: 'Water supply schedule query 1',
    description: 'Need water pipeline schedule in Ward 4 for last quarter.',
    bpl: false,
    urgent: false,
    analyzeFn: slowAnalyze,
    draftFn: slowDraft,
  });
  const p2 = createRtiApplication({
    repo,
    user: citizen,
    subject: 'Water supply schedule query 2',
    description: 'Need water tanker log in Ward 5 for last quarter.',
    bpl: true,
    urgent: true,
    analyzeFn: slowAnalyze,
    draftFn: slowDraft,
  });

  // Unrelated check 20ms later while slow AI runs confirms repo commit path is NOT blocked
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(repo.isLocked(), false);

  const [res1, res2] = await Promise.all([p1, p2]);
  assert.notEqual(res1.rti.id, res2.rti.id);
  assert.ok(res1.rti.draft.includes(res1.rti.id));
  assert.ok(res2.rti.draft.includes(res2.rti.id));
  assert.equal(res1.rti.draft.includes('RTI-PENDING-ID'), false);
  assert.equal(res2.rti.draft.includes('RTI-PENDING-ID'), false);
  assert.equal(repo.records.length, 2);
  assert.ok(Date.now() - start < 500);
});

test('DB-01: updateOfficerRti keeps repo free during regenerate AI call and aborts cleanly if department changed concurrently', async () => {
  const repo = createInMemoryRtiRepo([
    {
      id: 'RTI-2026-0001',
      userId: 'u_cit',
      applicantName: 'Citizen',
      subject: 'Hospital staff vacancy details',
      description: 'Provide sanctioned and vacant posts for doctors.',
      status: 'under_review',
      departmentId: 'health',
      ai: {},
      draft: 'Initial draft',
      timeline: [],
    },
  ]);

  const officer = { id: 'u_off_health', name: 'PIO Health', role: 'officer', departmentId: 'health' };
  let notifyDraftStarted;
  const draftStarted = new Promise((res) => (notifyDraftStarted = res));
  let releaseDraft;
  const draftHold = new Promise((res) => (releaseDraft = res));

  const regenPromise = updateOfficerRti({
    repo,
    recordId: 'RTI-2026-0001',
    user: officer,
    rawPayload: { action: 'regenerate' },
    draftFn: async () => {
      notifyDraftStarted();
      await draftHold;
      return 'Regenerated AI draft';
    },
  });

  await draftStarted;
  await updateOfficerRti({
    repo,
    recordId: 'RTI-2026-0001',
    user: officer,
    rawPayload: { action: 'transfer', departmentId: 'works' },
  });

  releaseDraft();
  await assert.rejects(
    () => regenPromise,
    (err) => err instanceof RtiRouteError && err.status === 409
  );
  assert.equal(repo.records[0].departmentId, 'works');
  assert.equal(repo.records[0].draft, 'Initial draft');
});

// --- LOGIC-01: Reserved demo emails ---

test('LOGIC-01: isReservedDemoEmail catches all seeded demo emails regardless of case/whitespace', () => {
  assert.equal(isReservedDemoEmail('citizen@example.com'), true);
  assert.equal(isReservedDemoEmail('  CITIZEN@EXAMPLE.COM '), true);
  assert.equal(isReservedDemoEmail('officer.health@gov.in'), true);
  assert.equal(isReservedDemoEmail('Officer.Works@gov.in'), true);

  assert.equal(isReservedDemoEmail('ananya.sharma@example.com'), false);
  assert.equal(isReservedDemoEmail('officer.custom@gov.in'), false);
  assert.equal(isReservedDemoEmail(''), false);
});

// --- LOGIC-02: Officer access restriction on /submit ---

test('LOGIC-02: getMiddlewareRedirect blocks officers from /submit and redirects unauthenticated/demo sessions', () => {
  assert.equal(getMiddlewareRedirect('/submit', null, false), '/login');
  assert.equal(getMiddlewareRedirect('/submit', { uid: 'u_citizen', role: 'citizen' }, false), '/login');
  assert.equal(getMiddlewareRedirect('/submit', { uid: 'u_off_health', role: 'officer' }, true), '/dashboard');
  assert.equal(getMiddlewareRedirect('/submit', { uid: 'u_real_off', role: 'officer' }, false), '/dashboard');
  assert.equal(getMiddlewareRedirect('/submit', { uid: 'u_real_cit', role: 'citizen' }, false), null);
  assert.equal(getMiddlewareRedirect('/dashboard', { uid: 'u_real_off', role: 'officer' }, false), null);
});

// --- LOGIC-02B: Consistent officer assignment on reject & approve ---

test('LOGIC-02B: applyOfficerDecision records assignedOfficerId on both reject and approve', () => {
  const officer = { id: 'u_off_health', name: 'PIO, Health & Family Welfare', role: 'officer', departmentId: 'health' };

  const rejectedRecord = { status: 'under_review', departmentId: 'health', timeline: [] };
  const rejectMsg = applyOfficerDecision(rejectedRecord, officer, {
    action: 'reject',
    reason: 'Exempt under Section 8(1)(j) personal data',
  });
  assert.equal(rejectMsg, 'Application rejected');
  assert.equal(rejectedRecord.status, 'rejected');
  assert.equal(rejectedRecord.assignedOfficerId, officer.id);
  assert.equal(rejectedRecord.rejectionReason, 'Exempt under Section 8(1)(j) personal data');
  assert.match(rejectedRecord.timeline[0].note, /PIO, Health & Family Welfare/);

  const approvedRecord = { status: 'under_review', departmentId: 'health', timeline: [] };
  const approveMsg = applyOfficerDecision(approvedRecord, officer, {
    action: 'approve',
    finalResponse: 'Official response enclosed with details.',
  });
  assert.equal(approveMsg, 'Response approved and sent to applicant');
  assert.equal(approvedRecord.status, 'responded');
  assert.equal(approvedRecord.assignedOfficerId, officer.id);
});

// --- FE-01: Safe client fetch helper ---

test('FE-01: fetchJson safely handles network failures, HTML 500s, invalid JSON, HTTP errors, and valid JSON', async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. Network failure
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    const netOut = await fetchJson('/api/test');
    assert.equal(netOut.ok, false);
    assert.match(netOut.error, /Network error/i);

    // 2. AbortError
    globalThis.fetch = async () => {
      const e = new Error('aborted');
      e.name = 'AbortError';
      throw e;
    };
    const abortOut = await fetchJson('/api/test');
    assert.equal(abortOut.aborted, true);

    // 3. Non-JSON HTML 500 response
    globalThis.fetch = async () =>
      new Response('<html><body>Internal Server Error</body></html>', {
        status: 500,
        headers: { 'content-type': 'text/html' },
      });
    const htmlErrOut = await fetchJson('/api/test');
    assert.equal(htmlErrOut.ok, false);
    assert.equal(htmlErrOut.status, 500);
    assert.match(htmlErrOut.error, /Server error \(500\)/);

    // 4. API 429 JSON error
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: 'Too many requests. Please try again later.' }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      });
    const rateOut = await fetchJson('/api/test');
    assert.equal(rateOut.ok, false);
    assert.equal(rateOut.status, 429);
    assert.equal(rateOut.error, 'Too many requests. Please try again later.');

    // 5. Valid 200 JSON
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ ok: true, id: 'RTI-2026-0001' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const okOut = await fetchJson('/api/test');
    assert.equal(okOut.ok, true);
    assert.deepEqual(okOut.data, { ok: true, id: 'RTI-2026-0001' });
  } finally {
    globalThis.fetch = origFetch;
  }
});
