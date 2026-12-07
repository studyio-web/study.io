/**
 * study.io Service Worker (v5)
 * - Offline App Shell & Static Asset Caching
 * - Android WebView Airplane Mode Support
 * - Background Timer Tracking & Persistent Notifications
 * - Versioned Cache Purging & Skip Waiting Update Cycle
 */

const SHELL_CACHE_NAME  = 'studyio-shell-v12';
const STATIC_CACHE_NAME = 'studyio-static-v12';
const API_CACHE_NAME    = 'studyio-api-v12';

const CURRENT_CACHES = [SHELL_CACHE_NAME, STATIC_CACHE_NAME, API_CACHE_NAME];

function toCacheableResponse(res) {
  if (!res) return res;
  if (!res.redirected) return res.clone();
  return new Response(res.clone().body, {
    status: res.status || 200,
    statusText: res.statusText || 'OK',
    headers: new Headers(res.headers),
  });
}

function fetchWithTimeout(request, timeoutMs) {
  if (typeof AbortController === 'undefined') {
    return fetch(request);
  }
  const controller = new AbortController();
  const tid = setTimeout(function() { controller.abort(); }, timeoutMs || 4500);
  return fetch(request, { signal: controller.signal }).finally(function() {
    clearTimeout(tid);
  });
}

const NOTIF_TAG = 'studyio-timer-running';
const ICON      = '/icon-192.png';
const BADGE     = '/icon-192.png';

const PRECACHE_SHELL = [
  '/',
  '/dashboard',
  '/manifest.webmanifest',
  '/favicon.ico',
  '/favicon.svg',
  '/logo.png',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
];

