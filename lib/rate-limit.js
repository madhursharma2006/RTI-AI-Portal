import { isIP } from 'node:net';

const STORE_KEY = '__rtiAiPortalRateLimitStore';
export const MAX_BUCKETS = 5000;
const MAX_IP_LENGTH = 64;

export const RATE_LIMITS = {
  login: { name: 'login', limit: 10, windowMs: 15 * 60 * 1000 },
  loginAccount: { name: 'login-account', limit: 15, windowMs: 15 * 60 * 1000 },
  register: { name: 'register', limit: 5, windowMs: 15 * 60 * 1000 },
  analyze: { name: 'analyze', limit: 40, windowMs: 60 * 1000 },
  search: { name: 'search', limit: 60, windowMs: 60 * 1000 },
  track: { name: 'track', limit: 30, windowMs: 60 * 1000 },
  rtiCreate: { name: 'rtiCreate', limit: 10, windowMs: 15 * 60 * 1000 },
  officerPatch: { name: 'officerPatch', limit: 30, windowMs: 5 * 60 * 1000 },
  aiRegenerate: { name: 'aiRegenerate', limit: 10, windowMs: 10 * 60 * 1000 },
  profileUpdate: { name: 'profileUpdate', limit: 20, windowMs: 5 * 60 * 1000 },
  documentUpload: { name: 'documentUpload', limit: 20, windowMs: 5 * 60 * 1000 },
  generalWrite: { name: 'generalWrite', limit: 30, windowMs: 5 * 60 * 1000 },
  appealSubmit: { name: 'appealSubmit', limit: 10, windowMs: 15 * 60 * 1000 },
  aiWritingAssistant: { name: 'aiWritingAssistant', limit: 30, windowMs: 60 * 1000 },
};

function getGlobalStore() {
  if (!(globalThis[STORE_KEY] instanceof Map)) {
    globalThis[STORE_KEY] = new Map();
  }
  return globalThis[STORE_KEY];
}

/**
 * Parse and validate an IPv4/IPv6 string (stripping optional port/IPv4-mapped prefix).
 * Rejects arbitrary header strings to prevent key-pollution / spoofing.
 */
export function normalizeIp(raw) {
  if (typeof raw !== 'string') return null;
  let value = raw.trim();
  if (!value || value.length > MAX_IP_LENGTH || /[\s\r\n\t\0]/.test(value)) {
    return null;
  }

  if (value.startsWith('[')) {
    const closeIdx = value.indexOf(']');
    if (closeIdx <= 1) return null;
    value = value.slice(1, closeIdx);
  } else if (value.includes('.') && value.includes(':')) {
    const lastColon = value.lastIndexOf(':');
    const host = value.slice(0, lastColon);
    const port = value.slice(lastColon + 1);
    if (/^\d+$/.test(port) && isIP(host) === 4) {
      value = host;
    }
  }

  const zoneIdx = value.indexOf('%');
  if (zoneIdx > 0) value = value.slice(0, zoneIdx);

  value = value.toLowerCase();
  if (value.startsWith('::ffff:')) {
    const mapped = value.slice(7);
    if (isIP(mapped) === 4) value = mapped;
  }

  return isIP(value) !== 0 ? value : null;
}

/**
 * Number of trusted reverse-proxy hops appending to X-Forwarded-For.
 * Defaults to 0 (do NOT trust client-supplied forwarding headers).
 */
export function getTrustedProxyHops() {
  if (process.env.TRUST_PROXY === 'false') return 0;

  const rawHops = process.env.TRUST_PROXY_HOPS;
  if (typeof rawHops === 'string' && rawHops.trim() !== '') {
    const parsed = Number.parseInt(rawHops.trim(), 10);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 10) {
      return parsed;
    }
    return 0;
  }

  return process.env.TRUST_PROXY === 'true' ? 1 : 0;
}

