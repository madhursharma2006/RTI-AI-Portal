import fs from 'node:fs';
import crypto from 'node:crypto';
import { DEPARTMENTS } from './departments.js';
import { isDemoUser } from './demo.js';

export const ARCHIVE_USER_ID = 'u_archive';
export const ARCHIVE_USER_NAME = 'Archived Applicant';
export const ARCHIVE_USER_EMAIL = 'archive@system.rti.local';

const USER_ROLES = new Set(['citizen', 'officer']);
const RTI_STATUSES = new Set(['under_review', 'responded', 'rejected']);
const TIMELINE_STATUSES = new Set(['submitted', 'under_review', 'responded', 'rejected']);
const REQUIRED_TABLES = [
  'Department',
  'User',
  'RtiApplication',
  'AiAnalysis',
  'TimelineEvent',
  'SimilarReference',
  'RtiSequence',
];

const KNOWN_USER_KEYS = new Set(['id', 'name', 'email', 'role', 'departmentId', 'passwordHash', 'isDemo', 'isSystemArchive']);
const KNOWN_RECORD_KEYS = new Set([
  'id',
  'userId',
  'assignedOfficerId',
  'departmentId',
  'applicantName',
  'applicantEmail',
  'subject',
  'description',
  'bpl',
  'urgent',
  'fee',
  'status',
  'draft',
  'finalResponse',
  'rejectionReason',
  'createdAt',
  'dueDate',
  'responseDate',
  'ai',
  'timeline',
]);

export class MigrationError extends Error {
  constructor(stage, message, details = null) {
    super(message);
    this.name = 'MigrationError';
    this.stage = stage;
    this.details = details;
  }
}

export function hashBufferSha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function parseIsoDate(value, fieldLabel) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new MigrationError('source_validation', `Invalid or missing timestamp for ${fieldLabel}`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new MigrationError('source_validation', `Unparseable timestamp "${value}" for ${fieldLabel}`);
  }
  return new Date(ms);
}

const arraysEqual = (a = [], b = []) =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);

const dateEq = (a, b) => {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  return new Date(a).getTime() === new Date(b).getTime();
};

function findFieldDiffs(existing, planned, comparisons) {
  const diffs = [];
  for (const { field, eq } of comparisons) {
    const a = existing[field] ?? null;
    const b = planned[field] ?? null;
    const same = eq ? eq(a, b) : a === b;
    if (!same) {
      diffs.push({ field, existing: a, planned: b });
    }
  }
  return diffs;
}

/**
 * Redact username and password from a database connection URL for safe logging.
 */
export function redactDatabaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return 'postgresql://[UNSET]';
  try {
    const u = new URL(rawUrl);
    const dbName = u.pathname ? u.pathname.replace(/^\//, '') : '';
    const port = u.port ? `:${u.port}` : '';
    return `${u.protocol}//[REDACTED]@${u.hostname}${port}/${dbName}`;
  } catch {
    return 'postgresql://[REDACTED]';
  }
}

/**
 * Read source JSON file in read-only mode, verify structure/integrity, and compute its SHA-256 hash.
 */
export function readAndValidateSourceFile(sourcePath, departments = DEPARTMENTS) {
  if (!sourcePath || !fs.existsSync(sourcePath)) {
    throw new MigrationError('source_validation', `Source JSON file not found: ${sourcePath}`);
  }

  let rawBuffer;
  try {
    rawBuffer = fs.readFileSync(sourcePath);
  } catch (err) {
    throw new MigrationError('source_validation', `Unable to read source JSON file: ${err.message}`);
  }

  const beforeHash = hashBufferSha256(rawBuffer);
  let parsed;
  try {
    parsed = JSON.parse(rawBuffer.toString('utf8'));
  } catch (err) {
    throw new MigrationError('source_validation', `Source file contains invalid JSON: ${err.message}`);
  }

  const validated = validateSourceData(parsed, departments);
  return { ...validated, beforeHash, byteLength: rawBuffer.length };
}

/**
 * Validate parsed source JSON collections, required fields, enums, dates, and relationships.
 */