const PRECACHE_STATIC = [
  // Rank badges (all 23 tiers in both /images/ranks/ and /ranks/ webp + png)
  '/images/ranks/bronze-1.webp', '/images/ranks/bronze-1.png',
  '/images/ranks/bronze-2.webp', '/images/ranks/bronze-2.png',
  '/images/ranks/bronze-3.webp', '/images/ranks/bronze-3.png',
  '/images/ranks/bronze-4.webp', '/images/ranks/bronze-4.png',
  '/images/ranks/silver-1.webp', '/images/ranks/silver-1.png',
  '/images/ranks/silver-2.webp', '/images/ranks/silver-2.png',
  '/images/ranks/silver-3.webp', '/images/ranks/silver-3.png',
  '/images/ranks/silver-4.webp', '/images/ranks/silver-4.png',
  '/images/ranks/gold-1.webp', '/images/ranks/gold-1.png',
  '/images/ranks/gold-2.webp', '/images/ranks/gold-2.png',
  '/images/ranks/gold-3.webp', '/images/ranks/gold-3.png',
  '/images/ranks/gold-4.webp', '/images/ranks/gold-4.png',
  '/images/ranks/platinum-1.webp', '/images/ranks/platinum-1.png',
  '/images/ranks/platinum-2.webp', '/images/ranks/platinum-2.png',
  '/images/ranks/platinum-3.webp', '/images/ranks/platinum-3.png',
  '/images/ranks/platinum-4.webp', '/images/ranks/platinum-4.png',
  '/images/ranks/diamond-1.webp', '/images/ranks/diamond-1.png',
  '/images/ranks/diamond-2.webp', '/images/ranks/diamond-2.png',
  '/images/ranks/diamond-3.webp', '/images/ranks/diamond-3.png',
  '/images/ranks/diamond-4.webp', '/images/ranks/diamond-4.png',
  '/images/ranks/champion.webp', '/images/ranks/champion.png',
  '/images/ranks/master.webp', '/images/ranks/master.png',
  '/images/ranks/grandmaster.webp', '/images/ranks/grandmaster.png',
  '/ranks/bronze-1.webp', '/ranks/bronze-2.webp', '/ranks/bronze-3.webp', '/ranks/bronze-4.webp',
  '/ranks/silver-1.webp', '/ranks/silver-2.webp', '/ranks/silver-3.webp', '/ranks/silver-4.webp',
  '/ranks/gold-1.webp', '/ranks/gold-2.webp', '/ranks/gold-3.webp', '/ranks/gold-4.webp',
  '/ranks/platinum-1.webp', '/ranks/platinum-2.webp', '/ranks/platinum-3.webp', '/ranks/platinum-4.webp',
  '/ranks/diamond-1.webp', '/ranks/diamond-2.webp', '/ranks/diamond-3.webp', '/ranks/diamond-4.webp',
  '/ranks/champion.webp', '/ranks/master.webp', '/ranks/grandmaster.webp',
  // Avatars (scholars, adventurers, cybernetic, sigils, premium)
  '/images/avatars/scholars/sage1.webp', '/images/avatars/scholars/cipher.webp',
  '/images/avatars/scholars/aura.webp', '/images/avatars/scholars/raven.webp',
  '/images/avatars/scholars/atlas.webp', '/images/avatars/scholars/zenith.webp',
  '/images/avatars/scholars/orion.webp', '/images/avatars/scholars/lyra.webp',
  '/images/avatars/scholars/kaelen.webp', '/images/avatars/scholars/nova.webp',
  '/images/avatars/scholars/vesper.webp', '/images/avatars/scholars/rowan.webp',
  '/images/avatars/adventurers/alchemist.webp', '/images/avatars/adventurers/novelist.webp',
  '/images/avatars/adventurers/tactician.webp', '/images/avatars/adventurers/oracle.webp',
  '/images/avatars/adventurers/vanguard.webp', '/images/avatars/adventurers/chronos.webp',
  '/images/avatars/adventurers/shinobi.webp', '/images/avatars/adventurers/sorcerer.webp',
  '/images/avatars/adventurers/paladin.webp', '/images/avatars/adventurers/ranger.webp',
  '/images/avatars/adventurers/glitch.webp', '/images/avatars/adventurers/explorer.webp',
  '/images/avatars/cybernetic/quantum-core.svg', '/images/avatars/cybernetic/cyber-zen.svg',
  '/images/avatars/cybernetic/neuro-byte.svg', '/images/avatars/cybernetic/echo-protocol.svg',
  '/images/avatars/cybernetic/matrix-soul.svg', '/images/avatars/cybernetic/axiom.svg',
  '/images/avatars/sigils/focus.svg', '/images/avatars/sigils/catalyst.svg',
  '/images/avatars/sigils/vector.svg', '/images/avatars/sigils/prism.svg',
  '/images/avatars/sigils/eclipse.svg', '/images/avatars/sigils/nexus-orbit.svg',
  '/images/avatars/sigils/hypercube.svg', '/images/avatars/sigils/monolith.svg',
  '/images/avatars/premium/arcane-scholar.png', '/images/avatars/premium/astral-monk.png',
  '/images/avatars/premium/cyber-librarian.png', '/images/avatars/premium/alchemist.png',
  '/images/avatars/premium/dragon-sage.png', '/images/avatars/premium/moon-oracle.png',
  '/images/avatars/premium/phoenix-archivist.png', '/images/avatars/premium/crystal-mage.png',
  '/images/avatars/premium/clockwork-inventor.png', '/images/avatars/premium/void-walker.png',
  '/images/avatars/premium/samurai-scholar.png', '/images/avatars/premium/celestial-cartographer.png',
];

let state = {
  running:   false,
  startTime: null,   // epoch anchor in ms
  elapsed:   0,      // used only when paused
  subject:   '',
  mode:      'stopwatch',
  target:    null,
};

let notifInterval = null;

// ─── Helpers ────────────────────────────────────────────────────────────────

function pad(n) { return String(n).padStart(2, '0'); }

