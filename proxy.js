import { NextResponse } from 'next/server';
import { verifySessionToken } from './lib/jwt';
import { isDemoModeEnabled } from './lib/demo';
import { getMiddlewareRedirect } from './lib/route-guard';

export async function proxy(req) {
  const token = req.cookies.get('rti_session')?.value;
  const payload = await verifySessionToken(token);
  const redirectPath = getMiddlewareRedirect(
    req.nextUrl.pathname,
    payload,
    isDemoModeEnabled()
  );
  if (redirectPath) {
    const url = req.nextUrl.clone();
    if (redirectPath === '/login') {
      url.searchParams.set('next', req.nextUrl.pathname);
    } else {
      url.search = '';
    }
    url.pathname = redirectPath;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/dashboard/:path*', '/submit/:path*', '/application/:path*'],
};
