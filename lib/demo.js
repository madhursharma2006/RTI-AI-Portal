import { DEPARTMENTS } from './departments.js';

const DEMO_CITIZEN_ID = 'u_citizen';
const DEMO_CITIZEN_EMAIL = 'citizen@example.com';
const DEMO_OFFICER_IDS = new Set(DEPARTMENTS.map((d) => `u_off_${d.id}`));
const DEMO_OFFICER_EMAILS = new Set(DEPARTMENTS.map((d) => `officer.${d.id}@gov.in`));

/**
 * Demo accounts are enabled in non-production environments and disabled by
 * default in production unless explicitly opted in via ENABLE_DEMO_ACCOUNTS=true.
 */
export function isDemoModeEnabled() {
  if (process.env.NODE_ENV !== 'production') return true;
  return process.env.ENABLE_DEMO_ACCOUNTS === 'true';
}

/**
 * Return true if an email matches any reserved seeded demo citizen or officer address.
 */
export function isReservedDemoEmail(email) {
  if (typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  return normalized === DEMO_CITIZEN_EMAIL || DEMO_OFFICER_EMAILS.has(normalized);
}

/**
 * Identify both newly marked demo users (isDemo: true) and legacy seeded
 * demo accounts without an isDemo property.
 */
export function isDemoUser(user) {
  if (!user || typeof user !== 'object') return false;
  if (user.isDemo === true) return true;

  const id = typeof user.id === 'string' ? user.id.trim() : '';
  if (id === DEMO_CITIZEN_ID || DEMO_OFFICER_IDS.has(id)) return true;
  if (isReservedDemoEmail(user.email)) return true;

  return false;
}

/**
 * Return demo login presets only when demo mode is active; returns null in
 * protected production so credentials are never rendered or bundled to clients.
 */
export function getDemoLoginPresets() {
  if (!isDemoModeEnabled()) return null;
  return {
    citizen: { email: DEMO_CITIZEN_EMAIL, password: 'citizen123' },
    officer: { email: 'officer.health@gov.in', password: 'officer123' },
    officerHint: `Officer emails: officer.<dept>@gov.in (${DEPARTMENTS.map((d) => d.id).join(', ')})`,
  };
}
