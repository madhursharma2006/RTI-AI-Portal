import crypto from 'node:crypto';
import { getPrisma } from './prisma.js';
import { citizenView } from './rti.js';
import { DEPARTMENTS, resolveDepartment } from './departments.js';

const RTI_FULL_INCLUDE = {
  aiAnalysis: true,
  timeline: { orderBy: [{ at: 'asc' }, { seq: 'asc' }] },
  similarReferences: { orderBy: { rank: 'asc' } },
  documents: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      fileName: true,
      fileSize: true,
      mimeType: true,
      createdAt: true,
    },
  },
  firstAppeal: { include: { timeline: { orderBy: [{ at: 'asc' }, { seq: 'asc' }] } } },
};

const toIso = (val) => (val instanceof Date ? val.toISOString() : val ?? null);

/**
 * Strip credential fields and system-internal flags before returning a user object in API responses.
 */
export const safeUser = (u) => {
  if (!u) return null;
  const { passwordHash, isSystemArchive, createdAt, updatedAt, ...rest } = u;
  return rest;
};

/**
 * Normalize a Prisma RtiApplication (with aiAnalysis, timeline, similarReferences)
 * into the exact legacy JSON shape expected by frontend components and tests.
 */
export function toApiRecord(row) {
  if (!row) return null;
  const ai = row.aiAnalysis
    ? {
        departmentId: row.aiAnalysis.suggestedDepartmentId,
        category: row.aiAnalysis.category,
        priority: row.aiAnalysis.priority,
        summary: row.aiAnalysis.summary,
        keywords: Array.isArray(row.aiAnalysis.keywords) ? [...row.aiAnalysis.keywords] : [],
        confidence: row.aiAnalysis.confidence,
        exemptionFlag: row.aiAnalysis.exemptionFlag ?? null,
        isValidRequest: row.aiAnalysis.isValidRequest,
        engine: row.aiAnalysis.engine,
        similar: Array.isArray(row.similarReferences)
          ? row.similarReferences.map((s) => ({
              id: s.matchedApplicationId,
              subject: s.matchedSubject,
              departmentId: s.matchedDepartmentId,
              score: s.score,
            }))
          : [],
      }
    : null;

  const out = {
    id: row.id,
    userId: row.userId,
    applicantName: row.applicantName,
    subject: row.subject,
    description: row.description,
    bpl: row.bpl,
    urgent: row.urgent,
    fee: row.fee,
    createdAt: toIso(row.createdAt),
    dueDate: toIso(row.dueDate),
    status: row.status,
    departmentId: row.departmentId,
    ai,
    draft: row.draft ?? '',
    finalResponse: row.finalResponse ?? null,
    timeline: Array.isArray(row.timeline)
      ? row.timeline.map((ev) => ({
          at: toIso(ev.at),
          status: ev.status,
          note: ev.note,
        }))
      : [],
    documents: Array.isArray(row.documents)
      ? row.documents.map((d) => ({
          id: d.id,
          fileName: d.fileName,
          fileSize: d.fileSize,
          mimeType: d.mimeType,
          createdAt: toIso(d.createdAt),
        }))
      : [],
  };

  if (row.applicantEmail != null) out.applicantEmail = row.applicantEmail;
  if (row.responseDate != null) out.responseDate = toIso(row.responseDate);
  if (row.assignedOfficerId != null) out.assignedOfficerId = row.assignedOfficerId;
  if (row.rejectionReason != null) out.rejectionReason = row.rejectionReason;

  if (row.firstAppeal) {
    out.firstAppeal = {
      id: row.firstAppeal.id,
      grounds: row.firstAppeal.grounds,
      description: row.firstAppeal.description,
      reliefSought: row.firstAppeal.reliefSought,
      status: row.firstAppeal.status,
      orderDecision: row.firstAppeal.orderDecision ?? null,
      orderDate: toIso(row.firstAppeal.orderDate),
      createdAt: toIso(row.firstAppeal.createdAt),
      timeline: Array.isArray(row.firstAppeal.timeline)
        ? row.firstAppeal.timeline.map((ev) => ({
            seq: ev.seq,
            status: ev.status,
            note: ev.note,
            at: toIso(ev.at),
          }))
        : [],
    };
  } else {
    out.firstAppeal = null;
  }

  return out;
}

