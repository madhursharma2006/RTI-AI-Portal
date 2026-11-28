import { NextResponse } from 'next/server';
import { getDB, saveDB } from '@/lib/db';
import { getSession } from '@/lib/auth';
import { generateDraft } from '@/lib/ai';
import { findSimilar, toSimilar, citizenView } from '@/lib/rti';
import { getDepartment } from '@/lib/departments';
import { readJsonObject, validateOfficerPatchPayload } from '@/lib/validation';

export const dynamic = 'force-dynamic';

const canAccess = (r, u) => (u.role === 'officer' ? u.departmentId === r.departmentId : r.userId === u.id);
const ev = (status, note) => ({ at: new Date().toISOString(), status, note });

export async function GET(_req, { params }) {
  const user = await getSession();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const r = getDB().records.find((x) => x.id === params.id);
  if (!r || !canAccess(r, user)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ record: user.role === 'officer' ? r : citizenView(r), role: user.role });
}

export async function PATCH(req, { params }) {
  const user = await getSession();
  if (!user || user.role !== 'officer') return NextResponse.json({ error: 'Officers only.' }, { status: 403 });

  const parsed = await readJsonObject(req);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });

  const db = getDB();
  const r = db.records.find((x) => x.id === params.id);
  if (!r || !canAccess(r, user)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (r.status !== 'under_review') return NextResponse.json({ error: 'This application is already closed.' }, { status: 400 });

  const validated = validateOfficerPatchPayload(parsed.data, r.departmentId);
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

  const body = validated.data;
  let message = 'Saved';

  switch (body.action) {
    case 'save_draft':
      r.draft = body.draft;
      message = 'Draft saved';
      break;

    case 'regenerate': {
      const hits = findSimilar(db, `${r.subject} ${r.description}`, r.id);
      r.ai.similar = toSimilar(hits);
      r.draft = await generateDraft({ rti: r, department: getDepartment(r.departmentId), similar: hits });
      message = 'AI draft regenerated';
      break;
    }

    case 'approve':
      r.draft = body.finalResponse;
      r.finalResponse = body.finalResponse;
      r.status = 'responded';
      r.responseDate = new Date().toISOString();
      r.assignedOfficerId = user.id;
      r.timeline.push(ev('responded', `Response approved and sent by ${user.name}`));
      message = 'Response approved and sent to applicant';
      break;

    case 'reject':
      r.status = 'rejected';
      r.rejectionReason = body.reason;
      r.finalResponse = body.reason;
      r.responseDate = new Date().toISOString();
      r.timeline.push(ev('rejected', `Rejected: ${body.reason}`));
      message = 'Application rejected';
      break;

    case 'transfer': {
      const from = getDepartment(r.departmentId).name;
      r.departmentId = body.departmentId;
      r.timeline.push(ev('under_review', `Transferred from ${from} to ${getDepartment(body.departmentId).name} under Section 6(3)`));
      message = 'Transferred under Section 6(3)';
      break;
    }
  }

  saveDB(db);
  return NextResponse.json({ record: r, message });
}
