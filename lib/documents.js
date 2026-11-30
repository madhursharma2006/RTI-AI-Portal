import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pgRepo } from './pg-repo.js';
import {
  ALLOWED_MIME_TYPES,
  MAX_FILE_SIZE,
  MAX_DOCUMENTS_PER_APPLICATION,
  normalizeDocumentMimeType,
} from './document-validation.js';

export {
  ALLOWED_MIME_TYPES,
  MAX_FILE_SIZE,
  MAX_DOCUMENTS_PER_APPLICATION,
  normalizeDocumentMimeType,
};

export const DB_STORAGE_PREFIX = 'db+base64:';

const UPLOADS_DIR = path.join(process.cwd(), 'uploads', 'documents');

const READ_ONLY_FS_CODES = new Set(['EROFS', 'EACCES', 'EPERM', 'ENOENT']);

/**
 * Determine whether documents should be persisted directly in PostgreSQL rather
 * than on local disk (e.g. serverless Vercel functions with read-only / ephemeral FS).
 */
export function shouldPreferDatabaseStorage(env = process.env) {
  const mode = typeof env?.DOCUMENT_STORAGE === 'string' ? env.DOCUMENT_STORAGE.trim().toLowerCase() : '';
  if (mode === 'postgres' || mode === 'database' || mode === 'db') return true;
  if (mode === 'disk' || mode === 'filesystem') return false;
  return Boolean(
    env?.VERCEL ||
      env?.VERCEL_ENV ||
      env?.AWS_LAMBDA_FUNCTION_NAME
  );
}

export function encodeDatabaseDocumentStorage(fileBuffer) {
  return `${DB_STORAGE_PREFIX}${Buffer.from(fileBuffer).toString('base64')}`;
}

/**
 * Ensure storage directory exists.
 */
async function ensureUploadsDir() {
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
}

/**
 * Sanitize filename to prevent directory traversal or malformed characters.
 */
export function sanitizeFileName(rawName) {
  if (typeof rawName !== 'string') return 'document';
  const base = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base.slice(0, 100) || 'document';
}

/**
 * Verify magic bytes of uploaded file content match the declared MIME type.
 */
export function hasValidMagicBytes(mimeType, fileBuffer) {
  if (!Buffer.isBuffer(fileBuffer) && !(fileBuffer instanceof Uint8Array)) return false;
  if (mimeType === 'application/pdf') {
    return (
      fileBuffer.length >= 5 &&
      fileBuffer[0] === 0x25 && // %
      fileBuffer[1] === 0x50 && // P
      fileBuffer[2] === 0x44 && // D
      fileBuffer[3] === 0x46 && // F
      fileBuffer[4] === 0x2d    // -
    );
  }
  if (mimeType === 'image/jpeg') {
    return (
      fileBuffer.length >= 3 &&
      fileBuffer[0] === 0xff &&
      fileBuffer[1] === 0xd8 &&
      fileBuffer[2] === 0xff
    );
  }
  if (mimeType === 'image/png') {
    return (
      fileBuffer.length >= 8 &&
      fileBuffer[0] === 0x89 &&
      fileBuffer[1] === 0x50 &&
      fileBuffer[2] === 0x4e &&
      fileBuffer[3] === 0x47 &&
      fileBuffer[4] === 0x0d &&
      fileBuffer[5] === 0x0a &&
      fileBuffer[6] === 0x1a &&
      fileBuffer[7] === 0x0a
    );
  }
  return false;
}

/**
 * Save an uploaded document securely (to PostgreSQL on serverless/read-only
 * environments like Vercel, or to local disk when writable) and record metadata
 * in PostgreSQL.
 */
export async function saveSupportingDocument({
  applicationId,
  userId,
  fileName,
  mimeType,
  fileBuffer,
}) {
  const normalizedMimeType = normalizeDocumentMimeType(mimeType, fileName);

  if (!ALLOWED_MIME_TYPES.has(normalizedMimeType)) {
    throw new Error('Unsupported file type. Only PDF, JPEG, and PNG are allowed.');
  }

  if (!fileBuffer || fileBuffer.length === 0) {
    throw new Error('File cannot be empty.');
  }

  if (fileBuffer.length > MAX_FILE_SIZE) {
    throw new Error('File exceeds the maximum allowed size of 5 MB.');
  }

  if (!hasValidMagicBytes(normalizedMimeType, fileBuffer)) {
    throw new Error('Unsupported or invalid file content. File signature does not match declared type.');
  }

  const existingCount = await pgRepo.countSupportingDocuments(applicationId);
  if (existingCount >= MAX_DOCUMENTS_PER_APPLICATION) {
    throw new Error(`Maximum of ${MAX_DOCUMENTS_PER_APPLICATION} supporting documents reached for this application.`);
  }

  const cleanName = sanitizeFileName(fileName);
  let diskPath = null;
  let storagePath;

  if (shouldPreferDatabaseStorage()) {
    storagePath = encodeDatabaseDocumentStorage(fileBuffer);
  } else {
    const uniquePrefix = crypto.randomUUID();
    const diskFileName = `${uniquePrefix}_${cleanName}`;
    const candidatePath = path.join(UPLOADS_DIR, diskFileName);

    try {
      await ensureUploadsDir();
      await fs.writeFile(candidatePath, fileBuffer);
      diskPath = candidatePath;
      storagePath = candidatePath;
    } catch (fsErr) {
      if (READ_ONLY_FS_CODES.has(fsErr?.code)) {
        storagePath = encodeDatabaseDocumentStorage(fileBuffer);
      } else {
        throw fsErr;
      }
    }
  }

  try {
    const doc = await pgRepo.createSupportingDocumentSafe({
      applicationId,
      userId,
      fileName: cleanName,
      fileSize: fileBuffer.length,
      mimeType: normalizedMimeType,
      storagePath,
      maxDocuments: MAX_DOCUMENTS_PER_APPLICATION,
    });
    return doc;
  } catch (err) {
    if (diskPath) {
      await fs.unlink(diskPath).catch(() => {});
    }
    throw err;
  }
}

/**
 * Check if the given user is authorized to access the document.
 */
export function canUserAccessDocument(doc, user) {
  if (!doc || !user) return false;
  // Applicant owner
  if (doc.userId === user.id) return true;
  if (doc.application?.userId === user.id) return true;
  // Officer belonging to the application's department
  if (user.role === 'officer' && user.departmentId && doc.application?.departmentId === user.departmentId) {
    return true;
  }
  return false;
}

/**
 * Read the document content from PostgreSQL inline storage or disk.
 */
export async function readDocumentFile(storagePath) {
  if (typeof storagePath !== 'string' || !storagePath) {
    throw new Error('Invalid file path.');
  }

  if (storagePath.startsWith(DB_STORAGE_PREFIX)) {
    const encoded = storagePath.slice(DB_STORAGE_PREFIX.length);
    if (!encoded) {
      throw new Error('Invalid stored document payload.');
    }
    return Buffer.from(encoded, 'base64');
  }

  // Ensure path is strictly inside UPLOADS_DIR to prevent directory traversal
  const uploadRoot = path.resolve(UPLOADS_DIR) + path.sep;
  const resolved = path.resolve(storagePath);
  if (!resolved.startsWith(uploadRoot)) {
    throw new Error('Invalid file path.');
  }
  return fs.readFile(resolved);
}
