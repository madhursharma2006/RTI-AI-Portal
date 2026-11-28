/**
 * Helpers to inspect PostgreSQL / Prisma errors and format sanitized log entries
 * without exposing connection strings, credentials, tokens, or raw SQL payloads.
 */

const PG_URI_RE = /postgres(?:ql)?:\/\/[^\s"'`]+/gi;
const SECRET_KV_RE = /\b(password|passwd|pwd|secret|token|jwt_secret|api_key)\s*[:=]\s*[^\s,;]+/gi;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;

export function redactSensitiveText(input) {
  if (typeof input !== 'string' || !input) return '';
  return input
    .replace(PG_URI_RE, 'postgresql://[REDACTED]')
    .replace(SECRET_KV_RE, '$1=[REDACTED]')
    .replace(BEARER_RE, 'Bearer [REDACTED]')
    .slice(0, 240);
}

export function extractPgErrorMeta(err) {
  if (!err || typeof err !== 'object') {
    return { name: 'UnknownError', code: null, pgCode: null, constraint: null, message: '' };
  }
  const driverCause = err?.meta?.driverAdapterError?.cause;
  const pgCode = driverCause?.originalCode || err?.cause?.code || (typeof err?.code === 'string' && /^[0-9A-Z]{5}$/.test(err.code) ? err.code : null);
  const constraint = driverCause?.constraint || err?.meta?.target || err?.constraint || null;
  return {
    name: typeof err.name === 'string' ? err.name : 'Error',
    code: typeof err.code === 'string' ? err.code : null,
    pgCode,
    constraint: Array.isArray(constraint) ? constraint.join(',') : (typeof constraint === 'string' ? constraint : null),
    message: redactSensitiveText(typeof err.message === 'string' ? err.message : ''),
  };
}

export function isUniqueViolation(err) {
  const { code, pgCode } = extractPgErrorMeta(err);
  return code === 'P2002' || pgCode === '23505';
}

export function isConstraintViolation(err) {
  const { code, pgCode } = extractPgErrorMeta(err);
  return (
    code === 'P2002' ||
    code === 'P2003' ||
    pgCode === '23502' ||
    pgCode === '23503' ||
    pgCode === '23505' ||
    pgCode === '23514'
  );
}

const TRANSIENT_PRISMA_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024']);
const TRANSIENT_PG_CODES = new Set(['57P01', '53300', '08001', '08006']);

export function isTransientOrUnavailableDbError(err) {
  const { code, pgCode, message } = extractPgErrorMeta(err);
  if ((code && TRANSIENT_PRISMA_CODES.has(code)) || (pgCode && TRANSIENT_PG_CODES.has(pgCode))) {
    return true;
  }
  const lower = message.toLowerCase();
  return (
    lower.includes('econnrefused') ||
    lower.includes('etimedout') ||
    lower.includes('enotfound') ||
    lower.includes('connection terminated') ||
    lower.includes('timeout exceeded')
  );
}

export function logSanitizedDbError(scope, err) {
  const meta = extractPgErrorMeta(err);
  console.error(`[db:${scope}]`, JSON.stringify(meta));
}
