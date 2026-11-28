import bcrypt from 'bcryptjs';
import { verifySessionToken } from './jwt.js';
import { isDemoModeEnabled, isDemoUser } from './demo.js';

/**
 * Authenticate a user record by email/password while blocking demo accounts
 * when production demo mode is disabled.
 */
export function authenticateUser(users, email, password) {
  if (!Array.isArray(users)) return null;
  const user = users.find((u) => u.email === email);
  if (!user || user.isSystemArchive === true || user.id === 'u_archive') return null;
  if (typeof user.passwordHash !== 'string' || !user.passwordHash) return null;
  if (!isDemoModeEnabled() && isDemoUser(user)) return null;
  if (!bcrypt.compareSync(password, user.passwordHash)) return null;
  return user;
}

/**
 * Resolve an authenticated user from a session JWT, rejecting legacy or marked
 * demo sessions when production demo mode is disabled, as well as system archive accounts.
 */
export async function resolveSessionUser(token, users) {
  const payload = await verifySessionToken(token);
  if (!payload || !Array.isArray(users)) return null;
  const user = users.find((u) => u.id === payload.uid) || null;
  if (!user || user.isSystemArchive === true || user.id === 'u_archive') return null;
  if (!isDemoModeEnabled() && isDemoUser(user)) return null;
  return user;
}
