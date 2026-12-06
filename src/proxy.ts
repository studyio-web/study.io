import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { getMobileOAuthBounceHtml } from './lib/mobileOAuthBounce';

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 1. Explicitly allow the /auth/callback route to execute without enforcing session checks
  if (request.nextUrl.pathname.startsWith('/auth/callback')) {
    return NextResponse.next();
  }

  // Other authentication, static verification, APK downloads, and API route bypasses:
  if (
    pathname.startsWith('/auth') ||
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/api') ||
    pathname.startsWith('/privacy') ||
    pathname.startsWith('/.well-known') ||
    pathname.startsWith('/google') ||
    pathname.endsWith('.html') ||
    pathname.endsWith('.apk') ||
    pathname.startsWith('/studyio') ||
    pathname.startsWith('/study.io') ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml'
  ) {
    return NextResponse.next();
  }

  // 2. Mobile detection and native app bypass check:
  // Read user-agent header. Check for 'StudyIoNativeApp' (Capacitor native app)
  const userAgent = request.headers.get('user-agent') || '';
  const isNativeApp = userAgent.includes('StudyIoNativeApp') || /StudyIoNativeApp/i.test(userAgent);
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent);

  // If user agent includes 'StudyIoNativeApp', it MUST bypass the mobile block completely.
  // If navigating to /mobile-restricted while in the native app, immediately redirect to /dashboard
  if (pathname === '/mobile-restricted') {
    if (isNativeApp) {
      return NextResponse.redirect(new URL('/dashboard', request.url));
    }
    return NextResponse.next();
  }

  // Intercept any OAuth redirect with code/tokens arriving at mobile browser outside native app
  // Immediately bounce user back to Capacitor native app without consuming PKCE code or hitting download block
  const code = request.nextUrl.searchParams.get('code');
  const hasAuthTokens = Boolean(
    code ||
    request.nextUrl.searchParams.has('access_token') ||
    request.nextUrl.searchParams.has('refresh_token')
  );

  if (hasAuthTokens && isMobile && !isNativeApp) {
    const deepLinkUrl = code
      ? `com.studyio.app://auth?code=${encodeURIComponent(code)}`
      : `com.studyio.app://auth${request.nextUrl.search}`;

    return new NextResponse(getMobileOAuthBounceHtml(deepLinkUrl), {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  }

  // 3. Mobile web restriction check:
  // Standard mobile web browsers without 'StudyIoNativeApp' can view the public landing page at / and /privacy,
  // but direct navigation to app routes redirects to /mobile-restricted
  if (isMobile && !isNativeApp && pathname !== '/' && pathname !== '/privacy') {
    return NextResponse.redirect(new URL('/mobile-restricted', request.url));
  }

  // 4. Protected route SSR gate (skip blocking remote auth lookup on /login)
  const hasSupabaseCookie = request.cookies
    .getAll()
    .some((c) => c.name.startsWith('sb-') || c.name.includes('auth-token'));

  const isRootWithCookie = pathname === '/' && !hasAuthTokens && hasSupabaseCookie;
  const needsServerAuthCheck =
    isRootWithCookie ||
    pathname.startsWith('/dashboard') ||
    pathname.startsWith('/premium') ||
    pathname.startsWith('/recap');

  if (!needsServerAuthCheck) {
    return NextResponse.next();
  }

  if (!hasSupabaseCookie) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return response;
  }

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        response = NextResponse.next({
          request,
        });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  // Refresh auth token for protected SSR/client routes
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (isRootWithCookie) {
    if (user) {
      const redirectResp = NextResponse.redirect(new URL('/dashboard', request.url));
      response.cookies.getAll().forEach((c) => {
        redirectResp.cookies.set(c);
      });
      return redirectResp;
    }
    return response;
  }

  if (!user) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  return response;
}

export default proxy;

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public files (images, audio, verification html, sitemaps, robots, etc.)
     */
    '/((?!_next/static|_next/image|favicon.ico|google.*\\.html|.*\\.(?:svg|png|jpg|jpeg|gif|webp|mp3|wav|ogg|html|txt|xml|apk)$).*)',
  ],
};
