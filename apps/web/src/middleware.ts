import { NextResponse, type NextRequest } from 'next/server';

// Cheap edge redirect based on cookie presence only. The API still verifies every request;
// this just avoids flashing the dashboard shell to signed-out visitors.
const APP = ['/dashboard', '/w/', '/admin', '/invite/'];
const AUTH = ['/login', '/register', '/forgot-password'];

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const signedIn = req.cookies.has('cos_at');
  // "/" is the public landing page for everyone (it's the link used in marketing); signed-in visitors get an "Open dashboard" button.
  if (!signedIn && APP.some((p) => pathname.startsWith(p))) {
    const url = new URL('/login', req.url);
    url.searchParams.set('next', pathname + search);
    return NextResponse.redirect(url);
  }
  if (signedIn && AUTH.includes(pathname) && !req.nextUrl.searchParams.has('next')) return NextResponse.redirect(new URL('/dashboard', req.url));
  return NextResponse.next();
}

export const config = { matcher: ['/login', '/register', '/forgot-password', '/dashboard/:path*', '/w/:path*', '/admin/:path*', '/invite/:path*'] };
