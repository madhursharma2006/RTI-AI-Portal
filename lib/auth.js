import { cookies } from 'next/headers';
import { getDB } from './db';
import { signSessionToken, verifySessionToken } from './jwt';

export const COOKIE = 'rti_session';

export async function createSession(user) {
  const token = await signSessionToken({ uid: user.id, role: user.role });
  cookies().set(COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 7 });
}

export async function getSession() {
  const token = cookies().get(COOKIE)?.value;
  const payload = await verifySessionToken(token);
  if (!payload) return null;
  return getDB().users.find((u) => u.id === payload.uid) || null;
}

export function clearSession() {
  cookies().delete(COOKIE);
}
