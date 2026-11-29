import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pgRepo } from './pg-repo.js';

export const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
]);

export const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB
export const MAX_DOCUMENTS_PER_APPLICATION = 3;

const UPLOADS_DIR = path.join(process.cwd(), 'uploads', 'documents');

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
 * Save an uploaded document securely to disk and record metadata in PostgreSQL.
 */
export async function saveSupportingDocument({
  applicationId,
  userId,
  fileName,
  mimeType,
  fileBuffer,
}) {
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new Error('Unsupported file type. Only PDF, JPEG, and PNG are allowed.');
  }

  if (!fileBuffer || fileBuffer.length === 0) {
    throw new Error('File cannot be empty.');
  }

  if (fileBuffer.length > MAX_FILE_SIZE) {
    throw new Error('File exceeds the maximum allowed size of 5 MB.');
  }

  if (!hasValidMagicBytes(mimeType, fileBuffer)) {
    throw new Error('Unsupported or invalid file content. File signature does not match declared type.');
  }

  const existingCount = await pgRepo.countSupportingDocuments(applicationId);
  if (existingCount >= MAX_DOCUMENTS_PER_APPLICATION) {
    throw new Error(`Maximum of ${MAX_DOCUMENTS_PER_APPLICATION} supporting documents reached for this application.`);
  }

  await ensureUploadsDir();

  const cleanName = sanitizeFileName(fileName);
  const uniquePrefix = crypto.randomUUID();
  const diskFileName = `${uniquePrefix}_${cleanName}`;
  const diskPath = path.join(UPLOADS_DIR, diskFileName);

  await fs.writeFile(diskPath, fileBuffer);

  try {
    const doc = await pgRepo.createSupportingDocumentSafe({
      applicationId,
      userId,
      fileName: cleanName,
      fileSize: fileBuffer.length,
      mimeType,
      storagePath: diskPath,
      maxDocuments: MAX_DOCUMENTS_PER_APPLICATION,
    });
    return doc;
  } catch (err) {
    await fs.unlink(diskPath).catch(() => {});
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
 * Read the document content from disk.
 */
export async function readDocumentFile(storagePath) {
  // Ensure path is strictly inside UPLOADS_DIR to prevent directory traversal
  const uploadRoot = path.resolve(UPLOADS_DIR) + path.sep;
  const resolved = path.resolve(storagePath);
  if (!resolved.startsWith(uploadRoot)) {
    throw new Error('Invalid file path.');
  }
  return fs.readFile(resolved);
}
