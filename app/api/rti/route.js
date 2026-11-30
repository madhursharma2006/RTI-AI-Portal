import { NextResponse } from 'next/server';
import { pgRepo } from '@/lib/pg-repo';
import { getSession } from '@/lib/auth';
import { citizenView } from '@/lib/rti';
import { createRtiApplication, RtiRouteError } from '@/lib/rti-service';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { readJsonObject, validateCreateRtiPayload } from '@/lib/validation';
import { logSanitizedDbError } from '@/lib/pg-errors';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const user = await getSession();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const records = await pgRepo.listRtiApplicationsForUser(user);
    return NextResponse.json({ records });
  } catch (err) {
    logSanitizedDbError('rti-list', err);
    return NextResponse.json({ error: 'Unable to load RTI applications.' }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const user = await getSession();
    if (!user || user.role !== 'citizen') {
      return NextResponse.json({ error: 'Only citizens can file RTI applications.' }, { status: 403 });
    }

    const limited = enforceRateLimit(req, RATE_LIMITS.rtiCreate, { scopeKey: `user:${user.id}` });
    if (limited) return limited;

    const parsed = await readJsonObject(req);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });

    const validated = validateCreateRtiPayload(parsed.data);
    if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

    const { subject, description, bpl, urgent, departmentId } = validated.data;
    const { rti, similarCount, analysis } = await createRtiApplication({
      user,
      subject,
      description,
      bpl,
      urgent,
      departmentId,
    });

    return NextResponse.json({
      record: citizenView(rti),
      similarCount,
      confidence: analysis.confidence,
      engine: analysis.engine,
    });
  } catch (err) {
    if (err instanceof RtiRouteError || (Number.isInteger(err?.status) && err.status >= 400 && err.status < 500)) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    logSanitizedDbError('rti-create', err);
    return NextResponse.json({ error: 'Unable to submit RTI application right now.' }, { status: 500 });
  }
}
