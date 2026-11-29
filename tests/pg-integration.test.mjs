import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import {
  allocateNextRtiId,
  createPgRepo,
  nextUserId,
  safeUser,
  toApiRecord,
  toCitizenRecord,
} from '../lib/pg-repo.js';
import { authenticateUser, resolveSessionUser } from '../lib/session.js';
import { signSessionToken } from '../lib/jwt.js';
import { findSimilarRecords } from '../lib/rti.js';

// --- 1. API Serialization & Compatibility Tests ---

test('toApiRecord and toCitizenRecord serialize relational rows into exact frontend contracts without leaking secrets', () => {
  const created = new Date('2026-11-02T09:11:04.453Z');
  const due = new Date('2026-12-02T09:11:04.453Z');
  const dbRow = {
    id: 'RTI-2026-0016',
    userId: 'u_citizen',
    assignedOfficerId: 'u_off_finance',
    departmentId: 'finance',
    applicantName: 'Aarav Sharma',
    applicantEmail: 'citizen@example.com',
    subject: 'Status of city work',
    description: 'Sample testing...',
    bpl: false,
    urgent: false,
    fee: 10,
    status: 'under_review',
    draft: 'Internal PIO Draft Reply',
    finalResponse: null,
    rejectionReason: null,
    createdAt: created,
    dueDate: due,
    responseDate: null,
    aiAnalysis: {
      suggestedDepartmentId: 'finance',
      category: 'General Administration',
      priority: 'normal',
      summary: 'Summary text',
      keywords: ['budget'],
      confidence: 25,
      exemptionFlag: null,
      isValidRequest: true,
      engine: 'rules',
    },
    timeline: [
      { seq: 0, at: created, status: 'submitted', note: 'Application received' },
      { seq: 1, at: created, status: 'under_review', note: 'Routed to Finance & Treasury' },
    ],
    similarReferences: [
      { matchedApplicationId: 'RTI-2025-0003', matchedSubject: 'Bypass road', matchedDepartmentId: 'works', score: 23, rank: 0 },
    ],
  };

  const apiRec = toApiRecord(dbRow);
  assert.equal(apiRec.createdAt, '2026-11-02T09:11:04.453Z');
  assert.equal(apiRec.dueDate, '2026-12-02T09:11:04.453Z');
  assert.equal(apiRec.draft, 'Internal PIO Draft Reply');
  assert.equal(apiRec.assignedOfficerId, 'u_off_finance');
  assert.deepEqual(apiRec.ai.similar, [
    { id: 'RTI-2025-0003', subject: 'Bypass road', departmentId: 'works', score: 23 },
  ]);
  assert.equal(apiRec.timeline.length, 2);
  assert.equal(apiRec.timeline[0].at, '2026-11-02T09:11:04.453Z');

  const citRec = toCitizenRecord(dbRow);
  assert.equal(citRec.draft, undefined);
  assert.equal(citRec.assignedOfficerId, undefined);
  assert.deepEqual(citRec.ai, { category: 'General Administration', departmentId: 'finance' });
});

