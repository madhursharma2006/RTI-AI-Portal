import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { pgRepo } from '@/lib/pg-repo';
import { checkAppealEligibility } from '@/lib/appeals';
import { readJsonObject, validateCreateAppealPayload } from '@/lib/validation';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { isUniqueViolation, logSanitizedDbError } from '@/lib/pg-errors';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const user = await getSession();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const appeals = await pgRepo.listFirstAppealsForUser(user.id);
    return NextResponse.json({ appeals });
  } catch (err) {
    logSanitizedDbError('appeals-list', err);
    return NextResponse.json({ error: 'Unable to load appeals.' }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const user = await getSession();
    if (!user || user.role !== 'citizen') {
      return NextResponse.json({ error: 'Only citizens can file First Appeals.' }, { status: 403 });
    }

    const limited = enforceRateLimit(req, RATE_LIMITS.appealSubmit, { scopeKey: `user:${user.id}` });
    if (limited) return limited;

    const parsed = await readJsonObject(req);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    }

    const validated = validateCreateAppealPayload(parsed.data);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    const { applicationId, grounds, description, reliefSought } = validated.data;

    // Check application exists
    const app = await pgRepo.findRtiApplicationById(applicationId);
    if (!app) {
      return NextResponse.json({ error: 'RTI application not found.' }, { status: 404 });
    }

    if (app.userId !== user.id) {
      return NextResponse.json(
        { error: 'Only the citizen who filed this RTI application can file a First Appeal.' },
        { status: 403 }
      );
    }

    // Check eligibility
    const eligibility = checkAppealEligibility(app, user);
    if (!eligibility.eligible) {
      return NextResponse.json({ error: eligibility.reason }, { status: 400 });
    }

    const appeal = await pgRepo.createFirstAppealRecord({
      applicationId,
      userId: user.id,
      grounds,
      description,
      reliefSought,
    });

    return NextResponse.json({ appeal });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return NextResponse.json(
        { error: 'A First Appeal has already been filed for this RTI application.' },
        { status: 409 }
      );
    }
    logSanitizedDbError('appeal-create', err);
    return NextResponse.json({ error: 'Unable to file First Appeal right now.' }, { status: 500 });
  }
}
