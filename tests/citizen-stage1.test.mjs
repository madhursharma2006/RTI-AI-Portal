import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import { execSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { SignJWT } from 'jose';

import {
  validateProfileUpdatePayload,
  SUPPORTED_LANGUAGES,
} from '../lib/validation.js';
import {
  ALLOWED_MIME_TYPES,
  MAX_FILE_SIZE,
  MAX_DOCUMENTS_PER_APPLICATION,
  sanitizeFileName,
  canUserAccessDocument,
} from '../lib/documents.js';
import { createPgRepo } from '../lib/pg-repo.js';

const require = createRequire('file:///E:/RTI-AI-Portal/package.json');

// --- UNIT TESTS ---

test('Citizen Stage 1 Unit: validateProfileUpdatePayload correctly validates updates', () => {
  // Valid full payload
  const valid = validateProfileUpdatePayload({
    name: 'Rajesh Sharma',
    phone: '+91 98765 43210',
    address: 'Flat 402, Sunshine Apartments, Delhi',
    languagePreference: 'hi',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.data.name, 'Rajesh Sharma');
  assert.equal(valid.data.phone, '+91 98765 43210');
  assert.equal(valid.data.address, 'Flat 402, Sunshine Apartments, Delhi');
  assert.equal(valid.data.languagePreference, 'hi');

  // Nulling phone and address
  const cleared = validateProfileUpdatePayload({
    phone: '',
    address: null,
  });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.data.phone, null);
  assert.equal(cleared.data.address, null);

  // Partial update
  const nameOnly = validateProfileUpdatePayload({ name: 'Anita Verma' });
  assert.equal(nameOnly.ok, true);
  assert.equal(nameOnly.data.name, 'Anita Verma');
  assert.equal(nameOnly.data.phone, undefined);

  // Rejects empty body
  assert.equal(validateProfileUpdatePayload({}).ok, false);
  assert.equal(validateProfileUpdatePayload(null).ok, false);
  assert.equal(validateProfileUpdatePayload('string').ok, false);

  // Rejects invalid language preference
  const invalidLang = validateProfileUpdatePayload({ languagePreference: 'klingon' });
  assert.equal(invalidLang.ok, false);
  assert.match(invalidLang.error, /language/i);

  // Rejects invalid phone (too long)
  const longPhone = validateProfileUpdatePayload({ phone: '1'.repeat(35) });
  assert.equal(longPhone.ok, false);

  // Rejects invalid address (too long)
  const longAddress = validateProfileUpdatePayload({ address: 'a'.repeat(505) });
  assert.equal(longAddress.ok, false);

  // Rejects invalid name (empty string or too long)
  assert.equal(validateProfileUpdatePayload({ name: '   ' }).ok, false);
  assert.equal(validateProfileUpdatePayload({ name: 'x'.repeat(125) }).ok, false);
});

test('Citizen Stage 1 Unit: sanitizeFileName protects against directory traversal and control chars', () => {
  assert.equal(sanitizeFileName('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFileName('..\\..\\windows\\system32\\cmd.exe'), 'cmd.exe');
  assert.equal(sanitizeFileName('my-docs/sub/report.pdf'), 'report.pdf');
  assert.equal(sanitizeFileName('my document (1).pdf'), 'my_document__1_.pdf');
  assert.equal(sanitizeFileName('normal-file_2026.pdf'), 'normal-file_2026.pdf');
  assert.equal(sanitizeFileName(null), 'document');
});

test('Citizen Stage 1 Unit: Document constraints and permissions', () => {
  assert.ok(ALLOWED_MIME_TYPES.has('application/pdf'));
  assert.ok(ALLOWED_MIME_TYPES.has('image/jpeg'));
  assert.ok(ALLOWED_MIME_TYPES.has('image/png'));
  assert.ok(!ALLOWED_MIME_TYPES.has('application/javascript'));
  assert.ok(!ALLOWED_MIME_TYPES.has('text/html'));
  assert.equal(MAX_FILE_SIZE, 5 * 1024 * 1024);
  assert.equal(MAX_DOCUMENTS_PER_APPLICATION, 3);

  const doc = {
    id: 'doc_1',
    userId: 'u_alice',
    application: {
      id: 'RTI-2026-0001',
      userId: 'u_alice',
      departmentId: 'health',
    },
  };

  // Alice (applicant owner)
  assert.equal(canUserAccessDocument(doc, { id: 'u_alice', role: 'citizen' }), true);

  // Charlie (officer in health department)
  assert.equal(canUserAccessDocument(doc, { id: 'u_charlie', role: 'officer', departmentId: 'health' }), true);

  // Bob (unrelated citizen)
  assert.equal(canUserAccessDocument(doc, { id: 'u_bob', role: 'citizen' }), false);

  // Dave (officer in transport department)
  assert.equal(canUserAccessDocument(doc, { id: 'u_dave', role: 'officer', departmentId: 'transport' }), false);

  // Null/missing user
  assert.equal(canUserAccessDocument(doc, null), false);
});

// --- HELPER FOR NEXT SERVER ---

function startNextServer({ port, env }) {
  return new Promise((resolve, reject) => {
    const cp = spawn('npx', ['next', 'start', '-p', String(port)], {
      env: { ...process.env, ...env, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: true,
    });
    let stdout = '';
    let stderr = '';
    cp.stdout.on('data', (d) => (stdout += d.toString()));
    cp.stderr.on('data', (d) => (stderr += d.toString()));
    cp.on('error', reject);

    const stop = () =>
      new Promise((res) => {
        if (cp.killed || cp.exitCode !== null) return res();
        try {
          execSync(`taskkill /pid ${cp.pid} /T /F`, { stdio: 'ignore' });
        } catch {}
        res();
      });

    let settled = false;
    (async () => {
      for (let i = 0; i < 60; i++) {
        try {
          const r = await fetch(`http://127.0.0.1:${port}/api/auth/me`);
          if (r.status) {
            settled = true;
            return resolve({ base: `http://127.0.0.1:${port}`, stop });
          }
        } catch {}
        await new Promise((r) => setTimeout(r, 250));
      }
      if (!settled) {
        await stop();
        reject(new Error(`Next server failed to start on port ${port}: ${stderr}`));
      }
    })();
  });
}

// --- LIVE POSTGRES INTEGRATION TESTS ---

test(
  'LIVE POSTGRES CITIZEN STAGE 1: Profile, Notifications, Supporting Documents & Isolation',
  { skip: process.env.PG_LIVE_TEST !== '1' },
  async () => {
    require('dotenv/config');
    const { Client, Pool } = require('pg');
    const { PrismaPg } = require('@prisma/adapter-pg');
    const { PrismaClient } = await import('../generated/prisma/client.ts');
    const { runJsonMigration } = await import('../lib/json-migration.js');

    const baseUrlStr = process.env.DATABASE_URL;
    assert.ok(baseUrlStr && baseUrlStr.trim(), 'DATABASE_URL required');

    const testDbName = `rti_ai_portal_c1_test_${process.pid}`;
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
        port: 3498,
        env: {
          DATABASE_URL: testDbUrl,
          JWT_SECRET: jwtSecret,
          ENABLE_DEMO_ACCOUNTS: 'true',
          TRUST_PROXY_HOPS: '1',
        },
      });
      const base = server.base;

      // Helper to sign session tokens directly
      async function signToken(user) {
        return new SignJWT({ uid: user.id, role: user.role })
          .setProtectedHeader({ alg: 'HS256' })
          .setIssuedAt()
          .setExpirationTime('7d')
          .sign(new TextEncoder().encode(jwtSecret));
      }

      // Fetch seed users
      const citizenUser = await testPrisma.user.findUnique({ where: { email: 'citizen@example.com' } });
      const officerUser = await testPrisma.user.findUnique({ where: { email: 'officer.health@gov.in' } });
      const otherOfficer = await testPrisma.user.findUnique({ where: { email: 'officer.transport@gov.in' } });

      assert.ok(citizenUser, 'Seed citizen found');
      assert.ok(officerUser, 'Seed health officer found');
      assert.ok(otherOfficer, 'Seed transport officer found');

      // Create a second citizen for isolation checks
      const citizen2 = await testPrisma.user.create({
        data: {
          id: `u_bob_${Date.now()}`,
          name: 'Bob Resident',
          email: 'bob@example.com',
          role: 'citizen',
          isDemo: false,
        },
      });

      const citizenToken = await signToken(citizenUser);
      const officerToken = await signToken(officerUser);
      const otherOfficerToken = await signToken(otherOfficer);
      const citizen2Token = await signToken(citizen2);

      const citizenCookie = `rti_session=${citizenToken}`;
      const officerCookie = `rti_session=${officerToken}`;
      const otherOfficerCookie = `rti_session=${otherOfficerToken}`;
      const citizen2Cookie = `rti_session=${citizen2Token}`;

      // 1. Profile & Preferences
      // Check initial GET /api/profile
      const profGetRes = await fetch(`${base}/api/profile`, { headers: { cookie: citizenCookie } });
      assert.equal(profGetRes.status, 200);
      const profGetData = await profGetRes.json();
      assert.equal(profGetData.user.email, 'citizen@example.com');
      assert.equal(profGetData.user.languagePreference, 'en');

      // PATCH /api/profile
      const profPatchRes = await fetch(`${base}/api/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie: citizenCookie },
        body: JSON.stringify({
          name: 'Priya Sharma Updated',
          phone: '+91 9988776655',
          address: '42 Lotus Colony, New Delhi',
          languagePreference: 'hi',
        }),
      });
      const patchText = await profPatchRes.text();
      assert.equal(profPatchRes.status, 200, `Expected 200 but got ${profPatchRes.status}: ${patchText}`);
      const profPatchData = JSON.parse(patchText);
      assert.equal(profPatchData.user.name, 'Priya Sharma Updated');
      assert.equal(profPatchData.user.phone, '+91 9988776655');
      assert.equal(profPatchData.user.address, '42 Lotus Colony, New Delhi');
      assert.equal(profPatchData.user.languagePreference, 'hi');

      // Verify directly in DB
      const dbUser = await testPrisma.user.findUnique({ where: { id: citizenUser.id } });
      assert.equal(dbUser.languagePreference, 'hi');
      assert.equal(dbUser.phone, '+91 9988776655');

      // Profile unauthenticated check
      const unauthProf = await fetch(`${base}/api/profile`);
      assert.equal(unauthProf.status, 401);

      // 2. Citizen Dashboard & RTI Filing
      const initialDash = await fetch(`${base}/api/rti`, { headers: { cookie: citizenCookie } });
      assert.equal(initialDash.status, 200);
      const initialDashData = await initialDash.json();
      const initialCount = initialDashData.records.length;

      // File an RTI
      const submitRes = await fetch(`${base}/api/rti`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: citizenCookie },
        body: JSON.stringify({
          subject: 'District clinic medicine stock verification report',
          description: 'Please provide certified stock registers of essential life-saving medicines and doctors on duty for October 2026.',
          bpl: false,
          urgent: false,
        }),
      });
      assert.equal(submitRes.status, 200);
      const submitData = await submitRes.json();
      assert.ok(submitData.record.id.startsWith('RTI-'));
      const newAppId = submitData.record.id;

      // Verify dashboard shows new application
      const dashAfter = await fetch(`${base}/api/rti`, { headers: { cookie: citizenCookie } });
      const dashAfterData = await dashAfter.json();
      assert.equal(dashAfterData.records.length, initialCount + 1);
      assert.equal(dashAfterData.records[0].id, newAppId);

      // User isolation: citizen 2 sees 0 applications
      const c2Dash = await fetch(`${base}/api/rti`, { headers: { cookie: citizen2Cookie } });
      const c2DashData = await c2Dash.json();
      assert.equal(c2DashData.records.length, 0);

      // 3. Notification Center
      // Verification: submission trigger created notification for citizenUser
      const notifRes1 = await fetch(`${base}/api/notifications`, { headers: { cookie: citizenCookie } });
      assert.equal(notifRes1.status, 200);
      const notifData1 = await notifRes1.json();
      assert.ok(notifData1.notifications.length >= 1);
      const subNotif = notifData1.notifications.find((n) => n.applicationId === newAppId && n.type === 'submission');
      assert.ok(subNotif, 'Submission notification found');
      assert.equal(subNotif.type, 'submission');
      assert.equal(subNotif.read, false);

      // Officer approves / responds to the RTI
      const officerApproveRes = await fetch(`${base}/api/rti/${newAppId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie: officerCookie },
        body: JSON.stringify({
          action: 'approve',
          finalResponse: 'The certified medicine stock register for October 2026 is enclosed with 84 verified items.',
        }),
      });
      assert.equal(officerApproveRes.status, 200);

      // Verify response status_change notification created for citizen
      const notifRes2 = await fetch(`${base}/api/notifications`, { headers: { cookie: citizenCookie } });
      const notifData2 = await notifRes2.json();
      const statusNotif = notifData2.notifications.find(
        (n) => n.applicationId === newAppId && n.type === 'status_change'
      );
      assert.ok(statusNotif, 'Status change notification created on officer approval');

      // Verify unread count
      const unreadRes = await fetch(`${base}/api/notifications/unread-count`, { headers: { cookie: citizenCookie } });
      assert.equal(unreadRes.status, 200);
      const unreadData = await unreadRes.json();
      assert.ok(unreadData.unreadCount >= 2);

      // Mark single notification read
      const markSingleRes = await fetch(`${base}/api/notifications`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie: citizenCookie },
        body: JSON.stringify({ action: 'mark_read', id: statusNotif.id }),
      });
      assert.equal(markSingleRes.status, 200);

      // Mark all read
      const markAllRes = await fetch(`${base}/api/notifications`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', cookie: citizenCookie },
        body: JSON.stringify({ action: 'mark_all_read' }),
      });
      assert.equal(markAllRes.status, 200);
      const afterMarkAll = await fetch(`${base}/api/notifications/unread-count`, { headers: { cookie: citizenCookie } });
      assert.equal((await afterMarkAll.json()).unreadCount, 0);

      // Notification isolation: citizen2 has 0 notifications
      const c2NotifRes = await fetch(`${base}/api/notifications`, { headers: { cookie: citizen2Cookie } });
      const c2NotifData = await c2NotifRes.json();
      assert.equal(c2NotifData.notifications.length, 0);

      // Deadline trigger test: insert application with overdue dueDate
      const overdueApp = await testPrisma.rtiApplication.create({
        data: {
          id: `RTI-2026-9999`,
          userId: citizenUser.id,
          departmentId: 'health',
          applicantName: citizenUser.name,
          subject: 'Overdue deadline test RTI',
          description: 'Testing statutory deadline notification alert triggering.',
          status: 'under_review',
          createdAt: new Date(Date.now() - 35 * 24 * 60 * 60 * 1000),
          dueDate: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000), // 5 days overdue
          aiAnalysis: {
            create: {
              suggestedDepartmentId: 'health',
              category: 'Health',
              summary: 'Overdue test',
              confidence: 90,
              engine: 'rules',
            },
          },
          timeline: {
            create: {
              seq: 0,
              at: new Date(Date.now() - 35 * 24 * 60 * 60 * 1000),
              status: 'submitted',
              note: 'Submitted',
            },
          },
        },
      });

      // Calling GET /api/notifications triggers checkAndGenerateDeadlineNotifications
      const notifWithDeadline = await fetch(`${base}/api/notifications`, { headers: { cookie: citizenCookie } });
      const deadlineData = await notifWithDeadline.json();
      const overdueNotif = deadlineData.notifications.find(
        (n) => n.applicationId === overdueApp.id && n.type === 'deadline'
      );
      assert.ok(overdueNotif, 'Deadline overdue notification automatically triggered');
      assert.match(overdueNotif.title, /overdue/i);

      // 4. Supporting Documents
      // Create mock PDF buffer
      const samplePdfContent = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
      const blob = new Blob([samplePdfContent], { type: 'application/pdf' });
      const formData = new FormData();
      formData.append('applicationId', newAppId);
      formData.append('file', blob, 'medical_receipt.pdf');

      const uploadRes = await fetch(`${base}/api/documents/upload`, {
        method: 'POST',
        headers: { cookie: citizenCookie },
        body: formData,
      });
      assert.equal(uploadRes.status, 200);
      const uploadData = await uploadRes.json();
      assert.ok(uploadData.document?.id);
      assert.equal(uploadData.document.fileName, 'medical_receipt.pdf');
      assert.equal(uploadData.document.mimeType, 'application/pdf');
      const docId = uploadData.document.id;

      // Track disk storage path for cleanup
      const dbDoc = await testPrisma.supportingDocument.findUnique({ where: { id: docId } });
      assert.ok(dbDoc?.storagePath);
      createdDocFiles.push(dbDoc.storagePath);

      // Verify file exists on disk
      const stat = await fs.stat(dbDoc.storagePath);
      assert.equal(stat.size, samplePdfContent.length);

      // Citizen downloads document
      const citizenDocRes = await fetch(`${base}/api/documents/${docId}`, { headers: { cookie: citizenCookie } });
      assert.equal(citizenDocRes.status, 200);
      assert.equal(citizenDocRes.headers.get('content-type'), 'application/pdf');
      const downloadedBuf = Buffer.from(await citizenDocRes.arrayBuffer());
      assert.deepEqual(downloadedBuf, samplePdfContent);

      // Health officer (same department) can download document
      const officerDocRes = await fetch(`${base}/api/documents/${docId}`, { headers: { cookie: officerCookie } });
      assert.equal(officerDocRes.status, 200);

      // Bob (unrelated citizen) gets 403 Forbidden
      const bobDocRes = await fetch(`${base}/api/documents/${docId}`, { headers: { cookie: citizen2Cookie } });
      assert.equal(bobDocRes.status, 403);

      // Other officer (transport) gets 403 Forbidden
      const transportDocRes = await fetch(`${base}/api/documents/${docId}`, { headers: { cookie: otherOfficerCookie } });
      assert.equal(transportDocRes.status, 403);

      // Unauthenticated gets 401
      const unauthDocRes = await fetch(`${base}/api/documents/${docId}`);
      assert.equal(unauthDocRes.status, 401);

      // Document Validation: File too large (> 5MB)
      const largeBuf = Buffer.alloc(5 * 1024 * 1024 + 1024);
      const largeBlob = new Blob([largeBuf], { type: 'application/pdf' });
      const largeFd = new FormData();
      largeFd.append('applicationId', newAppId);
      largeFd.append('file', largeBlob, 'giant.pdf');

      const largeRes = await fetch(`${base}/api/documents/upload`, {
        method: 'POST',
        headers: { cookie: citizenCookie },
        body: largeFd,
      });
      assert.equal(largeRes.status, 400);

      // Document Validation: Invalid mime type
      const textBlob = new Blob(['hello text'], { type: 'text/plain' });
      const textFd = new FormData();
      textFd.append('applicationId', newAppId);
      textFd.append('file', textBlob, 'notes.txt');

      const invalidMimeRes = await fetch(`${base}/api/documents/upload`, {
        method: 'POST',
        headers: { cookie: citizenCookie },
        body: textFd,
      });
      assert.equal(invalidMimeRes.status, 400);

      // Document count limit: upload 2 more documents to reach max 3
      for (let i = 2; i <= 3; i++) {
        const docBlob = new Blob([samplePdfContent], { type: 'application/pdf' });
        const docFd = new FormData();
        docFd.append('applicationId', newAppId);
        docFd.append('file', docBlob, `doc_${i}.pdf`);
        const res = await fetch(`${base}/api/documents/upload`, {
          method: 'POST',
          headers: { cookie: citizenCookie },
          body: docFd,
        });
        assert.equal(res.status, 200);
        const data = await res.json();
        const d = await testPrisma.supportingDocument.findUnique({ where: { id: data.document.id } });
        if (d?.storagePath) createdDocFiles.push(d.storagePath);
      }

      // 4th document exceeds limit -> 400
      const fourthBlob = new Blob([samplePdfContent], { type: 'application/pdf' });
      const fourthFd = new FormData();
      fourthFd.append('applicationId', newAppId);
      fourthFd.append('file', fourthBlob, 'doc_4.pdf');
      const fourthRes = await fetch(`${base}/api/documents/upload`, {
        method: 'POST',
        headers: { cookie: citizenCookie },
        body: fourthFd,
      });
      assert.equal(fourthRes.status, 400);
      const fourthData = await fourthRes.json();
      assert.match(fourthData.error, /maximum/i);
    } finally {
      // Clean up files written to disk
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
