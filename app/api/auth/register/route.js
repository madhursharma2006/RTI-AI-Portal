import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { pgRepo, safeUser } from '@/lib/pg-repo';
import { createSession } from '@/lib/auth';
import { isReservedDemoEmail } from '@/lib/demo';
import { ARCHIVE_USER_EMAIL } from '@/lib/json-migration';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { readJsonObject, validateRegisterPayload } from '@/lib/validation';
import { isUniqueViolation, logSanitizedDbError } from '@/lib/pg-errors';

export async function POST(req) {
  const limited = enforceRateLimit(req, RATE_LIMITS.register);
  if (limited) return limited;

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });

  const validated = validateRegisterPayload(parsed.data);
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

  const { name, email, password } = validated.data;
  if (isReservedDemoEmail(email) || email.toLowerCase() === ARCHIVE_USER_EMAIL) {
    return NextResponse.json({ error: 'This email address is reserved and cannot be registered.' }, { status: 409 });
  }

  try {
    const existing = await pgRepo.findUserByEmail(email);
    if (existing) {
      return NextResponse.json({ error: 'Email already registered.' }, { status: 409 });
    }

    const passwordHash = bcrypt.hashSync(password, 10);
    const user = await pgRepo.createCitizenUser({ name, email, passwordHash });

    await createSession(user);
    return NextResponse.json({ user: safeUser(user) });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return NextResponse.json({ error: 'Email already registered.' }, { status: 409 });
    }
    logSanitizedDbError('auth-register', err);
    return NextResponse.json({ error: 'Unable to complete registration right now.' }, { status: 500 });
  }
}
