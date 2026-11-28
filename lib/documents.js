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

  const doc = await pgRepo.createSupportingDocumentRecord({
    applicationId,
    userId,
    fileName: cleanName,
    fileSize: fileBuffer.length,
    mimeType,
    storagePath: diskPath,
  });

  return doc;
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
  // Ensure path is inside UPLOADS_DIR to prevent directory traversal
  const resolved = path.resolve(storagePath);
  if (!resolved.startsWith(UPLOADS_DIR)) {
    throw new Error('Invalid file path.');
  }
  return fs.readFile(resolved);
}
