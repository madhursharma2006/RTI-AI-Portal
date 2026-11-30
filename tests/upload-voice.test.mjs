import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { execSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';

import {
  ALLOWED_MIME_TYPES,
  MAX_DOCUMENTS_PER_APPLICATION,
  MAX_FILE_SIZE,
  normalizeDocumentMimeType,
  validateSelectedDocumentFiles,
  parseUploadHttpResponse,
} from '../lib/document-validation.js';
import {
  DB_STORAGE_PREFIX,
  encodeDatabaseDocumentStorage,
  readDocumentFile,
  shouldPreferDatabaseStorage,
} from '../lib/documents.js';
import {
  appendSpeechTranscript,
  extractSpeechTranscript,
  getSpeechRecognitionConstructor,
  isVoiceInputSupported,
  mapSpeechErrorMessage,
  startSpeechRecognitionSession,
} from '../lib/voice.js';

const require = createRequire(import.meta.url);
const { Client } = require('pg');

const RUN_LIVE_PG = process.env.PG_LIVE_TEST === '1';

// ============================================================================
// File Upload & Storage Unit Tests
// ============================================================================

test('Upload validation: normalizes MIME aliases and extension fallbacks safely', () => {
  assert.equal(normalizeDocumentMimeType('application/pdf', 'doc.pdf'), 'application/pdf');
  assert.equal(normalizeDocumentMimeType('application/x-pdf', 'doc.pdf'), 'application/pdf');
  assert.equal(normalizeDocumentMimeType('image/jpg', 'photo.jpg'), 'image/jpeg');
  assert.equal(normalizeDocumentMimeType('image/pjpeg', 'photo.jpeg'), 'image/jpeg');
  assert.equal(normalizeDocumentMimeType('', 'receipt.pdf'), 'application/pdf');
  assert.equal(normalizeDocumentMimeType('application/octet-stream', 'scan.png'), 'image/png');
  assert.equal(normalizeDocumentMimeType('text/plain', 'malicious.pdf'), 'text/plain');
  assert.equal(normalizeDocumentMimeType('', 'notes.txt'), '');
});

test('Upload validation: validates selection, file types, empty files, sizes, max limit & removal', () => {
  const validPdf = { name: 'proof.pdf', type: 'application/pdf', size: 1024 };
  const validJpg = { name: 'photo.jpg', type: 'image/jpg', size: 2048 };
  const validPngWithBlankMime = { name: 'scan.png', type: '', size: 4096 };

  const okOne = validateSelectedDocumentFiles([validPdf], []);
  assert.equal(okOne.ok, true);
  assert.equal(okOne.files.length, 1);

  const okTwoMore = validateSelectedDocumentFiles([validJpg, validPngWithBlankMime], [validPdf]);
  assert.equal(okTwoMore.ok, true);
  assert.equal(okTwoMore.files.length, 2);

  // Removing a file lowers count and allows attaching another file
  const afterRemoval = [validPdf, validJpg].filter((_, i) => i !== 1);
  const afterReAdd = validateSelectedDocumentFiles([validPngWithBlankMime], afterRemoval);
  assert.equal(afterReAdd.ok, true);

  // Exceeding max 3 documents
  const tooMany = validateSelectedDocumentFiles([validPdf], [validPdf, validJpg, validPngWithBlankMime]);
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.error, /maximum of 3/i);

  // Unsupported type
  const badType = validateSelectedDocumentFiles([{ name: 'script.txt', type: 'text/plain', size: 120 }], []);
  assert.equal(badType.ok, false);
  assert.match(badType.error, /Only PDF, JPEG, and PNG/i);

  // Empty 0-byte file
  const emptyFile = validateSelectedDocumentFiles([{ name: 'blank.pdf', type: 'application/pdf', size: 0 }], []);
  assert.equal(emptyFile.ok, false);
  assert.match(emptyFile.error, /empty/i);

  // Oversized (> 5 MB)
  const oversized = validateSelectedDocumentFiles(
    [{ name: 'huge.pdf', type: 'application/pdf', size: MAX_FILE_SIZE + 1 }],
    []
  );
  assert.equal(oversized.ok, false);
  assert.match(oversized.error, /5 MB/i);
  assert.equal(MAX_DOCUMENTS_PER_APPLICATION, 3);
  assert.equal(ALLOWED_MIME_TYPES.has('application/pdf'), true);
});

