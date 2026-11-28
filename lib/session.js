import bcrypt from 'bcryptjs';
import { verifySessionToken } from './jwt.js';
import { isDemoModeEnabled, isDemoUser } from './demo.js';

function selectMatchingUser(userOrUsers, predicate) {
  if (Array.isArray(userOrUsers)) return userOrUsers.find(predicate) || null;
  if (userOrUsers && typeof userOrUsers === 'object') return predicate(userOrUsers) ? userOrUsers : null;
  return null;
}

/**
 * Authenticate a user record by email/password while blocking demo accounts
 * when production demo mode is disabled and always rejecting archive sentinel accounts.
 */
export function authenticateUser(userOrUsers, email, password) {
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const user = selectMatchingUser(
    userOrUsers,
    (u) => typeof u?.email === 'string' && u.email.toLowerCase() === normalizedEmail
  );
  if (!user || user.isSystemArchive === true || user.id === 'u_archive') return null;
  if (user.role === 'officer' && !user.departmentId) return null;
  if (typeof user.passwordHash !== 'string' || !user.passwordHash) return null;
  if (!isDemoModeEnabled() && isDemoUser(user)) return null;
  if (!bcrypt.compareSync(password, user.passwordHash)) return null;
  return user;
}

/**
 * Resolve an authenticated user from a session JWT, rejecting legacy or marked
 * demo sessions when production demo mode is disabled, as well as system archive
 * accounts, role-mismatched tokens, or officers missing a department assignment.
 */
export async function resolveSessionUser(token, userOrUsers) {
  const payload = await verifySessionToken(token);
  if (!payload) return null;
  const user = selectMatchingUser(userOrUsers, (u) => u?.id === payload.uid);
  if (!user || user.isSystemArchive === true || user.id === 'u_archive') return null;
  if (payload.role && payload.role !== user.role) return null;
  if (user.role === 'officer' && !user.departmentId) return null;
  if (!isDemoModeEnabled() && isDemoUser(user)) return null;
  return user;
}
