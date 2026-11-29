import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { pgRepo } from '@/lib/pg-repo';
import { canOfficerOrOwnerAccess } from '@/lib/rti-service';
import { citizenView } from '@/lib/rti';
import { generateRtiResponsePdf } from '@/lib/pdf';
import { logSanitizedDbError } from '@/lib/pg-errors';

export const dynamic = 'force-dynamic';

export async function GET(_req, context) {
  try {
    const user = await getSession();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    if (typeof id !== 'string' || !id.trim()) {
      return NextResponse.json({ error: 'Invalid application ID.' }, { status: 400 });
    }

    const r = await pgRepo.findRtiApplicationById(id.trim());
    if (!r || !canOfficerOrOwnerAccess(r, user)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    if (r.status !== 'responded' && r.status !== 'rejected') {
      return NextResponse.json(
        { error: 'No official response or rejection order has been issued for this application yet.' },
        { status: 400 }
      );
    }

    const safeRecord = user.role === 'officer' ? r : citizenView(r);
    const pdfBuffer = generateRtiResponsePdf(safeRecord);
    const safeFileId = r.id.replace(/[^a-zA-Z0-9_-]/g, '_');

    return new Response(pdfBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${safeFileId}_response.pdf"`,
        'Content-Length': String(pdfBuffer.length),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-cache, no-store, must-revalidate',
      },
    });
  } catch (err) {
    logSanitizedDbError('pdf-response', err);
    return NextResponse.json({ error: 'Unable to generate response PDF right now.' }, { status: 500 });
  }
}
