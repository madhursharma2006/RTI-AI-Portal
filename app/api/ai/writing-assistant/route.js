import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { improveRtiDraft, sanitizeAiError } from '@/lib/ai';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { readJsonObject, validateWritingAssistantPayload } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  try {
    const user = await getSession();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const limited = enforceRateLimit(req, RATE_LIMITS.aiWritingAssistant, {
      scopeKey: `user:${user.id}`,
    });
    if (limited) return limited;

    const parsed = await readJsonObject(req);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    }

    const validated = validateWritingAssistantPayload(parsed.data);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    const subject =
      typeof parsed.data.subject === 'string' ? parsed.data.subject.trim().slice(0, 300) : '';

    const result = await improveRtiDraft({
      subject,
      text: validated.data.text,
    });

    return NextResponse.json({
      improvedText: result.improvedText,
      suggestions: result.suggestions,
      engine: result.engine,
    });
  } catch (err) {
    console.error('[ai:writing-assistant]', sanitizeAiError(err));
    return NextResponse.json(
      { error: 'Unable to assist with writing right now.' },
      { status: 500 }
    );
  }
}
