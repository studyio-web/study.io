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
    return NextResponse.redirect(new URL('/', request.url));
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

  // Allow search engine crawlers (including mobile-first Googlebot-Smartphone) to index public pages without 307 redirects
  const isSearchCrawler = /Googlebot|AdsBot-Google|Mediapartners-Google|bingbot|Slurp|DuckDuckBot|Baiduspider|YandexBot|Applebot/i.test(userAgent);

  // 3. Mobile web restriction check:
  // Standard mobile web browsers without 'StudyIoNativeApp' can view the shared landing page at / and /privacy,
  // with Download APK only (no login option on mobile web). Direct navigation to app routes redirects to /.
  if (isMobile && !isNativeApp && !isSearchCrawler && pathname !== '/' && pathname !== '/privacy') {
    return NextResponse.redirect(new URL('/', request.url));
  }

  // 4. Allow client-side auth hydration on /dashboard, /premium, /recap, and /
  // without blocking SSR on remote supabase.auth.getUser() or looping between /login and /dashboard.
  return NextResponse.next();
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