test('Upload response parser: handles JSON errors and non-JSON Vercel 413 gateway responses', async () => {
  const okRes = new Response(JSON.stringify({ document: { id: 'doc_1' } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  const parsedOk = await parseUploadHttpResponse(okRes);
  assert.equal(parsedOk.ok, true);
  assert.equal(parsedOk.data.document.id, 'doc_1');

  const jsonErrRes = new Response(JSON.stringify({ error: 'Invalid file type.' }), {
    status: 400,
    headers: { 'Content-Type': 'application/json' },
  });
  const parsedErr = await parseUploadHttpResponse(jsonErrRes);
  assert.equal(parsedErr.ok, false);
  assert.equal(parsedErr.error, 'Invalid file type.');

  const vercel413 = new Response('Request Entity Too Large', {
    status: 413,
    headers: { 'Content-Type': 'text/plain' },
  });
  const parsed413 = await parseUploadHttpResponse(vercel413);
  assert.equal(parsed413.ok, false);
  assert.equal(parsed413.status, 413);
  assert.match(parsed413.error, /4\.5 MB/i);
});

test('Serverless storage helpers: detects Vercel/database mode and round-trips db+base64 payloads', async () => {
  assert.equal(shouldPreferDatabaseStorage({}), false);
  assert.equal(shouldPreferDatabaseStorage({ VERCEL: '1' }), true);
  assert.equal(shouldPreferDatabaseStorage({ VERCEL_ENV: 'production' }), true);
  assert.equal(shouldPreferDatabaseStorage({ DOCUMENT_STORAGE: 'postgres' }), true);
  assert.equal(shouldPreferDatabaseStorage({ VERCEL: '1', DOCUMENT_STORAGE: 'disk' }), false);

  const sample = Buffer.from('%PDF-1.4\nhello serverless storage\n%%EOF');
  const encoded = encodeDatabaseDocumentStorage(sample);
  assert.equal(encoded.startsWith(DB_STORAGE_PREFIX), true);

  const decoded = await readDocumentFile(encoded);
  assert.deepEqual(decoded, sample);

  await assert.rejects(() => readDocumentFile(DB_STORAGE_PREFIX), /Invalid stored document/i);
  await assert.rejects(() => readDocumentFile(''), /Invalid file path/i);
});

// ============================================================================
// Microphone / Speech Recognition Unit Tests
// ============================================================================

test('Voice helpers: detects browser SpeechRecognition/webkitSpeechRecognition and secure context', () => {
  class FakeSR {}
  class FakeWebkitSR {}

  assert.equal(getSpeechRecognitionConstructor(null), null);
  assert.equal(isVoiceInputSupported(null), false);
  assert.equal(isVoiceInputSupported({}), false);
  assert.equal(getSpeechRecognitionConstructor({ SpeechRecognition: FakeSR }), FakeSR);
  assert.equal(getSpeechRecognitionConstructor({ webkitSpeechRecognition: FakeWebkitSR }), FakeWebkitSR);
  assert.equal(isVoiceInputSupported({ isSecureContext: true, webkitSpeechRecognition: FakeWebkitSR }), true);
  assert.equal(isVoiceInputSupported({ isSecureContext: false, webkitSpeechRecognition: FakeWebkitSR }), false);
});

test('Voice helpers: captures final/interim transcripts and appends without overwriting existing text', () => {
  // Append onto empty string
  assert.equal(appendSpeechTranscript('', 'road repair details'), 'road repair details');
  // Preserve existing text with space insertion
  assert.equal(
    appendSpeechTranscript('Please provide', 'tender copy for Ward 4.'),
    'Please provide tender copy for Ward 4.'
  );
  // Preserve trailing newline formatting
  assert.equal(
    appendSpeechTranscript('Information requested:\n', '1. Sanctioned budget'),
    'Information requested:\n1. Sanctioned budget'
  );
  // Ignore empty transcript
  assert.equal(appendSpeechTranscript('Existing RTI draft', '   '), 'Existing RTI draft');

  // Extract SpeechRecognitionResultList segments starting from resultIndex
  const mockEvent = {
    resultIndex: 1,
    results: {
      length: 3,
      0: { isFinal: true, 0: { transcript: 'already processed segment' } },
      1: { isFinal: true, 0: { transcript: 'contractor bills' } },
      2: { isFinal: false, 0: { transcript: 'for last year' } },
    },
  };
  const extracted = extractSpeechTranscript(mockEvent);
  assert.equal(extracted.finalTranscript, 'contractor bills');
  assert.equal(extracted.interimTranscript, 'for last year');
});

test('Voice helpers: maps permission denial, missing mic, network error, and intentional abort clearly', () => {
  assert.match(mapSpeechErrorMessage('not-allowed'), /permission was denied/i);
  assert.match(mapSpeechErrorMessage('service-not-allowed'), /permission was denied/i);
  assert.match(mapSpeechErrorMessage({ name: 'NotAllowedError' }), /permission was denied/i);
  assert.match(mapSpeechErrorMessage('audio-capture'), /microphone was detected/i);
  assert.match(mapSpeechErrorMessage('no-speech'), /No speech was detected/i);
  assert.match(mapSpeechErrorMessage('network'), /network or browser speech-service restriction/i);
  assert.equal(mapSpeechErrorMessage('aborted'), '');
});

test('Voice session lifecycle: unsupported browser, start/transcript/stop, permission error, and sync throw cleanup', () => {
  // Unsupported browser
  const unsupported = startSpeechRecognitionSession({ win: { isSecureContext: true } });
  assert.equal(unsupported.ok, false);
  assert.match(unsupported.error, /not supported/i);

  // Insecure origin
  class DummySR {}
  const insecure = startSpeechRecognitionSession({ win: { isSecureContext: false, SpeechRecognition: DummySR } });
  assert.equal(insecure.ok, false);
  assert.match(insecure.error, /HTTPS/i);

  // Synchronous start() failure cleans up without stuck active session
  class ThrowingSR {
    start() {
      const err = new Error('Permission blocked');
      err.name = 'NotAllowedError';
      throw err;
    }
  }
  const syncFail = startSpeechRecognitionSession({ win: { isSecureContext: true, webkitSpeechRecognition: ThrowingSR } });
  assert.equal(syncFail.ok, false);
  assert.match(syncFail.error, /permission was denied/i);

  // Full start -> interim/final transcript insertion -> manual stop lifecycle
  const instances = [];
  class MockSpeechRecognition {
    constructor() {
      this.started = false;
      this.stopped = false;
      this.aborted = false;
      instances.push(this);
    }
    start() {
      this.started = true;
    }
    stop() {
      this.stopped = true;
      this.onerror?.({ error: 'aborted' });
      this.onend?.();
    }
    abort() {
      this.aborted = true;
      this.onend?.();
    }
  }

  let description = 'Existing details:';
  let interimText = '';
  let errors = [];
  let endCalls = 0;

  const session = startSpeechRecognitionSession({
    win: { isSecureContext: true, webkitSpeechRecognition: MockSpeechRecognition },
    onTranscript: (t) => {
      description = appendSpeechTranscript(description, t);
    },
    onInterim: (i) => {
      interimText = i;
    },
    onError: (msg) => errors.push(msg),
    onEnd: () => {
      endCalls += 1;
    },
  });

  assert.equal(session.ok, true);
  assert.equal(instances.length, 1);
  assert.equal(instances[0].started, true);
  assert.equal(instances[0].lang, 'en-IN');
  assert.equal(instances[0].continuous, true);
  assert.equal(instances[0].interimResults, true);

  // Emit interim then final transcript
  instances[0].onresult({
    resultIndex: 0,
    results: {
      length: 2,
      0: { isFinal: true, 0: { transcript: 'Sanctioned budget for road' } },
      1: { isFinal: false, 0: { transcript: 'repair' } },
    },
  });
  assert.equal(description, 'Existing details: Sanctioned budget for road');
  assert.equal(interimText, 'repair');

  // Manual stop suppresses spurious 'aborted' error and calls onEnd exactly once
  session.stop();
  assert.equal(instances[0].stopped, true);
  assert.equal(interimText, '');
  assert.deepEqual(errors, []);
  assert.equal(endCalls, 1);

  // Async error (permission denied) surfaces message and calls onEnd cleanup
  errors = [];
  endCalls = 0;
  const session2 = startSpeechRecognitionSession({
    win: { isSecureContext: true, SpeechRecognition: MockSpeechRecognition },
    onError: (msg) => errors.push(msg),
    onEnd: () => {
      endCalls += 1;
    },
  });
  assert.equal(session2.ok, true);
  instances[1].onerror({ error: 'not-allowed' });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /permission was denied/i);
  assert.equal(endCalls, 1);

  // Unmount abort cleanup
  endCalls = 0;
  const session3 = startSpeechRecognitionSession({
    win: { isSecureContext: true, SpeechRecognition: MockSpeechRecognition },
    onEnd: () => {
      endCalls += 1;
    },
  });
  session3.abort();
  assert.equal(instances[2].aborted, true);
  assert.equal(endCalls, 1);
});

// ============================================================================
// Live Serverless (VERCEL=1) PostgreSQL Document Upload + RTI Integration Tests
// ============================================================================

async function startNextServer({ port, env }) {
  const cp = spawn(
    process.execPath,
    [path.join('node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(port), '-H', '127.0.0.1'],
    {
      env: { ...process.env, ...env, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  let stderr = '';
  cp.stderr.on('data', (d) => {
    stderr += d.toString();
  });

  const stop = () =>
    new Promise((resolve) => {
      if (cp.exitCode !== null) return resolve();
      cp.once('exit', () => resolve());
      cp.kill();
    });

  for (let i = 0; i < 60; i += 1) {
    if (cp.exitCode !== null) {
      throw new Error(`Next server exited early on port ${port}: ${stderr}`);
    }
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
  'LIVE POSTGRES SERVERLESS UPLOAD (VERCEL=1): uploads without disk writes, downloads, associates with RTI, and handles errors',
  { skip: !RUN_LIVE_PG },
  async () => {
    require('dotenv/config');
    const { PrismaClient } = await import('../generated/prisma/client.ts');
    const { PrismaPg } = await import('@prisma/adapter-pg');

    const baseUrl = process.env.DATABASE_URL;
    assert.ok(baseUrl && baseUrl.trim(), 'DATABASE_URL required');
    const parsedUrl = new URL(baseUrl);
    const testDbName = `rti_ai_portal_upload_test_${process.pid}`;
    parsedUrl.pathname = `/${testDbName}`;
    const testDbUrl = parsedUrl.toString();

    const adminUrl = new URL(baseUrl);
    adminUrl.pathname = '/postgres';
    const adminClient = new Client({ connectionString: adminUrl.toString() });
    await adminClient.connect();
    await adminClient.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
    await adminClient.query(`CREATE DATABASE "${testDbName}"`);

    let server = null;
    let testPrisma = null;

    try {
      execSync('npx prisma migrate deploy', {
        env: { ...process.env, DATABASE_URL: testDbUrl },
        stdio: 'pipe',
      });

      const adapter = new PrismaPg({ connectionString: testDbUrl });
      testPrisma = new PrismaClient({ adapter });

      const jwtSecret = crypto.randomBytes(32).toString('hex');
      server = await startNextServer({
        port: 3494,
        env: {
          NODE_ENV: 'production',
          DATABASE_URL: testDbUrl,
          JWT_SECRET: jwtSecret,
          ANTHROPIC_API_KEY: '',
          VERCEL: '1',
          VERCEL_ENV: 'production',
        },
      });
      const base = server.base;

      // 1. Register citizen
      const regRes = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Upload Citizen',
          email: 'citizen.upload@example.com',
          password: 'Password123!',
        }),
      });
      assert.equal(regRes.status, 200);
      const cookie = (regRes.headers.get('set-cookie') || '').split(';')[0];
      assert.ok(cookie.includes('rti_session='));

      // 2. Submit RTI without attachment
      const noAttachRes = await fetch(`${base}/api/rti`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({
          subject: 'Road repair work without attachment',
          description: 'Please provide road repair expenditure and contractor details for Main Bazaar road during 2025.',
        }),
      });
      assert.equal(noAttachRes.status, 200);
      const noAttachData = await noAttachRes.json();
      assert.deepEqual(noAttachData.record.documents, []);

      // 3. Submit RTI and upload PDF + JPEG attachments under VERCEL=1 (database storage)
      const withAttachRes = await fetch(`${base}/api/rti`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({
          subject: 'Scholarship distribution records with supporting files',
          description: 'Please provide approved scholarship disbursements for SC/ST students during 2025-26.',
        }),
      });
      assert.equal(withAttachRes.status, 200);
      const appRecord = (await withAttachRes.json()).record;

      const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
      const fdPdf = new FormData();
      fdPdf.append('applicationId', appRecord.id);
      fdPdf.append('file', new Blob([pdfBytes], { type: '' }), 'receipt.pdf');

      const uploadPdfRes = await fetch(`${base}/api/documents/upload`, {
        method: 'POST',
        headers: { cookie },
        body: fdPdf,
      });
      assert.equal(uploadPdfRes.status, 200);
      const pdfDoc = (await uploadPdfRes.json()).document;
      assert.equal(pdfDoc.fileName, 'receipt.pdf');
      assert.equal(pdfDoc.mimeType, 'application/pdf');

      const dbDoc = await testPrisma.supportingDocument.findUnique({ where: { id: pdfDoc.id } });
      assert.ok(dbDoc.storagePath.startsWith(DB_STORAGE_PREFIX), 'VERCEL=1 should store in PostgreSQL inline storage');

      // Download and verify exact PDF bytes
      const downloadRes = await fetch(`${base}/api/documents/${pdfDoc.id}`, { headers: { cookie } });
      assert.equal(downloadRes.status, 200);
      assert.equal(downloadRes.headers.get('content-type'), 'application/pdf');
      const downloadedBytes = Buffer.from(await downloadRes.arrayBuffer());
      assert.deepEqual(downloadedBytes, pdfBytes);

      // Verify GET /api/rti/[id] returns document metadata without exposing storagePath
      const detailRes = await fetch(`${base}/api/rti/${appRecord.id}`, { headers: { cookie } });
      assert.equal(detailRes.status, 200);
      const detailData = await detailRes.json();
      assert.equal(detailData.record.documents.length, 1);
      assert.equal(detailData.record.documents[0].storagePath, undefined);

      // Spoofed PDF content must fail with 400
      const spoofFd = new FormData();
      spoofFd.append('applicationId', appRecord.id);
      spoofFd.append('file', new Blob(['<html>bad</html>'], { type: 'application/pdf' }), 'spoof.pdf');
      const spoofRes = await fetch(`${base}/api/documents/upload`, {
        method: 'POST',
        headers: { cookie },
        body: spoofFd,
      });
      assert.equal(spoofRes.status, 400);

      // Unauthenticated download fails with 401
      const unauthDl = await fetch(`${base}/api/documents/${pdfDoc.id}`);
      assert.equal(unauthDl.status, 401);
    } finally {
      if (server) await server.stop();
      if (testPrisma) await testPrisma.$disconnect();
      await adminClient.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
      await adminClient.end();
    }
  }
);
