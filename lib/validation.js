import { DEPARTMENTS, resolveDepartment } from './departments.js';
import { VALID_GROUND_IDS } from './appeals.js';

export const LIMITS = {
  MAX_JSON_BYTES: 128 * 1024,
  NAME_MIN: 1,
  NAME_MAX: 120,
  EMAIL_MAX: 254,
  PASSWORD_MIN: 6,
  PASSWORD_MAX: 128,
  ANALYZE_TEXT_MIN: 12,
  ANALYZE_TEXT_MAX: 5000,
  SEARCH_QUERY_MAX: 500,
  SUBJECT_MIN: 8,
  SUBJECT_MAX: 300,
  DESCRIPTION_MIN: 30,
  DESCRIPTION_MAX: 10000,
  DRAFT_MAX: 20000,
  RESPONSE_MIN: 20,
  RESPONSE_MAX: 20000,
  REASON_MIN: 10,
  REASON_MAX: 2000,
};

const EMAIL_RE = /^\S+@\S+\.\S+$/;
const encoder = new TextEncoder();

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Safely parse a JSON request body into a plain object, enforcing a byte cap.
 */
export async function readJsonObject(req, maxBytes = LIMITS.MAX_JSON_BYTES) {
  const contentLength = req.headers?.get?.('content-length');
  if (contentLength !== null && contentLength !== undefined) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 413, error: 'Request payload is too large.' };
    }
  }

  let data;
  if (typeof req.text === 'function') {
    let raw;
    try {
      raw = await req.text();
    } catch {
      return { ok: false, status: 400, error: 'Invalid request body.' };
    }
    if (encoder.encode(raw).length > maxBytes) {
      return { ok: false, status: 413, error: 'Request payload is too large.' };
    }
    try {
      data = JSON.parse(raw);
    } catch {
      return { ok: false, status: 400, error: 'Invalid JSON request body.' };
    }
  } else {
    try {
      data = await req.json();
    } catch {
      return { ok: false, status: 400, error: 'Invalid JSON request body.' };
    }
  }

  if (!isPlainObject(data)) {
    return { ok: false, status: 400, error: 'Request body must be a JSON object.' };
  }
  return { ok: true, data };
}

export function validateLoginPayload(body) {
  if (!isPlainObject(body)) return { ok: false, error: 'Request body must be a JSON object.' };
  if (typeof body.email !== 'string' || typeof body.password !== 'string') {
    return { ok: false, error: 'Email and password must be strings.' };
  }
  const email = body.email.trim().toLowerCase();
  const { password } = body;
  if (!email || email.length > LIMITS.EMAIL_MAX || !password || password.length > LIMITS.PASSWORD_MAX) {
    return { ok: false, error: 'Enter a valid email and password.' };
  }
  return { ok: true, data: { email, password } };
}

export function validateRegisterPayload(body) {
  if (!isPlainObject(body)) return { ok: false, error: 'Request body must be a JSON object.' };
  if (typeof body.name !== 'string' || typeof body.email !== 'string' || typeof body.password !== 'string') {
    return { ok: false, error: 'Enter a valid name, email and a password of 6+ characters.' };
  }
  const name = body.name.trim();
  const email = body.email.trim().toLowerCase();
  const { password } = body;

  if (name.length < LIMITS.NAME_MIN || name.length > LIMITS.NAME_MAX) {
    return { ok: false, error: `Name must be between ${LIMITS.NAME_MIN} and ${LIMITS.NAME_MAX} characters.` };
  }
  if (!EMAIL_RE.test(email) || email.length > LIMITS.EMAIL_MAX) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  if (password.length < LIMITS.PASSWORD_MIN || password.length > LIMITS.PASSWORD_MAX) {
    return { ok: false, error: `Password must be between ${LIMITS.PASSWORD_MIN} and ${LIMITS.PASSWORD_MAX} characters.` };
  }
  return { ok: true, data: { name, email, password } };
}

export function validateAnalyzePayload(body) {
  if (!isPlainObject(body)) return { ok: false, error: 'Request body must be a JSON object.' };
  if (typeof body.text !== 'string') {
    return { ok: false, error: 'Text must be a string.' };
  }
  if (body.text.length > LIMITS.ANALYZE_TEXT_MAX) {
    return { ok: false, error: `Text must be ${LIMITS.ANALYZE_TEXT_MAX} characters or fewer.` };
  }
  const trimmed = body.text.trim();
  if (trimmed.length < LIMITS.ANALYZE_TEXT_MIN) {
    return { ok: true, data: { ready: false, text: trimmed } };
  }
  return { ok: true, data: { ready: true, text: trimmed } };
}