export function validateSourceData(sourceData, departments = DEPARTMENTS) {
  if (!sourceData || typeof sourceData !== 'object' || Array.isArray(sourceData)) {
    throw new MigrationError('source_validation', 'Source JSON root must be an object.');
  }
  if (!Array.isArray(sourceData.users)) {
    throw new MigrationError('source_validation', 'Source JSON missing required "users" array.');
  }
  if (!Array.isArray(sourceData.records)) {
    throw new MigrationError('source_validation', 'Source JSON missing required "records" array.');
  }
  if (!Array.isArray(departments) || departments.length === 0) {
    throw new MigrationError('source_validation', 'Department catalog must be a non-empty array.');
  }

  const deptMap = new Map();
  for (const d of departments) {
    if (!d || typeof d.id !== 'string' || !d.id.trim() || typeof d.name !== 'string' || typeof d.emoji !== 'string') {
      throw new MigrationError('source_validation', 'Invalid department entry in catalog.');
    }
    if (deptMap.has(d.id)) {
      throw new MigrationError('source_validation', `Duplicate department ID: ${d.id}`);
    }
    deptMap.set(d.id, d);
  }

  const warnings = [];
  const userIds = new Set();
  const userEmails = new Set();
  const userRolesById = new Map();

  for (let i = 0; i < sourceData.users.length; i++) {
    const u = sourceData.users[i];
    if (!u || typeof u !== 'object' || Array.isArray(u)) {
      throw new MigrationError('source_validation', `Invalid user object at index ${i}`);
    }
    for (const k of Object.keys(u)) {
      if (!KNOWN_USER_KEYS.has(k)) warnings.push(`Unmapped user field "${k}" on user ${u.id || i}`);
    }
    if (typeof u.id !== 'string' || !u.id.trim()) {
      throw new MigrationError('source_validation', `Missing user.id at index ${i}`);
    }
    if (userIds.has(u.id)) {
      throw new MigrationError('source_validation', `Duplicate source user ID: ${u.id}`);
    }
    userIds.add(u.id);

    if (typeof u.name !== 'string' || !u.name.trim()) {
      throw new MigrationError('source_validation', `Missing user.name for ${u.id}`);
    }
    if (typeof u.email !== 'string' || !u.email.trim()) {
      throw new MigrationError('source_validation', `Missing user.email for ${u.id}`);
    }
    const emailLower = u.email.trim().toLowerCase();
    if (userEmails.has(emailLower)) {
      throw new MigrationError('source_validation', `Duplicate source user email: ${u.email}`);
    }
    userEmails.add(emailLower);

    if (!USER_ROLES.has(u.role)) {
      throw new MigrationError('source_validation', `Invalid user role "${u.role}" for ${u.id}`);
    }
    userRolesById.set(u.id, u.role);

    if (u.role === 'officer' && (typeof u.departmentId !== 'string' || !deptMap.has(u.departmentId))) {
      throw new MigrationError('source_validation', `Officer ${u.id} references unknown department "${u.departmentId}"`);
    }
    if (u.departmentId != null && !deptMap.has(u.departmentId)) {
      throw new MigrationError('source_validation', `User ${u.id} references unknown department "${u.departmentId}"`);
    }
    const isArchive = u.isSystemArchive === true || u.id === ARCHIVE_USER_ID;
    if (!isArchive && (typeof u.passwordHash !== 'string' || !u.passwordHash.trim())) {
      throw new MigrationError('source_validation', `Missing passwordHash for user ${u.id}`);
    }
  }

  const recordIds = new Set();
  for (let i = 0; i < sourceData.records.length; i++) {
    const r = sourceData.records[i];
    if (!r || typeof r !== 'object' || Array.isArray(r)) {
      throw new MigrationError('source_validation', `Invalid RTI record object at index ${i}`);
    }
    if (typeof r.id !== 'string' || !r.id.trim()) {
      throw new MigrationError('source_validation', `Missing RTI record id at index ${i}`);
    }
    if (recordIds.has(r.id)) {
      throw new MigrationError('source_validation', `Duplicate source RTI record ID: ${r.id}`);
    }
    recordIds.add(r.id);
  }

  let usesArchiveSentinel = false;
  for (const r of sourceData.records) {
    for (const k of Object.keys(r)) {
      if (!KNOWN_RECORD_KEYS.has(k)) warnings.push(`Unmapped record field "${k}" on ${r.id}`);
    }
    if (typeof r.userId !== 'string' || !r.userId.trim()) {
      throw new MigrationError('source_validation', `Missing userId on record ${r.id}`);
    }
    if (!userIds.has(r.userId)) {
      if (r.userId === ARCHIVE_USER_ID) {
        usesArchiveSentinel = true;
      } else {
        throw new MigrationError('source_validation', `Record ${r.id} references missing non-archive user "${r.userId}"`);
      }
    }
    if (r.assignedOfficerId != null) {
      if (typeof r.assignedOfficerId !== 'string' || !userIds.has(r.assignedOfficerId)) {
        throw new MigrationError('source_validation', `Record ${r.id} references missing assignedOfficerId "${r.assignedOfficerId}"`);
      }
      if (userRolesById.get(r.assignedOfficerId) !== 'officer') {
        throw new MigrationError('source_validation', `Record ${r.id} assignedOfficerId "${r.assignedOfficerId}" is not an officer`);
      }
    }
    if (typeof r.departmentId !== 'string' || !deptMap.has(r.departmentId)) {
      throw new MigrationError('source_validation', `Record ${r.id} references unknown department "${r.departmentId}"`);
    }
    if (typeof r.applicantName !== 'string' || !r.applicantName.trim()) {
      throw new MigrationError('source_validation', `Missing applicantName on record ${r.id}`);
    }
    if (typeof r.subject !== 'string' || !r.subject.trim()) {
      throw new MigrationError('source_validation', `Missing subject on record ${r.id}`);
    }
    if (typeof r.description !== 'string') {
      throw new MigrationError('source_validation', `Invalid description on record ${r.id}`);
    }
    if (!RTI_STATUSES.has(r.status)) {
      throw new MigrationError('source_validation', `Invalid status "${r.status}" on record ${r.id}`);
    }
    if (r.fee != null && (!Number.isInteger(r.fee) || r.fee < 0)) {
      throw new MigrationError('source_validation', `Invalid fee "${r.fee}" on record ${r.id}`);
    }
    parseIsoDate(r.createdAt, `${r.id}.createdAt`);
    parseIsoDate(r.dueDate, `${r.id}.dueDate`);
    if (r.responseDate != null) parseIsoDate(r.responseDate, `${r.id}.responseDate`);

    if (r.ai != null) {
      if (typeof r.ai !== 'object' || Array.isArray(r.ai)) {
        throw new MigrationError('source_validation', `Invalid ai object on record ${r.id}`);
      }
      const suggestedDept = r.ai.departmentId || r.departmentId;
      if (!deptMap.has(suggestedDept)) {
        throw new MigrationError('source_validation', `AI analysis on ${r.id} references unknown department "${suggestedDept}"`);
      }
      if (r.ai.confidence != null && !Number.isInteger(r.ai.confidence)) {
        throw new MigrationError('source_validation', `AI confidence must be an integer on ${r.id}`);
      }
      if (r.ai.keywords != null && (!Array.isArray(r.ai.keywords) || !r.ai.keywords.every((k) => typeof k === 'string'))) {
        throw new MigrationError('source_validation', `Invalid AI keywords on ${r.id}`);
      }
      if (r.ai.similar != null) {
        if (!Array.isArray(r.ai.similar)) {
          throw new MigrationError('source_validation', `Invalid ai.similar array on ${r.id}`);
        }
        const seenSim = new Set();
        for (let idx = 0; idx < r.ai.similar.length; idx++) {
          const sim = r.ai.similar[idx];
          if (!sim || typeof sim !== 'object' || typeof sim.id !== 'string' || !sim.id.trim()) {
            throw new MigrationError('source_validation', `Invalid similar reference at ${r.id}.ai.similar[${idx}]`);
          }
          if (seenSim.has(sim.id)) {
            throw new MigrationError('source_validation', `Duplicate similar reference ${sim.id} on ${r.id}`);
          }
          seenSim.add(sim.id);
          if (!Number.isInteger(sim.score)) {
            throw new MigrationError('source_validation', `Similar reference score must be integer at ${r.id}.ai.similar[${idx}]`);
          }
          if (typeof sim.subject !== 'string' || typeof sim.departmentId !== 'string') {
            throw new MigrationError('source_validation', `Invalid similar metadata at ${r.id}.ai.similar[${idx}]`);
          }
          if (!recordIds.has(sim.id)) {
            warnings.push(`Similar reference on ${r.id} points to missing record ${sim.id}`);
          }
        }
      }
    }

    if (r.timeline != null) {
      if (!Array.isArray(r.timeline)) {
        throw new MigrationError('source_validation', `Invalid timeline array on record ${r.id}`);
      }
      for (let seq = 0; seq < r.timeline.length; seq++) {
        const ev = r.timeline[seq];
        if (!ev || typeof ev !== 'object') {
          throw new MigrationError('source_validation', `Invalid timeline event ${r.id}[${seq}]`);
        }
        parseIsoDate(ev.at, `${r.id}.timeline[${seq}].at`);
        if (!TIMELINE_STATUSES.has(ev.status)) {
          throw new MigrationError('source_validation', `Invalid timeline status "${ev.status}" at ${r.id}[${seq}]`);
        }
        if (typeof ev.note !== 'string') {
          throw new MigrationError('source_validation', `Invalid timeline note at ${r.id}[${seq}]`);
        }
      }
    }
  }

  return { sourceData, departments, usesArchiveSentinel, warnings };
}

