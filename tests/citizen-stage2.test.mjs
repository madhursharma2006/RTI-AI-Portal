import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { execSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { SignJWT } from 'jose';

import { generateRtiApplicationPdf, generateRtiResponsePdf } from '../lib/pdf.js';
import { analyzeDepartmentRecommendations, ruleBasedImproveRtiText, improveRtiDraft } from '../lib/ai.js';

const require = createRequire('file:///E:/RTI-AI-Portal/package.json');

test('PDF Unit: generates valid PDF 1.4 buffers without raw UTF-8 bullet glyphs', () => {
  const sampleApp = {
    id: 'RTI-2026-0101',
    applicantName: 'Ananya Verma',
    subject: 'Repair status of ward 4 water pipeline',
    description: 'Kindly share certified copies of work orders and contractor invoices for April-June 2026.',
    departmentId: 'water',
    status: 'responded',
    bpl: false,
    urgent: false,
    fee: 10,
    createdAt: '2026-06-01T10:00:00.000Z',
    dueDate: '2026-07-01T10:00:00.000Z',
    responseDate: '2026-06-15T12:00:00.000Z',
    finalResponse: 'Work order #42 was completed on 10 June 2026.',
    timeline: [
      { at: '2026-06-01T10:00:00.000Z', status: 'submitted', note: 'Application received' },
      { at: '2026-06-15T12:00:00.000Z', status: 'responded', note: 'Response issued by PIO' },
    ],
    documents: [{ id: 'd1', fileName: 'bill.pdf', fileSize: 2048 }],
  };

  const appPdf = generateRtiApplicationPdf(sampleApp);
  assert.ok(Buffer.isBuffer(appPdf));
  const appStr = appPdf.toString('utf8');
  assert.ok(appStr.startsWith('%PDF-1.4'));
  assert.ok(appStr.trimEnd().endsWith('%%EOF'));
  assert.ok(!appStr.includes('•'), 'Footer/stream should not embed raw UTF-8 bullet bytes');

  const respPdf = generateRtiResponsePdf(sampleApp);
  assert.ok(Buffer.isBuffer(respPdf));
  assert.ok(respPdf.toString('utf8').startsWith('%PDF-1.4'));
  assert.ok(respPdf.toString('utf8').includes('OFFICIAL INFORMATION DISCLOSURE'));

  assert.throws(
    () => generateRtiResponsePdf({ ...sampleApp, status: 'under_review' }),
    /No official decision or response/
  );
});

test('AI Unit: analyzeDepartmentRecommendations provides citizen-friendly explanation and alternative departments', () => {
  const res = analyzeDepartmentRecommendations({
    subject: 'Road construction and water pipeline damage near hospital',
    description: 'Please provide tender details for pothole road repair, drinking water pipeline replacement, and medicine supply near clinic.',
  });

  assert.ok(typeof res.explanation === 'string' && res.explanation.length > 10);
  assert.ok(Array.isArray(res.alternatives));
  assert.ok(res.alternatives.length >= 1 && res.alternatives.length <= 2);
  for (const alt of res.alternatives) {
    assert.notEqual(alt.id, res.departmentId);
    assert.ok(alt.name && alt.emoji);
    assert.ok(typeof alt.confidence === 'number' && alt.confidence > 0);
  }
});

test('AI Unit: ruleBasedImproveRtiText and improveRtiDraft handle formatting, mock Claude, and error fallback', async () => {
  const rulesRes = ruleBasedImproveRtiText({
    subject: 'Why was road repair delayed',
    text: 'please tell me about the road repair work near Rampur village',
  });
  assert.equal(rulesRes.engine, 'rules');
  assert.ok(rulesRes.improvedText.includes('Section 6(1)'));
  assert.ok(rulesRes.suggestions.length >= 1);

  const prevKey = process.env.ANTHROPIC_API_KEY;
  try {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-fake-key';

    // Mock successful Claude JSON output
    const claudeOk = await improveRtiDraft(
      { subject: 'Road tender details', text: 'Please give contractor name and tender cost for bypass road in 2025.' },
      {
        createClient: () => ({
          messages: {
            create: async () => ({
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    improvedText: 'Kindly provide certified copies of the work order, contractor name, and sanctioned tender cost for the bypass road repair during 2025.',
                    suggestions: ['Add the exact highway or municipal ward identifier if known.'],
                  }),
                },
              ],
            }),
          },
        }),
      }
    );
    assert.equal(claudeOk.engine, 'claude');
    assert.match(claudeOk.improvedText, /certified copies/i);
    assert.equal(claudeOk.suggestions.length, 1);

    // Mock failed Claude client -> safe fallback without throwing or leaking API key
    const origErr = console.error;
    let logged = '';
    console.error = (...args) => {
      logged += args.join(' ');
    };
    try {
      const fallbackRes = await improveRtiDraft(
        { subject: 'Road tender', text: 'Give road tender details for city bypass work.' },
        {
          createClient: () => ({
            messages: {
              create: async () => {
                throw new Error('Upstream failure with key sk-ant-secret12345');
              },
            },
          }),
        }
      );
      assert.equal(fallbackRes.engine, 'rules-fallback');
      assert.ok(fallbackRes.improvedText.includes('Section 6(1)'));
      assert.ok(!logged.includes('sk-ant-secret12345'));
    } finally {
      console.error = origErr;
    }
  } finally {
    if (prevKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevKey;
  }
});