export function validateSearchQuery(rawQuery) {
  if (typeof rawQuery !== 'string') {
    return { ok: false, error: 'Search query must be a string.' };
  }
  const q = rawQuery.trim();
  if (q.length > LIMITS.SEARCH_QUERY_MAX) {
    return { ok: false, error: `Search query must be ${LIMITS.SEARCH_QUERY_MAX} characters or fewer.` };
  }
  return { ok: true, data: { q } };
}

export function validateCreateRtiPayload(body) {
  if (!isPlainObject(body)) return { ok: false, error: 'Request body must be a JSON object.' };
  if (typeof body.subject !== 'string') {
    return { ok: false, error: 'Subject must be a string.' };
  }
  if (typeof body.description !== 'string') {
    return { ok: false, error: 'Description must be a string.' };
  }

  const subject = body.subject.trim();
  if (subject.length < LIMITS.SUBJECT_MIN) {
    return { ok: false, error: 'Subject must be at least 8 characters.' };
  }
  if (subject.length > LIMITS.SUBJECT_MAX) {
    return { ok: false, error: `Subject must be ${LIMITS.SUBJECT_MAX} characters or fewer.` };
  }

  const description = body.description.trim();
  if (description.length < LIMITS.DESCRIPTION_MIN) {
    return { ok: false, error: 'Please describe the information you need (30+ characters).' };
  }
  if (description.length > LIMITS.DESCRIPTION_MAX) {
    return { ok: false, error: `Description must be ${LIMITS.DESCRIPTION_MAX} characters or fewer.` };
  }

  if (body.bpl !== undefined && typeof body.bpl !== 'boolean') {
    return { ok: false, error: 'bpl must be a boolean.' };
  }
  if (body.urgent !== undefined && typeof body.urgent !== 'boolean') {
    return { ok: false, error: 'urgent must be a boolean.' };
  }

  let departmentId;
  if (body.departmentId !== undefined && body.departmentId !== null) {
    if (typeof body.departmentId !== 'string') {
      return { ok: false, error: 'Invalid target department.' };
    }
    if (body.departmentId.trim() !== '') {
      const resolved = resolveDepartment(body.departmentId);
      if (!resolved) {
        return { ok: false, error: 'Invalid target department. Please select a valid department.' };
      }
      departmentId = resolved.id;
    }
  }

  return {
    ok: true,
    data: {
      subject,
      description,
      bpl: body.bpl === true,
      urgent: body.urgent === true,
      ...(departmentId ? { departmentId } : {}),
    },
  };
}

export function validateOfficerPatchPayload(body, currentDepartmentId) {
  if (!isPlainObject(body)) return { ok: false, error: 'Request body must be a JSON object.' };
  if (typeof body.action !== 'string') return { ok: false, error: 'Unknown action' };

  switch (body.action) {
    case 'save_draft': {
      if (typeof body.draft !== 'string') {
        return { ok: false, error: 'Draft must be a string.' };
      }
      if (body.draft.length > LIMITS.DRAFT_MAX) {
        return { ok: false, error: `Draft must be ${LIMITS.DRAFT_MAX} characters or fewer.` };
      }
      return { ok: true, data: { action: 'save_draft', draft: body.draft } };
    }

    case 'regenerate':
      return { ok: true, data: { action: 'regenerate' } };

    case 'approve': {
      if (typeof body.finalResponse !== 'string') {
        return { ok: false, error: 'Response must be a string.' };
      }
      const finalResponse = body.finalResponse.trim();
      if (finalResponse.length < LIMITS.RESPONSE_MIN) {
        return { ok: false, error: 'Response is too short.' };
      }
      if (finalResponse.length > LIMITS.RESPONSE_MAX) {
        return { ok: false, error: `Response must be ${LIMITS.RESPONSE_MAX} characters or fewer.` };
      }
      return { ok: true, data: { action: 'approve', finalResponse } };
    }

    case 'reject': {
      if (typeof body.reason !== 'string') {
        return { ok: false, error: 'Rejection reason must be a string.' };
      }
      const reason = body.reason.trim();
      if (reason.length < LIMITS.REASON_MIN) {
        return { ok: false, error: 'Please give a reason (10+ characters).' };
      }
      if (reason.length > LIMITS.REASON_MAX) {
        return { ok: false, error: `Rejection reason must be ${LIMITS.REASON_MAX} characters or fewer.` };
      }
      return { ok: true, data: { action: 'reject', reason } };
    }

    case 'transfer': {
      if (
        typeof body.departmentId !== 'string' ||
        !DEPARTMENTS.some((d) => d.id === body.departmentId) ||
        body.departmentId === currentDepartmentId
      ) {
        return { ok: false, error: 'Choose a different valid department.' };
      }
      return { ok: true, data: { action: 'transfer', departmentId: body.departmentId } };
    }

    default:
      return { ok: false, error: 'Unknown action' };
  }
}