/**
 * Transform validated JSON source collections into a deterministic relational migration plan.
 */
export function buildMigrationPlan({ sourceData, departments = DEPARTMENTS }) {
  const { usesArchiveSentinel, warnings } = validateSourceData(sourceData, departments);

  const plannedDepartments = departments.map((d) => ({
    id: d.id,
    name: d.name,
    emoji: d.emoji,
    keywords: Array.isArray(d.keywords) ? [...d.keywords] : [],
  }));

  const plannedUsers = [];
  if (usesArchiveSentinel && !sourceData.users.some((u) => u.id === ARCHIVE_USER_ID)) {
    plannedUsers.push({
      id: ARCHIVE_USER_ID,
      name: ARCHIVE_USER_NAME,
      email: ARCHIVE_USER_EMAIL,
      role: 'citizen',
      departmentId: null,
      passwordHash: null,
      isDemo: false,
      isSystemArchive: true,
    });
  }

  for (const u of sourceData.users) {
    const isArchive = u.isSystemArchive === true || u.id === ARCHIVE_USER_ID;
    plannedUsers.push({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      departmentId: u.departmentId ?? null,
      passwordHash: isArchive ? null : u.passwordHash,
      isDemo: isArchive ? false : isDemoUser(u),
      isSystemArchive: isArchive,
    });
  }

  // Ensure matched precedents exist before referencing source applications
  const orderedRecords = sourceData.records
    .map((r, idx) => ({ r, idx, createdMs: Date.parse(r.createdAt) }))
    .sort((a, b) => a.createdMs - b.createdMs || a.idx - b.idx)
    .map((entry) => entry.r);

  const applications = [];
  const aiAnalyses = [];
  const timelineEvents = [];
  const similarReferences = [];
  const maxSuffixByYear = new Map();
  const nonStandardIds = [];
  const recordIdSet = new Set(orderedRecords.map((r) => r.id));

  for (const r of orderedRecords) {
    const idMatch = /^RTI-(\d{4})-(\d+)$/.exec(r.id);
    if (idMatch) {
      const year = Number.parseInt(idMatch[1], 10);
      const seqNum = Number.parseInt(idMatch[2], 10);
      maxSuffixByYear.set(year, Math.max(maxSuffixByYear.get(year) || 0, seqNum));
    } else {
      nonStandardIds.push(r.id);
    }

    applications.push({
      id: r.id,
      userId: r.userId,
      assignedOfficerId: r.assignedOfficerId ?? null,
      departmentId: r.departmentId,
      applicantName: r.applicantName,
      applicantEmail: r.applicantEmail ?? null,
      subject: r.subject,
      description: r.description,
      bpl: r.bpl === true,
      urgent: r.urgent === true,
      fee: r.fee ?? (r.bpl ? 0 : 10),
      status: r.status,
      draft: typeof r.draft === 'string' ? r.draft : '',
      finalResponse: r.finalResponse ?? null,
      rejectionReason: r.rejectionReason ?? null,
      createdAt: new Date(r.createdAt),
      dueDate: new Date(r.dueDate),
      responseDate: r.responseDate ? new Date(r.responseDate) : null,
    });

    if (r.ai) {
      aiAnalyses.push({
        applicationId: r.id,
        suggestedDepartmentId: r.ai.departmentId || r.departmentId,
        category: r.ai.category || 'General Administration',
        priority: r.ai.priority || 'normal',
        summary: r.ai.summary || r.subject,
        keywords: Array.isArray(r.ai.keywords) ? [...r.ai.keywords] : [],
        confidence: r.ai.confidence ?? 0,
        exemptionFlag: r.ai.exemptionFlag ?? null,
        isValidRequest: typeof r.ai.isValidRequest === 'boolean' ? r.ai.isValidRequest : true,
        engine: r.ai.engine || 'seed',
      });
    }

    if (Array.isArray(r.timeline)) {
      for (let seq = 0; seq < r.timeline.length; seq++) {
        const ev = r.timeline[seq];
        timelineEvents.push({
          applicationId: r.id,
          seq,
          at: new Date(ev.at),
          status: ev.status,
          note: ev.note,
        });
      }
    }

    if (Array.isArray(r.ai?.similar)) {
      for (let rank = 0; rank < r.ai.similar.length; rank++) {
        const sim = r.ai.similar[rank];
        similarReferences.push({
          sourceApplicationId: r.id,
          matchedApplicationId: sim.id,
          matchedSubject: sim.subject,
          matchedDepartmentId: sim.departmentId,
          score: sim.score,
          rank,
          matchedExistsInSource: recordIdSet.has(sim.id),
        });
      }
    }
  }

  const yearSequences = [...maxSuffixByYear.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([year, lastValue]) => ({ year, lastValue }));

  return {
    usesArchiveSentinel,
    warnings,
    nonStandardIds,
    departments: plannedDepartments,
    users: plannedUsers,
    applications,
    aiAnalyses,
    timelineEvents,
    similarReferences,
    yearSequences,
  };
}

