import { NextResponse } from 'next/server';
import { pgRepo } from '@/lib/pg-repo';
import { findSimilarRecords } from '@/lib/rti';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { validateSearchQuery } from '@/lib/validation';
import { logSanitizedDbError } from '@/lib/pg-errors';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const limited = enforceRateLimit(req, RATE_LIMITS.search);
  if (limited) return limited;

  const validated = validateSearchQuery(new URL(req.url).searchParams.get('q') ?? '');
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

  try {
    const { q } = validated.data;
    const shape = (r, score) => ({
      id: r.id,
      subject: r.subject,
      departmentId: r.departmentId,
      response: (r.finalResponse || '').slice(0, 320),
      date: r.responseDate instanceof Date ? r.responseDate.toISOString() : r.responseDate,
      score,
    });

    if (!q) {
      const latest = await pgRepo.listLatestArchiveRecords(12);
      return NextResponse.json({ results: latest.map((r) => shape(r, null)) });
    }
    const corpus = await pgRepo.findRespondedPrecedents();
    const hits = findSimilarRecords(corpus, q, null, 10);
    return NextResponse.json({ results: hits.map((h) => shape(h.record, Math.round(h.score * 100))) });
  } catch (err) {
    logSanitizedDbError('search', err);
    return NextResponse.json({ error: 'Unable to search archive right now.' }, { status: 500 });
  }
}
