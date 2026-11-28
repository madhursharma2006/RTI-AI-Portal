import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { execSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import bcrypt from 'bcryptjs';
import { SignJWT } from 'jose';

import {
  DEFAULT_AI_MAX_RETRIES,
  DEFAULT_AI_TIMEOUT_MS,
  analyzeRTI,
  generateDraft,
  getAiMaxRetries,
  getAiTimeoutMs,
  sanitizeAiError,
} from '../lib/ai.js';
import { searchArchiveRecords } from '../lib/rti.js';
import { getDepartment } from '../lib/departments.js';
import { createPgRepo } from '../lib/pg-repo.js';
import { buildLoginRedirectUrl } from '../lib/redirect.js';

const require = createRequire('file:///E:/RTI-AI-Portal/package.json');

function withEnv(vars, fn) {
  const prev = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const k of Object.keys(vars)) {
        if (prev[k] === undefined) delete process.env[k];
        else process.env[k] = prev[k];
      }
    });
}

// --- BUG-01 Tests: Bounded Anthropic Timeout, Retry, Fallback & Sanitized Logging ---

test('BUG-01: AI timeout and retry config enforce safe bounds and sanitize secrets', async () => {
  await withEnv({ ANTHROPIC_TIMEOUT_MS: undefined, ANTHROPIC_MAX_RETRIES: undefined }, () => {
    assert.equal(getAiTimeoutMs(), DEFAULT_AI_TIMEOUT_MS);
    assert.equal(getAiMaxRetries(), DEFAULT_AI_MAX_RETRIES);
  });

  await withEnv({ ANTHROPIC_TIMEOUT_MS: '50', ANTHROPIC_MAX_RETRIES: '99' }, () => {
    assert.equal(getAiTimeoutMs(), DEFAULT_AI_TIMEOUT_MS);
    assert.equal(getAiMaxRetries(), DEFAULT_AI_MAX_RETRIES);
  });

  await withEnv({ ANTHROPIC_TIMEOUT_MS: '15000', ANTHROPIC_MAX_RETRIES: '2' }, () => {
    assert.equal(getAiTimeoutMs(), 15000);
    assert.equal(getAiMaxRetries(), 2);
  });

  const dirty = new Error('Auth failed for key sk-ant-api03-supersecret123 at postgresql://u:p@db/app Bearer abc.def.ghi');
  const clean = sanitizeAiError(dirty);
  assert.equal(clean.includes('supersecret123'), false);
  assert.equal(clean.includes('u:p@db'), false);
  assert.equal(clean.includes('abc.def.ghi'), false);
  assert.ok(clean.includes('sk-ant-[REDACTED]'));
});

