import { NextResponse } from 'next/server';
import { pgRepo } from '@/lib/pg-repo';
import { analyzeDepartmentRecommendations } from '@/lib/ai';
import { findSimilarRecords, toSimilar } from '@/lib/rti';
import { getDepartment } from '@/lib/departments';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { readJsonObject, validateAnalyzePayload } from '@/lib/validation';
import { logSanitizedDbError } from '@/lib/pg-errors';

export const dynamic = 'force-dynamic';

// Public, lightweight preview: rule-based triage + PostgreSQL precedent search (no AI key used, no data saved)
export async function POST(req) {
  const limited = enforceRateLimit(req, RATE_LIMITS.analyze);
  if (limited) return limited;

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });

  const validated = validateAnalyzePayload(parsed.data);
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });
  if (!validated.data.ready) return NextResponse.json({ ready: false });

  try {
    const { text } = validated.data;
    const a = analyzeDepartmentRecommendations({ subject: text.slice(0, 120), description: text });
    const [precedents, dept] = await Promise.all([
      pgRepo.findRespondedPrecedents(),
      pgRepo.getDepartmentById(a.departmentId),
    ]);
    const hits = findSimilarRecords(precedents, text, null, 3);
    const d = dept || getDepartment(a.departmentId);

    return NextResponse.json({
      ready: true,
      department: { id: d.id, name: d.name, emoji: d.emoji },
      confidence: a.confidence,
      explanation: a.explanation,
      alternatives: a.alternatives,
      keywords: a.keywords,
      exemptionFlag: a.exemptionFlag,
      priority: a.priority,
      similar: toSimilar(hits),
    });
  } catch (err) {
    logSanitizedDbError('analyze', err);
    return NextResponse.json({ error: 'Unable to analyze request right now.' }, { status: 500 });
  }
}