/**
 * Preflight destination PostgreSQL connection, database name, and applied schema tables.
 */
export async function preflightDatabase(prisma, expectedDbName = 'rti_ai_portal') {
  if (!prisma || typeof prisma.$transaction !== 'function') {
    throw new MigrationError('database_preflight', 'Invalid Prisma client instance.');
  }

  if (typeof prisma.$queryRawUnsafe === 'function') {
    try {
      const dbRows = await prisma.$queryRawUnsafe('SELECT current_database()::text AS db');
      const currentDb = dbRows?.[0]?.db;
      if (expectedDbName && currentDb && currentDb !== expectedDbName) {
        throw new MigrationError(
          'database_preflight',
          `Connected to unexpected database "${currentDb}" (expected "${expectedDbName}").`
        );
      }
    } catch (err) {
      if (err instanceof MigrationError) throw err;
      throw new MigrationError('database_preflight', `PostgreSQL connection failed: ${err.message}`);
    }

    try {
      const migRows = await prisma.$queryRawUnsafe(
        'SELECT migration_name::text AS migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL'
      );
      if (!Array.isArray(migRows) || migRows.length === 0) {
        throw new MigrationError('database_preflight', 'No applied Prisma migrations found in _prisma_migrations.');
      }

      for (const table of REQUIRED_TABLES) {
        const rows = await prisma.$queryRawUnsafe(`SELECT to_regclass('public."${table}"')::text AS reg`);
        if (!rows?.[0]?.reg) {
          throw new MigrationError('database_preflight', `Required table "${table}" does not exist in PostgreSQL.`);
        }
      }
    } catch (err) {
      if (err instanceof MigrationError) throw err;
      throw new MigrationError('database_preflight', `Schema preflight check failed: ${err.message}`);
    }
  }
}

