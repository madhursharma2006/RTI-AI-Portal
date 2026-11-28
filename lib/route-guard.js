import { isDemoUser } from './demo.js';

/**
 * Determine whether a protected Next.js route should redirect based on the
 * verified JWT payload and current demo-mode flag.
 * Returns a destination path string, or null when access is allowed.
 */
export function getMiddlewareRedirect(pathname, payload, demoEnabled) {
  if (!payload || (!demoEnabled && isDemoUser({ id: payload.uid }))) {
    return '/login';
  }
  if (pathname.startsWith('/submit') && payload.role !== 'citizen') {
    return '/dashboard';
  }
  return null;
}
