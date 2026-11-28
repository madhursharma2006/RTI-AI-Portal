import { NextResponse } from 'next/server';
import { pgRepo } from '@/lib/pg-repo';
import { getSession } from '@/lib/auth';
import { citizenView } from '@/lib/rti';
import { canOfficerOrOwnerAccess, RtiRouteError, updateOfficerRti } from '@/lib/rti-service';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { readJsonObject } from '@/lib/validation';
import { logSanitizedDbError } from '@/lib/pg-errors';

export const dynamic = 'force-dynamic';

export async function GET(_req, { params }) {
  try {
    const { id } = await params;
    const user = await getSession();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const r = await pgRepo.findRtiApplicationById(id);
    if (!r || !canOfficerOrOwnerAccess(r, user)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    return NextResponse.json({ record: user.role === 'officer' ? r : citizenView(r), role: user.role });
  } catch (err) {
    logSanitizedDbError('rti-detail', err);
    return NextResponse.json({ error: 'Unable to load application.' }, { status: 500 });
  }
}

export async function PATCH(req, { params }) {
  try {
    const { id } = await params;
    const user = await getSession();
    if (!user || user.role !== 'officer') {
      return NextResponse.json({ error: 'Officers only.' }, { status: 403 });
    }

    const limited = enforceRateLimit(req, RATE_LIMITS.officerPatch, { scopeKey: `user:${user.id}` });
    if (limited) return limited;

    const parsed = await readJsonObject(req);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });

    if (parsed.data.action === 'regenerate') {
      const aiLimited = enforceRateLimit(req, RATE_LIMITS.aiRegenerate, { scopeKey: `user:${user.id}` });
      if (aiLimited) return aiLimited;
    }

    const result = await updateOfficerRti({
      recordId: id,
      user,
      rawPayload: parsed.data,
    });

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof RtiRouteError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    logSanitizedDbError('rti-patch', err);
    return NextResponse.json({ error: 'Unable to update application right now.' }, { status: 500 });
  }
}