export function toCitizenRecord(row) {
  if (!row) return null;
  return citizenView(toApiRecord(row));
}

export function nextUserId() {
  return `u_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

/**
 * Atomically increment the year-specific RtiSequence counter inside a transaction
 * to guarantee unique monotonic RTI-YYYY-NNNN IDs across concurrent requests/instances.
 */
export async function allocateNextRtiId(tx, year = new Date().getFullYear()) {
  const rows = await tx.$queryRaw`
    INSERT INTO "RtiSequence" ("year", "lastValue")
    VALUES (${year}, 1)
    ON CONFLICT ("year")
    DO UPDATE SET "lastValue" = "RtiSequence"."lastValue" + 1
    RETURNING "lastValue"
  `;
  const seqNum = Number(rows?.[0]?.lastValue);
  if (!Number.isInteger(seqNum) || seqNum <= 0) {
    throw new Error('Failed to allocate RTI sequence number.');
  }
  return `RTI-${year}-${String(seqNum).padStart(4, '0')}`;
}

async function ensureCanonicalDepartments(client) {
  if (typeof client?.department?.createMany === 'function') {
    await client.department.createMany({
      data: DEPARTMENTS,
      skipDuplicates: true,
    });
    return true;
  }
  return false;
}

export function createPgRepo(prismaClient = null) {
  const db = () => prismaClient || getPrisma();

  return {
    async listDepartments() {
      let rows = await db().department.findMany({ orderBy: { id: 'asc' } });
      if (!rows.length && (await ensureCanonicalDepartments(db()))) {
        rows = await db().department.findMany({ orderBy: { id: 'asc' } });
      }
      if (!rows.length) return [];
      const order = new Map(DEPARTMENTS.map((d, idx) => [d.id, idx]));
      return [...rows].sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999));
    },

    async getDepartmentById(id) {
      if (!id) return null;
      const canonical = resolveDepartment(id);
      const lookupId = canonical?.id || id;
      let row = await db().department.findUnique({ where: { id: lookupId } });
      if (!row && canonical && (await ensureCanonicalDepartments(db()))) {
        row = await db().department.findUnique({ where: { id: canonical.id } });
      }
      return row;
    },

    async findUserById(id) {
      if (typeof id !== 'string' || !id) return null;
      return db().user.findUnique({ where: { id } });
    },

    async findUserByEmail(email) {
      if (typeof email !== 'string' || !email.trim()) return null;
      const normalized = email.trim().toLowerCase();
      const userDelegate = db().user;
      if (typeof userDelegate.findMany === 'function') {
        const matches = await userDelegate.findMany({
          where: { email: { equals: normalized, mode: 'insensitive' } },
          orderBy: [{ isSystemArchive: 'asc' }, { createdAt: 'asc' }],
          take: 2,
        });
        if (!matches.length) return null;
        if (matches.length > 1) {
          const exact = matches.filter((u) => u.email === normalized);
          return exact.length === 1 ? exact[0] : null;
        }
        return matches[0];
      }
      return userDelegate.findUnique({ where: { email: normalized } });
    },

    async createCitizenUser({ name, email, passwordHash }) {
      const id = nextUserId();
      return db().user.create({
        data: {
          id,
          name,
          email: email.trim().toLowerCase(),
          role: 'citizen',
          departmentId: null,
          passwordHash,
          isDemo: false,
          isSystemArchive: false,
        },
      });
    },

    async getPortalStats() {
      const client = db();
      const [total, respondedRows, deptCount] = await Promise.all([
        client.rtiApplication.count(),
        client.rtiApplication.findMany({
          where: { status: 'responded', responseDate: { not: null } },
          select: { createdAt: true, responseDate: true },
        }),
        client.department.count(),
      ]);

      const responded = respondedRows.length;
      const avgDays = responded
        ? Math.round(
            respondedRows.reduce(
              (acc, r) => acc + (new Date(r.responseDate) - new Date(r.createdAt)) / 86400000,
              0
            ) / responded
          )
        : 0;

      return { total, responded, avgDays, departments: deptCount };
    },

    async listRtiApplicationsForUser(user) {
      const where =
        user.role === 'officer'
          ? { departmentId: user.departmentId }
          : { userId: user.id };
      const rows = await db().rtiApplication.findMany({
        where,
        include: RTI_FULL_INCLUDE,
        orderBy: { createdAt: 'desc' },
      });
      return rows.map((r) => (user.role === 'officer' ? toApiRecord(r) : toCitizenRecord(r)));
    },

    async findRtiApplicationById(id) {
      if (typeof id !== 'string' || !id.trim()) return null;
      const row = await db().rtiApplication.findUnique({
        where: { id },
        include: RTI_FULL_INCLUDE,
      });
      return toApiRecord(row);
    },

    async getTrackRecordById(id) {
      if (typeof id !== 'string' || !id.trim()) return null;
      return db().rtiApplication.findUnique({
        where: { id },
        select: {
          id: true,
          status: true,
          departmentId: true,
          createdAt: true,
          dueDate: true,
          responseDate: true,
          urgent: true,
          department: { select: { id: true, name: true, emoji: true } },
          timeline: {
            orderBy: [{ at: 'asc' }, { seq: 'asc' }],
            select: { at: true, status: true, note: true },
          },
        },
      });
    },

    async listLatestArchiveRecords(limit = 12) {
      return db().rtiApplication.findMany({
        where: { status: 'responded' },
        orderBy: { responseDate: 'desc' },
        take: limit,
        select: {
          id: true,
          subject: true,
          departmentId: true,
          finalResponse: true,
          responseDate: true,
        },
      });
    },

    async findRespondedPrecedents(excludeId = null) {
      return db().rtiApplication.findMany({
        where: {
          status: 'responded',
          finalResponse: { not: null },
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
        select: {
          id: true,
          status: true,
          subject: true,
          description: true,
          departmentId: true,
          finalResponse: true,
          responseDate: true,
        },
      });
    },

    async createRtiApplicationRecord({ draftSeed, rawDraft, draftPlaceholder, hits, now }) {
      return db().$transaction(
        async (tx) => {
          if (tx.user?.findUnique) {
            const applicant = await tx.user.findUnique({
              where: { id: draftSeed.userId },
              select: { id: true, role: true, isSystemArchive: true },
            });
            if (!applicant || applicant.isSystemArchive === true || applicant.role !== 'citizen') {
              const err = new Error('Applicant account is not eligible to submit RTI applications.');
              err.status = 403;
              throw err;
            }
          }

          const canonicalTarget = resolveDepartment(draftSeed.departmentId);
          const canonicalSuggested = resolveDepartment(draftSeed.ai?.departmentId);
          const targetDepartmentId = canonicalTarget?.id || draftSeed.departmentId;
          const suggestedDepartmentId = canonicalSuggested?.id || draftSeed.ai?.departmentId;

          if (tx.department?.findUnique) {
            let dept = await tx.department.findUnique({
              where: { id: targetDepartmentId },
              select: { id: true },
            });
            // If PostgreSQL Department table is unseeded on a fresh deployment, seed canonical
            // departments atomically without altering existing rows or accepting invalid IDs.
            if (!dept && canonicalTarget && (await ensureCanonicalDepartments(tx))) {
              dept = await tx.department.findUnique({
                where: { id: targetDepartmentId },
                select: { id: true },
              });
            }
            if (!dept) {
              const err = new Error('Invalid target department.');
              err.status = 400;
              throw err;
            }

            if (suggestedDepartmentId && suggestedDepartmentId !== targetDepartmentId) {
              let suggestedDept = await tx.department.findUnique({
                where: { id: suggestedDepartmentId },
                select: { id: true },
              });
              if (!suggestedDept && canonicalSuggested && (await ensureCanonicalDepartments(tx))) {
                suggestedDept = await tx.department.findUnique({
                  where: { id: suggestedDepartmentId },
                  select: { id: true },
                });
              }
              if (!suggestedDept) {
                const err = new Error('Invalid target department.');
                err.status = 400;
                throw err;
              }
            }
          }

          if (!Number.isInteger(draftSeed.fee) || draftSeed.fee < 0) {
            const err = new Error('Invalid RTI fee amount.');
            err.status = 400;
            throw err;
          }

          const year = now.getFullYear();
          const id = await allocateNextRtiId(tx, year);
          const finalizedDraft =
            typeof rawDraft === 'string' ? rawDraft.replaceAll(draftPlaceholder, id) : '';

          const hitIds = Array.isArray(hits) ? hits.map((h) => h.id).filter((hid) => hid !== id) : [];
          const existingMatched = hitIds.length
            ? await tx.rtiApplication.findMany({
                where: { id: { in: hitIds } },
                select: { id: true },
              })
            : [];
          const validMatchedSet = new Set(existingMatched.map((m) => m.id));
          const similarRows = (Array.isArray(hits) ? hits : [])
            .filter((h) => h.id !== id && validMatchedSet.has(h.id))
            .map((h, rank) => ({
              matchedApplicationId: h.id,
              matchedSubject: h.record.subject,
              matchedDepartmentId: h.record.departmentId,
              score: Math.min(100, Math.max(0, Math.round(h.score * 100))),
              rank,
            }));

          const boundedConfidence = Math.min(
            100,
            Math.max(0, Math.round(Number(draftSeed.ai?.confidence ?? 0)))
          );

          const created = await tx.rtiApplication.create({
            data: {
              id,
              userId: draftSeed.userId,
              departmentId: targetDepartmentId,
              applicantName: draftSeed.applicantName,
              applicantEmail: draftSeed.applicantEmail ?? null,
              subject: draftSeed.subject,
              description: draftSeed.description,
              bpl: draftSeed.bpl === true,
              urgent: draftSeed.urgent === true,
              fee: draftSeed.fee,
              status: 'under_review',
              draft: finalizedDraft,
              finalResponse: null,
              rejectionReason: null,
              createdAt: new Date(draftSeed.createdAt),
              dueDate: new Date(draftSeed.dueDate),
              aiAnalysis: {
                create: {
                  suggestedDepartmentId,
                  category: draftSeed.ai.category,
                  priority: draftSeed.ai.priority || 'normal',
                  summary: draftSeed.ai.summary,
                  keywords: Array.isArray(draftSeed.ai.keywords) ? draftSeed.ai.keywords : [],
                  confidence: boundedConfidence,
                  exemptionFlag: draftSeed.ai.exemptionFlag ?? null,
                  isValidRequest: draftSeed.ai.isValidRequest ?? true,
                  engine: draftSeed.ai.engine,
                },
              },
              timeline: {
                create: draftSeed.timeline.map((ev, seq) => ({
                  seq,
                  at: new Date(ev.at),
                  status: ev.status,
                  note: ev.note,
                })),
              },
              ...(similarRows.length
                ? {
                    similarReferences: {
                      create: similarRows,
                    },
                  }
                : {}),
            },
            include: RTI_FULL_INCLUDE,
          });

          if (tx.notification?.create) {
            await tx.notification.create({
              data: {
                userId: draftSeed.userId,
                applicationId: id,
                title: 'Application Submitted',
                message: `Your RTI application ${id} has been submitted successfully.`,
                type: 'submission',
              },
            });
          }

          return toApiRecord(created);
        },
        { timeout: 15000, maxWait: 5000 }
      );
    },

    async applyOfficerDecisionTx({
      recordId,
      user,
      rawPayload,
      preparedRegenerate = null,
      validatePayloadFn,
      checkAccessFn,
      onError,
    }) {
      if (!user || user.role !== 'officer' || !user.departmentId) {
        throw onError(403, 'Officers only.');
      }
      return db().$transaction(
        async (tx) => {
          // Row-level FOR UPDATE lock serializes concurrent mutations on the same RTI across processes
          await tx.$executeRaw`SELECT id FROM "RtiApplication" WHERE id = ${recordId} FOR UPDATE`;

          const row = await tx.rtiApplication.findUnique({
            where: { id: recordId },
            include: RTI_FULL_INCLUDE,
          });
          if (!row) throw onError(404, 'Not found');
          if (preparedRegenerate && row.departmentId !== preparedRegenerate.expectedDepartmentId) {
            throw onError(409, 'Application department changed while regenerating draft. Please retry.');
          }
          if (!checkAccessFn(row, user)) throw onError(404, 'Not found');
          if (row.status !== 'under_review') {
            throw onError(400, 'This application is already closed.');
          }

          const validated = validatePayloadFn(rawPayload, row.departmentId);
          if (!validated.ok) throw onError(400, validated.error);
          const body = validated.data;
          const now = new Date();
          const nextSeq = row.timeline.reduce((max, ev) => Math.max(max, ev.seq), -1) + 1;

          let message;
          if (body.action === 'save_draft') {
            await tx.rtiApplication.update({
              where: { id: recordId },
              data: { draft: body.draft },
            });
            message = 'Draft saved';
          } else if (body.action === 'regenerate') {
            const hits = preparedRegenerate?.hits || [];
            const hitIds = hits.map((h) => h.id).filter((hid) => hid !== recordId);
            const existingMatched = hitIds.length
              ? await tx.rtiApplication.findMany({ where: { id: { in: hitIds } }, select: { id: true } })
              : [];
            const validSet = new Set(existingMatched.map((m) => m.id));
            const simRows = hits
              .filter((h) => h.id !== recordId && validSet.has(h.id))
              .map((h, rank) => ({
                sourceApplicationId: recordId,
                matchedApplicationId: h.id,
                matchedSubject: h.record.subject,
                matchedDepartmentId: h.record.departmentId,
                score: Math.min(100, Math.max(0, Math.round(h.score * 100))),
                rank,
              }));

            await tx.rtiApplication.update({
              where: { id: recordId },
              data: { draft: preparedRegenerate.draftText },
            });
            await tx.similarReference.deleteMany({ where: { sourceApplicationId: recordId } });
            if (simRows.length) {
              await tx.similarReference.createMany({ data: simRows });
            }
            message = 'AI draft regenerated';
          } else if (body.action === 'approve') {
            await tx.rtiApplication.update({
              where: { id: recordId },
              data: {
                draft: body.finalResponse,
                finalResponse: body.finalResponse,
                rejectionReason: null,
                status: 'responded',
                responseDate: now,
                assignedOfficerId: user.id,
                timeline: {
                  create: {
                    seq: nextSeq,
                    at: now,
                    status: 'responded',
                    note: `Response approved and sent by ${user.name}`,
                  },
                },
              },
            });
            if (tx.notification?.create) {
              await tx.notification.create({
                data: {
                  userId: row.userId,
                  applicationId: recordId,
                  title: 'Application Responded',
                  message: `Your RTI application ${recordId} has been reviewed and responded to by ${user.name}.`,
                  type: 'status_change',
                },
              });
            }
            message = 'Response approved and sent to applicant';
          } else if (body.action === 'reject') {
            await tx.rtiApplication.update({
              where: { id: recordId },
              data: {
                status: 'rejected',
                rejectionReason: body.reason,
                finalResponse: body.reason,
                responseDate: now,
                assignedOfficerId: user.id,
                timeline: {
                  create: {
                    seq: nextSeq,
                    at: now,
                    status: 'rejected',
                    note: `Rejected by ${user.name}: ${body.reason}`,
                  },
                },
              },
            });
            if (tx.notification?.create) {
              await tx.notification.create({
                data: {
                  userId: row.userId,
                  applicationId: recordId,
                  title: 'Application Rejected',
                  message: `Your RTI application ${recordId} was rejected. Reason: ${body.reason}`,
                  type: 'status_change',
                },
              });
            }
            message = 'Application rejected';
          } else if (body.action === 'transfer') {
            const canonicalTo = resolveDepartment(body.departmentId);
            const targetId = canonicalTo?.id || body.departmentId;
            let [fromDept, toDept] = await Promise.all([
              tx.department.findUnique({ where: { id: row.departmentId } }),
              tx.department.findUnique({ where: { id: targetId } }),
            ]);
            if (!toDept && canonicalTo && (await ensureCanonicalDepartments(tx))) {
              toDept = await tx.department.findUnique({ where: { id: targetId } });
            }
            if (!toDept) throw onError(400, 'Invalid target department');

            await tx.rtiApplication.update({
              where: { id: recordId },
              data: {
                departmentId: body.departmentId,
                timeline: {
                  create: {
                    seq: nextSeq,
                    at: now,
                    status: 'under_review',
                    note: `Transferred from ${fromDept?.name || row.departmentId} to ${toDept.name} under Section 6(3)`,
                  },
                },
              },
            });
            if (tx.notification?.create) {
              await tx.notification.create({
                data: {
                  userId: row.userId,
                  applicationId: recordId,
                  title: 'Application Transferred',
                  message: `Your RTI application ${recordId} has been transferred to ${toDept.name} under Section 6(3).`,
                  type: 'transfer',
                },
              });
            }
            message = 'Transferred under Section 6(3)';
          } else {
            throw onError(400, 'Unknown action');
          }

          const updated = await tx.rtiApplication.findUnique({
            where: { id: recordId },
            include: RTI_FULL_INCLUDE,
          });
          return { record: toApiRecord(updated), message };
        },
        { timeout: 15000, maxWait: 5000 }
      );
    },

    async updateUserProfile(userId, data) {
      const allowed = {};
      if (typeof data.name === 'string') allowed.name = data.name.trim();
      if (data.phone !== undefined) allowed.phone = data.phone ? data.phone.trim() : null;
      if (data.address !== undefined) allowed.address = data.address ? data.address.trim() : null;
      if (typeof data.languagePreference === 'string') allowed.languagePreference = data.languagePreference.trim();

      const updated = await db().user.update({
        where: { id: userId },
        data: allowed,
      });
      return safeUser(updated);
    },

    async createNotification({ userId, applicationId = null, title, message, type = 'general' }, tx = null) {
      const client = tx || db();
      return client.notification.create({
        data: {
          userId,
          applicationId,
          title,
          message,
          type,
        },
      });
    },

    async listNotificationsForUser(userId, { limit = 50, unreadOnly = false } = {}) {
      return db().notification.findMany({
        where: {
          userId,
          ...(unreadOnly ? { read: false } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: limit,
      });
    },

    async getUnreadNotificationCount(userId) {
      return db().notification.count({
        where: {
          userId,
          read: false,
        },
      });
    },

    async markNotificationAsRead(id, userId) {
      const notif = await db().notification.findFirst({
        where: { id, userId },
      });
      if (!notif) return null;
      return db().notification.update({
        where: { id },
        data: { read: true },
      });
    },

    async markAllNotificationsAsRead(userId) {
      return db().notification.updateMany({
        where: { userId, read: false },
        data: { read: true },
      });
    },

    async createSupportingDocumentRecord({ applicationId, userId, fileName, fileSize, mimeType, storagePath }, tx = null) {
      const client = tx || db();
      return client.supportingDocument.create({
        data: {
          applicationId,
          userId,
          fileName,
          fileSize,
          mimeType,
          storagePath,
        },
      });
    },

    async listSupportingDocuments(applicationId) {
      return db().supportingDocument.findMany({
        where: { applicationId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          applicationId: true,
          userId: true,
          fileName: true,
          fileSize: true,
          mimeType: true,
          createdAt: true,
        },
      });
    },

    async findSupportingDocumentById(id) {
      return db().supportingDocument.findUnique({
        where: { id },
        include: {
          application: {
            select: {
              id: true,
              userId: true,
              departmentId: true,
            },
          },
        },
      });
    },

    async countSupportingDocuments(applicationId) {
      return db().supportingDocument.count({
        where: { applicationId },
      });
    },

    async createSupportingDocumentSafe({
      applicationId,
      userId,
      fileName,
      fileSize,
      mimeType,
      storagePath,
      maxDocuments = 3,
    }) {
      return db().$transaction(async (tx) => {
        await tx.$executeRaw`SELECT id FROM "RtiApplication" WHERE id = ${applicationId} FOR UPDATE`;
        const existingCount = await tx.supportingDocument.count({
          where: { applicationId },
        });
        if (existingCount >= maxDocuments) {
          throw new Error(`Maximum of ${maxDocuments} supporting documents reached for this application.`);
        }
        return tx.supportingDocument.create({
          data: {
            applicationId,
            userId,
            fileName,
            fileSize,
            mimeType,
            storagePath,
          },
        });
      });
    },

    async createFirstAppealRecord({ applicationId, userId, grounds, description, reliefSought }) {
      const appealId = `APP-${applicationId.replace(/^RTI-/, '')}`;
      return db().$transaction(async (tx) => {
        const created = await tx.firstAppeal.create({
          data: {
            id: appealId,
            applicationId,
            userId,
            grounds,
            description,
            reliefSought,
            status: 'submitted',
            timeline: {
              create: {
                seq: 0,
                at: new Date(),
                status: 'submitted',
                note: 'First Appeal filed under Section 19(1) of RTI Act 2005.',
              },
            },
          },
          include: {
            timeline: { orderBy: [{ at: 'asc' }, { seq: 'asc' }] },
            application: {
              select: {
                id: true,
                subject: true,
                departmentId: true,
                status: true,
                createdAt: true,
                dueDate: true,
                responseDate: true,
                department: { select: { id: true, name: true, emoji: true } },
              },
            },
          },
        });

        if (tx.notification?.create) {
          await tx.notification.create({
            data: {
              userId,
              applicationId,
              title: 'First Appeal Filed',
              message: `Your First Appeal (${appealId}) for application ${applicationId} has been submitted under Section 19(1).`,
              type: 'appeal',
            },
          });
        }

        return created;
      });
    },

    async findFirstAppealById(id) {
      if (typeof id !== 'string' || !id.trim()) return null;
      return db().firstAppeal.findUnique({
        where: { id },
        include: {
          timeline: { orderBy: [{ at: 'asc' }, { seq: 'asc' }] },
          application: {
            select: {
              id: true,
              subject: true,
              departmentId: true,
              status: true,
              createdAt: true,
              dueDate: true,
              responseDate: true,
              department: { select: { id: true, name: true, emoji: true } },
            },
          },
          user: {
            select: { id: true, name: true, email: true },
          },
        },
      });
    },

    async findFirstAppealByApplicationId(applicationId) {
      if (typeof applicationId !== 'string' || !applicationId.trim()) return null;
      return db().firstAppeal.findUnique({
        where: { applicationId },
        include: {
          timeline: { orderBy: [{ at: 'asc' }, { seq: 'asc' }] },
        },
      });
    },

    async listFirstAppealsForUser(userId) {
      return db().firstAppeal.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        include: {
          application: {
            select: {
              id: true,
              subject: true,
              departmentId: true,
              status: true,
              responseDate: true,
              department: { select: { id: true, name: true, emoji: true } },
            },
          },
          timeline: { orderBy: [{ at: 'asc' }, { seq: 'asc' }] },
        },
      });
    },
  };
}

export const pgRepo = createPgRepo();
export { RTI_FULL_INCLUDE };
