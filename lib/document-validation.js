export const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
]);

export const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB
export const MAX_DOCUMENTS_PER_APPLICATION = 3;
export const SERVERLESS_SAFE_UPLOAD_BYTES = Math.floor(4.5 * 1024 * 1024);

const MIME_ALIASES = {
  'application/pdf': 'application/pdf',
  'application/x-pdf': 'application/pdf',
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/png': 'image/png',
  'image/x-png': 'image/png',
};

const EXT_TO_MIME = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

/**
 * Normalize browser-supplied MIME types and infer from file extension only when
 * the MIME type is missing or generic binary (`application/octet-stream`).
 */
export function normalizeDocumentMimeType(rawMimeType, fileName = '') {
  const normalized = typeof rawMimeType === 'string' ? rawMimeType.trim().toLowerCase() : '';
  if (normalized && normalized !== 'application/octet-stream') {
    return MIME_ALIASES[normalized] || normalized;
  }

  if (typeof fileName === 'string') {
    const dotIdx = fileName.lastIndexOf('.');
    if (dotIdx !== -1) {
      const ext = fileName.slice(dotIdx).toLowerCase();
      if (EXT_TO_MIME[ext]) return EXT_TO_MIME[ext];
    }
  }

  return normalized;
}

/**
 * Client-side validation for selected supporting document files before upload.
 */
export function validateSelectedDocumentFiles(files, existingAttachments = [], maxDocuments = MAX_DOCUMENTS_PER_APPLICATION) {
  const incoming = Array.isArray(files) ? files : Array.from(files || []);
  if (!incoming.length) {
    return { ok: false, error: 'No files selected.', files: [] };
  }

  const valid = [];
  for (const file of incoming) {
    const mime = normalizeDocumentMimeType(file?.type, file?.name);
    if (!ALLOWED_MIME_TYPES.has(mime)) {
      return {
        ok: false,
        error: 'Only PDF, JPEG, and PNG files are allowed.',
        files: [],
      };
    }

    const size = Number(file?.size);
    if (!Number.isFinite(size) || size <= 0) {
      return {
        ok: false,
        error: 'Selected file is empty and cannot be uploaded.',
        files: [],
      };
    }

    if (size > MAX_FILE_SIZE) {
      return {
        ok: false,
        error: 'Each file must be 5 MB or less.',
        files: [],
      };
    }

    valid.push(file);
  }

  if (existingAttachments.length + valid.length > maxDocuments) {
    return {
      ok: false,
      error: `You can attach a maximum of ${maxDocuments} supporting documents.`,
      files: [],
    };
  }

  return { ok: true, error: '', files: valid };
}

/**
 * Safely parse multipart upload HTTP responses, including non-JSON gateway 413
 * responses in serverless environments such as Vercel.
 */
export async function parseUploadHttpResponse(res) {
  let data = null;
  let rawText = '';

  try {
    rawText = await res.text();
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }

  if (res.ok) {
    return { ok: true, status: res.status, data, error: '' };
  }

  if (res.status === 413) {
    return {
      ok: false,
      status: 413,
      data,
      error:
        data?.error ||
        'File upload exceeds the 4.5 MB serverless request payload limit. Please choose or compress a smaller file.',
    };
  }

  const fallback = rawText && rawText.length < 180 && !rawText.trim().startsWith('<')
    ? rawText.trim()
    : `Upload failed (HTTP ${res.status}).`;

  return {
    ok: false,
    status: res.status,
    data,
    error: data?.error || fallback,
  };
}
