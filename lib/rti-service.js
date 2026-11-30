import { pgRepo } from './pg-repo.js';
import { analyzeRTI, generateDraft } from './ai.js';
import { findSimilarRecords, toSimilar } from './rti.js';
import { resolveRtiDeadline } from './rti-deadline.js';
import { getDepartment, resolveDepartment } from './departments.js';
import { validateOfficerPatchPayload } from './validation.js';

export const DRAFT_ID_PLACEHOLDER = 'RTI-PENDING-ID';

export class RtiRouteError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const canOfficerOrOwnerAccess = (r, u) =>
  u.role === 'officer' ? u.departmentId === r.departmentId : r.userId === u.id;

/**
 * Create a new RTI application in PostgreSQL while keeping all slow AI calls
 * (triage + draft generation) strictly outside any database transaction.
 */
export async function createRtiApplication({
  repo = pgRepo,
  user,
  subject,
  description,
  bpl,
  urgent,
  departmentId: requestedDepartmentId = null,
  analyzeFn = analyzeRTI,
  draftFn = generateDraft,
  findSimilarFn = findSimilarRecords,
}) {
  let explicitDept = null;
  if (requestedDepartmentId !== undefined && requestedDepartmentId !== null && requestedDepartmentId !== '') {
    explicitDept = resolveDepartment(requestedDepartmentId);
    if (!explicitDept) {
      throw new RtiRouteError(400, 'Invalid target department.');
    }
  }

  // 1. Read responded precedents outside transaction and run AI triage
  const [precedents, analysis] = await Promise.all([
    repo.findRespondedPrecedents(),
    analyzeFn({ subject, description }),
  ]);

  // Normalize AI department suggestion against canonical departments
  const aiDept = resolveDepartment(analysis.departmentId) || getDepartment('finance');
  const normalizedAnalysis = { ...analysis, departmentId: aiDept.id };

  // 2. Semantic precedent search and routing decision
  const hits = findSimilarFn(precedents, `${subject} ${description}`);
  let departmentId = explicitDept ? explicitDept.id : normalizedAnalysis.departmentId;
  const resolvedDept = (await repo.getDepartmentById?.(departmentId)) || getDepartment(departmentId);
  let routingNote = explicitDept
    ? `Routed to ${resolvedDept.name} as selected`
    : `Routed to ${resolvedDept.name} by AI triage (${normalizedAnalysis.engine}, ${normalizedAnalysis.confidence}% confidence)`;
  if (!explicitDept && hits[0] && hits[0].score > 0.4 && normalizedAnalysis.confidence < 75 && hits[0].record.departmentId !== departmentId) {
    const hitCanonical = resolveDepartment(hits[0].record.departmentId);
    if (hitCanonical) {
      departmentId = hitCanonical.id;
      const hitDept = (await repo.getDepartmentById?.(departmentId)) || getDepartment(departmentId);
      routingNote = `Routed to ${hitDept.name} based on similar past RTI ${hits[0].id}`;
    }
  }

  const finalDept = (await repo.getDepartmentById?.(departmentId)) || getDepartment(departmentId);
  const now = new Date();
  const { isUrgent, createdAt, dueDate } = resolveRtiDeadline({
    urgent,
    priority: normalizedAnalysis.priority,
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
    ai: { ...normalizedAnalysis, departmentId: normalizedAnalysis.departmentId, similar: toSimilar(hits) },
    draft: '',
    finalResponse: null,
    timeline: [
      { at: now.toISOString(), status: 'submitted', note: 'Application received' },
      { at: now.toISOString(), status: 'under_review', note: routingNote },
    ],
  };

  // 3. Slow AI draft generation runs outside any DB transaction/lock
  const rawDraft = await draftFn({
    rti: draftSeed,
    department: finalDept,
    similar: hits,
  });

  // 4. Transactional critical section solely for RtiSequence allocation + atomic PostgreSQL insert
  const rti = await repo.createRtiApplicationRecord({
    draftSeed,
    rawDraft,
    draftPlaceholder: DRAFT_ID_PLACEHOLDER,
    hits,
    now,
  });

  return {
    rti,
    similarCount: hits.length,
    analysis: normalizedAnalysis,
  };
}

/**
 * Apply an officer PATCH decision in PostgreSQL while keeping slow AI draft
 * regeneration outside the database transaction and re-checking state inside.
 */
export async function updateOfficerRti({
  repo = pgRepo,
  recordId,
  user,
  rawPayload,
  findSimilarFn = findSimilarRecords,
  draftFn = generateDraft,
}) {
  let preparedRegenerate = null;

  if (rawPayload.action === 'regenerate') {
    const snapRecord = await repo.findRtiApplicationById(recordId);
    if (!snapRecord || !canOfficerOrOwnerAccess(snapRecord, user)) {
      throw new RtiRouteError(404, 'Not found');
    }
    if (snapRecord.status !== 'under_review') {
      throw new RtiRouteError(400, 'This application is already closed.');
    }

    const validated = validateOfficerPatchPayload(rawPayload, snapRecord.departmentId);
    if (!validated.ok) throw new RtiRouteError(400, validated.error);

    const precedents = await repo.findRespondedPrecedents(snapRecord.id);
    const hits = findSimilarFn(precedents, `${snapRecord.subject} ${snapRecord.description}`, snapRecord.id);
    const dept = (await repo.getDepartmentById?.(snapRecord.departmentId)) || getDepartment(snapRecord.departmentId);
    const draftText = await draftFn({
      rti: snapRecord,
      department: dept,
      similar: hits,
    });
    preparedRegenerate = {
      expectedDepartmentId: snapRecord.departmentId,
      hits,
      draftText,
    };
  }

  return repo.applyOfficerDecisionTx({
    recordId,
    user,
    rawPayload,
    preparedRegenerate,
    validatePayloadFn: validateOfficerPatchPayload,
    checkAccessFn: canOfficerOrOwnerAccess,
    onError: (status, message) => new RtiRouteError(status, message),
  });
}