function startNextServer({ port, env }) {
  return new Promise((resolve, reject) => {
    const cp = spawn(
      process.execPath,
      [path.join('node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(port), '-H', '127.0.0.1'],
      {
        env: { ...process.env, NODE_ENV: 'production', ...env, PORT: String(port) },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    let stderr = '';
    cp.stderr.on('data', (d) => (stderr += d.toString()));

    const stop = async () => {
      if (cp.killed || cp.exitCode !== null) return;
      try {
        execSync(`taskkill /pid ${cp.pid} /T /F`, { stdio: 'ignore' });
      } catch {}
    };

    (async () => {
      for (let i = 0; i < 60; i++) {
        try {
          const r = await fetch(`http://127.0.0.1:${port}/api/auth/me`);
          if (r.status) return resolve({ base: `http://127.0.0.1:${port}`, stop });
        } catch {}
        await new Promise((r) => setTimeout(r, 250));
      }
      await stop();
      reject(new Error(`Next server failed to start on port ${port}: ${stderr}`));
    })();
  });
}

test(
  'LIVE POSTGRES STAGE 2: PDF endpoints, AI Writing Assistant, Analyze explanations, and First Appeals isolation',
  { skip: process.env.PG_LIVE_TEST !== '1' },
  async () => {
    require('dotenv/config');
    const { Client, Pool } = require('pg');
    const { PrismaPg } = require('@prisma/adapter-pg');
    const { PrismaClient } = await import('../generated/prisma/client.ts');
    const { runJsonMigration } = await import('../lib/json-migration.js');

    const baseUrlStr = process.env.DATABASE_URL;
    assert.ok(baseUrlStr && baseUrlStr.trim(), 'DATABASE_URL required');

    const testDbName = `rti_ai_portal_c2_test_${process.pid}`;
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
        port: 3497,
        env: {
          DATABASE_URL: testDbUrl,
          JWT_SECRET: jwtSecret,
          ENABLE_DEMO_ACCOUNTS: 'true',
          ANTHROPIC_API_KEY: '',
        },
      });
      const base = server.base;

      const signToken = (user) =>
        new SignJWT({ uid: user.id, role: user.role })
          .setProtectedHeader({ alg: 'HS256' })
          .setIssuedAt()
          .setExpirationTime('7d')
          .sign(new TextEncoder().encode(jwtSecret));

      const citizen = await testPrisma.user.findUnique({ where: { email: 'citizen@example.com' } });
      const healthOfficer = await testPrisma.user.findUnique({ where: { email: 'officer.health@gov.in' } });
      const worksOfficer = await testPrisma.user.findUnique({ where: { email: 'officer.works@gov.in' } });
      const otherCitizen = await testPrisma.user.create({
        data: {
          id: `u_other_${Date.now()}`,
          name: 'Other Citizen',
          email: 'other.citizen@example.com',
          role: 'citizen',
          isDemo: false,
        },
      });

      const citizenCookie = `rti_session=${await signToken(citizen)}`;
      const otherCookie = `rti_session=${await signToken(otherCitizen)}`;
      const healthOfficerCookie = `rti_session=${await signToken(healthOfficer)}`;
      const worksOfficerCookie = `rti_session=${await signToken(worksOfficer)}`;

      // 0. Health check endpoint
      const healthRes = await fetch(`${base}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthData = await healthRes.json();
      assert.equal(healthData.status, 'ok');
      assert.equal(healthData.database, 'connected');
      assert.equal(healthData.aiConfigured, false);

      // 1. Analyze endpoint returns explanation + alternatives
      const analyzeRes = await fetch(`${base}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: 'Please provide hospital medicine stock and road repair tender details near the clinic.',
        }),
      });
      assert.equal(analyzeRes.status, 200);
      const analyzeData = await analyzeRes.json();
      assert.equal(analyzeData.ready, true);
      assert.ok(typeof analyzeData.explanation === 'string' && analyzeData.explanation.length > 0);
      assert.ok(Array.isArray(analyzeData.alternatives) && analyzeData.alternatives.length >= 1);

      // 2. Writing Assistant endpoint
      const unauthAssist = await fetch(`${base}/api/ai/writing-assistant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Please provide road repair work order copies.' }),
      });
      assert.equal(unauthAssist.status, 401);

      const shortAssist = await fetch(`${base}/api/ai/writing-assistant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: citizenCookie },
        body: JSON.stringify({ text: 'short' }),
      });
      assert.equal(shortAssist.status, 400);

      const okAssist = await fetch(`${base}/api/ai/writing-assistant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: citizenCookie },
        body: JSON.stringify({
          subject: 'Medicine stock at District Hospital',
          text: 'Kindly provide month-wise stock register of essential medicines at District Hospital for 2025.',
        }),
      });
      assert.equal(okAssist.status, 200);
      const assistData = await okAssist.json();
      assert.ok(typeof assistData.improvedText === 'string' && assistData.improvedText.length > 20);
      assert.ok(Array.isArray(assistData.suggestions) && assistData.suggestions.length >= 1);
      assert.equal(assistData.engine, 'rules');

      // 3. Submit an RTI -> test PDF authorization & response generation
      const createRes = await fetch(`${base}/api/rti`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: citizenCookie },
        body: JSON.stringify({
          subject: 'Medicine stock register at District Hospital',
          description: 'Please provide certified copies of the essential medicine stock register for Q1 2026.',
          bpl: false,
          urgent: false,
        }),
      });
      assert.equal(createRes.status, 200);
      const created = await createRes.json();
      const appId = created.record.id;

      // PDF unauth -> 401
      assert.equal((await fetch(`${base}/api/pdf/application/${appId}`)).status, 401);
      // PDF unrelated citizen -> 404
      assert.equal((await fetch(`${base}/api/pdf/application/${appId}`, { headers: { cookie: otherCookie } })).status, 404);
      // PDF wrong-department officer -> 404
      assert.equal((await fetch(`${base}/api/pdf/application/${appId}`, { headers: { cookie: worksOfficerCookie } })).status, 404);
      // PDF response before officer decision -> 400
      assert.equal((await fetch(`${base}/api/pdf/response/${appId}`, { headers: { cookie: citizenCookie } })).status, 400);

      // PDF owner citizen -> 200 valid PDF
      const appPdfRes = await fetch(`${base}/api/pdf/application/${appId}`, { headers: { cookie: citizenCookie } });
      assert.equal(appPdfRes.status, 200);
      assert.equal(appPdfRes.headers.get('content-type'), 'application/pdf');
      assert.equal(appPdfRes.headers.get('x-content-type-options'), 'nosniff');
      const appPdfBuf = Buffer.from(await appPdfRes.arrayBuffer());
      assert.ok(appPdfBuf.toString('utf8').startsWith('%PDF-1.4'));

      // Officer approves RTI -> response PDF works
      const approveRes = await fetch(`${base}/api/rti/${appId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie: healthOfficerCookie },
        body: JSON.stringify({
          action: 'approve',
          finalResponse: 'Certified Q1 2026 essential medicine stock register is enclosed.',
        }),
      });
      assert.equal(approveRes.status, 200);

      const respPdfRes = await fetch(`${base}/api/pdf/response/${appId}`, { headers: { cookie: citizenCookie } });
      assert.equal(respPdfRes.status, 200);
      assert.equal(respPdfRes.headers.get('content-type'), 'application/pdf');
      const respPdfBuf = Buffer.from(await respPdfRes.arrayBuffer());
      assert.ok(respPdfBuf.toString('utf8').includes('OFFICIAL INFORMATION DISCLOSURE'));

      // Unrelated citizen cannot download response PDF
      assert.equal((await fetch(`${base}/api/pdf/response/${appId}`, { headers: { cookie: otherCookie } })).status, 404);

      // 4. First Appeal workflow & draft isolation + duplicate 409
      const badAppeal = await fetch(`${base}/api/appeals`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: citizenCookie },
        body: JSON.stringify({
          applicationId: appId,
          grounds: 'invalid_ground_id',
          description: 'More than twenty characters of detailed appeal facts.',
          reliefSought: 'Issue complete certified copy.',
        }),
      });
      assert.equal(badAppeal.status, 400);

      const otherAppeal = await fetch(`${base}/api/appeals`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: otherCookie },
        body: JSON.stringify({
          applicationId: appId,
          grounds: 'incomplete_misleading',
          description: 'More than twenty characters of detailed appeal facts.',
          reliefSought: 'Issue complete certified copy.',
        }),
      });
      assert.equal(otherAppeal.status, 403);

      const okAppeal = await fetch(`${base}/api/appeals`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: citizenCookie },
        body: JSON.stringify({
          applicationId: appId,
          grounds: 'incomplete_misleading',
          description: 'Annexure pages 2 and 3 of the stock register were omitted from the reply.',
          reliefSought: 'Direct the PIO to supply the remaining pages free of charge.',
        }),
      });
      assert.equal(okAppeal.status, 200);
      const appealData = await okAppeal.json();
      assert.ok(appealData.appeal?.id);
      assert.equal(appealData.appeal.application?.draft, undefined);
      assert.equal(appealData.appeal.application?.assignedOfficerId, undefined);

      // Duplicate appeal -> 400/409
      const dupAppeal = await fetch(`${base}/api/appeals`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: citizenCookie },
        body: JSON.stringify({
          applicationId: appId,
          grounds: 'incomplete_misleading',
          description: 'Duplicate appeal attempt should be rejected cleanly.',
          reliefSought: 'Direct the PIO to supply the remaining pages.',
        }),
      });
      assert.ok([400, 409].includes(dupAppeal.status));

      // Appeal detail access isolation
      const appealId = appealData.appeal.id;
      assert.equal((await fetch(`${base}/api/appeals/${appealId}`, { headers: { cookie: otherCookie } })).status, 403);
      assert.equal((await fetch(`${base}/api/appeals/${appealId}`, { headers: { cookie: worksOfficerCookie } })).status, 403);

      const citizenAppealDetail = await fetch(`${base}/api/appeals/${appealId}`, { headers: { cookie: citizenCookie } });
      assert.equal(citizenAppealDetail.status, 200);
      const detailJson = await citizenAppealDetail.json();
      assert.equal(detailJson.appeal.application?.draft, undefined);
      assert.equal(detailJson.appeal.application?.assignedOfficerId, undefined);

      assert.equal((await fetch(`${base}/api/appeals/${appealId}`, { headers: { cookie: healthOfficerCookie } })).status, 200);
    } finally {
      if (server) await server.stop();
      if (testPrisma) await testPrisma.$disconnect();
      await adminClient.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
      await adminClient.end();
    }
  }
);