function formatTime(totalSeconds) {
  const s = Math.max(0, totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return h + 'h ' + pad(m) + 'm ' + pad(sec) + 's';
  return pad(m) + ':' + pad(sec);
}

function getLiveElapsed() {
  if (state.running && state.startTime !== null) {
    return Math.floor((Date.now() - state.startTime) / 1000);
  }
  return state.elapsed;
}

// ─── Notification ────────────────────────────────────────────────────────────

async function showNotif() {
  try {
    const elapsed = getLiveElapsed();
    const subject = state.subject || 'Study Session';
    let title, body;

    if ((state.mode === 'countdown' || state.mode === 'pomodoro') && state.target) {
      const remaining = Math.max(0, state.target - elapsed);
      const emoji = state.mode === 'pomodoro' ? '🍅' : '⏱';
      title = emoji + ' ' + formatTime(remaining) + ' remaining';
      body  = (state.mode === 'pomodoro' ? 'Pomodoro • ' : 'Countdown • ') + subject;
    } else {
      title = '📚 ' + formatTime(elapsed) + ' elapsed';
      body  = 'Studying: ' + subject;
    }

    await self.registration.showNotification(title, {
      body,
      icon:             ICON,
      badge:            BADGE,
      tag:              NOTIF_TAG,
      renotify:         true,
      requireInteraction: true,
      sticky:           true,
      silent:           true,
      actions: [
        { action: 'open',  title: '📖 Open App' },
        { action: 'pause', title: '⏸ Pause' },
      ],
      data: { url: '/' },
    });
  } catch (e) {
    console.warn('[SW] showNotif error:', e);
  }
}

async function clearNotif() {
  try {
    const ns = await self.registration.getNotifications({ tag: NOTIF_TAG });
    ns.forEach(function(n) { n.close(); });
  } catch (e) {}
}

function startLoop() {
  stopLoop();
  showNotif();
  notifInterval = setInterval(function() {
    if (state.running) {
      showNotif();
    } else {
      stopLoop();
    }
  }, 1000);
}

function stopLoop() {
  if (notifInterval !== null) {
    clearInterval(notifInterval);
    notifInterval = null;
  }
}

// ─── Lifecycle: Install & Activate ──────────────────────────────────────────

self.addEventListener('install', function(event) {
  self.skipWaiting();
  event.waitUntil(
    (async function() {
      // 1. Precache App Shell (unwrap redirects cleanly so cache.put never rejects)
      try {
        const shellCache = await caches.open(SHELL_CACHE_NAME);
        await Promise.allSettled(
          PRECACHE_SHELL.map(function(url) {
            return fetch(url, { credentials: 'include' })
              .then(function(res) {
                if (res && res.status === 200) {
                  return shellCache.put(url, toCacheableResponse(res));
                }
              })
              .catch(function(err) {
                console.warn('[SW Precache] Shell item skipped:', url, err);
              });
          })
        );
      } catch (err) {
        console.warn('[SW Precache] Shell cache open failed:', err);
      }

      // 2. Precache Rank Badges & Static Assets
      try {
        const staticCache = await caches.open(STATIC_CACHE_NAME);
        await Promise.allSettled(
          PRECACHE_STATIC.map(function(url) {
            return staticCache.add(url).catch(function(err) {
              console.warn('[SW Precache] Static item skipped:', url, err);
            });
          })
        );
      } catch (err) {
        console.warn('[SW Precache] Static cache open failed:', err);
      }
    })()
  );
});

self.addEventListener('activate', function(event) {
  event.waitUntil(
    caches.keys().then(function(keys) {
      return Promise.all(
        keys.map(function(key) {
          if (!CURRENT_CACHES.includes(key)) {
            console.log('[SW] Purging outdated cache:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(function() {
      return self.clients.claim();
    })
  );
});

// ─── Message Handler ────────────────────────────────────────────────────────

self.addEventListener('message', function(event) {
  var d = event.data;
  if (!d || !d.type) return;

  switch (d.type) {
    case 'SKIP_WAITING':
      self.skipWaiting();
      break;

    case 'CACHE_CURRENT_ASSETS':
      (async function() {
        try {
          var assetUrls = Array.isArray(d.urls) ? d.urls : [];
          var shellUrls = Array.isArray(d.shellUrls) ? d.shellUrls : ['/'];
          if (assetUrls.length > 0) {
            var staticCache = await caches.open(STATIC_CACHE_NAME);
            await Promise.allSettled(
              assetUrls.map(function(assetUrl) {
                return staticCache.match(assetUrl).then(function(hit) {
                  if (hit) return hit;
                  return fetch(assetUrl).then(function(res) {
                    if (res && res.status === 200) {
                      return staticCache.put(assetUrl, toCacheableResponse(res));
                    }
                  });
                });
              })
            );
          }
          if (shellUrls.length > 0) {
            var shellCache = await caches.open(SHELL_CACHE_NAME);
            await Promise.allSettled(
              shellUrls.map(function(sUrl) {
                return fetch(sUrl, { credentials: 'include' }).then(function(res) {
                  if (res && res.status === 200) {
                    var clean = toCacheableResponse(res);
                    if (sUrl === '/dashboard') {
                      var rootCopy = clean.clone();
                      return Promise.all([
                        shellCache.put('/dashboard', clean),
                        shellCache.put('/', rootCopy),
                      ]);
                    }
                    return shellCache.put(sUrl, clean);
                  }
                });
              })
            );
          }
        } catch (e) {}
      })();
      break;

    case 'TIMER_START':
      state = {
        running:   true,
        startTime: d.startTime || Date.now(),
        elapsed:   0,
        subject:   d.subject || '',
        mode:      d.mode || 'stopwatch',
        target:    d.target || null,
      };
      startLoop();
      break;

    case 'TIMER_RESUME':
      state.running   = true;
      state.startTime = d.startTime || Date.now();
      if (d.subject) state.subject = d.subject;
      startLoop();
      break;

    case 'TIMER_PAUSE':
      state.running   = false;
      state.startTime = null;
      if (d.elapsed !== undefined) state.elapsed = d.elapsed;
      stopLoop();
      (async function() {
        try {
          await self.registration.showNotification('⏸ Timer Paused — ' + formatTime(state.elapsed), {
            body:               'Studying: ' + (state.subject || 'Study Session'),
            icon:               ICON,
            badge:              BADGE,
            tag:                NOTIF_TAG,
            renotify:           true,
            requireInteraction: true,
            sticky:             true,
            silent:             true,
            actions: [
              { action: 'open',   title: '📖 Open App' },
              { action: 'resume', title: '▶ Resume' },
            ],
            data: { url: '/' },
          });
        } catch(e) {}
      })();
      break;

    case 'TIMER_STOP':
      state.running   = false;
      state.startTime = null;
      state.elapsed   = 0;
      stopLoop();
      clearNotif();
      break;

    case 'TIMER_TICK':
      if (d.startTime !== undefined) state.startTime = d.startTime;
      if (d.subject) state.subject = d.subject;
      break;

    case 'APP_HIDDEN':
      if (state.running && notifInterval === null) startLoop();
      break;

    case 'APP_VISIBLE':
      break;

    case 'PING':
      if (event.ports && event.ports[0]) event.ports[0].postMessage({ type: 'PONG' });
      break;

    case 'SHOW_NUDGE_NOTIFICATION':
      (async function() {
        try {
          await self.registration.showNotification('Focus Nudge', {
            body: (d.senderUsername || 'A scholar') + ' nudged you to focus in study.io!',
            icon: ICON,
            badge: BADGE,
            tag: 'studyio-nudge-' + Date.now(),
            renotify: true,
            vibrate: [300, 150, 300],
            data: { url: d.url || '/' },
          });
        } catch(e) {}
      })();
      break;
  }
});

// ─── Notification Click ─────────────────────────────────────────────────────

self.addEventListener('notificationclick', function(event) {
  event.notification.close();

  if (event.action === 'pause') {
    self.clients.matchAll({ type: 'window' }).then(function(clients) {
      clients.forEach(function(c) { c.postMessage({ type: 'SW_PAUSE_TIMER' }); });
    });
    return;
  }

  if (event.action === 'resume') {
    self.clients.matchAll({ type: 'window' }).then(function(clients) {
      clients.forEach(function(c) { c.postMessage({ type: 'SW_RESUME_TIMER' }); });
    });
    return;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(clients) {
      var found = clients.find(function(c) {
        return c.url.indexOf(self.registration.scope) !== -1;
      });
      if (found) return found.focus();
      return self.clients.openWindow('/');
    })
  );
});

self.addEventListener('notificationclose', function(event) {
  if (state && state.running) {
    showNotif();
  }
});

// ─── Fetch Handling: Cache Strategies ───────────────────────────────────────

const STATIC_ASSET_REGEX = /\.(js|css|woff|woff2|ttf|otf|png|jpg|jpeg|gif|svg|webp|ico|mp3|ogg|wav|json)$/i;

self.addEventListener('fetch', function(event) {
  // Only intercept GET requests
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // Bypass Auth, Supabase DB/RPC, Payments (Razorpay), and WebSockets
  if (
    url.hostname.includes('supabase.co') ||
    url.hostname.includes('razorpay.com') ||
    url.pathname.startsWith('/auth/') ||
    url.pathname.startsWith('/api/billing/') ||
    url.pathname.startsWith('/api/razorpay/') ||
    url.pathname.startsWith('/api/verify-payment') ||
    url.protocol.startsWith('ws')
  ) {
    return;
  }

  // 1. Navigation Requests (App Shell - Network-First with Cache Fallback)
  // Ensures Android WebView in airplane mode loading from Vercel URL displays the app shell
  if (event.request.mode === 'navigate' || event.request.destination === 'document') {
    event.respondWith(
      fetchWithTimeout(event.request, 4500)
        .then(function(networkResponse) {
          if (networkResponse && networkResponse.status === 200) {
            var cacheCopy1 = toCacheableResponse(networkResponse);
            var cacheCopy2 = (url.pathname === '/' || url.pathname === '/dashboard') ? cacheCopy1.clone() : null;
            var cacheCopy3 = (url.pathname === '/' || url.pathname === '/dashboard') ? cacheCopy1.clone() : null;
            caches.open(SHELL_CACHE_NAME).then(function(cache) {
              cache.put(event.request, cacheCopy1);
              if (cacheCopy2 && cacheCopy3) {
                cache.put('/', cacheCopy2);
                cache.put('/dashboard', cacheCopy3);
              }
            });
          }
          return networkResponse;
        })
        .catch(function() {
          // Network failed (offline / airplane mode): return cached app shell
          return caches.open(SHELL_CACHE_NAME).then(function(cache) {
            return cache.match(event.request, { ignoreSearch: true }).then(function(reqMatch) {
              if (reqMatch) return reqMatch;
              return cache.match('/dashboard', { ignoreSearch: true }).then(function(dashMatch) {
                if (dashMatch) return dashMatch;
                return cache.match('/', { ignoreSearch: true }).then(function(rootMatch) {
                  return rootMatch || Response.error();
                });
              });
            });
          });
        })
    );
    return;
  }

  // 1b. Next.js App Router RSC payloads (Network-First with Cache Fallback)
  if (url.origin === self.location.origin && (url.searchParams.has('_rsc') || event.request.headers.get('RSC') === '1')) {
    event.respondWith(
      fetchWithTimeout(event.request, 3500)
        .then(function(networkResponse) {
          if (networkResponse && networkResponse.status === 200) {
            var rscCopy = toCacheableResponse(networkResponse);
            caches.open(SHELL_CACHE_NAME).then(function(cache) {
              cache.put(event.request, rscCopy);
            });
          }
          return networkResponse;
        })
        .catch(function() {
          return caches.open(SHELL_CACHE_NAME).then(function(cache) {
            return cache.match(event.request).then(function(hit) {
              return hit || new Response('', { status: 200, headers: { 'Content-Type': 'text/x-component' } });
            });
          });
        })
    );
    return;
  }

  // 2. Static Assets (Cache-First)
  const isNextStatic = url.pathname.startsWith('/_next/static/');
  const isGoogleFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  const isStaticFile = STATIC_ASSET_REGEX.test(url.pathname);

  if (isNextStatic || isGoogleFont || isStaticFile) {
    event.respondWith(
      caches.open(STATIC_CACHE_NAME).then(function(cache) {
        return cache.match(event.request, { ignoreSearch: !isNextStatic }).then(function(cachedResponse) {
          if (cachedResponse) {
            return cachedResponse;
          }
          return fetch(event.request)
            .then(function(networkResponse) {
              if (networkResponse && networkResponse.status === 200) {
                cache.put(event.request, networkResponse.clone());
              }
              return networkResponse;
            })
            .catch(function() {
              return cachedResponse || Response.error();
            });
        });
      })
    );
    return;
  }

  // 3. API Reads (Network-First with Cache Fallback)
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(event.request)
        .then(function(networkResponse) {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(API_CACHE_NAME).then(function(cache) {
              cache.put(event.request, clone);
            });
          }
          return networkResponse;
        })
        .catch(function() {
          return caches.open(API_CACHE_NAME).then(function(cache) {
            return cache.match(event.request).then(function(hit) {
              return hit || Response.error();
            });
          });
        })
    );
    return;
  }
});
