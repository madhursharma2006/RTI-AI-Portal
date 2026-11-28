import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { pgRepo } from '@/lib/pg-repo';
import { logSanitizedDbError } from '@/lib/pg-errors';

export const dynamic = 'force-dynamic';

export async function GET(req, context) {
  try {
    const user = await getSession();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    if (!id || typeof id !== 'string') {
      return NextResponse.json({ error: 'Invalid appeal ID.' }, { status: 400 });
    }

    const appeal = await pgRepo.findFirstAppealById(id);
    if (!appeal) {
      return NextResponse.json({ error: 'Appeal not found.' }, { status: 404 });
    }

    // Authorization check: Citizen owner or assigned department officer
    const isOwner = appeal.userId === user.id;
    const isAssignedOfficer =
      user.role === 'officer' && user.departmentId === appeal.application.departmentId;

    if (!isOwner && !isAssignedOfficer) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    return NextResponse.json({ appeal });
  } catch (err) {
    logSanitizedDbError('appeal-get', err);
    return NextResponse.json({ error: 'Unable to retrieve appeal details.' }, { status: 500 });
  }
}