async function reconcileCollection({ existingRows, plannedRows, keyOf, fields, createFn, entityLabel }) {
  const existingMap = new Map(existingRows.map((row) => [keyOf(row), row]));
  const stats = { created: 0, unchanged: 0, preservedExtra: Math.max(0, existingRows.length) };
  let matchedExisting = 0;

  for (const planned of plannedRows) {
    const key = keyOf(planned);
    const existing = existingMap.get(key);
    if (!existing) {
      await createFn(planned);
      stats.created += 1;
    } else {
      matchedExisting += 1;
      const diffs = findFieldDiffs(existing, planned, fields);
      if (diffs.length > 0) {
        throw new MigrationError(
          'conflict_detection',
          `Destination conflict on ${entityLabel} (${key}): existing row differs from source.`,
          { entity: entityLabel, key, diffs }
        );
      }
      stats.unchanged += 1;
    }
  }

  stats.preservedExtra = Math.max(0, existingRows.length - matchedExisting);
  return stats;
}

/**
 * Execute non-destructive, idempotent reconciliation inside a single database transaction.
 */
export async function applyMigrationPlan(tx, plan, { onMissingSimilarTarget = 'fail' } = {}) {
  const counts = {};

  counts.Department = await reconcileCollection({
    existingRows: await tx.department.findMany(),
    plannedRows: plan.departments,
    keyOf: (r) => r.id,
    fields: [
      { field: 'name' },
      { field: 'emoji' },
      { field: 'keywords', eq: arraysEqual },
    ],
    createFn: (data) => tx.department.create({ data }),
    entityLabel: 'Department',
  });

  counts.User = await reconcileCollection({
    existingRows: await tx.user.findMany(),
    plannedRows: plan.users,
    keyOf: (r) => r.id,
    fields: [
      { field: 'name' },
      { field: 'email' },
      { field: 'role' },
      { field: 'departmentId' },
      { field: 'passwordHash' },
      { field: 'isDemo' },
      { field: 'isSystemArchive' },
    ],
    createFn: (data) => tx.user.create({ data }),
    entityLabel: 'User',
  });

  counts.RtiApplication = await reconcileCollection({
    existingRows: await tx.rtiApplication.findMany(),
    plannedRows: plan.applications,
    keyOf: (r) => r.id,
    fields: [
      { field: 'userId' },
      { field: 'assignedOfficerId' },
      { field: 'departmentId' },
      { field: 'applicantName' },
      { field: 'applicantEmail' },
      { field: 'subject' },
      { field: 'description' },
      { field: 'bpl' },
      { field: 'urgent' },
      { field: 'fee' },
      { field: 'status' },
      { field: 'draft' },
      { field: 'finalResponse' },
      { field: 'rejectionReason' },
      { field: 'createdAt', eq: dateEq },
      { field: 'dueDate', eq: dateEq },
      { field: 'responseDate', eq: dateEq },
    ],
    createFn: (data) => tx.rtiApplication.create({ data }),
    entityLabel: 'RtiApplication',
  });

  counts.AiAnalysis = await reconcileCollection({
    existingRows: await tx.aiAnalysis.findMany(),
    plannedRows: plan.aiAnalyses,
    keyOf: (r) => r.applicationId,
    fields: [
      { field: 'suggestedDepartmentId' },
      { field: 'category' },
      { field: 'priority' },
      { field: 'summary' },
      { field: 'keywords', eq: arraysEqual },
      { field: 'confidence' },
      { field: 'exemptionFlag' },
      { field: 'isValidRequest' },
      { field: 'engine' },
    ],
    createFn: (data) => tx.aiAnalysis.create({ data }),
    entityLabel: 'AiAnalysis',
  });

  counts.TimelineEvent = await reconcileCollection({
    existingRows: await tx.timelineEvent.findMany(),
    plannedRows: plan.timelineEvents,
    keyOf: (r) => `${r.applicationId}:${r.seq}`,
    fields: [
      { field: 'at', eq: dateEq },
      { field: 'status' },
      { field: 'note' },
    ],
    createFn: (data) => tx.timelineEvent.create({ data }),
    entityLabel: 'TimelineEvent',
  });

  const existingAppsAfter = await tx.rtiApplication.findMany({ select: { id: true } });
  const destAppIds = new Set(existingAppsAfter.map((r) => r.id));
  const resolvedSimilar = [];
  const skippedSimilar = [];

  for (const sim of plan.similarReferences) {
    if (!destAppIds.has(sim.matchedApplicationId)) {
      if (onMissingSimilarTarget === 'skip') {
        skippedSimilar.push({ source: sim.sourceApplicationId, matched: sim.matchedApplicationId });
        continue;
      }
      throw new MigrationError(
        'integrity_error',
        `SimilarReference on ${sim.sourceApplicationId} targets missing application ${sim.matchedApplicationId}.`
      );
    }
    const { matchedExistsInSource, ...cleanSim } = sim;
    resolvedSimilar.push(cleanSim);
  }

  counts.SimilarReference = await reconcileCollection({
    existingRows: await tx.similarReference.findMany(),
    plannedRows: resolvedSimilar,
    keyOf: (r) => `${r.sourceApplicationId}:${r.matchedApplicationId}`,
    fields: [
      { field: 'matchedSubject' },
      { field: 'matchedDepartmentId' },
      { field: 'score' },
      { field: 'rank' },
    ],
    createFn: (data) => tx.similarReference.create({ data }),
    entityLabel: 'SimilarReference',
  });

  // Year-specific RtiSequence reconciliation (never downgrade an existing higher sequence)
  const existingSeqs = await tx.rtiSequence.findMany();
  const seqMap = new Map(existingSeqs.map((s) => [s.year, s]));
  const seqStats = { created: 0, unchanged: 0, advanced: 0, preservedExtra: 0 };
  let matchedSeqs = 0;

  for (const plannedSeq of plan.yearSequences) {
    const existing = seqMap.get(plannedSeq.year);
    if (!existing) {
      await tx.rtiSequence.create({ data: plannedSeq });
      seqStats.created += 1;
    } else {
      matchedSeqs += 1;
      if (existing.lastValue >= plannedSeq.lastValue) {
        seqStats.unchanged += 1;
      } else {
        await tx.rtiSequence.update({
          where: { year: plannedSeq.year },
          data: { lastValue: plannedSeq.lastValue },
        });
        seqStats.advanced += 1;
      }
    }
  }
  seqStats.preservedExtra = Math.max(0, existingSeqs.length - matchedSeqs);
  counts.RtiSequence = seqStats;

  return { counts, skippedSimilar };
}

