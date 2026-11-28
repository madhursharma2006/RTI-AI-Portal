import { NextResponse } from 'next/server';
import { getDB } from '@/lib/db';
import { getSession } from '@/lib/auth';
import { citizenView } from '@/lib/rti';
import { createRtiApplication } from '@/lib/rti-service';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { readJsonObject, validateCreateRtiPayload } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const user = await getSession();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const db = getDB();
    let list;
    if (user.role === 'officer') list = db.records.filter((r) => r.departmentId === user.departmentId);
    else list = db.records.filter((r) => r.userId === user.id).map(citizenView);
    list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return NextResponse.json({ records: list });
  } catch {
    return NextResponse.json({ error: 'Unable to load RTI applications.' }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const user = await getSession();
    if (!user || user.role !== 'citizen') return NextResponse.json({ error: 'Only citizens can file RTI applications.' }, { status: 403 });

    const limited = enforceRateLimit(req, RATE_LIMITS.rtiCreate, { scopeKey: `user:${user.id}` });
    if (limited) return limited;

    const parsed = await readJsonObject(req);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });

    const validated = validateCreateRtiPayload(parsed.data);
    if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

    const { subject, description, bpl, urgent } = validated.data;
    const { rti, similarCount, analysis } = await createRtiApplication({
      user,
      subject,
      description,
      bpl,
      urgent,
    });

    return NextResponse.json({
      record: citizenView(rti),
      similarCount,
      confidence: analysis.confidence,
      engine: analysis.engine,
    });
  } catch {
    return NextResponse.json({ error: 'Unable to submit RTI application right now.' }, { status: 500 });
  }
}