export const SUPPORTED_LANGUAGES = new Set([
  'en', 'hi', 'pa', 'bn', 'mr', 'gu', 'ta', 'te', 'kn', 'ml', 'or'
]);

export function validateProfileUpdatePayload(body) {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const out = {};
  let fieldCount = 0;

  if (body.name !== undefined) {
    if (typeof body.name !== 'string') {
      return { ok: false, error: 'Name must be a string.' };
    }
    const name = body.name.trim();
    if (name.length < LIMITS.NAME_MIN || name.length > LIMITS.NAME_MAX) {
      return { ok: false, error: `Name must be between ${LIMITS.NAME_MIN} and ${LIMITS.NAME_MAX} characters.` };
    }
    out.name = name;
    fieldCount++;
  }

  if (body.phone !== undefined) {
    if (body.phone === null || body.phone === '') {
      out.phone = null;
    } else if (typeof body.phone === 'string') {
      const phone = body.phone.trim();
      if (phone.length > 30) {
        return { ok: false, error: 'Phone number cannot exceed 30 characters.' };
      }
      out.phone = phone;
    } else {
      return { ok: false, error: 'Phone must be a string or null.' };
    }
    fieldCount++;
  }

  if (body.address !== undefined) {
    if (body.address === null || body.address === '') {
      out.address = null;
    } else if (typeof body.address === 'string') {
      const address = body.address.trim();
      if (address.length > 500) {
        return { ok: false, error: 'Address cannot exceed 500 characters.' };
      }
      out.address = address;
    } else {
      return { ok: false, error: 'Address must be a string or null.' };
    }
    fieldCount++;
  }

  if (body.languagePreference !== undefined) {
    if (typeof body.languagePreference !== 'string' || !SUPPORTED_LANGUAGES.has(body.languagePreference)) {
      return { ok: false, error: 'Invalid language preference.' };
    }
    out.languagePreference = body.languagePreference;
    fieldCount++;
  }

  if (fieldCount === 0) {
    return { ok: false, error: 'No valid fields provided for profile update.' };
  }

  return { ok: true, data: out };
}

export function validateCreateAppealPayload(body) {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const { applicationId, grounds, description, reliefSought } = body;

  if (typeof applicationId !== 'string' || !applicationId.trim()) {
    return { ok: false, error: 'Valid applicationId is required.' };
  }

  if (typeof grounds !== 'string' || !grounds.trim()) {
    return { ok: false, error: 'Grounds for appeal must be specified.' };
  }

  if (!VALID_GROUND_IDS.has(grounds.trim())) {
    return { ok: false, error: 'Invalid grounds for appeal. Please select a valid option.' };
  }

  if (typeof description !== 'string' || description.trim().length < 20) {
    return { ok: false, error: 'Please provide detailed facts/reasons for appeal (at least 20 characters).' };
  }
  if (description.trim().length > 5000) {
    return { ok: false, error: 'Appeal description must be 5000 characters or fewer.' };
  }

  if (typeof reliefSought !== 'string' || reliefSought.trim().length < 10) {
    return { ok: false, error: 'Please specify the relief sought from the First Appellate Authority (at least 10 characters).' };
  }
  if (reliefSought.trim().length > 2000) {
    return { ok: false, error: 'Relief sought must be 2000 characters or fewer.' };
  }

  return {
    ok: true,
    data: {
      applicationId: applicationId.trim(),
      grounds: grounds.trim(),
      description: description.trim(),
      reliefSought: reliefSought.trim(),
    },
  };
}

export function validateWritingAssistantPayload(body) {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const { text } = body;
  if (typeof text !== 'string') {
    return { ok: false, error: 'Text must be a string.' };
  }

  const trimmed = text.trim();
  if (trimmed.length < 15) {
    return { ok: false, error: 'Text must be at least 15 characters to improve.' };
  }
  if (trimmed.length > 4000) {
    return { ok: false, error: 'Text must not exceed 4000 characters.' };
  }

  return { ok: true, data: { text: trimmed } };
}
