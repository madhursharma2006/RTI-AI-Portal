import { SignJWT, jwtVerify } from 'jose';

const DEV_JWT_SECRET = 'dev-secret-change-me';
const MIN_PROD_SECRET_LENGTH = 32;

/**
 * Resolve the HMAC JWT signing key at request time.
 * Requires a 32+ character JWT_SECRET in production; falls back to a local
 * development key only when NODE_ENV !== 'production'.
 */
export function getJwtSecret() {
  const isProd = process.env.NODE_ENV === 'production';
  const configured = process.env.JWT_SECRET;

  if (isProd) {
    if (typeof configured !== 'string' || configured.trim().length === 0) {
      throw new Error('JWT_SECRET environment variable is required in production.');
    }
    if (configured.length < MIN_PROD_SECRET_LENGTH) {
      throw new Error(`JWT_SECRET must be at least ${MIN_PROD_SECRET_LENGTH} characters in production.`);
    }
    return new TextEncoder().encode(configured);
  }

  const secret = typeof configured === 'string' && configured.trim().length > 0
    ? configured
    : DEV_JWT_SECRET;
  return new TextEncoder().encode(secret);
}

/**
 * Sign a 7-day HS256 session JWT with the resolved secret.
 */
export async function signSessionToken(payload) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('7d')
    .sign(getJwtSecret());
}

/**
 * Verify a session JWT and return its payload, or null if invalid/expired.
 * Configuration errors (missing/short production JWT_SECRET) still throw.
 */
export async function verifySessionToken(token) {
  const secret = getJwtSecret();
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret);
    return payload;
  } catch {
    return null;
  }
}
