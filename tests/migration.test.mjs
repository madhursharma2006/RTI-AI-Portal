import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import {
  ARCHIVE_USER_EMAIL,
  ARCHIVE_USER_ID,
  buildMigrationPlan,
  hashBufferSha256,
  MigrationError,
  readAndValidateSourceFile,
  redactDatabaseUrl,
  runJsonMigration,
  validateSourceData,
} from '../lib/json-migration.js';
import { DEPARTMENTS } from '../lib/departments.js';
import { authenticateUser, resolveSessionUser } from '../lib/session.js';
import { signSessionToken } from '../lib/jwt.js';

function createSampleSource() {
  const citHash = bcrypt.hashSync('citizen123', 10);
  const offHash = bcrypt.hashSync('officer123', 10);
  return {
    users: [
      { id: 'u_citizen', name: 'Aarav Sharma', email: 'citizen@example.com', role: 'citizen', passwordHash: citHash },
      { id: 'u_off_health', name: 'PIO Health', email: 'officer.health@gov.in', role: 'officer', departmentId: 'health', passwordHash: offHash },
      { id: 'u_off_works', name: 'PIO Works', email: 'officer.works@gov.in', role: 'officer', departmentId: 'works', passwordHash: offHash },
    ],
    records: [
      {
        id: 'RTI-2025-0003',
        userId: 'u_archive',
        applicantName: 'Archived Applicant',
        subject: 'Road repair work details',
        description: 'City bypass road tender details',
        bpl: false,
        urgent: false,
        fee: 10,
        createdAt: '2026-03-10T09:00:00.000Z',
        dueDate: '2026-04-09T09:00:00.000Z',
        status: 'responded',
        departmentId: 'works',
        ai: {
          category: 'works',
          departmentId: 'works',
          similar: [],
          engine: 'seed',
          confidence: 95,
          keywords: ['road'],
          summary: 'Road repair summary',
        },
        draft: 'Road tender details enclosed.',
        finalResponse: 'Road tender details enclosed.',
        responseDate: '2026-03-20T09:00:00.000Z',
        timeline: [
          { at: '2026-03-10T09:00:00.000Z', status: 'submitted', note: 'Application received' },
          { at: '2026-03-20T09:00:00.000Z', status: 'responded', note: 'Response issued by PIO' },
        ],
      },
      {
        id: 'RTI-2025-0015',
        userId: 'u_archive',
        applicantName: 'Archived Applicant',
        subject: 'Hospital doctor vacancy report',
        description: 'Vacancy report for district hospital',
        bpl: false,
        urgent: false,
        fee: 10,
        createdAt: '2026-04-01T09:00:00.000Z',
        dueDate: '2026-05-01T09:00:00.000Z',
        status: 'responded',
        departmentId: 'health',
        ai: {
          category: 'health',
          departmentId: 'health',
          similar: [],
          engine: 'seed',
          confidence: 95,
          keywords: ['hospital'],
          summary: 'Hospital staff summary',
        },
        draft: 'Doctor vacancy report enclosed.',
        finalResponse: 'Doctor vacancy report enclosed.',
        responseDate: '2026-04-10T09:00:00.000Z',
        timeline: [
          { at: '2026-04-01T09:00:00.000Z', status: 'submitted', note: 'Application received' },
          { at: '2026-04-10T09:00:00.000Z', status: 'responded', note: 'Response issued by PIO' },
        ],
      },
      {
        id: 'RTI-2026-0017',
        userId: 'u_citizen',
        applicantName: 'Aarav Sharma',
        applicantEmail: 'citizen@example.com',
        subject: 'Pothole repair status',
        description: 'Details of pothole repair near Ward 5.',
        bpl: true,
        urgent: true,
        fee: 0,
        createdAt: '2026-11-03T09:08:32.499Z',
        dueDate: '2026-11-05T09:08:32.499Z',
        status: 'under_review',
        departmentId: 'works',
        ai: {
          departmentId: 'works',
          category: 'Public Works (Roads & Bridges)',
          priority: 'urgent',
          summary: 'Road repair inquiry',
          keywords: ['repair'],
          confidence: 92,
          exemptionFlag: null,
          isValidRequest: true,
          engine: 'rules',
          similar: [
            { id: 'RTI-2025-0003', subject: 'Road repair work details', departmentId: 'works', score: 31 },
          ],
        },
        draft: 'Draft letter for RTI-2026-0017',
        finalResponse: null,
        timeline: [
          { at: '2026-11-03T09:08:32.499Z', status: 'submitted', note: 'Application received' },
          { at: '2026-11-03T09:08:32.499Z', status: 'under_review', note: 'Routed by AI triage' },
        ],
      },
    ],
  };
}

