const DEFAULT_REDIRECT = '/dashboard';
const SENTINEL_ORIGIN = 'https://rti-portal.local';

/**
 * Validate a post-login redirect target and allow only safe same-origin
 * relative paths, falling back to '/dashboard' on invalid or suspicious input.
 */
export function getSafeRedirectPath(next, fallback = DEFAULT_REDIRECT) {
  if (typeof next !== 'string') return fallback;
  const value = next.trim();
  if (!value) return fallback;

  // Reject control characters and backslashes (prevents /\evil, \\evil, tab-split schemes)
  if (/[\u0000-\u001F\u007F\\]/.test(value)) return fallback;

  // Must start with a single '/' (rejects external schemes and '//evil.example')
  if (!value.startsWith('/') || value.startsWith('//')) return fallback;

  // Reject percent-encoded leading slash/backslash confusion (e.g. /%2f..., /%5c...)
  if (/^\/(?:%2f|%5c)/i.test(value)) return fallback;

  try {
    const parsed = new URL(value, SENTINEL_ORIGIN);
    if (parsed.origin !== SENTINEL_ORIGIN) return fallback;
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

/**
 * Build a safe '/login?next=...' redirect URL that never redirects outside
 * same-origin application paths or loops back onto login/register routes.
 */
export function buildLoginRedirectUrl(nextPath, fallback = DEFAULT_REDIRECT) {
  let safeNext = getSafeRedirectPath(nextPath, fallback);
  if (safeNext.startsWith('/login') || safeNext.startsWith('/register')) {
    safeNext = fallback;
  }
  return `/login?next=${encodeURIComponent(safeNext)}`;
}
