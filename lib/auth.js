import { cookies } from 'next/headers';
import { pgRepo } from './pg-repo.js';
import { signSessionToken, verifySessionToken } from './jwt.js';
import { resolveSessionUser } from './session.js';

export const COOKIE = 'rti_session';
const SESSION_MAX_AGE = 60 * 60 * 24 * 7;

const cookieOptions = (overrides = {}) => ({
  httpOnly: true,
  sameSite: 'lax',
  path: '/',
  secure: process.env.NODE_ENV === 'production',
  ...overrides,
});

export async function createSession(user) {
  const token = await signSessionToken({ uid: user.id, role: user.role });
  const cookieStore = await cookies();
  cookieStore.set(COOKIE, token, cookieOptions({ maxAge: SESSION_MAX_AGE }));
}

export async function getSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE)?.value;
  if (!token) return null;
  const payload = await verifySessionToken(token);
  if (!payload?.uid) return null;
  const user = await pgRepo.findUserById(payload.uid);
  return resolveSessionUser(token, user);
}

export async function clearSession() {
  const cookieStore = await cookies();
  cookieStore.set(COOKIE, '', cookieOptions({ maxAge: 0, expires: new Date(0) }));
}
