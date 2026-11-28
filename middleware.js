import { NextResponse } from 'next/server';
import { verifySessionToken } from './lib/jwt';

export async function middleware(req) {
  const token = req.cookies.get('rti_session')?.value;
  const payload = await verifySessionToken(token);
  if (!payload) {
    const url = req.nextUrl.clone();
    url.searchParams.set('next', req.nextUrl.pathname);
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/dashboard/:path*', '/submit/:path*', '/application/:path*'],
};
