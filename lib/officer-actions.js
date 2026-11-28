import { getDepartment } from './departments.js';
import { toSimilar } from './rti.js';

const ev = (status, note) => ({ at: new Date().toISOString(), status, note });

/**
 * Apply a validated officer PATCH action onto an under-review RTI record.
 */
export function applyOfficerDecision(r, user, body, { hits = [], draftText = '' } = {}) {
  switch (body.action) {
    case 'save_draft':
      r.draft = body.draft;
      return 'Draft saved';

    case 'regenerate':
      if (!r.ai || typeof r.ai !== 'object') r.ai = {};
      r.ai.similar = toSimilar(hits);
      r.draft = draftText;
      return 'AI draft regenerated';

    case 'approve':
      r.draft = body.finalResponse;
      r.finalResponse = body.finalResponse;
      r.status = 'responded';
      r.responseDate = new Date().toISOString();
      r.assignedOfficerId = user.id;
      r.timeline.push(ev('responded', `Response approved and sent by ${user.name}`));
      return 'Response approved and sent to applicant';

    case 'reject':
      r.status = 'rejected';
      r.rejectionReason = body.reason;
      r.finalResponse = body.reason;
      r.responseDate = new Date().toISOString();
      r.assignedOfficerId = user.id;
      r.timeline.push(ev('rejected', `Rejected by ${user.name}: ${body.reason}`));
      return 'Application rejected';

    case 'transfer': {
      const from = getDepartment(r.departmentId).name;
      r.departmentId = body.departmentId;
      r.timeline.push(ev('under_review', `Transferred from ${from} to ${getDepartment(body.departmentId).name} under Section 6(3)`));
      return 'Transferred under Section 6(3)';
    }

    default:
      throw new Error('Unknown action');
  }
}
