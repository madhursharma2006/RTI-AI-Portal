import { NextResponse } from 'next/server';
import { pgRepo } from '@/lib/pg-repo';
import { getDepartment } from '@/lib/departments';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { sanitizePublicTimeline } from '@/lib/track';
import { logSanitizedDbError } from '@/lib/pg-errors';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const limited = enforceRateLimit(req, RATE_LIMITS.track);
  if (limited) return limited;

  try {
    const id = (new URL(req.url).searchParams.get('id') || '').trim().toUpperCase();
    const r = await pgRepo.getTrackRecordById(id);
    if (!r) return NextResponse.json({ error: 'No application found with this ID.' }, { status: 404 });
    const dept = r.department || getDepartment(r.departmentId);
    return NextResponse.json({
      id: r.id,
      status: r.status,
      department: `${dept.emoji} ${dept.name}`,
      createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
      dueDate: r.dueDate instanceof Date ? r.dueDate.toISOString() : r.dueDate,
      responseDate: r.responseDate instanceof Date ? r.responseDate.toISOString() : r.responseDate || null,
      urgent: r.urgent,
      timeline: sanitizePublicTimeline(
        r.timeline.map((ev) => ({
          at: ev.at instanceof Date ? ev.at.toISOString() : ev.at,
          status: ev.status,
          note: ev.note,
        }))
      ),
    });
  } catch (err) {
    logSanitizedDbError('track', err);
    return NextResponse.json({ error: 'Unable to look up application right now.' }, { status: 500 });
  }
}
