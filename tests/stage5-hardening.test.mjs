import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { execSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import bcrypt from 'bcryptjs';

import {
  extractPgErrorMeta,
  isConstraintViolation,
  isTransientOrUnavailableDbError,
  isUniqueViolation,
  logSanitizedDbError,
  redactSensitiveText,
} from '../lib/pg-errors.js';
import { buildPgPoolConfig, parseBoundedInt } from '../lib/prisma.js';
import { authenticateUser, resolveSessionUser } from '../lib/session.js';
import { signSessionToken } from '../lib/jwt.js';
import { createPgRepo } from '../lib/pg-repo.js';

const require = createRequire('file:///E:/RTI-AI-Portal/package.json');

// --- 1. Offline Unit Tests: Pool Config, Error Sanitization & Classification ---

test('buildPgPoolConfig applies bounded defaults and rejects invalid env bounds', () => {
  const prevMax = process.env.PG_POOL_MAX;
  const prevIdle = process.env.PG_IDLE_TIMEOUT_MS;
  const prevConn = process.env.PG_CONNECT_TIMEOUT_MS;

  try {
    delete process.env.PG_POOL_MAX;
    delete process.env.PG_IDLE_TIMEOUT_MS;
    delete process.env.PG_CONNECT_TIMEOUT_MS;

    assert.equal(parseBoundedInt('not-a-num', 10, 1, 50), 10);
    assert.equal(parseBoundedInt('999', 10, 1, 50), 10);
    assert.equal(parseBoundedInt('0', 10, 1, 50), 10);
    assert.equal(parseBoundedInt('20', 10, 1, 50), 20);

    const cfgDefault = buildPgPoolConfig('postgresql://user:pass@localhost:5432/db');
    assert.equal(cfgDefault.max, 10);
    assert.equal(cfgDefault.idleTimeoutMillis, 30000);
    assert.equal(cfgDefault.connectionTimeoutMillis, 5000);
    assert.equal(cfgDefault.allowExitOnIdle, true);

    process.env.PG_POOL_MAX = '16';
    process.env.PG_IDLE_TIMEOUT_MS = '15000';
    process.env.PG_CONNECT_TIMEOUT_MS = '2500';
    const cfgCustom = buildPgPoolConfig('postgresql://user:pass@localhost:5432/db');
    assert.equal(cfgCustom.max, 16);
    assert.equal(cfgCustom.idleTimeoutMillis, 15000);
    assert.equal(cfgCustom.connectionTimeoutMillis, 2500);
  } finally {
    if (prevMax === undefined) delete process.env.PG_POOL_MAX;
    else process.env.PG_POOL_MAX = prevMax;
    if (prevIdle === undefined) delete process.env.PG_IDLE_TIMEOUT_MS;
    else process.env.PG_IDLE_TIMEOUT_MS = prevIdle;
    if (prevConn === undefined) delete process.env.PG_CONNECT_TIMEOUT_MS;
    else process.env.PG_CONNECT_TIMEOUT_MS = prevConn;
  }
});

test('pg-errors redacts credentials/secrets and classifies Prisma & PostgreSQL error codes cleanly', () => {
  const raw = 'Failed connecting to postgresql://rti_user:SuperSecretPass@127.0.0.1:5432/rti_ai_portal?sslmode=disable password=abc Bearer tok_123';
  const redacted = redactSensitiveText(raw);
  assert.equal(redacted.includes('SuperSecretPass'), false);
  assert.equal(redacted.includes('rti_user'), false);
  assert.equal(redacted.includes('tok_123'), false);
  assert.ok(redacted.includes('postgresql://[REDACTED]'));
  assert.ok(redacted.includes('Bearer [REDACTED]'));

  const driverDupErr = {
    name: 'PrismaClientKnownRequestError',
    code: 'P2010',
    message: raw,
    meta: {
      driverAdapterError: {
        cause: {
          originalCode: '23505',
          constraint: 'User_email_lower_key',
        },
      },
    },
  };
  assert.equal(isUniqueViolation(driverDupErr), true);
  assert.equal(isConstraintViolation(driverDupErr), true);
  assert.equal(isTransientOrUnavailableDbError(driverDupErr), false);

  const checkErr = {
    code: 'P2010',
    meta: { driverAdapterError: { cause: { originalCode: '23514', constraint: 'RtiApplication_fee_non_negative_chk' } } },
  };
  assert.equal(isUniqueViolation(checkErr), false);
  assert.equal(isConstraintViolation(checkErr), true);

  const poolTimeoutErr = { name: 'Error', message: 'timeout exceeded when trying to connect', code: 'P2024' };
  assert.equal(isTransientOrUnavailableDbError(poolTimeoutErr), true);

  const meta = extractPgErrorMeta(driverDupErr);
  assert.equal(meta.pgCode, '23505');
  assert.equal(meta.constraint, 'User_email_lower_key');
  assert.equal(meta.message.includes('SuperSecretPass'), false);

  // Verify sanitized logger outputs redacted metadata
  const logged = [];
  const origError = console.error;
  console.error = (...args) => logged.push(args.join(' '));
  try {
    logSanitizedDbError('unit-test', driverDupErr);
  } finally {
    console.error = origError;
  }
  assert.equal(logged.length, 1);
  assert.ok(logged[0].includes('[db:unit-test]'));
  assert.equal(logged[0].includes('SuperSecretPass'), false);
});

// --- 2. Offline Auth & Repo Hardening Tests ---

test('authenticateUser and resolveSessionUser reject officers without departmentId and role-mismatched tokens', async () => {
  const hash = bcrypt.hashSync('OfficerPass123!', 10);
  const brokenOfficer = {
    id: 'u_off_broken',
    email: 'broken.officer@gov.in',
    role: 'officer',
    departmentId: null,
    passwordHash: hash,
    isDemo: false,
    isSystemArchive: false,
  };
  const validOfficer = {
    ...brokenOfficer,
    id: 'u_off_valid',
    email: 'valid.officer@gov.in',
    departmentId: 'health',
  };

  assert.equal(authenticateUser(brokenOfficer, 'broken.officer@gov.in', 'OfficerPass123!'), null);
  assert.equal(authenticateUser(validOfficer, 'valid.officer@gov.in', 'OfficerPass123!')?.id, 'u_off_valid');

  const prevSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'stage5-unit-test-secret-key-at-least-32-chars!!';
  try {
    const brokenTok = await signSessionToken({ uid: 'u_off_broken', role: 'officer' });
    assert.equal(await resolveSessionUser(brokenTok, brokenOfficer), null);

    const mismatchedRoleTok = await signSessionToken({ uid: 'u_off_valid', role: 'citizen' });
    assert.equal(await resolveSessionUser(mismatchedRoleTok, validOfficer), null);

    const validTok = await signSessionToken({ uid: 'u_off_valid', role: 'officer' });
    assert.equal((await resolveSessionUser(validTok, validOfficer))?.id, 'u_off_valid');
  } finally {
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  }
});

test('createPgRepo validates applicant/department before bumping sequence and filters self-similar references', async () => {
  let sequenceCalls = 0;
  let updatedSimilar = null;

  const mockDb = {
    $transaction: async (fn) => {
      const tx = {
        user: {
          findUnique: async ({ where }) => {
            if (where.id === 'u_archive') return { id: 'u_archive', role: 'citizen', isSystemArchive: true };
            if (where.id === 'u_off') return { id: 'u_off', role: 'officer', isSystemArchive: false };
            return { id: 'u_cit', role: 'citizen', isSystemArchive: false };
          },
        },
        department: {
          findUnique: async ({ where }) => (where.id === 'works' ? { id: 'works' } : null),
        },
        $queryRaw: async () => {
          sequenceCalls += 1;
          return [{ lastValue: 1 }];
        },
        $executeRaw: async () => 1,
        rtiApplication: {
          findUnique: async () => ({
            id: 'RTI-2026-0001',
            userId: 'u_cit',
            assignedOfficerId: null,
            departmentId: 'works',
            applicantName: 'Citizen',
            applicantEmail: 'c@example.com',
            subject: 'Subject',
            description: 'Description long enough',
            bpl: false,
            urgent: false,
            fee: 10,
            status: 'under_review',
            draft: 'Draft',
            finalResponse: null,
            rejectionReason: null,
            createdAt: new Date(),
            dueDate: new Date(),
            responseDate: null,
            aiAnalysis: null,
            timeline: [{ seq: 0, at: new Date(), status: 'submitted', note: 'Received' }],
            similarReferences: [],
          }),
          findMany: async () => [{ id: 'RTI-2026-0001' }, { id: 'RTI-2025-0003' }],
          update: async () => ({}),
        },
        similarReference: {
          deleteMany: async () => ({ count: 0 }),
          createMany: async ({ data }) => {
            updatedSimilar = data;
            return { count: data.length };
          },
        },
      };
      return fn(tx);
    },
  };

  const repo = createPgRepo(mockDb);

  const baseSeed = {
    userId: 'u_archive',
    departmentId: 'works',
    applicantName: 'Test',
    applicantEmail: null,
    subject: 'Test Subject',
    description: 'Description for testing sequence preservation.',
    bpl: false,
    urgent: false,
    fee: 10,
    createdAt: '2026-11-10T00:00:00.000Z',
    dueDate: '2026-12-10T00:00:00.000Z',
    ai: { departmentId: 'works', category: 'Works', confidence: 90, engine: 'rules', keywords: [], summary: 'S' },
    timeline: [],
  };

  await assert.rejects(
    () => repo.createRtiApplicationRecord({ draftSeed: baseSeed, rawDraft: '', draftPlaceholder: 'X', hits: [], now: new Date() }),
    (err) => err.status === 403
  );
  await assert.rejects(
    () => repo.createRtiApplicationRecord({ draftSeed: { ...baseSeed, userId: 'u_cit', departmentId: 'missing' }, rawDraft: '', draftPlaceholder: 'X', hits: [], now: new Date() }),
    (err) => err.status === 400
  );
  await assert.rejects(
    () => repo.createRtiApplicationRecord({ draftSeed: { ...baseSeed, userId: 'u_cit', fee: -5 }, rawDraft: '', draftPlaceholder: 'X', hits: [], now: new Date() }),
    (err) => err.status === 400
  );
  assert.equal(sequenceCalls, 0, 'Sequence counter must not advance on invalid submission');

  // Officer without department rejected before tx starts
  await assert.rejects(
    () =>
      repo.applyOfficerDecisionTx({
        recordId: 'RTI-2026-0001',
        user: { id: 'u_off_bad', role: 'officer', departmentId: null },
        rawPayload: { action: 'save_draft', draft: 'x' },
        validatePayloadFn: () => ({ ok: true, data: {} }),
        checkAccessFn: () => true,
        onError: (status, msg) => Object.assign(new Error(msg), { status }),
      }),
    (err) => err.status === 403
  );

  // Self-similar hit (h.id === recordId) is filtered out and score clamped 0..100
  await repo.applyOfficerDecisionTx({
    recordId: 'RTI-2026-0001',
    user: { id: 'u_off_ok', role: 'officer', departmentId: 'works', name: 'PIO' },
    rawPayload: { action: 'regenerate' },
    preparedRegenerate: {
      expectedDepartmentId: 'works',
      draftText: 'Updated draft',
      hits: [
        { id: 'RTI-2026-0001', score: 0.99, record: { subject: 'Self', departmentId: 'works' } },
        { id: 'RTI-2025-0003', score: 1.5, record: { subject: 'Valid precedent', departmentId: 'works' } },
      ],
    },
    validatePayloadFn: () => ({ ok: true, data: { action: 'regenerate' } }),
    checkAccessFn: () => true,
    onError: (status, msg) => Object.assign(new Error(msg), { status }),
  });

  assert.equal(updatedSimilar.length, 1);
  assert.equal(updatedSimilar[0].matchedApplicationId, 'RTI-2025-0003');
  assert.equal(updatedSimilar[0].score, 100);
});

// --- 3. Live Disposable PostgreSQL Constraint, Concurrency & Failure Resilience Tests ---

async function startNextServer({ port, env }) {
  const child = spawn(
    process.execPath,
    [path.join('node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(port), '-H', '127.0.0.1'],
    {
      env: { ...process.env, NODE_ENV: 'production', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d.toString()));

  async function stop() {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    if (!child.killed) child.kill('SIGKILL');
  }

  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/auth/me`);
      if (r.status) return { base: `http://127.0.0.1:${port}`, stop };
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  await stop();
  throw new Error(`Next server failed to start on port ${port}: ${stderr}`);
}

test(
  'LIVE POSTGRES HARDENING: DB check constraints, case-insensitive uniqueness, concurrent PATCH/register races, and DB outage isolation',
  { skip: process.env.PG_LIVE_TEST !== '1' },
  async () => {
    require('dotenv/config');
    const { Client, Pool } = require('pg');
    const { PrismaPg } = require('@prisma/adapter-pg');
    const { PrismaClient } = await import('../generated/prisma/client.ts');
    const { runJsonMigration } = await import('../lib/json-migration.js');

    const baseUrlStr = process.env.DATABASE_URL;
    assert.ok(baseUrlStr && baseUrlStr.trim(), 'DATABASE_URL must be configured for PG_LIVE_TEST=1');

    const baseUrl = new URL(baseUrlStr);
    const mainDbName = baseUrl.pathname.replace(/^\//, '');
    const testDbName = `rti_ai_portal_stage5_test_${process.pid}`;
    assert.notEqual(testDbName, mainDbName);
    assert.notEqual(testDbName, 'rti_ai_portal');

    const adminUrl = new URL(baseUrlStr);
    adminUrl.pathname = '/postgres';

    const testDbUrlObj = new URL(baseUrlStr);
    testDbUrlObj.pathname = `/${testDbName}`;
    const testDbUrl = testDbUrlObj.toString();

    const adminClient = new Client({ connectionString: adminUrl.toString() });
    await adminClient.connect();

    let testPrisma = null;
    let mainServer = null;
    let failServer = null;

    try {
      await adminClient.query(`CREATE DATABASE "${testDbName}"`);

      execSync('npx prisma migrate deploy', {
        env: { ...process.env, DATABASE_URL: testDbUrl },
        stdio: 'pipe',
      });

      const pool = new Pool({ connectionString: testDbUrl, max: 5, connectionTimeoutMillis: 5000 });
      testPrisma = new PrismaClient({ adapter: new PrismaPg(pool, { disposeExternalPool: true }) });

      await runJsonMigration({
        prisma: testPrisma,
        sourcePath: path.join(process.cwd(), 'data', 'db.json'),
        expectedDbName: testDbName,
      });

      // A. Verify DB-level CHECK constraints & case-insensitive unique email index reject corrupted rows
      await assert.rejects(
        () =>
          testPrisma.user.create({
            data: { id: 'u_ci_dup', name: 'Mixed Case Dup', email: 'Citizen@Example.COM', role: 'citizen', passwordHash: 'h' },
          }),
        (err) => isUniqueViolation(err)
      );

      await assert.rejects(
        () =>
          testPrisma.user.create({
            data: { id: 'u_bad_arc', name: 'Bad Archive', email: 'badarc@example.com', role: 'citizen', isSystemArchive: true, passwordHash: 'hash' },
          }),
        (err) => isConstraintViolation(err)
      );

      await assert.rejects(
        () =>
          testPrisma.user.create({
            data: { id: 'u_bad_off', name: 'Deptless Officer', email: 'deptless@gov.in', role: 'officer', departmentId: null, passwordHash: 'hash' },
          }),
        (err) => isConstraintViolation(err)
      );

      await assert.rejects(
        () =>
          testPrisma.$executeRawUnsafe(
            `INSERT INTO "RtiApplication" (id, "userId", "departmentId", "applicantName", subject, description, fee, status, "createdAt", "dueDate", "updatedAt") VALUES ('RTI-2099-0001', 'u_citizen', 'works', 'Test', 'Neg Fee Subject', 'Neg Fee Description', -10, 'under_review', NOW(), NOW() + interval '30 days', NOW())`
          ),
        (err) => isConstraintViolation(err)
      );

      await assert.rejects(
        () =>
          testPrisma.$executeRawUnsafe(
            `INSERT INTO "RtiApplication" (id, "userId", "departmentId", "applicantName", subject, description, fee, status, "createdAt", "dueDate", "updatedAt") VALUES ('RTI-2099-0002', 'u_citizen', 'works', 'Test', 'Bad Due', 'Bad Due Description', 10, 'under_review', NOW(), NOW() - interval '1 day', NOW())`
          ),
        (err) => isConstraintViolation(err)
      );

      await assert.rejects(
        () =>
          testPrisma.$executeRawUnsafe(
            `INSERT INTO "RtiApplication" (id, "userId", "departmentId", "applicantName", subject, description, fee, status, "finalResponse", "createdAt", "dueDate", "updatedAt") VALUES ('RTI-2099-0003', 'u_citizen', 'works', 'Test', 'Bad Status', 'Under review with response', 10, 'under_review', 'Leaky response', NOW(), NOW() + interval '10 days', NOW())`
          ),
        (err) => isConstraintViolation(err)
      );

      await assert.rejects(
        () =>
          testPrisma.$executeRawUnsafe(
            `INSERT INTO "AiAnalysis" (id, "applicationId", "suggestedDepartmentId", category, summary, confidence, engine) VALUES ('ai_bad_conf', 'RTI-2026-0016', 'works', 'Works', 'Summary', 150, 'rules')`
          ),
        (err) => isConstraintViolation(err)
      );

      await assert.rejects(
        () =>
          testPrisma.$executeRawUnsafe(
            `INSERT INTO "SimilarReference" (id, "sourceApplicationId", "matchedApplicationId", "matchedSubject", "matchedDepartmentId", score, rank) VALUES ('sim_self', 'RTI-2026-0016', 'RTI-2026-0016', 'Self', 'works', 50, 0)`
          ),
        (err) => isConstraintViolation(err)
      );

      await assert.rejects(
        () =>
          testPrisma.$executeRawUnsafe(
            `INSERT INTO "TimelineEvent" (id, "applicationId", seq, at, status, note) VALUES ('tl_neg', 'RTI-2026-0016', -1, NOW(), 'submitted', 'Neg')`
          ),
        (err) => isConstraintViolation(err)
      );

      // B. Start real Next.js HTTP production server against disposable DB
      const jwtSecret = crypto.randomBytes(32).toString('hex');
      mainServer = await startNextServer({
        port: 3481,
        env: {
          DATABASE_URL: testDbUrl,
          JWT_SECRET: jwtSecret,
          ENABLE_DEMO_ACCOUNTS: 'true',
          TRUST_PROXY_HOPS: '1',
        },
      });
      const base = mainServer.base;

      // B1. Concurrent duplicate registration race with case difference
      const [reg1, reg2] = await Promise.all([
        fetch(`${base}/api/auth/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.1' },
          body: JSON.stringify({ name: 'Race User A', email: 'RaceUser@Example.COM', password: 'Password123!' }),
        }),
        fetch(`${base}/api/auth/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.2' },
          body: JSON.stringify({ name: 'Race User B', email: 'raceuser@example.com', password: 'Password123!' }),
        }),
      ]);
      const regStatuses = [reg1.status, reg2.status].sort((a, b) => a - b);
      assert.deepEqual(regStatuses, [200, 409]);

      const raceUsers = await testPrisma.user.findMany({ where: { email: 'raceuser@example.com' } });
      assert.equal(raceUsers.length, 1);

      const winnerCookie = (reg1.status === 200 ? reg1 : reg2).headers.get('set-cookie').split(';')[0];

      // Create two new under_review RTIs to test concurrent officer workflow races
      const rtiRes1 = await fetch(`${base}/api/rti`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: winnerCookie, 'x-forwarded-for': '198.51.100.3' },
        body: JSON.stringify({
          subject: 'Road resurfacing expenditure ward 7',
          description: 'Please provide approved contractor bills and road resurfacing work completion report for ward 7.',
        }),
      });
      assert.equal(rtiRes1.status, 200);
      const rti1 = (await rtiRes1.json()).record;

      const rtiRes2 = await fetch(`${base}/api/rti`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: winnerCookie, 'x-forwarded-for': '198.51.100.3' },
        body: JSON.stringify({
          subject: 'Bypass drainage tender allocation ward 9',
          description: 'Please provide approved drainage tender details and road repair status for city ward 9.',
        }),
      });
      assert.equal(rtiRes2.status, 200);
      const rti2 = (await rtiRes2.json()).record;
      assert.equal(rti1.departmentId, rti2.departmentId);

      // Provision a dedicated non-demo officer for that department in the disposable test DB
      const stage5OfficerEmail = `stage5.officer.${rti1.departmentId}@gov.in`;
      await testPrisma.user.create({
        data: {
          id: 'u_stage5_off',
          name: 'Stage5 Test Officer',
          email: stage5OfficerEmail,
          role: 'officer',
          departmentId: rti1.departmentId,
          passwordHash: bcrypt.hashSync('Stage5Officer123!', 10),
          isDemo: false,
          isSystemArchive: false,
        },
      });

      const offLogin = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.4' },
        body: JSON.stringify({ email: stage5OfficerEmail, password: 'Stage5Officer123!' }),
      });
      assert.equal(offLogin.status, 200);
      const offCookie = offLogin.headers.get('set-cookie').split(';')[0];

      // B2. Concurrent approve vs reject race on rti1 -> 1 succeeds (200), 1 rejected (400 closed)
      const [approveRace, rejectRace] = await Promise.all([
        fetch(`${base}/api/rti/${rti1.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: offCookie, 'x-forwarded-for': '198.51.100.5' },
          body: JSON.stringify({
            action: 'approve',
            finalResponse: 'Approved official response text enclosed for ward 7 road resurfacing expenditure.',
          }),
        }),
        fetch(`${base}/api/rti/${rti1.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: offCookie, 'x-forwarded-for': '198.51.100.6' },
          body: JSON.stringify({
            action: 'reject',
            reason: 'Information exempt under ongoing audit inquiry Section 8.',
          }),
        }),
      ]);
      const arStatuses = [approveRace.status, rejectRace.status].sort((a, b) => a - b);
      assert.deepEqual(arStatuses, [200, 400]);

      const finalRti1 = await testPrisma.rtiApplication.findUnique({
        where: { id: rti1.id },
        include: { timeline: { orderBy: { seq: 'asc' } } },
      });
      assert.ok(finalRti1.status === 'responded' || finalRti1.status === 'rejected');
      assert.ok(finalRti1.responseDate instanceof Date);
      assert.deepEqual(finalRti1.timeline.map((t) => t.seq), [0, 1, 2]);

      // B3. Concurrent approve vs transfer race on rti2 -> 1 wins (200), other fails (400 or 404), consistent DB invariants
      const altDept = rti2.departmentId === 'finance' ? 'works' : 'finance';
      const [approveTransfer1, approveTransfer2] = await Promise.all([
        fetch(`${base}/api/rti/${rti2.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: offCookie, 'x-forwarded-for': '198.51.100.7' },
          body: JSON.stringify({
            action: 'approve',
            finalResponse: 'Approved drainage tender summary and inspection report enclosed.',
          }),
        }),
        fetch(`${base}/api/rti/${rti2.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: offCookie, 'x-forwarded-for': '198.51.100.8' },
          body: JSON.stringify({
            action: 'transfer',
            departmentId: altDept,
          }),
        }),
      ]);
      const atStatuses = [approveTransfer1.status, approveTransfer2.status].sort((a, b) => a - b);
      assert.equal(atStatuses[0], 200);
      assert.ok(atStatuses[1] === 400 || atStatuses[1] === 404);

      const finalRti2 = await testPrisma.rtiApplication.findUnique({
        where: { id: rti2.id },
        include: { timeline: { orderBy: { seq: 'asc' } } },
      });
      assert.equal(finalRti2.timeline.length, 3);
      assert.deepEqual(finalRti2.timeline.map((t) => t.seq), [0, 1, 2]);

      // C. DB outage / unreachable port fails fast with clean 500 JSON and never leaks credentials or falls back to JSON
      const badDbUrlObj = new URL(baseUrlStr);
      badDbUrlObj.port = '54399';
      badDbUrlObj.pathname = '/rti_nonexistent_test';
      failServer = await startNextServer({
        port: 3482,
        env: {
          DATABASE_URL: badDbUrlObj.toString(),
          PG_CONNECT_TIMEOUT_MS: '800',
          JWT_SECRET: jwtSecret,
          TRUST_PROXY_HOPS: '1',
        },
      });

      const [failTrack, failSearch, failLogin] = await Promise.all([
        fetch(`${failServer.base}/api/track?id=RTI-2026-0016`, { headers: { 'x-forwarded-for': '198.51.100.20' } }),
        fetch(`${failServer.base}/api/search?q=road`, { headers: { 'x-forwarded-for': '198.51.100.21' } }),
        fetch(`${failServer.base}/api/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.22' },
          body: JSON.stringify({ email: 'citizen@example.com', password: 'password123' }),
        }),
      ]);
      for (const r of [failTrack, failSearch, failLogin]) {
        assert.equal(r.status, 500);
        const txt = await r.text();
        assert.equal(txt.includes('54399'), false);
        assert.equal(txt.includes('postgresql://'), false);
        assert.equal(txt.includes('rti_nonexistent_test'), false);
      }
    } finally {
      if (mainServer) await mainServer.stop();
      if (failServer) await failServer.stop();
      if (testPrisma) await testPrisma.$disconnect();
      await adminClient.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
      await adminClient.end();
    }
  }
);