test('BUG-01: analyzeRTI and generateDraft pass bounded options, handle timeouts/errors/retries, and fall back safely', async () => {
  await withEnv({ ANTHROPIC_API_KEY: 'sk-ant-mock-test-key-value' }, async () => {
    // 1. Normal mocked provider response
    let capturedClientOpts = null;
    let capturedReqOpts = null;
    const okClient = (opts) => {
      capturedClientOpts = opts;
      return {
        messages: {
          create: async (_body, reqOpts) => {
            capturedReqOpts = reqOpts;
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    departmentId: 'health',
                    category: 'Hospital Supply',
                    priority: 'normal',
                    summary: 'Requests medicine stock data.',
                    keywords: ['medicine', 'hospital'],
                    confidence: 91,
                    exemptionFlag: null,
                    isValidRequest: true,
                  }),
                },
              ],
            };
          },
        },
      };
    };

    const okAnalysis = await analyzeRTI(
      { subject: 'Hospital medicine stock', description: 'Please share district hospital stock details.' },
      { createClient: okClient, timeoutMs: 11000, maxRetries: 1 }
    );
    assert.equal(okAnalysis.engine, 'claude');
    assert.equal(okAnalysis.departmentId, 'health');
    assert.equal(okAnalysis.confidence, 91);
    assert.equal(capturedClientOpts.timeout, 11000);
    assert.equal(capturedClientOpts.maxRetries, 1);
    assert.ok(capturedReqOpts.signal instanceof AbortSignal);

    // 2. Hung provider triggers bounded timeout and falls back without throwing
    const logs = [];
    const origErr = console.error;
    console.error = (...a) => logs.push(a.join(' '));
    try {
      const hangingClient = () => ({
        messages: {
          create: () => new Promise(() => {}),
        },
      });
      const t0 = Date.now();
      const timedOutAnalysis = await analyzeRTI(
        { subject: 'Road repair expenditure', description: 'Please provide road repair expenditure for ward 2.' },
        { createClient: hangingClient, timeoutMs: 30, maxRetries: 0 }
      );
      assert.ok(Date.now() - t0 < 1000);
      assert.equal(timedOutAnalysis.engine, 'rules');
      assert.equal(timedOutAnalysis.departmentId, 'works');

      // 3. Provider error leaks no key in sanitized logs & falls back cleanly
      const failingClient = () => ({
        messages: {
          create: async () => {
            throw new Error('401 Invalid key sk-ant-api03-LEAKTEST999');
          },
        },
      });
      const failedDraft = await generateDraft(
        {
          rti: { id: 'RTI-2026-0100', applicantName: 'Aarav', subject: 'Road repair', description: 'Details', createdAt: '2026-11-28T00:00:00Z', ai: timedOutAnalysis },
          department: getDepartment('works'),
          similar: [],
        },
        { createClient: failingClient, timeoutMs: 200, maxRetries: 1 }
      );
      assert.match(failedDraft, /RTI Application No\. RTI-2026-0100/);
      assert.equal(logs.some((l) => l.includes('LEAKTEST999')), false);

      // 4. Malformed / empty provider text falls back safely
      const weirdClient = () => ({
        messages: {
          create: async () => ({ content: [{ type: 'text', text: 'not valid json {{{' }] }),
        },
      });
      const malformedAnalysis = await analyzeRTI(
        { subject: 'Water pipeline repair', description: 'Water supply pipeline status in Sector 5.' },
        { createClient: weirdClient, timeoutMs: 200, maxRetries: 0 }
      );
      assert.equal(malformedAnalysis.engine, 'rules');
      assert.equal(malformedAnalysis.departmentId, 'water');
    } finally {
      console.error = origErr;
    }
  });
});

// --- BUG-02 Tests: Archive Search for Exact ID, ID Prefix, Department ID/Name & Semantic ---

test('BUG-02: searchArchiveRecords matches exact ID, ID prefix, department ID/name, mixed & semantic queries while enforcing privacy', () => {
  const sampleCorpus = [
    {
      id: 'RTI-2025-0001',
      status: 'responded',
      departmentId: 'works',
      subject: 'City bypass road tender value',
      description: 'Provide approved contractor details and completion report for city bypass highway.',
      finalResponse: 'Work awarded to ABC Infra for INR 4.2 Cr.',
      responseDate: '2025-05-10T00:00:00.000Z',
    },
    {
      id: 'RTI-2025-0002',
      status: 'responded',
      departmentId: 'health',
      subject: 'District hospital medicine stock',
      description: 'Month-wise essential drug inventory and doctors count at district clinic.',
      finalResponse: 'Stock register enclosed with 142 essential items.',
      responseDate: '2025-06-12T00:00:00.000Z',
    },
    {
      id: 'RTI-2026-0010',
      status: 'responded',
      departmentId: 'works',
      subject: 'Bridge safety inspection report',
      description: 'Structural safety certificate for North River bridge.',
      finalResponse: 'Inspection report attached.',
      responseDate: '2026-02-01T00:00:00.000Z',
    },
    {
      id: 'RTI-2026-0099',
      status: 'under_review',
      departmentId: 'works',
      subject: 'Pending bridge maintenance',
      description: 'Should never appear in public search.',
      finalResponse: 'Internal leak if returned',
      responseDate: '2026-03-01T00:00:00.000Z',
    },
  ];

  // Exact RTI ID ranks #1 (100%)
  const exactHits = searchArchiveRecords(sampleCorpus, 'rti-2025-0001', 10);
  assert.equal(exactHits.length, 1);
  assert.equal(exactHits[0].id, 'RTI-2025-0001');
  assert.equal(exactHits[0].score, 1);

  // Prefix ID search returns matching responded rows only (excludes under_review RTI-2026-0099)
  const prefix2025 = searchArchiveRecords(sampleCorpus, 'RTI-2025', 10);
  assert.deepEqual(prefix2025.map((h) => h.id), ['RTI-2025-0002', 'RTI-2025-0001']);
  assert.equal(prefix2025[0].score, 0.95);

  const prefix2026 = searchArchiveRecords(sampleCorpus, 'RTI-2026-', 10);
  assert.deepEqual(prefix2026.map((h) => h.id), ['RTI-2026-0010']);
  assert.equal(searchArchiveRecords(sampleCorpus, 'RTI-2026-0099', 10).length, 0);

  // Department ID match
  const deptIdHits = searchArchiveRecords(sampleCorpus, 'works', 10);
  assert.equal(deptIdHits.length, 2);
  assert.ok(deptIdHits.every((h) => h.record.departmentId === 'works'));

  // Department Name match
  const deptNameHits = searchArchiveRecords(sampleCorpus, 'Health & Family Welfare', 10);
  assert.deepEqual(deptNameHits.map((h) => h.id), ['RTI-2025-0002']);

  // Mixed query (dept + content boost) puts specific match first
  const mixedHits = searchArchiveRecords(sampleCorpus, 'works bridge safety', 10);
  assert.equal(mixedHits[0].id, 'RTI-2026-0010');

  // Semantic description search
  const descHits = searchArchiveRecords(sampleCorpus, 'drug inventory clinic', 10);
  assert.equal(descHits[0].id, 'RTI-2025-0002');

  // Empty, nonexistent, special chars, SQLi
  assert.deepEqual(searchArchiveRecords(sampleCorpus, '', 10), []);
  assert.deepEqual(searchArchiveRecords(sampleCorpus, '   ', 10), []);
  assert.deepEqual(searchArchiveRecords(sampleCorpus, 'nonexistent_zebra_query', 10), []);
  assert.deepEqual(searchArchiveRecords(sampleCorpus, "'; DROP TABLE \"RtiApplication\"; --", 10), []);
});

