import { NextResponse } from 'next/server';
import { getDB } from '@/lib/db';
import { findSimilar } from '@/lib/rti';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { validateSearchQuery } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const limited = enforceRateLimit(req, RATE_LIMITS.search);
  if (limited) return limited;

  const validated = validateSearchQuery(new URL(req.url).searchParams.get('q') ?? '');
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

  try {
    const { q } = validated.data;
    const db = getDB();
    const shape = (r, score) => ({
      id: r.id, subject: r.subject, departmentId: r.departmentId,
      response: (r.finalResponse || '').slice(0, 320), date: r.responseDate, score,
    });

    if (!q) {
      const latest = db.records.filter((r) => r.status === 'responded')
        .sort((a, b) => new Date(b.responseDate) - new Date(a.responseDate)).slice(0, 12);
      return NextResponse.json({ results: latest.map((r) => shape(r, null)) });
    }
    const hits = findSimilar(db, q, null, 10);
    return NextResponse.json({ results: hits.map((h) => shape(h.record, Math.round(h.score * 100))) });
  } catch {
    return NextResponse.json({ error: 'Unable to search archive right now.' }, { status: 500 });
  }
}