test('safeUser strips passwordHash, isSystemArchive, and internal timestamps', () => {
  const cleaned = safeUser({
    id: 'u_123',
    name: 'Test User',
    email: 'test@example.com',
    role: 'citizen',
    departmentId: null,
    passwordHash: '$2b$10$secret',
    isDemo: false,
    isSystemArchive: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  assert.deepEqual(cleaned, {
    id: 'u_123',
    name: 'Test User',
    email: 'test@example.com',
    role: 'citizen',
    departmentId: null,
    isDemo: false,
  });
});

// --- 2. Authentication & Archive User Rejection Tests (Single-User PG Lookup Mode) ---

test('authenticateUser and resolveSessionUser work on single PostgreSQL user objects and reject archive/invalid users', async () => {
  const citHash = bcrypt.hashSync('secret123', 10);
  const pgCitizen = {
    id: 'u_real_pg',
    email: 'pg.citizen@example.com',
    role: 'citizen',
    passwordHash: citHash,
    isDemo: false,
    isSystemArchive: false,
  };
  const pgOfficer = {
    id: 'u_real_off',
    email: 'pg.officer@gov.in',
    role: 'officer',
    departmentId: 'health',
    passwordHash: bcrypt.hashSync('officerPass1', 10),
    isDemo: false,
    isSystemArchive: false,
  };
  const pgArchive = {
    id: 'u_archive',
    email: 'archive@system.rti.local',
    role: 'citizen',
    passwordHash: null,
    isDemo: false,
    isSystemArchive: true,
  };

  assert.equal(authenticateUser(pgCitizen, 'pg.citizen@example.com', 'secret123')?.id, 'u_real_pg');
  assert.equal(authenticateUser(pgOfficer, 'pg.officer@gov.in', 'officerPass1')?.id, 'u_real_off');
  assert.equal(authenticateUser(pgCitizen, 'pg.citizen@example.com', 'wrongpass'), null);
  assert.equal(authenticateUser(null, 'unknown@example.com', 'secret123'), null);
  assert.equal(authenticateUser(pgArchive, 'archive@system.rti.local', ''), null);

  const prev = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'pg-integration-test-secret-32-chars!!';
  try {
    const citTok = await signSessionToken({ uid: 'u_real_pg', role: 'citizen' });
    const arcTok = await signSessionToken({ uid: 'u_archive', role: 'citizen' });
    assert.equal((await resolveSessionUser(citTok, pgCitizen))?.id, 'u_real_pg');
    assert.equal(await resolveSessionUser(arcTok, pgArchive), null);
    assert.equal(await resolveSessionUser(citTok, null), null);
  } finally {
    if (prev === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prev;
  }
});

// --- 3. Repository Unit Tests (Mock Prisma Client) ---

test('createPgRepo handles stats, track projections, search, and error propagation without JSON fallback', async () => {
  const now = new Date('2026-11-10T10:00:00.000Z');
  const mockClient = {
    department: {
      findMany: async () => [{ id: 'works', name: 'Works', emoji: '🛣️', keywords: [] }],
      findUnique: async () => null,
      count: async () => 13,
    },
    user: {
      findUnique: async () => null,
      create: async ({ data }) => data,
    },
    rtiApplication: {
      count: async () => 17,
      findMany: async () => [
        { createdAt: new Date('2026-11-01T00:00:00Z'), responseDate: new Date('2026-11-06T00:00:00Z') },
      ],
      findUnique: async () => ({
        id: 'RTI-2026-0016',
        status: 'under_review',
        departmentId: 'finance',
        createdAt: now,
        dueDate: new Date('2026-12-10T10:00:00.000Z'),
        responseDate: null,
        urgent: false,
        department: { id: 'finance', name: 'Finance', emoji: '💰' },
        timeline: [{ at: now, status: 'submitted', note: 'Received' }],
      }),
    },
  };

  const repo = createPgRepo(mockClient);
  const stats = await repo.getPortalStats();
  assert.deepEqual(stats, { total: 17, responded: 1, avgDays: 5, departments: 13 });

  const tracked = await repo.getTrackRecordById('RTI-2026-0016');
  assert.equal(tracked.id, 'RTI-2026-0016');
  assert.equal(tracked.draft, undefined);

  assert.match(nextUserId(), /^u_[0-9a-f]{12}$/);

  // DB failure must throw rather than fall back to JSON
  const failingRepo = createPgRepo({
    rtiApplication: { count: async () => { throw new Error('DB down'); }, findMany: async () => [] },
    department: { count: async () => 0 },
  });
  await assert.rejects(() => failingRepo.getPortalStats(), /DB down/);
});

// --- 4. Live PostgreSQL Integration, Concurrency & Transaction Rollback Tests ---

test(
  'LIVE POSTGRES: migrated data, auth, transactions, rollback, and concurrent sequence allocation work against rti_ai_portal',
  { skip: process.env.PG_LIVE_TEST !== '1' },
  async () => {
    const { createRequire } = await import('node:module');
    const req = createRequire('file:///E:/RTI-AI-Portal/package.json');
    req('dotenv/config');
    const { getPrisma } = await import('../lib/prisma.js');
    const prisma = getPrisma();
    const repo = createPgRepo(prisma);

    try {
      // A. Baseline migrated reads
      const depts = await repo.listDepartments();
      assert.equal(depts.length, 13);

      const [dbTotal, dbResponded, dbPrecedentCount] = await Promise.all([
        prisma.rtiApplication.count(),
        prisma.rtiApplication.count({ where: { status: 'responded' } }),
        prisma.rtiApplication.count({ where: { status: 'responded', finalResponse: { not: null } } }),
      ]);

      const stats = await repo.getPortalStats();
      assert.ok(stats.total >= 17, `Expected at least 17 seeded records, got ${stats.total}`);
      assert.equal(stats.total, dbTotal);
      assert.ok(stats.responded >= 15, `Expected at least 15 responded records, got ${stats.responded}`);
      assert.equal(stats.responded, dbResponded);
      assert.equal(stats.departments, 13);

      const archiveUser = await repo.findUserById('u_archive');
      assert.ok(archiveUser);
      assert.equal(archiveUser.isSystemArchive, true);
      assert.equal(archiveUser.passwordHash, null);
      assert.equal(authenticateUser(archiveUser, archiveUser.email, ''), null);

      const app16 = await repo.findRtiApplicationById('RTI-2026-0016');
      assert.equal(app16.ai.similar[0].id, 'RTI-2025-0003');
      assert.equal(app16.ai.similar[0].score, 23);

      const precedents = await repo.findRespondedPrecedents();
      assert.ok(precedents.length >= 15);
      assert.equal(precedents.length, dbPrecedentCount);
      assert.ok(precedents.every((p) => p.status === 'responded'));
      const waterHits = findSimilarRecords(precedents, 'drinking water supply pipeline repair');
      assert.ok(waterHits.length >= 1, 'Expected findSimilarRecords to match responded PostgreSQL precedents');

      // B. Rollback verification: transactional create + FK + P2002 rolls back cleanly leaving zero residue
      class RollbackSentinel extends Error {}
      await assert.rejects(
        () =>
          prisma.$transaction(async (tx) => {
            await tx.user.create({
              data: {
                id: 'u_pg_tx_rollback',
                name: 'Temp Tx User',
                email: 'tx.rollback@example.com',
                role: 'citizen',
                passwordHash: 'hash',
              },
            });
            await allocateNextRtiId(tx, 2098);
            throw new RollbackSentinel('intentional rollback');
          }),
        RollbackSentinel
      );
      assert.equal(await repo.findUserById('u_pg_tx_rollback'), null);
      assert.equal(await prisma.rtiSequence.findUnique({ where: { year: 2098 } }), null);

      // C. Duplicate email constraint (P2002)
      await assert.rejects(
        () =>
          prisma.user.create({
            data: {
              id: 'u_dup_email_test',
              name: 'Dup',
              email: 'citizen@example.com',
              role: 'citizen',
              passwordHash: 'hash',
            },
          }),
        (err) => err?.code === 'P2002'
      );

      // D. Real multi-connection concurrency test on isolated test year 2099 (cleaned up in finally)
      const seqResults = await Promise.all(
        Array.from({ length: 5 }, () =>
          prisma.$transaction((tx) => allocateNextRtiId(tx, 2099))
        )
      );
      assert.equal(new Set(seqResults).size, 5);
      assert.deepEqual([...seqResults].sort(), [
        'RTI-2099-0001',
        'RTI-2099-0002',
        'RTI-2099-0003',
        'RTI-2099-0004',
        'RTI-2099-0005',
      ]);
    } finally {
      await prisma.rtiSequence.deleteMany({ where: { year: 2099 } });
      await prisma.$disconnect();
    }
  }
);
