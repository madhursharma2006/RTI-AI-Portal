import { cookies } from 'next/headers';
import { getDB } from './db';
import { signSessionToken, verifySessionToken } from './jwt';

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
  cookies().set(COOKIE, token, cookieOptions({ maxAge: SESSION_MAX_AGE }));
}

export async function getSession() {
  const token = cookies().get(COOKIE)?.value;
  const payload = await verifySessionToken(token);
  if (!payload) return null;
  return getDB().users.find((u) => u.id === payload.uid) || null;
}

export function clearSession() {
  cookies().set(COOKIE, '', cookieOptions({ maxAge: 0, expires: new Date(0) }));
}