// --- BUG-03 Tests: Case-Insensitive Email Lookup Unit Checks ---

test('BUG-03: findUserByEmail uses case-insensitive query, normalizes whitespace, and handles ambiguity defensively', async () => {
  let lastWhere = null;
  const repoSingle = createPgRepo({
    user: {
      findMany: async ({ where }) => {
        lastWhere = where;
        return [{ id: 'u_legacy', email: 'Legacy.User@Example.COM', role: 'citizen' }];
      },
    },
  });

  const found = await repoSingle.findUserByEmail('  LEGACY.USER@example.com  ');
  assert.equal(found.id, 'u_legacy');
  assert.deepEqual(lastWhere, { email: { equals: 'legacy.user@example.com', mode: 'insensitive' } });

  // Defensive ambiguity: refuses when two non-exact case variants exist, prefers exact lowercase if unambiguous
  const repoAmbiguousNoExact = createPgRepo({
    user: {
      findMany: async () => [
        { id: 'u1', email: 'Dup@Example.com' },
        { id: 'u2', email: 'DUP@example.com' },
      ],
    },
  });
  assert.equal(await repoAmbiguousNoExact.findUserByEmail('dup@example.com'), null);

  const repoAmbiguousWithExact = createPgRepo({
    user: {
      findMany: async () => [
        { id: 'u_exact', email: 'dup@example.com' },
        { id: 'u_old', email: 'DUP@example.com' },
      ],
    },
  });
  assert.equal((await repoAmbiguousWithExact.findUserByEmail('DUP@EXAMPLE.COM')).id, 'u_exact');
});

// --- BUG-04 Tests: Safe Login Redirect URL Helper ---

test('BUG-04: buildLoginRedirectUrl builds safe same-origin login next parameters without loops or open redirects', () => {
  assert.equal(buildLoginRedirectUrl('/dashboard'), '/login?next=%2Fdashboard');
  assert.equal(buildLoginRedirectUrl('/application/RTI-2026-0016'), '/login?next=%2Fapplication%2FRTI-2026-0016');
  assert.equal(buildLoginRedirectUrl('https://evil.example/steal'), '/login?next=%2Fdashboard');
  assert.equal(buildLoginRedirectUrl('//evil.example/steal'), '/login?next=%2Fdashboard');
  assert.equal(buildLoginRedirectUrl('/login?next=/dashboard'), '/login?next=%2Fdashboard');
  assert.equal(buildLoginRedirectUrl('/register'), '/login?next=%2Fdashboard');
});

