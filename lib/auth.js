import { cookies } from 'next/headers';
import { getDB } from './db.js';
import { signSessionToken } from './jwt.js';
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
  cookies().set(COOKIE, token, cookieOptions({ maxAge: SESSION_MAX_AGE }));
}

export async function getSession() {
  const token = cookies().get(COOKIE)?.value;
  return resolveSessionUser(token, getDB().users);
}

export function clearSession() {
  cookies().set(COOKIE, '', cookieOptions({ maxAge: 0, expires: new Date(0) }));
}
