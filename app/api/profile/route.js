import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { pgRepo, safeUser } from '@/lib/pg-repo';
import { readJsonObject, validateProfileUpdatePayload } from '@/lib/validation';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { logSanitizedDbError } from '@/lib/pg-errors';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const user = await getSession();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.json({ user: safeUser(user) });
  } catch (err) {
    logSanitizedDbError('profile-get', err);
    return NextResponse.json({ error: 'Unable to load profile.' }, { status: 500 });
  }
}

export async function PATCH(req) {
  try {
    const user = await getSession();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const limited = enforceRateLimit(req, RATE_LIMITS.generalWrite, { scopeKey: `user:${user.id}` });
    if (limited) return limited;

    const parsed = await readJsonObject(req);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    }

    const validated = validateProfileUpdatePayload(parsed.data);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    const updated = await pgRepo.updateUserProfile(user.id, validated.data);
    return NextResponse.json({ user: updated });
  } catch (err) {
    logSanitizedDbError('profile-update', err);
    return NextResponse.json({ error: 'Unable to update profile.' }, { status: 500 });
  }
}
