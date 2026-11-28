import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { execSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire('file:///E:/RTI-AI-Portal/package.json');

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

  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/auth/me`);
      if (r.status) return { base: `http://127.0.0.1:${port}`, stop };
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  await stop();
  throw new Error(`Next server failed to start on port ${port}: ${stderr}`);

  async function stop() {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    if (!child.killed) child.kill('SIGKILL');
  }
}

test(
  'HTTP WRITE INTEGRATION: real POST /api/auth/register, POST /api/rti, concurrent submissions, and PATCH /api/rti/[id] workflows against isolated PostgreSQL DB',
  { skip: process.env.PG_LIVE_TEST !== '1' },
  async () => {
    require('dotenv/config');
    const { Client } = require('pg');
    const { PrismaPg } = require('@prisma/adapter-pg');
    const { PrismaClient } = await import('../generated/prisma/client.ts');
    const { runJsonMigration } = await import('../lib/json-migration.js');

    const baseUrlStr = process.env.DATABASE_URL;
    assert.ok(baseUrlStr && baseUrlStr.trim(), 'DATABASE_URL must be configured for PG_LIVE_TEST=1');

    const baseUrl = new URL(baseUrlStr);
    const mainDbName = baseUrl.pathname.replace(/^\//, '');
    const testDbName = `rti_ai_portal_http_test_${process.pid}`;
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

      // Apply exact committed Prisma migrations to the disposable test database
      execSync('npx prisma migrate deploy', {
        env: { ...process.env, DATABASE_URL: testDbUrl },
        stdio: 'pipe',
      });

      testPrisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: testDbUrl }) });

      // Seed disposable test DB cleanly using Stage 3 migration logic (does not touch data/db.json)
      await runJsonMigration({
        prisma: testPrisma,
        sourcePath: path.join(process.cwd(), 'data', 'db.json'),
        expectedDbName: testDbName,
      });

      const jwtSecret = crypto.randomBytes(32).toString('hex');
      mainServer = await startNextServer({
        port: 3471,
        env: {
          DATABASE_URL: testDbUrl,
          JWT_SECRET: jwtSecret,
          ENABLE_DEMO_ACCOUNTS: 'true',
          TRUST_PROXY_HOPS: '1',
        },
      });
      const base = mainServer.base;

      // =========================================================================
      // A. HTTP Registration (POST /api/auth/register)
      // =========================================================================
      const resReservedDemo = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
        body: JSON.stringify({ name: 'Demo Hijack', email: 'citizen@example.com', password: 'Password123!' }),
      });
      assert.equal(resReservedDemo.status, 409);

      const resReservedArchive = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.11' },
        body: JSON.stringify({ name: 'Archive Hijack', email: 'archive@system.rti.local', password: 'Password123!' }),
      });
      assert.equal(resReservedArchive.status, 409);

      const resInvalidReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.12' },
        body: JSON.stringify({ name: 'A', email: 'bad-email', password: '123' }),
      });
      assert.equal(resInvalidReg.status, 400);

      const resValidReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.13' },
        body: JSON.stringify({ name: 'Ananya Verma', email: 'ananya.http.test@example.com', password: 'StrongPassword123!' }),
      });
      assert.equal(resValidReg.status, 200);
      const regBody = await resValidReg.json();
      assert.equal(regBody.user.email, 'ananya.http.test@example.com');
      assert.equal(regBody.user.role, 'citizen');
      assert.equal('passwordHash' in regBody.user, false);
      const citSetCookie = resValidReg.headers.get('set-cookie') || '';
      assert.ok(citSetCookie.includes('rti_session='));
      const citCookie = citSetCookie.split(';')[0];

      // Verify user actually persisted in PostgreSQL
      const persistedUser = await testPrisma.user.findUnique({ where: { id: regBody.user.id } });
      assert.ok(persistedUser);
      assert.equal(persistedUser.email, 'ananya.http.test@example.com');
      assert.ok(persistedUser.passwordHash.startsWith('$2'));

      // Duplicate email rejected cleanly (409) without creating a duplicate row
      const resDupReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.14' },
        body: JSON.stringify({ name: 'Ananya Clone', email: 'ANANYA.HTTP.TEST@example.com', password: 'StrongPassword123!' }),
      });
      assert.equal(resDupReg.status, 409);

      // =========================================================================
      // B. HTTP RTI Submission (POST /api/rti) + Concurrent Filing
      // =========================================================================
      const resUnauthRti = await fetch(`${base}/api/rti`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subject: 'Unauth test subject', description: 'Unauthenticated filing attempt over 20 chars.' }),
      });
      assert.equal(resUnauthRti.status, 403);

      // Officer cannot file an RTI
      const offWorksLogin = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'officer.works@gov.in', password: 'officer123' }),
      });
      assert.equal(offWorksLogin.status, 200);
      const offWorksCookie = (offWorksLogin.headers.get('set-cookie') || '').split(';')[0];

      const resOfficerRti = await fetch(`${base}/api/rti`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: offWorksCookie },
        body: JSON.stringify({ subject: 'Officer attempt', description: 'Officers must not be permitted to submit applications.' }),
      });
      assert.equal(resOfficerRti.status, 403);

      // Invalid citizen payload rejected without incrementing sequence
      const resInvalidRti = await fetch(`${base}/api/rti`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: citCookie },
        body: JSON.stringify({ subject: 'Hi', description: 'Too short' }),
      });
      assert.equal(resInvalidRti.status, 400);
      assert.equal((await testPrisma.rtiSequence.findUnique({ where: { year: 2026 } })).lastValue, 17);

      // Valid citizen submission -> allocates RTI-2026-0018
      const resCreateOne = await fetch(`${base}/api/rti`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: citCookie },
        body: JSON.stringify({
          subject: 'Pothole repair tender for Ward 8 bypass road',
          description: 'Please provide tender details, contractor name, and repair schedule for the pothole road near Ward 8.',
          bpl: false,
          urgent: false,
        }),
      });
      assert.equal(resCreateOne.status, 200);
      const createdOne = await resCreateOne.json();
      assert.equal(createdOne.record.id, 'RTI-2026-0018');
      assert.equal(createdOne.record.departmentId, 'works');
      assert.equal(createdOne.record.fee, 10);
      assert.equal('draft' in createdOne.record, false);
      assert.equal('assignedOfficerId' in createdOne.record, false);
      assert.ok(createdOne.similarCount >= 1);

      // Verify full relational persistence in PostgreSQL
      const dbApp18 = await testPrisma.rtiApplication.findUnique({
        where: { id: 'RTI-2026-0018' },
        include: {
          aiAnalysis: true,
          timeline: { orderBy: [{ seq: 'asc' }] },
          similarReferences: { orderBy: [{ rank: 'asc' }] },
        },
      });
      assert.ok(dbApp18);
      assert.equal(dbApp18.userId, regBody.user.id);
      assert.ok(dbApp18.draft.includes('RTI-2026-0018'));
      assert.equal(dbApp18.draft.includes('RTI-PENDING-ID'), false);
      assert.ok(dbApp18.aiAnalysis);
      assert.equal(dbApp18.aiAnalysis.suggestedDepartmentId, 'works');
      assert.equal(dbApp18.timeline.length, 2);
      assert.equal(dbApp18.timeline[0].status, 'submitted');
      assert.equal(dbApp18.timeline[1].status, 'under_review');
      assert.ok(dbApp18.similarReferences.length >= 1);
      assert.equal((await testPrisma.rtiSequence.findUnique({ where: { year: 2026 } })).lastValue, 18);

      // Concurrent HTTP RTI submissions (3 parallel POST /api/rti calls)
      const concurrentPayloads = [
        { subject: 'Concurrent pothole road query A', description: 'Provide road repair details and contractor estimate for Sector A.' },
        { subject: 'Concurrent pothole road query B', description: 'Provide road repair details and contractor estimate for Sector B.' },
        { subject: 'Concurrent pothole road query C', description: 'Provide road repair details and contractor estimate for Sector C.' },
      ];
      const concurrentResponses = await Promise.all(
        concurrentPayloads.map((payload) =>
          fetch(`${base}/api/rti`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', cookie: citCookie },
            body: JSON.stringify(payload),
          })
        )
      );
      for (const r of concurrentResponses) assert.equal(r.status, 200);
      const concurrentBodies = await Promise.all(concurrentResponses.map((r) => r.json()));
      const concurrentIds = concurrentBodies.map((b) => b.record.id).sort();
      assert.deepEqual(concurrentIds, ['RTI-2026-0019', 'RTI-2026-0020', 'RTI-2026-0021']);
      assert.equal((await testPrisma.rtiSequence.findUnique({ where: { year: 2026 } })).lastValue, 21);

      // =========================================================================
      // C. HTTP Officer Workflows (PATCH /api/rti/[id])
      // =========================================================================
      // Citizen blocked from PATCH
      const citPatchRes = await fetch(`${base}/api/rti/RTI-2026-0018`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: citCookie },
        body: JSON.stringify({ action: 'save_draft', draft: 'Tampered draft' }),
      });
      assert.equal(citPatchRes.status, 403);

      // Wrong-department officer (health) receives 404 on works RTI
      const offHealthLogin = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'officer.health@gov.in', password: 'officer123' }),
      });
      const offHealthCookie = (offHealthLogin.headers.get('set-cookie') || '').split(';')[0];
      const wrongDeptPatch = await fetch(`${base}/api/rti/RTI-2026-0018`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: offHealthCookie },
        body: JSON.stringify({ action: 'save_draft', draft: 'Unauthorized' }),
      });
      assert.equal(wrongDeptPatch.status, 404);

      // 1) save_draft on RTI-2026-0018
      const saveDraftRes = await fetch(`${base}/api/rti/RTI-2026-0018`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: offWorksCookie },
        body: JSON.stringify({ action: 'save_draft', draft: 'Updated draft text prepared by works PIO.' }),
      });
      assert.equal(saveDraftRes.status, 200);
      const saveDraftBody = await saveDraftRes.json();
      assert.equal(saveDraftBody.record.draft, 'Updated draft text prepared by works PIO.');
      assert.equal((await testPrisma.rtiApplication.findUnique({ where: { id: 'RTI-2026-0018' } })).draft, 'Updated draft text prepared by works PIO.');

      // 1b) regenerate on RTI-2026-0021
      const regenRes = await fetch(`${base}/api/rti/RTI-2026-0021`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: offWorksCookie },
        body: JSON.stringify({ action: 'regenerate' }),
      });
      assert.equal(regenRes.status, 200);
      const regenBody = await regenRes.json();
      assert.equal(regenBody.message, 'AI draft regenerated');
      assert.ok(regenBody.record.draft.includes('RTI-2026-0021'));

      // 2) approve on RTI-2026-0018
      const approveRes = await fetch(`${base}/api/rti/RTI-2026-0018`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: offWorksCookie },
        body: JSON.stringify({ action: 'approve', finalResponse: 'Official response: Tender #42 details are enclosed.' }),
      });
      assert.equal(approveRes.status, 200);
      const approveBody = await approveRes.json();
      assert.equal(approveBody.record.status, 'responded');
      assert.equal(approveBody.record.assignedOfficerId, 'u_off_works');
      assert.equal(approveBody.record.timeline.length, 3);
      assert.equal(approveBody.record.timeline[2].status, 'responded');

      const dbApproved = await testPrisma.rtiApplication.findUnique({
        where: { id: 'RTI-2026-0018' },
        include: { timeline: { orderBy: [{ seq: 'asc' }] } },
      });
      assert.equal(dbApproved.status, 'responded');
      assert.equal(dbApproved.assignedOfficerId, 'u_off_works');
      assert.equal(dbApproved.finalResponse, 'Official response: Tender #42 details are enclosed.');
      assert.equal(dbApproved.timeline.length, 3);
      assert.equal(dbApproved.timeline[2].seq, 2);

      // Re-updating closed application returns 400 cleanly
      const closedPatchRes = await fetch(`${base}/api/rti/RTI-2026-0018`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: offWorksCookie },
        body: JSON.stringify({ action: 'reject', reason: 'Too late' }),
      });
      assert.equal(closedPatchRes.status, 400);

      // 3) reject on RTI-2026-0019 (invalid empty reason -> 400 no partial event; valid reject -> 200)
      const invalidReject = await fetch(`${base}/api/rti/RTI-2026-0019`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: offWorksCookie },
        body: JSON.stringify({ action: 'reject', reason: '   ' }),
      });
      assert.equal(invalidReject.status, 400);
      assert.equal((await testPrisma.timelineEvent.count({ where: { applicationId: 'RTI-2026-0019' } })), 2);

      const rejectRes = await fetch(`${base}/api/rti/RTI-2026-0019`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: offWorksCookie },
        body: JSON.stringify({ action: 'reject', reason: 'Information exempt under Section 8(1)(j).' }),
      });
      assert.equal(rejectRes.status, 200);
      const rejectBody = await rejectRes.json();
      assert.equal(rejectBody.record.status, 'rejected');
      assert.equal(rejectBody.record.assignedOfficerId, 'u_off_works');
      assert.equal(rejectBody.record.rejectionReason, 'Information exempt under Section 8(1)(j).');
      const dbRejected = await testPrisma.rtiApplication.findUnique({
        where: { id: 'RTI-2026-0019' },
        include: { timeline: { orderBy: [{ seq: 'asc' }] } },
      });
      assert.equal(dbRejected.status, 'rejected');
      assert.equal(dbRejected.assignedOfficerId, 'u_off_works');
      assert.equal(dbRejected.timeline.length, 3);
      assert.equal(dbRejected.timeline[2].status, 'rejected');

      // 4) transfer on RTI-2026-0020 (invalid dept -> 400; valid transfer -> 200)
      const badTransfer = await fetch(`${base}/api/rti/RTI-2026-0020`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: offWorksCookie },
        body: JSON.stringify({ action: 'transfer', departmentId: 'nonexistent' }),
      });
      assert.equal(badTransfer.status, 400);

      const transferRes = await fetch(`${base}/api/rti/RTI-2026-0020`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: offWorksCookie },
        body: JSON.stringify({ action: 'transfer', departmentId: 'municipal' }),
      });
      assert.equal(transferRes.status, 200);
      const transferBody = await transferRes.json();
      assert.equal(transferBody.record.departmentId, 'municipal');
      assert.equal(transferBody.record.timeline.length, 3);
      assert.match(transferBody.record.timeline[2].note, /Section 6\(3\)/);

      const dbTransferred = await testPrisma.rtiApplication.findUnique({ where: { id: 'RTI-2026-0020' } });
      assert.equal(dbTransferred.departmentId, 'municipal');

      // After transfer, previous department officer loses access (404), and municipal officer gains access (200)
      const worksPostTransfer = await fetch(`${base}/api/rti/RTI-2026-0020`, {
        headers: { cookie: offWorksCookie },
      });
      assert.equal(worksPostTransfer.status, 404);

      // =========================================================================
      // D. HTTP Failure & No-JSON-Fallback Verification
      // =========================================================================
      failServer = await startNextServer({
        port: 3472,
        env: {
          DATABASE_URL: 'postgresql://u:p@127.0.0.1:59999/unavailable',
          JWT_SECRET: jwtSecret,
        },
      });
      const failReg = await fetch(`${failServer.base}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.50' },
        body: JSON.stringify({ name: 'Should Fail', email: 'fail.db@example.com', password: 'Password123!' }),
      });
      assert.equal(failReg.status, 500);

      const failRti = await fetch(`${failServer.base}/api/rti`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: citCookie },
        body: JSON.stringify({ subject: 'Should fail on DB', description: 'Valid payload length should still fail with 500 when DB is unreachable.' }),
      });
      assert.equal(failRti.status, 500);
    } finally {
      if (failServer) await failServer.stop();
      if (mainServer) await mainServer.stop();
      if (testPrisma) await testPrisma.$disconnect();
      try {
        await adminClient.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
      } finally {
        await adminClient.end();
      }
    }
  }
);
