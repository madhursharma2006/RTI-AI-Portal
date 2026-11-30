import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import { execSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';

import { DEPARTMENTS, resolveDepartment } from '../lib/departments.js';
import { ruleBasedAnalyze, normalizeAiAnalysis } from '../lib/ai.js';
import { validateCreateRtiPayload } from '../lib/validation.js';

const require = createRequire('file:///E:/RTI-AI-Portal/package.json');

test('Unit: resolveDepartment resolves canonical IDs, names, short names, and rejects invalid inputs', () => {
  assert.equal(resolveDepartment('works')?.id, 'works');
  assert.equal(resolveDepartment('  WORKS  ')?.id, 'works');
  assert.equal(resolveDepartment('Public Works (Roads & Bridges)')?.id, 'works');
  assert.equal(resolveDepartment('Public Works')?.id, 'works');
  assert.equal(resolveDepartment('School & Higher Education')?.id, 'education');
  assert.equal(resolveDepartment('nonexistent-dept'), null);
  assert.equal(resolveDepartment(''), null);
  assert.equal(resolveDepartment(null), null);
  assert.equal(resolveDepartment(123), null);
});

test('Unit: ruleBasedAnalyze maps road, scholarship, and water RTIs to valid canonical departments', () => {
  const road = ruleBasedAnalyze({
    subject: 'Road repair work status near Rampur village',
    description: 'Please provide the status, approved budget, work order, contractor details, expenditure, and completion timeline for road repair work near a village.',
  });
  assert.equal(road.departmentId, 'works');

  const scholarship = ruleBasedAnalyze({
    subject: 'Scholarship application statistics 2025-26',
    description: 'Please provide the number of scholarship applications received, approved, rejected, and pending during the academic session 2025–26.',
  });
  assert.equal(scholarship.departmentId, 'education');

  const water = ruleBasedAnalyze({
    subject: 'Drinking water pipeline repair schedule',
    description: 'Please provide copies of borewell and drinking water pipeline maintenance records.',
  });
  assert.equal(water.departmentId, 'water');
});

test('Unit: normalizeAiAnalysis resolves display name aliases and rejects unknown departments', () => {
  const fallback = ruleBasedAnalyze({ subject: 'Road repair', description: 'Road tender and contractor details.' });
  const named = normalizeAiAnalysis(
    { departmentId: 'School & Higher Education', category: 'Education', confidence: 82 },
    fallback
  );
  assert.equal(named.departmentId, 'education');

  const bad = normalizeAiAnalysis({ departmentId: 'Department of Imaginary Affairs' }, fallback);
  assert.equal(bad.departmentId, fallback.departmentId);
});

test('Unit: validateCreateRtiPayload accepts valid optional departmentId and rejects invalid departmentId', () => {
  const base = {
    subject: 'Road repair status report',
    description: 'Please provide approved budget and contractor details for road repair work.',
  };

  const validId = validateCreateRtiPayload({ ...base, departmentId: 'works' });
  assert.equal(validId.ok, true);
  assert.equal(validId.data.departmentId, 'works');

  const validAlias = validateCreateRtiPayload({ ...base, departmentId: 'Public Works (Roads & Bridges)' });
  assert.equal(validAlias.ok, true);
  assert.equal(validAlias.data.departmentId, 'works');

  const invalid = validateCreateRtiPayload({ ...base, departmentId: 'fake_department_id' });
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /Invalid target department/i);

  const nonString = validateCreateRtiPayload({ ...base, departmentId: 42 });
  assert.equal(nonString.ok, false);
  assert.match(nonString.error, /Invalid target department/i);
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
  'LIVE POSTGRES UNSEEDED DB: fresh migrated DB with 0 Department rows handles Road, Scholarship, Water, Attachment, and rejects Invalid Department',
  { skip: process.env.PG_LIVE_TEST !== '1' },
  async () => {
    require('dotenv/config');
    const { Client, Pool } = require('pg');
    const { PrismaPg } = require('@prisma/adapter-pg');
    const { PrismaClient } = await import('../generated/prisma/client.ts');

    const baseUrlStr = process.env.DATABASE_URL;
    assert.ok(baseUrlStr && baseUrlStr.trim(), 'DATABASE_URL required');

    const testDbName = `rti_ai_portal_dept_test_${process.pid}`;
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
    const createdDocFiles = [];

    try {
      await adminClient.query(`CREATE DATABASE "${testDbName}"`);
      // Simulate fresh Railway deploy: ONLY prisma migrate deploy, NO runJsonMigration!
      execSync('npx prisma migrate deploy', {
        env: { ...process.env, DATABASE_URL: testDbUrl },
        stdio: 'pipe',
      });

      const pool = new Pool({ connectionString: testDbUrl, max: 5, connectionTimeoutMillis: 5000 });
      testPrisma = new PrismaClient({ adapter: new PrismaPg(pool, { disposeExternalPool: true }) });

      // Confirm Department table starts completely empty (0 rows) — exact Railway failure condition
      assert.equal(await testPrisma.department.count(), 0);

      const jwtSecret = crypto.randomBytes(32).toString('hex');
      server = await startNextServer({
        port: 3495,
        env: {
          DATABASE_URL: testDbUrl,
          JWT_SECRET: jwtSecret,
          ENABLE_DEMO_ACCOUNTS: 'false',
          ANTHROPIC_API_KEY: '',
        },
      });
      const base = server.base;

      // Register a fresh citizen (just like a user on Railway)
      const regRes = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Deployed Citizen',
          email: 'citizen.deploy@example.com',
          password: 'Password123!',
        }),
      });
      assert.equal(regRes.status, 200);
      const cookie = (regRes.headers.get('set-cookie') || '').split(';')[0];
      assert.ok(cookie.includes('rti_session='));

      // Test 1: Road-related RTI without pre-seeded departments
      const roadRes = await fetch(`${base}/api/rti`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({
          subject: 'Road repair work status near village',
          description: 'Please provide the status, approved budget, work order, contractor details, expenditure, and completion timeline for road repair work near a village.',
          bpl: false,
          urgent: false,
        }),
      });
      assert.equal(roadRes.status, 200);
      const roadData = await roadRes.json();
      assert.equal(roadData.record.departmentId, 'works');
      assert.equal(roadData.record.fee, 10);

      // Verify Department table now contains all 13 canonical departments
      assert.equal(await testPrisma.department.count(), DEPARTMENTS.length);

      // Test 2: Scholarship-related RTI -> education
      const scholarRes = await fetch(`${base}/api/rti`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({
          subject: 'Scholarship applications status 2025-26',
          description: 'Please provide the number of scholarship applications received, approved, rejected, and pending during the academic session 2025–26.',
          bpl: true,
          urgent: false,
        }),
      });
      assert.equal(scholarRes.status, 200);
      const scholarData = await scholarRes.json();
      assert.equal(scholarData.record.departmentId, 'education');
      assert.equal(scholarData.record.fee, 0);

      // Test 3: Another department (Water supply)
      const waterRes = await fetch(`${base}/api/rti`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({
          subject: 'Drinking water pipeline repair records',
          description: 'Please provide copies of borewell and drinking water pipeline maintenance bills for Ward 5.',
          bpl: false,
          urgent: false,
        }),
      });
      assert.equal(waterRes.status, 200);
      const waterData = await waterRes.json();
      assert.equal(waterData.record.departmentId, 'water');

      // Test 4 (without attachment) was already verified above; Test 5: With PDF attachment
      const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
      const fd = new FormData();
      fd.append('applicationId', waterData.record.id);
      fd.append('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'water_bill.pdf');
      const uploadRes = await fetch(`${base}/api/documents/upload`, {
        method: 'POST',
        headers: { cookie },
        body: fd,
      });
      assert.equal(uploadRes.status, 200);
      const uploadData = await uploadRes.json();
      const docRow = await testPrisma.supportingDocument.findUnique({ where: { id: uploadData.document.id } });
      if (docRow?.storagePath) createdDocFiles.push(docRow.storagePath);

      const dlRes = await fetch(`${base}/api/documents/${uploadData.document.id}`, { headers: { cookie } });
      assert.equal(dlRes.status, 200);

      // Test 6: Invalid / nonexistent department identifier rejected with 400
      const invalidDeptRes = await fetch(`${base}/api/rti`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({
          subject: 'Test invalid department submission',
          description: 'This submission explicitly supplies a nonexistent department ID to verify validation.',
          departmentId: 'invalid-department-xyz',
        }),
      });
      assert.equal(invalidDeptRes.status, 400);
      const invalidDeptBody = await invalidDeptRes.json();
      assert.match(invalidDeptBody.error, /Invalid target department/i);
    } finally {
      for (const p of createdDocFiles) {
        try {
          await fs.unlink(p);
        } catch {}
      }
      if (server) await server.stop();
      if (testPrisma) await testPrisma.$disconnect();
      await adminClient.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
      await adminClient.end();
    }
  }
);