/**
 * Extract client IP without blindly trusting client-spoofable headers.
 * - Platform-populated req.ip is preferred when valid.
 * - X-Forwarded-For / X-Real-IP are ignored unless trustedProxyHops > 0.
 * - With trustedProxyHops = N > 0, extracts hops[hops.length - N] from the
 *   right end appended by trusted proxies so spoofed leftmost hops are ignored.
 * - Direct untrusted requests fall back to 'direct' so spoofing headers cannot
 *   allocate new rate-limit buckets.
 */
export function getClientIp(req, { trustedProxyHops = getTrustedProxyHops() } = {}) {
  const runtimeIp = normalizeIp(req?.ip);
  if (runtimeIp) return runtimeIp;

  if (trustedProxyHops > 0) {
    const forwarded = req?.headers?.get?.('x-forwarded-for');
    if (typeof forwarded === 'string' && forwarded.trim()) {
      const hops = forwarded
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      if (hops.length >= trustedProxyHops) {
        const candidate = normalizeIp(hops[hops.length - trustedProxyHops]);
        if (candidate) return candidate;
      }
    }

    const realIp = normalizeIp(req?.headers?.get?.('x-real-ip'));
    if (realIp) return realIp;
  }

  return 'direct';
}

function pruneExpiredAndFindEarliestReset(store, now) {
  let earliestResetAt = Infinity;
  for (const [k, bucket] of store.entries()) {
    if (bucket.resetAt <= now) {
      store.delete(k);
    } else if (bucket.resetAt < earliestResetAt) {
      earliestResetAt = bucket.resetAt;
    }
  }
  return Number.isFinite(earliestResetAt) ? earliestResetAt : null;
}

/**
 * In-process fixed-window rate limiter.
 * - Never clears active buckets on capacity exhaustion; expired buckets are
 *   pruned first, and if all maxBuckets slots remain active, new unseen keys
 *   fail closed (allowed: false) without growing memory or disabling existing
 *   rate limits.
 * - Limitation: protects only a single Node.js process; multi-instance or
 *   serverless deployments require a shared external store (e.g. Redis) or
 *   upstream edge/WAF rate limiting.
 */
export function checkRateLimit({
  key,
  limit,
  windowMs,
  now = Date.now(),
  store = getGlobalStore(),
  maxBuckets = MAX_BUCKETS,
}) {
  let bucket = store.get(key);

  if (!bucket) {
    if (store.size >= maxBuckets) {
      const earliestResetAt = pruneExpiredAndFindEarliestReset(store, now);
      if (store.size >= maxBuckets) {
        const resetAt = earliestResetAt || now + windowMs;
        return {
          allowed: false,
          remaining: 0,
          retryAfterSec: Math.max(1, Math.ceil((resetAt - now) / 1000)),
          resetAt,
          exhausted: true,
        };
      }
    }
    bucket = { count: 0, resetAt: now + windowMs };
    store.set(key, bucket);
  } else if (bucket.resetAt <= now) {
    bucket.count = 0;
    bucket.resetAt = now + windowMs;
  }

  bucket.count += 1;
  const remaining = Math.max(0, limit - bucket.count);
  const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

  return {
    allowed: bucket.count <= limit,
    remaining,
    retryAfterSec,
    resetAt: bucket.resetAt,
    exhausted: false,
  };
}

export function enforceRateLimit(req, policy, options = {}) {
  const normalizedOpts = typeof options === 'string' ? { scopeKey: options } : options || {};
  const { scopeKey = '', trustedProxyHops, store, maxBuckets } = normalizedOpts;

  const key = scopeKey
    ? `${policy.name}:${scopeKey}`
    : `${policy.name}:ip:${getClientIp(req, { trustedProxyHops })}`;

  const res = checkRateLimit({
    key,
    limit: policy.limit,
    windowMs: policy.windowMs,
    store,
    maxBuckets,
  });
  if (res.allowed) return null;

  return Response.json(
    { error: 'Too many requests. Please try again later.' },
    {
      status: 429,
      headers: { 'Retry-After': String(res.retryAfterSec) },
    }
  );
}
