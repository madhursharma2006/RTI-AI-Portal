import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { pgRepo } from '@/lib/pg-repo';
import {
  saveSupportingDocument,
  ALLOWED_MIME_TYPES,
  MAX_FILE_SIZE,
  normalizeDocumentMimeType,
} from '@/lib/documents';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { logSanitizedDbError } from '@/lib/pg-errors';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  try {
    const user = await getSession();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const limited = enforceRateLimit(req, RATE_LIMITS.documentUpload, { scopeKey: `user:${user.id}` });
    if (limited) return limited;

    const declaredLen = Number(req.headers.get('content-length'));
    if (Number.isFinite(declaredLen) && declaredLen > MAX_FILE_SIZE + 1024 * 1024) {
      return NextResponse.json({ error: 'Upload payload exceeds maximum 5 MB limit.' }, { status: 413 });
    }

    let formData;
    try {
      formData = await req.formData();
    } catch {
      return NextResponse.json({ error: 'Invalid multipart form upload.' }, { status: 400 });
    }
    const applicationId = formData.get('applicationId');
    const file = formData.get('file');

    const trimmedAppId = typeof applicationId === 'string' ? applicationId.trim() : '';
    if (!trimmedAppId) {
      return NextResponse.json({ error: 'Missing applicationId.' }, { status: 400 });
    }

    if (!file || typeof file.arrayBuffer !== 'function') {
      return NextResponse.json({ error: 'Missing file upload.' }, { status: 400 });
    }

    const app = await pgRepo.findRtiApplicationById(trimmedAppId);
    if (!app) {
      return NextResponse.json({ error: 'RTI application not found.' }, { status: 404 });
    }

    // Only applicant or officer can upload documents
    if (app.userId !== user.id && !(user.role === 'officer' && user.departmentId === app.departmentId)) {
      return NextResponse.json({ error: 'Forbidden: You cannot attach documents to this application.' }, { status: 403 });
    }

    const normalizedMimeType = normalizeDocumentMimeType(file.type, file.name);
    if (!ALLOWED_MIME_TYPES.has(normalizedMimeType)) {
      return NextResponse.json({ error: 'Invalid file type. Only PDF, JPEG, and PNG are allowed.' }, { status: 400 });
    }

    if (file.size === 0) {
      return NextResponse.json({ error: 'File cannot be empty.' }, { status: 400 });
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: 'File size exceeds maximum 5 MB limit.' }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const fileBuffer = Buffer.from(arrayBuffer);

    if (fileBuffer.length === 0) {
      return NextResponse.json({ error: 'File cannot be empty.' }, { status: 400 });
    }

    if (fileBuffer.length > MAX_FILE_SIZE) {
      return NextResponse.json({ error: 'File size exceeds maximum 5 MB limit.' }, { status: 400 });
    }

    const doc = await saveSupportingDocument({
      applicationId: app.id,
      userId: user.id,
      fileName: file.name,
      mimeType: normalizedMimeType,
      fileBuffer,
    });

    return NextResponse.json({
      document: {
        id: doc.id,
        applicationId: doc.applicationId,
        fileName: doc.fileName,
        fileSize: doc.fileSize,
        mimeType: doc.mimeType,
        createdAt: doc.createdAt,
      },
    });
  } catch (err) {
    if (
      err.message &&
      (err.message.includes('Maximum') ||
        err.message.includes('Unsupported') ||
        err.message.includes('Invalid') ||
        err.message.includes('exceeds') ||
        err.message.includes('empty'))
    ) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    logSanitizedDbError('documents-upload', err);
    return NextResponse.json({ error: 'Unable to upload document.' }, { status: 500 });
  }
}
