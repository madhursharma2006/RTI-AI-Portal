import { NextResponse } from 'next/server';
import { pgRepo, safeUser } from '@/lib/pg-repo';
import { createSession } from '@/lib/auth';
import { authenticateUser } from '@/lib/session';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { readJsonObject, validateLoginPayload } from '@/lib/validation';
import { logSanitizedDbError } from '@/lib/pg-errors';

export async function POST(req) {
  const limited = enforceRateLimit(req, RATE_LIMITS.login);
  if (limited) return limited;

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });

  const validated = validateLoginPayload(parsed.data);
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

  try {
    const { email, password } = validated.data;
    const accountLimited = enforceRateLimit(req, RATE_LIMITS.loginAccount, { scopeKey: `account:${email}` });
    if (accountLimited) return accountLimited;

    const existingUser = await pgRepo.findUserByEmail(email);
    const user = authenticateUser(existingUser, email, password);
    if (!user) {
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
    }
    await createSession(user);
    return NextResponse.json({ user: safeUser(user) });
  } catch (err) {
    logSanitizedDbError('auth-login', err);
    return NextResponse.json({ error: 'Unable to process login right now.' }, { status: 500 });
  }
}
