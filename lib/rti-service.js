import { getDB, mutateDB, nextRtiId } from './db.js';
import { analyzeRTI, generateDraft } from './ai.js';
import { findSimilar, toSimilar } from './rti.js';
import { resolveRtiDeadline } from './rti-deadline.js';
import { getDepartment } from './departments.js';
import { applyOfficerDecision } from './officer-actions.js';
import { validateOfficerPatchPayload } from './validation.js';

const DRAFT_ID_PLACEHOLDER = 'RTI-PENDING-ID';

export class RtiRouteError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const canOfficerOrOwnerAccess = (r, u) =>
  u.role === 'officer' ? u.departmentId === r.departmentId : r.userId === u.id;

/**
 * Create a new RTI application while keeping all slow AI calls (triage + draft
 * generation) strictly outside the database mutation lock.
 * Only deterministic record ID allocation, attachment, and atomic persistence run
 * inside mutateDB.
 */
export async function createRtiApplication({
  dbFile,
  user,
  subject,
  description,
  bpl,
  urgent,
  analyzeFn = analyzeRTI,
  draftFn = generateDraft,
  findSimilarFn = findSimilar,
}) {
  // 1. Read snapshot and run AI triage outside the DB mutation lock
  const snapshotDb = getDB(dbFile);
  const analysis = await analyzeFn({ subject, description });

  // 2. Semantic precedent search and routing decision on snapshot
  const hits = findSimilarFn(snapshotDb, `${subject} ${description}`);
  let departmentId = analysis.departmentId;
  let routingNote = `Routed to ${getDepartment(departmentId).name} by AI triage (${analysis.engine}, ${analysis.confidence}% confidence)`;
  if (hits[0] && hits[0].score > 0.4 && analysis.confidence < 75 && hits[0].record.departmentId !== departmentId) {
    departmentId = hits[0].record.departmentId;
    routingNote = `Routed to ${getDepartment(departmentId).name} based on similar past RTI ${hits[0].id}`;
  }

  const now = new Date();
  const { isUrgent, createdAt, dueDate } = resolveRtiDeadline({
    urgent,
    priority: analysis.priority,
    now,
  });

  const draftSeed = {
    id: DRAFT_ID_PLACEHOLDER,
    userId: user.id,
    applicantName: user.name,
    applicantEmail: user.email,
    subject,
    description,
    bpl: bpl === true,
    urgent: isUrgent,
    fee: bpl === true ? 0 : 10,
    createdAt,
    dueDate,
    status: 'under_review',
    departmentId,
    ai: { ...analysis, departmentId: analysis.departmentId, similar: toSimilar(hits) },
    draft: '',
    finalResponse: null,
    timeline: [
      { at: now.toISOString(), status: 'submitted', note: 'Application received' },
      { at: now.toISOString(), status: 'under_review', note: routingNote },
    ],
  };

  // 3. Slow AI draft generation runs outside the DB mutation lock
  const rawDraft = await draftFn({
    rti: draftSeed,
    department: getDepartment(departmentId),
    similar: hits,
  });

  // 4. Short, synchronous critical section solely for unique ID allocation + atomic write
  const created = await mutateDB((db) => {
    const id = nextRtiId(db);
    const finalizedDraft =
      typeof rawDraft === 'string' ? rawDraft.replaceAll(DRAFT_ID_PLACEHOLDER, id) : '';
    const rti = {
      ...draftSeed,
      id,
      draft: finalizedDraft,
    };
    db.records.push(rti);
    return { rti, similarCount: hits.length };
  }, dbFile);

  return {
    rti: created.rti,
    similarCount: created.similarCount,
    analysis,
  };
}

/**
 * Apply an officer PATCH decision while keeping slow AI regeneration calls
 * strictly outside the database mutation lock and re-checking state inside
 * the critical section.
 */
export async function updateOfficerRti({
  dbFile,
  recordId,
  user,
  rawPayload,
  findSimilarFn = findSimilar,
  draftFn = generateDraft,
}) {
  let preparedRegenerate = null;

  if (rawPayload.action === 'regenerate') {
    const snapDb = getDB(dbFile);
    const snapRecord = snapDb.records.find((x) => x.id === recordId);
    if (!snapRecord || !canOfficerOrOwnerAccess(snapRecord, user)) {
      throw new RtiRouteError(404, 'Not found');
    }
    if (snapRecord.status !== 'under_review') {
      throw new RtiRouteError(400, 'This application is already closed.');
    }

    const validated = validateOfficerPatchPayload(rawPayload, snapRecord.departmentId);
    if (!validated.ok) throw new RtiRouteError(400, validated.error);

    const hits = findSimilarFn(snapDb, `${snapRecord.subject} ${snapRecord.description}`, snapRecord.id);
    const draftText = await draftFn({
      rti: snapRecord,
      department: getDepartment(snapRecord.departmentId),
      similar: hits,
    });
    preparedRegenerate = {
      expectedDepartmentId: snapRecord.departmentId,
      hits,
      draftText,
    };
  }

  return mutateDB((db) => {
    const r = db.records.find((x) => x.id === recordId);
    if (!r) {
      throw new RtiRouteError(404, 'Not found');
    }
    if (preparedRegenerate && r.departmentId !== preparedRegenerate.expectedDepartmentId) {
      throw new RtiRouteError(409, 'Application department changed while regenerating draft. Please retry.');
    }
    if (!canOfficerOrOwnerAccess(r, user)) {
      throw new RtiRouteError(404, 'Not found');
    }
    if (r.status !== 'under_review') {
      throw new RtiRouteError(400, 'This application is already closed.');
    }

    const validated = validateOfficerPatchPayload(rawPayload, r.departmentId);
    if (!validated.ok) throw new RtiRouteError(400, validated.error);

    const extras = preparedRegenerate
      ? { hits: preparedRegenerate.hits, draftText: preparedRegenerate.draftText }
      : {};
    const message = applyOfficerDecision(r, user, validated.data, extras);
    return { record: r, message };
  }, dbFile);
}
