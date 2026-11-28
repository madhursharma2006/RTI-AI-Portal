const DAY_MS = 86400000;

/**
 * Normalize RTI urgency from the user's checkbox and AI priority, then compute
 * statutory ISO timestamps (48 hours for urgent life/liberty, 30 days normal).
 */
export function resolveRtiDeadline({ urgent, priority, now = new Date() }) {
  const isUrgent = urgent === true || priority === 'urgent';
  const createdAt = now.toISOString();
  const dueDate = new Date(now.getTime() + (isUrgent ? 2 : 30) * DAY_MS).toISOString();
  return { isUrgent, createdAt, dueDate };
}