/**
 * Post-migration read-only verification comparing counts, IDs, relationships, ordering, and values.
 */
export async function validateDestinationState(prisma, plan) {
  const [depts, users, apps, ais, timelines, similars, seqs] = await Promise.all([
    prisma.department.findMany(),
    prisma.user.findMany(),
    prisma.rtiApplication.findMany(),
    prisma.aiAnalysis.findMany(),
    prisma.timelineEvent.findMany({ orderBy: [{ applicationId: 'asc' }, { seq: 'asc' }] }),
    prisma.similarReference.findMany({ orderBy: [{ sourceApplicationId: 'asc' }, { rank: 'asc' }] }),
    prisma.rtiSequence.findMany({ orderBy: { year: 'asc' } }),
  ]);

  const deptById = new Map(depts.map((d) => [d.id, d]));
  const userById = new Map(users.map((u) => [u.id, u]));
  const appById = new Map(apps.map((a) => [a.id, a]));
  const aiByAppId = new Map(ais.map((a) => [a.applicationId, a]));
  const tlByKey = new Map(timelines.map((t) => [`${t.applicationId}:${t.seq}`, t]));
  const simByKey = new Map(similars.map((s) => [`${s.sourceApplicationId}:${s.matchedApplicationId}`, s]));
  const seqByYear = new Map(seqs.map((s) => [s.year, s]));

  for (const p of plan.departments) {
    const d = deptById.get(p.id);
    if (!d) throw new MigrationError('post_validation', `Missing Department in destination: ${p.id}`);
  }
  for (const p of plan.users) {
    const u = userById.get(p.id);
    if (!u) throw new MigrationError('post_validation', `Missing User in destination: ${p.id}`);
    if (u.passwordHash !== p.passwordHash) {
      throw new MigrationError('post_validation', `Password hash mismatch on user ${p.id}`);
    }
    if (u.id === ARCHIVE_USER_ID && (u.isSystemArchive !== true || u.passwordHash !== null)) {
      throw new MigrationError('post_validation', 'Archive sentinel account failed security invariant');
    }
    if (u.departmentId && !deptById.has(u.departmentId)) {
      throw new MigrationError('post_validation', `Broken User->Department FK on ${u.id}`);
    }
  }
  for (const p of plan.applications) {
    const a = appById.get(p.id);
    if (!a) throw new MigrationError('post_validation', `Missing RtiApplication in destination: ${p.id}`);
    if (!userById.has(a.userId) || !deptById.has(a.departmentId)) {
      throw new MigrationError('post_validation', `Broken application FK on ${a.id}`);
    }
    if (a.assignedOfficerId && !userById.has(a.assignedOfficerId)) {
      throw new MigrationError('post_validation', `Broken assignedOfficer FK on ${a.id}`);
    }
    const diffs = findFieldDiffs(a, p, [
      { field: 'subject' },
      { field: 'description' },
      { field: 'status' },
      { field: 'draft' },
      { field: 'finalResponse' },
      { field: 'createdAt', eq: dateEq },
      { field: 'dueDate', eq: dateEq },
      { field: 'responseDate', eq: dateEq },
    ]);
    if (diffs.length > 0) {
      throw new MigrationError('post_validation', `Value mismatch on migrated application ${p.id}`, diffs);
    }
  }
  for (const p of plan.aiAnalyses) {
    const ai = aiByAppId.get(p.applicationId);
    if (!ai) throw new MigrationError('post_validation', `Missing AiAnalysis for ${p.applicationId}`);
    if (ai.confidence !== p.confidence || ai.suggestedDepartmentId !== p.suggestedDepartmentId) {
      throw new MigrationError('post_validation', `AiAnalysis mismatch on ${p.applicationId}`);
    }
  }
  for (const p of plan.timelineEvents) {
    const ev = tlByKey.get(`${p.applicationId}:${p.seq}`);
    if (!ev || !dateEq(ev.at, p.at) || ev.status !== p.status || ev.note !== p.note) {
      throw new MigrationError('post_validation', `TimelineEvent mismatch at ${p.applicationId}:${p.seq}`);
    }
  }
  for (const p of plan.similarReferences) {
    if (appById.has(p.matchedApplicationId)) {
      const s = simByKey.get(`${p.sourceApplicationId}:${p.matchedApplicationId}`);
      if (!s || s.score !== p.score || s.rank !== p.rank) {
        throw new MigrationError('post_validation', `SimilarReference mismatch at ${p.sourceApplicationId}->${p.matchedApplicationId}`);
      }
    }
  }
  for (const p of plan.yearSequences) {
    const s = seqByYear.get(p.year);
    if (!s || s.lastValue < p.lastValue) {
      throw new MigrationError('post_validation', `RtiSequence invalid for year ${p.year}`);
    }
  }

  return {
    verified: true,
    destinationCounts: {
      Department: depts.length,
      User: users.length,
      RtiApplication: apps.length,
      AiAnalysis: ais.length,
      TimelineEvent: timelines.length,
      SimilarReference: similars.length,
      RtiSequence: seqs.length,
    },
    sequences: seqs.map((s) => ({ year: s.year, lastValue: s.lastValue })),
  };
}

