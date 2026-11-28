import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { mutateDB, nextUserId, safeUser } from '@/lib/db';
import { createSession } from '@/lib/auth';
import { isReservedDemoEmail } from '@/lib/demo';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { readJsonObject, validateRegisterPayload } from '@/lib/validation';

export async function POST(req) {
  const limited = enforceRateLimit(req, RATE_LIMITS.register);
  if (limited) return limited;

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });

  const validated = validateRegisterPayload(parsed.data);
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

  const { name, email, password } = validated.data;
  if (isReservedDemoEmail(email)) {
    return NextResponse.json({ error: 'This email address is reserved and cannot be registered.' }, { status: 409 });
  }

  try {
    const passwordHash = bcrypt.hashSync(password, 10);
    const outcome = await mutateDB((db) => {
      if (db.users.some((u) => u.email === email)) {
        return { conflict: true };
      }
      const user = { id: nextUserId(db), name, email, role: 'citizen', passwordHash };
      db.users.push(user);
      return { conflict: false, user };
    });

    if (outcome.conflict) {
      return NextResponse.json({ error: 'Email already registered.' }, { status: 409 });
    }

    await createSession(outcome.user);
    return NextResponse.json({ user: safeUser(outcome.user) });
  } catch {
    return NextResponse.json({ error: 'Unable to complete registration right now.' }, { status: 500 });
  }
}
