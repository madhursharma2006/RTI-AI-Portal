const VALID_STATUSES = new Set(['submitted', 'under_review', 'responded', 'rejected']);
const TRANSFER_RE = /\btransferred\b.*section\s*6\(3\)|^transferred\b/i;

function publicMilestoneNote(status, rawNote) {
  switch (status) {
    case 'submitted':
      return 'Application received';
    case 'under_review':
      return typeof rawNote === 'string' && TRANSFER_RE.test(rawNote)
        ? 'Transferred under Section 6(3)'
        : 'Assigned to department for review';
    case 'responded':
      return 'Response issued';
    case 'rejected':
      return 'Application rejected';
    default:
      return 'Status updated';
  }
}

/**
 * Convert an internal RTI timeline into safe, chronological public milestones
 * without exposing rejection reasons, officer names, AI internals, or precedent IDs.
 */
export function sanitizePublicTimeline(timeline) {
  if (!Array.isArray(timeline)) return [];

  return timeline
    .filter(
      (item) =>
        item !== null &&
        typeof item === 'object' &&
        !Array.isArray(item) &&
        typeof item.at === 'string' &&
        !Number.isNaN(Date.parse(item.at))
    )
    .map((item, idx) => {
      const status = VALID_STATUSES.has(item.status) ? item.status : 'under_review';
      return {
        idx,
        ts: Date.parse(item.at),
        entry: {
          at: item.at,
          status,
          note: publicMilestoneNote(status, item.note),
        },
      };
    })
    .sort((a, b) => a.ts - b.ts || a.idx - b.idx)
    .map((x) => x.entry);
}