/**
 * Full Stage 3 migration runner: validate source & DB -> transactional reconcile -> validate destination -> verify source hash.
 */
export async function runJsonMigration({
  prisma,
  sourcePath,
  expectedDbName = 'rti_ai_portal',
  departments = DEPARTMENTS,
  onMissingSimilarTarget = 'fail',
  transactionTimeoutMs = 30000,
}) {
  const { sourceData, beforeHash, byteLength, warnings } = readAndValidateSourceFile(sourcePath, departments);

  await preflightDatabase(prisma, expectedDbName);

  const plan = buildMigrationPlan({ sourceData, departments });

  let txResult;
  try {
    txResult = await prisma.$transaction(
      (tx) => applyMigrationPlan(tx, plan, { onMissingSimilarTarget }),
      { timeout: transactionTimeoutMs }
    );
  } catch (err) {
    if (err instanceof MigrationError) throw err;
    throw new MigrationError('transaction', `Database migration transaction failed: ${err.message}`);
  }

  const validation = await validateDestinationState(prisma, plan);

  let afterBuffer;
  try {
    afterBuffer = fs.readFileSync(sourcePath);
  } catch (err) {
    throw new MigrationError('source_hash_verification', `Unable to re-read source JSON after migration: ${err.message}`);
  }
  const afterHash = hashBufferSha256(afterBuffer);
  if (afterHash !== beforeHash) {
    throw new MigrationError('source_hash_verification', 'Source JSON file hash changed during migration!');
  }

  return {
    sourcePath,
    byteLength,
    beforeHash,
    afterHash,
    hashMatched: beforeHash === afterHash,
    usesArchiveSentinel: plan.usesArchiveSentinel,
    warnings: [...warnings, ...(plan.nonStandardIds.length ? [`Non-standard RTI IDs: ${plan.nonStandardIds.join(', ')}`] : [])],
    skippedSimilar: txResult.skippedSimilar,
    sourceCounts: {
      departments: plan.departments.length,
      usersInSource: sourceData.users.length,
      usersIncludingSentinel: plan.users.length,
      applications: plan.applications.length,
      aiAnalyses: plan.aiAnalyses.length,
      timelineEvents: plan.timelineEvents.length,
      similarReferences: plan.similarReferences.length,
      yearSequences: plan.yearSequences.length,
    },
    appliedCounts: txResult.counts,
    destinationCounts: validation.destinationCounts,
    sequences: validation.sequences,
    validation,
  };
}
