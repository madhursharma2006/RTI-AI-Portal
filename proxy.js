import { NextResponse } from 'next/server';
import { verifySessionToken } from './lib/jwt';
import { isDemoModeEnabled } from './lib/demo';
import { getMiddlewareRedirect } from './lib/route-guard';
import { pgRepo } from './lib/pg-repo';
import { resolveSessionUser } from './lib/session';
import { getSafeRedirectPath } from './lib/redirect';
import { logSanitizedDbError } from './lib/pg-errors';

export async function proxy(req) {
  const token = req.cookies.get('rti_session')?.value;
  const payload = await verifySessionToken(token);
  let redirectPath = getMiddlewareRedirect(
    req.nextUrl.pathname,
    payload,
    isDemoModeEnabled()
  );

  if (!redirectPath && payload?.uid) {
    try {
      const dbUser = await pgRepo.findUserById(payload.uid);
      const activeUser = await resolveSessionUser(token, dbUser);
      if (!activeUser) {
        redirectPath = '/login';
      } else if (req.nextUrl.pathname.startsWith('/submit') && activeUser.role !== 'citizen') {
        redirectPath = '/dashboard';
      }
    } catch (err) {
      logSanitizedDbError('proxy-session', err);
    }
  }

  if (redirectPath) {
    const url = req.nextUrl.clone();
    if (redirectPath === '/login') {
      const safeNext = getSafeRedirectPath(`${req.nextUrl.pathname}${req.nextUrl.search}`, '/dashboard');
      url.search = '';
      url.searchParams.set('next', safeNext);
    } else {
      url.search = '';
    }
    url.pathname = redirectPath;
    const res = NextResponse.redirect(url);
    if (redirectPath === '/login' && token) {
      res.cookies.delete('rti_session');
    }
    return res;
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/dashboard/:path*', '/submit/:path*', '/application/:path*', '/appeals/:path*', '/notifications/:path*', '/profile/:path*'],
};