function createMockPrisma({
  dbName = 'rti_ai_portal',
  hasMigrations = true,
  failOnQuery = false,
  failInTxAt = null,
} = {}) {
  let state = {
    Department: [],
    User: [],
    RtiApplication: [],
    AiAnalysis: [],
    TimelineEvent: [],
    SimilarReference: [],
    RtiSequence: [],
  };

  const cloneState = (s) => structuredClone(s);

  const makeModelOps = (getTarget, key) => ({
    findMany: async ({ select, orderBy } = {}) => {
      let rows = cloneState(getTarget()[key]);
      if (select) {
        rows = rows.map((row) => {
          const out = {};
          for (const k of Object.keys(select)) if (select[k]) out[k] = row[k];
          return out;
        });
      }
      if (orderBy) {
        const orders = Array.isArray(orderBy) ? orderBy : [orderBy];
        rows.sort((a, b) => {
          for (const ord of orders) {
            const [col, dir] = Object.entries(ord)[0];
            if (a[col] < b[col]) return dir === 'desc' ? 1 : -1;
            if (a[col] > b[col]) return dir === 'desc' ? -1 : 1;
          }
          return 0;
        });
      }
      return rows;
    },
    create: async ({ data }) => {
      if (failInTxAt && failInTxAt === key) {
        throw new Error(`Simulated tx failure at ${key}`);
      }
      const row = structuredClone(data);
      getTarget()[key].push(row);
      return structuredClone(row);
    },
    update: async ({ where, data }) => {
      const rows = getTarget()[key];
      const idx = rows.findIndex((r) =>
        Object.entries(where).every(([k, v]) => r[k] === v)
      );
      if (idx === -1) throw new Error(`Record not found in ${key}`);
      rows[idx] = { ...rows[idx], ...structuredClone(data) };
      return structuredClone(rows[idx]);
    },
  });

  const buildApi = (getTarget) => ({
    department: makeModelOps(getTarget, 'Department'),
    user: makeModelOps(getTarget, 'User'),
    rtiApplication: makeModelOps(getTarget, 'RtiApplication'),
    aiAnalysis: makeModelOps(getTarget, 'AiAnalysis'),
    timelineEvent: makeModelOps(getTarget, 'TimelineEvent'),
    similarReference: makeModelOps(getTarget, 'SimilarReference'),
    rtiSequence: makeModelOps(getTarget, 'RtiSequence'),
  });

  return {
    get state() {
      return state;
    },
    ...buildApi(() => state),
    $queryRawUnsafe: async (sql) => {
      if (failOnQuery) throw new Error('Simulated connection refused');
      if (sql.includes('current_database')) return [{ db: dbName }];
      if (sql.includes('_prisma_migrations')) return hasMigrations ? [{ migration_name: '20261128182918_init_phase2_postgres' }] : [];
      if (sql.includes('to_regclass')) return [{ reg: 'public.table' }];
      return [];
    },
    $transaction: async (fn) => {
      const working = cloneState(state);
      const tx = buildApi(() => working);
      const result = await fn(tx);
      state = working;
      return result;
    },
  };
}

// --- 1. Source Validation Tests ---

