import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { pgRepo } from '@/lib/pg-repo';
import { canUserAccessDocument, readDocumentFile } from '@/lib/documents';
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
      return NextResponse.json({ error: 'Invalid document ID.' }, { status: 400 });
    }

    const doc = await pgRepo.findSupportingDocumentById(id);
    if (!doc) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
    }

    if (!canUserAccessDocument(doc, user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const fileBuffer = await readDocumentFile(doc.storagePath);

    return new Response(fileBuffer, {
      status: 200,
      headers: {
        'Content-Type': doc.mimeType || 'application/octet-stream',
        'Content-Disposition': `inline; filename="${encodeURIComponent(doc.fileName)}"`,
        'Content-Length': String(fileBuffer.length),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'private, no-cache, no-store, must-revalidate',
      },
    });
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return NextResponse.json({ error: 'Document file not found.' }, { status: 404 });
    }
    logSanitizedDbError('document-get', err);
    return NextResponse.json({ error: 'Unable to retrieve document.' }, { status: 500 });
  }
}