// --- LIVE POSTGRES & HTTP INTEGRATION FOR BUG-02, BUG-03 & BUG-04 ---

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
    await new Promise((r) => setTimeout(r, 350));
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
  'LIVE POSTGRES STAGE 6.1: public search ID/dept matching, mixed-case legacy email login, and proxy/session expiry redirects',
  { skip: process.env.PG_LIVE_TEST !== '1' },
  async () => {
    require('dotenv/config');
    const { Client, Pool } = require('pg');
    const { PrismaPg } = require('@prisma/adapter-pg');
    const { PrismaClient } = await import('../generated/prisma/client.ts');
    const { runJsonMigration } = await import('../lib/json-migration.js');

    const baseUrlStr = process.env.DATABASE_URL;
    assert.ok(baseUrlStr && baseUrlStr.trim(), 'DATABASE_URL required');

    const testDbName = `rti_ai_portal_stage61_test_${process.pid}`;
    assert.notEqual(testDbName, 'rti_ai_portal');

    const adminUrl = new URL(baseUrlStr);
    adminUrl.pathname = '/postgres';
    const testDbUrlObj = new URL(baseUrlStr);
    testDbUrlObj.pathname = `/${testDbName}`;
    const testDbUrl = testDbUrlObj.toString();

    const adminClient = new Client({ connectionString: adminUrl.toString() });
    await adminClient.connect();

    let testPrisma = null;
    let server = null;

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

      const jwtSecret = crypto.randomBytes(32).toString('hex');
      server = await startNextServer({
        port: 3496,
        env: {
          DATABASE_URL: testDbUrl,
          JWT_SECRET: jwtSecret,
          ENABLE_DEMO_ACCOUNTS: 'true',
          TRUST_PROXY_HOPS: '1',
        },
      });
      const base = server.base;

      // 1. BUG-02 Live HTTP Search checks
      const [rExactId, rPrefixId, rDeptId, rDeptName, rUnderReview, rSqli] = await Promise.all([
        fetch(`${base}/api/search?q=RTI-2025-0001`, { headers: { 'x-forwarded-for': '203.0.113.80' } }),
        fetch(`${base}/api/search?q=RTI-2025-00`, { headers: { 'x-forwarded-for': '203.0.113.81' } }),
        fetch(`${base}/api/search?q=health`, { headers: { 'x-forwarded-for': '203.0.113.82' } }),
        fetch(`${base}/api/search?q=${encodeURIComponent('Public Works')}`, { headers: { 'x-forwarded-for': '203.0.113.83' } }),
        fetch(`${base}/api/search?q=RTI-2026-0016`, { headers: { 'x-forwarded-for': '203.0.113.84' } }),
        fetch(`${base}/api/search?q=${encodeURIComponent("' OR 1=1 --")}`, { headers: { 'x-forwarded-for': '203.0.113.85' } }),
      ]);
      const exactJ = await rExactId.json();
      const prefixJ = await rPrefixId.json();
      const deptIdJ = await rDeptId.json();
      const deptNameJ = await rDeptName.json();
      const underRevJ = await rUnderReview.json();
      const sqliJ = await rSqli.json();

      assert.equal(exactJ.results[0].id, 'RTI-2025-0001');
      assert.equal(exactJ.results[0].score, 100);
      assert.equal('draft' in exactJ.results[0], false);
      assert.equal('applicantEmail' in exactJ.results[0], false);
      assert.ok(prefixJ.results.length >= 2);
      assert.ok(prefixJ.results.every((r) => r.id.startsWith('RTI-2025-00')));
      assert.ok(deptIdJ.results.length >= 1 && deptIdJ.results[0].departmentId === 'health');
      assert.ok(deptNameJ.results.length >= 1 && deptNameJ.results[0].departmentId === 'works');
      assert.ok(deptNameJ.results[0].score >= 85);
      assert.equal(underRevJ.results.length, 0, 'under_review RTI must not appear in public search');
      assert.equal(sqliJ.results.length, 0);

      // 2. BUG-03 Live Mixed-Case Legacy DB User Login + Case Duplicate Registration Rejection
      const legacyHash = bcrypt.hashSync('LegacyPass123!', 10);
      await testPrisma.user.create({
        data: {
          id: 'u_legacy_mixed',
          name: 'Legacy Mixed Case',
          email: 'Legacy.MixedCase@Example.COM',
          role: 'citizen',
          passwordHash: legacyHash,
        },
      });

      for (const variant of ['legacy.mixedcase@example.com', 'LEGACY.MIXEDCASE@EXAMPLE.COM', '  Legacy.MixedCase@example.com  ']) {
        const res = await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.9${variant.length % 10}` },
          body: JSON.stringify({ email: variant, password: 'LegacyPass123!' }),
        });
        assert.equal(res.status, 200, `Expected login success for variant: ${variant}`);
      }

      const dupMixedReg = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.100' },
        body: JSON.stringify({ name: 'Dup Attempt', email: 'legacy.mixedcase@example.com', password: 'Password123!' }),
      });
      assert.equal(dupMixedReg.status, 409);

      // 3. BUG-04 Live Proxy & API Session Validation / Redirect Checks
      const keyBytes = new TextEncoder().encode(jwtSecret);
      const validLegacyTok = await new SignJWT({ uid: 'u_legacy_mixed', role: 'citizen' })
        .setProtectedHeader({ alg: 'HS256' })
        .setExpirationTime('1h')
        .sign(keyBytes);
      const expiredTok = await new SignJWT({ uid: 'u_legacy_mixed', role: 'citizen' })
        .setProtectedHeader({ alg: 'HS256' })
        .setExpirationTime(Math.floor(Date.now() / 1000) - 30)
        .sign(keyBytes);
      const roleMismatchTok = await new SignJWT({ uid: 'u_legacy_mixed', role: 'officer' })
        .setProtectedHeader({ alg: 'HS256' })
        .setExpirationTime('1h')
        .sign(keyBytes);
      const deletedUserTok = await new SignJWT({ uid: 'u_does_not_exist_999', role: 'citizen' })
        .setProtectedHeader({ alg: 'HS256' })
        .setExpirationTime('1h')
        .sign(keyBytes);

      // Create temporary deptless officer in DB to test proxy/session rejection
      await testPrisma.$executeRawUnsafe(
        `ALTER TABLE "User" DROP CONSTRAINT "User_officer_department_chk"`
      );
      await testPrisma.user.create({
        data: {
          id: 'u_deptless_off',
          name: 'Deptless Officer',
          email: 'deptless.off@gov.in',
          role: 'officer',
          departmentId: null,
          passwordHash: legacyHash,
        },
      });
      const deptlessOffTok = await new SignJWT({ uid: 'u_deptless_off', role: 'officer' })
        .setProtectedHeader({ alg: 'HS256' })
        .setExpirationTime('1h')
        .sign(keyBytes);

      // Valid citizen accessing dashboard & nonexistent RTI (should render page 200 and get API 404, NOT redirect to login)
      const [rDashOk, rAppPageOk, rApi404] = await Promise.all([
        fetch(`${base}/dashboard`, { headers: { cookie: `rti_session=${validLegacyTok}` }, redirect: 'manual' }),
        fetch(`${base}/application/RTI-2099-9999`, { headers: { cookie: `rti_session=${validLegacyTok}` }, redirect: 'manual' }),
        fetch(`${base}/api/rti/RTI-2099-9999`, { headers: { cookie: `rti_session=${validLegacyTok}` } }),
      ]);
      assert.equal(rDashOk.status, 200);
      assert.equal(rAppPageOk.status, 200);
      assert.equal(rApi404.status, 404);

      // Invalid/expired/tampered/role-mismatch/deleted/deptless sessions redirect safely to /login?next=... and clear cookie
      const badCases = [
        { name: 'missing', cookie: '', target: '/dashboard', expectNext: '/dashboard' },
        { name: 'expired', cookie: `rti_session=${expiredTok}`, target: '/application/RTI-2026-0016', expectNext: '/application/RTI-2026-0016' },
        { name: 'tampered', cookie: 'rti_session=bad.token.sig', target: '/dashboard', expectNext: '/dashboard' },
        { name: 'roleMismatch', cookie: `rti_session=${roleMismatchTok}`, target: '/dashboard', expectNext: '/dashboard' },
        { name: 'deletedUser', cookie: `rti_session=${deletedUserTok}`, target: '/application/RTI-2026-0016', expectNext: '/application/RTI-2026-0016' },
        { name: 'deptlessOfficer', cookie: `rti_session=${deptlessOffTok}`, target: '/dashboard', expectNext: '/dashboard' },
      ];
      for (const c of badCases) {
        const res = await fetch(`${base}${c.target}`, {
          headers: c.cookie ? { cookie: c.cookie } : {},
          redirect: 'manual',
        });
        assert.equal(res.status, 307, `Expected 307 redirect for ${c.name}`);
        const loc = res.headers.get('location') || '';
        const parsed = new URL(loc, base);
        assert.equal(parsed.pathname, '/login');
        assert.equal(parsed.searchParams.get('next'), c.expectNext);
        if (c.cookie) {
          assert.ok((res.headers.get('set-cookie') || '').includes('rti_session=;'), `Expected cookie cleanup for ${c.name}`);
        }
      }
    } finally {
      if (server) await server.stop();
      if (testPrisma) await testPrisma.$disconnect();
      await adminClient.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
      await adminClient.end();
    }
  }
);