test('source validation rejects missing file, malformed JSON, unexpected structure, missing collections, missing fields, invalid dates, and duplicates', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rti-mig-val-'));
  try {
    // Missing file
    assert.throws(
      () => readAndValidateSourceFile(path.join(tmpDir, 'missing.json')),
      (e) => e instanceof MigrationError && e.stage === 'source_validation'
    );

    // Invalid JSON
    const badJsonPath = path.join(tmpDir, 'bad.json');
    fs.writeFileSync(badJsonPath, '{broken json', 'utf8');
    assert.throws(
      () => readAndValidateSourceFile(badJsonPath),
      (e) => e instanceof MigrationError && e.stage === 'source_validation'
    );

    // Missing collection & unexpected root
    assert.throws(() => validateSourceData([]), (e) => e instanceof MigrationError);
    assert.throws(() => validateSourceData({ users: [] }), (e) => e instanceof MigrationError);
    assert.throws(() => validateSourceData({ records: [] }), (e) => e instanceof MigrationError);

    // Missing required field
    const missingSubject = createSampleSource();
    delete missingSubject.records[0].subject;
    assert.throws(() => validateSourceData(missingSubject), (e) => e instanceof MigrationError);

    // Invalid date
    const badDate = createSampleSource();
    badDate.records[0].createdAt = 'not-a-date';
    assert.throws(() => validateSourceData(badDate), (e) => e instanceof MigrationError);

    // Duplicate user ID & duplicate email
    const dupUser = createSampleSource();
    dupUser.users.push({ ...dupUser.users[0], email: 'other@example.com' });
    assert.throws(() => validateSourceData(dupUser), /Duplicate source user ID/);

    const dupEmail = createSampleSource();
    dupEmail.users.push({ ...dupEmail.users[0], id: 'u_dup', email: 'CITIZEN@EXAMPLE.COM' });
    assert.throws(() => validateSourceData(dupEmail), /Duplicate source user email/);

    // Duplicate record ID
    const dupRecord = createSampleSource();
    dupRecord.records.push({ ...dupRecord.records[0] });
    assert.throws(() => validateSourceData(dupRecord), /Duplicate source RTI record ID/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// --- 2. Mapping & Year-Specific Sequence Tests ---

test('buildMigrationPlan maps all entities accurately, creates archive sentinel, and computes year-specific sequences', () => {
  const sample = createSampleSource();
  // Source has 3 total records: max for 2025 is 15 (not 3!), max for 2026 is 17 (not 3!)
  const plan = buildMigrationPlan({ sourceData: sample, departments: DEPARTMENTS });

  assert.equal(plan.usesArchiveSentinel, true);
  assert.equal(plan.departments.length, 13);
  assert.equal(plan.users.length, 4); // 3 source + u_archive sentinel

  const archiveUser = plan.users.find((u) => u.id === ARCHIVE_USER_ID);
  assert.ok(archiveUser);
  assert.equal(archiveUser.email, ARCHIVE_USER_EMAIL);
  assert.equal(archiveUser.passwordHash, null);
  assert.equal(archiveUser.isSystemArchive, true);
  assert.equal(archiveUser.isDemo, false);

  // Exact password hashes preserved without rehashing
  const sourceCitizen = sample.users.find((u) => u.id === 'u_citizen');
  const mappedCitizen = plan.users.find((u) => u.id === 'u_citizen');
  assert.equal(mappedCitizen.passwordHash, sourceCitizen.passwordHash);
  assert.equal(mappedCitizen.isDemo, true);

  // Timeline deterministic seq preserves exact order even on tie timestamps
  const tl2026 = plan.timelineEvents.filter((e) => e.applicationId === 'RTI-2026-0017');
  assert.equal(tl2026.length, 2);
  assert.equal(tl2026[0].seq, 0);
  assert.equal(tl2026[0].status, 'submitted');
  assert.equal(tl2026[1].seq, 1);
  assert.equal(tl2026[1].status, 'under_review');

  // SimilarReference preserves exact integer score and rank
  assert.equal(plan.similarReferences.length, 1);
  assert.equal(plan.similarReferences[0].score, 31);
  assert.equal(plan.similarReferences[0].rank, 0);

  // Year-specific sequences (never total record count!)
  assert.deepEqual(plan.yearSequences, [
    { year: 2025, lastValue: 15 },
    { year: 2026, lastValue: 17 },
  ]);
});

// --- 3. Archive Sentinel Security Rejection ---

test('authenticateUser and resolveSessionUser independently reject u_archive system account', async () => {
  const archiveUsers = [
    {
      id: ARCHIVE_USER_ID,
      email: ARCHIVE_USER_EMAIL,
      role: 'citizen',
      isSystemArchive: true,
      passwordHash: null,
    },
    {
      // Even if a hash or non-standard flag existed on u_archive, it must be blocked
      id: 'u_archive',
      email: 'fake@example.com',
      role: 'citizen',
      isSystemArchive: false,
      passwordHash: bcrypt.hashSync('anything', 10),
    },
  ];

  assert.equal(authenticateUser(archiveUsers, ARCHIVE_USER_EMAIL, ''), null);
  assert.equal(authenticateUser(archiveUsers, 'fake@example.com', 'anything'), null);

  const prevSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'test-archive-security-secret-32-chars!!';
  try {
    const forgedToken = await signSessionToken({ uid: ARCHIVE_USER_ID, role: 'citizen' });
    assert.equal(await resolveSessionUser(forgedToken, [archiveUsers[0]]), null);
  } finally {
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  }
});

// --- 4. Full Transactional Migration, Idempotency, Conflicts & Rollback ---

test('runJsonMigration is idempotent, preserves extra destination records and higher sequences, aborts conflicts cleanly, and never modifies source file', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rti-mig-run-'));
  const srcPath = path.join(tmpDir, 'db.json');
  try {
    const sample = createSampleSource();
    fs.writeFileSync(srcPath, JSON.stringify(sample, null, 2), 'utf8');
    const expectedHash = hashBufferSha256(fs.readFileSync(srcPath));

    const mockPrisma = createMockPrisma();

    // Run 1: Initial migration
    const run1 = await runJsonMigration({ prisma: mockPrisma, sourcePath: srcPath });
    assert.equal(run1.hashMatched, true);
    assert.equal(run1.beforeHash, expectedHash);
    assert.equal(run1.afterHash, expectedHash);
    assert.equal(run1.appliedCounts.Department.created, 13);
    assert.equal(run1.appliedCounts.User.created, 4);
    assert.equal(run1.appliedCounts.RtiApplication.created, 3);
    assert.equal(run1.appliedCounts.TimelineEvent.created, 6);
    assert.equal(run1.appliedCounts.SimilarReference.created, 1);
    assert.deepEqual(run1.sequences, [
      { year: 2025, lastValue: 15 },
      { year: 2026, lastValue: 17 },
    ]);

    // Simulate an independently created user and higher 2026 sequence in PostgreSQL
    mockPrisma.state.User.push({
      id: 'u_pg_native',
      name: 'Postgres User',
      email: 'pg.user@example.com',
      role: 'citizen',
      departmentId: null,
      passwordHash: 'hash',
      isDemo: false,
      isSystemArchive: false,
    });
    mockPrisma.state.RtiSequence.find((s) => s.year === 2026).lastValue = 25;

    // Run 2: Re-run must be idempotent, keep u_pg_native untouched, and keep 2026 sequence = 25
    const run2 = await runJsonMigration({ prisma: mockPrisma, sourcePath: srcPath });
    assert.equal(run2.appliedCounts.User.created, 0);
    assert.equal(run2.appliedCounts.User.unchanged, 4);
    assert.equal(run2.appliedCounts.User.preservedExtra, 1);
    assert.equal(run2.appliedCounts.RtiApplication.created, 0);
    assert.equal(run2.appliedCounts.RtiApplication.unchanged, 3);
    assert.equal(run2.sequences.find((s) => s.year === 2026).lastValue, 25);
    assert.equal(mockPrisma.state.User.some((u) => u.id === 'u_pg_native'), true);

    // Run 3: Conflicting existing record must fail cleanly without overwriting destination
    mockPrisma.state.RtiApplication.find((r) => r.id === 'RTI-2026-0017').subject = 'Modified in Postgres';
    await assert.rejects(
      () => runJsonMigration({ prisma: mockPrisma, sourcePath: srcPath }),
      (e) => e instanceof MigrationError && e.stage === 'conflict_detection'
    );
    assert.equal(
      mockPrisma.state.RtiApplication.find((r) => r.id === 'RTI-2026-0017').subject,
      'Modified in Postgres'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// --- 5. Integrity Failures, Error Handling & Redaction ---

test('migration handles non-archive orphans, missing similar targets, DB preflight failures, transaction rollbacks, and URL redaction safely', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rti-mig-err-'));
  const srcPath = path.join(tmpDir, 'db.json');
  try {
    // Non-archive orphan user rejected
    const orphanSample = createSampleSource();
    orphanSample.records[0].userId = 'u_unknown_person';
    assert.throws(() => validateSourceData(orphanSample), /missing non-archive user/);

    // Unknown department rejected
    const badDept = createSampleSource();
    badDept.records[0].departmentId = 'unknown_dept';
    assert.throws(() => validateSourceData(badDept), /unknown department/);

    // Missing similar target rejected by default, skipped cleanly when configured
    const missingSim = createSampleSource();
    missingSim.records[2].ai.similar = [
      { id: 'RTI-2020-9999', subject: 'Missing precedent', departmentId: 'works', score: 50 },
    ];
    fs.writeFileSync(srcPath, JSON.stringify(missingSim, null, 2), 'utf8');

    const failPrisma = createMockPrisma();
    await assert.rejects(
      () => runJsonMigration({ prisma: failPrisma, sourcePath: srcPath }),
      (e) => e instanceof MigrationError && e.stage === 'integrity_error'
    );
    // Rolled back cleanly (nothing left partially committed)
    assert.equal(failPrisma.state.RtiApplication.length, 0);

    const skipPrisma = createMockPrisma();
    const skipRes = await runJsonMigration({
      prisma: skipPrisma,
      sourcePath: srcPath,
      onMissingSimilarTarget: 'skip',
    });
    assert.equal(skipRes.skippedSimilar.length, 1);
    assert.equal(skipRes.destinationCounts.SimilarReference, 0);

    // DB connection failure & wrong database rejection
    fs.writeFileSync(srcPath, JSON.stringify(createSampleSource(), null, 2), 'utf8');
    await assert.rejects(
      () => runJsonMigration({ prisma: createMockPrisma({ failOnQuery: true }), sourcePath: srcPath }),
      (e) => e instanceof MigrationError && e.stage === 'database_preflight'
    );
    await assert.rejects(
      () => runJsonMigration({ prisma: createMockPrisma({ dbName: 'other_db' }), sourcePath: srcPath }),
      (e) => e instanceof MigrationError && e.stage === 'database_preflight'
    );

    // Transaction failure leaves mock DB empty (rolled back)
    const txFailPrisma = createMockPrisma({ failInTxAt: 'TimelineEvent' });
    await assert.rejects(
      () => runJsonMigration({ prisma: txFailPrisma, sourcePath: srcPath }),
      (e) => e instanceof MigrationError && e.stage === 'transaction'
    );
    assert.equal(txFailPrisma.state.Department.length, 0);
    assert.equal(txFailPrisma.state.User.length, 0);

    // URL redaction hides credentials
    const redacted = redactDatabaseUrl('postgresql://postgres:SuperSecretPass123!@localhost:5432/rti_ai_portal?schema=public');
    assert.equal(redacted.includes('SuperSecretPass123'), false);
    assert.equal(redacted.includes('postgres:'), false);
    assert.equal(redacted, 'postgresql://[REDACTED]@localhost:5432/rti_ai_portal');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
