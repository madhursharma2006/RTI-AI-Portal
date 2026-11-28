export const APPEAL_GROUNDS = [
  { id: 'no_response_overdue', label: 'No response received within statutory 30-day timeline (Deemed Refusal)' },
  { id: 'refusal_rejection', label: 'Application rejected / access to records refused by PIO' },
  { id: 'incomplete_misleading', label: 'Incomplete, misleading or false information provided' },
  { id: 'unreasonable_fee', label: 'Unreasonable or excessive fee demanded' },
  { id: 'other', label: 'Other grievance against the order or decision of the PIO' },
];

export const VALID_GROUND_IDS = new Set(APPEAL_GROUNDS.map((g) => g.id));

/**
 * Determine eligibility to file a First Appeal under Section 19(1) of the RTI Act 2005.
 *
 * Rules:
 * 1. Must be the original citizen who submitted the application.
 * 2. Only one First Appeal can be filed per RTI application.
 * 3. Eligible if:
 *    - Status is 'rejected', OR
 *    - Status is 'responded', OR
 *    - Status is 'under_review' AND the application is overdue (statutory deadline passed).
 */
export function checkAppealEligibility(application, user) {
  if (!application) {
    return { eligible: false, reason: 'RTI application not found.' };
  }

  if (!user || user.role !== 'citizen' || application.userId !== user.id) {
    return { eligible: false, reason: 'Only the citizen who filed this RTI application can file a First Appeal.' };
  }

  if (application.firstAppeal) {
    return {
      eligible: false,
      reason: 'A First Appeal has already been filed for this RTI application.',
      existingAppeal: application.firstAppeal,
    };
  }

  const isResponded = application.status === 'responded';
  const isRejected = application.status === 'rejected';
  const isOverdue =
    application.status === 'under_review' &&
    new Date(application.dueDate).getTime() < Date.now();

  if (!isResponded && !isRejected && !isOverdue) {
    return {
      eligible: false,
      reason: 'First Appeal can only be filed after an official decision (responded/rejected) or if the 30-day statutory deadline has expired without a response.',
    };
  }

  return { eligible: true };
}

export function formatAppealStatus(status) {
  switch (status) {
    case 'submitted':
      return { label: 'Appeal Submitted', color: 'bg-indigo-100 text-indigo-700' };
    case 'under_review':
      return { label: 'Under FAA Review', color: 'bg-amber-100 text-amber-700' };
    case 'hearing_scheduled':
      return { label: 'Hearing Scheduled', color: 'bg-purple-100 text-purple-700' };
    case 'disposed':
      return { label: 'Appeal Disposed / Allowed', color: 'bg-emerald-100 text-emerald-700' };
    case 'rejected':
      return { label: 'Appeal Dismissed', color: 'bg-rose-100 text-rose-700' };
    default:
      return { label: status, color: 'bg-slate-100 text-slate-700' };
  }
}
