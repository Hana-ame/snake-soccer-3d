// ==================== Service Worker：PWA 离线应用外壳 ====================
// 策略：
//   - 页面导航：网络优先，断网回退缓存（在线时总能看到最新版本）
//   - 同源静态资源：网络优先，断网回退缓存（在线时立即拿到新版本，不再因 stale-while-revalidate 延迟一整个版本）
//   - CDN 依赖脚本/字体：缓存优先（离线也能打开游戏）
//   - 其它跨域请求（如 PeerJS 信令服务器）：完全放行，不缓存

const CACHE_VERSION = 'v28';
const CACHE_NAME = `snake-soccer-3d-${CACHE_VERSION}`;

const APP_SHELL = [
  './',
  './index.html',
  './styles/main.css',
  './manifest.webmanifest',
  './src/main.js',
  './src/config.js',
  './src/state.js',
  './src/audio.js',
  './src/scene.js',
  './src/entities.js',
  './src/physics.js',
  './src/network.js',
  './src/ui.js',
  './src/ai.js',
  './src/pwa.js',
  './src/mobile.js',
  './vendor/tailwindcss.js',
  './vendor/three.min.js',
  './vendor/peerjs.min.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

const CDN_HOSTS = new Set([
  'cdn.tailwindcss.com',
  'cdnjs.cloudflare.com',
  'unpkg.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
]);

// 第三方核心依赖：激活后由页面发消息触发后台预热缓存（不阻塞 Service Worker 安装/激活）
const CDN_PRECACHE = [
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;900&display=swap'
];

function scopeUrl(path) {
  return new URL(path, self.registration.scope).href;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // 逐项缓存：单个资源失败不会导致整个 Service Worker 安装失败
    await Promise.allSettled(APP_SHELL.map(async path => {
      const url = scopeUrl(path);
      const res = await fetch(url, { cache: 'reload' });
      if (res && (res.ok || res.type === 'opaque')) await cache.put(url, res);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter(key => key.startsWith('snake-soccer-3d-') && key !== CACHE_NAME)
        .map(key => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data.type === 'WARM_CDN') event.waitUntil(warmCdnCache());
});

async function warmCdnCache() {
  const cache = await caches.open(CACHE_NAME);
  await Promise.allSettled(CDN_PRECACHE.map(async url => {
    if (await cache.match(url)) return;
    const options = { mode: 'no-cors', cache: 'force-cache' };
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) options.signal = AbortSignal.timeout(12000);
    const res = await fetch(url, options);
    if (res && (res.ok || res.type === 'opaque')) await cache.put(url, res);
  }));
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_) {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  if (url.origin === self.location.origin) {
    if (req.mode === 'navigate') {
      event.respondWith(networkFirstNavigation(req));
    } else {
      event.respondWith(networkFirstAsset(req));
    }
    return;
  }

  if (CDN_HOSTS.has(url.hostname)) {
    event.respondWith(cacheFirstCrossOrigin(req));
  }
});

async function networkFirstNavigation(req) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const fresh = await fetch(req, { cache: 'no-cache' });
    if (fresh && fresh.ok) {
      cache.put(scopeUrl('./index.html'), fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch (_) {
    const cached =
      (await cache.match(req, { ignoreSearch: true })) ||
      (await cache.match(scopeUrl('./index.html'))) ||
      (await cache.match(scopeUrl('./')));
    if (cached) return cached;
    return new Response('当前处于离线状态，请联网后再打开一次。', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

async function fetchWithTimeout(input, init = {}, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => { try { controller.abort(); } catch (_) {} }, timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function networkFirstAsset(req) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const fresh = await fetchWithTimeout(req, { cache: 'no-cache' }, 4000);
    if (fresh && fresh.ok) cache.put(req, fresh.clone()).catch(() => {});
    return fresh;
  } catch (_) {
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

async function cacheFirstCrossOrigin(req) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(req);
  if (cached) return cached;

  const res = await fetchWithTimeout(req, {}, 8000);
  if (res && (res.ok || res.type === 'opaque')) {
    cache.put(req, res.clone()).catch(() => {});
  }
  return res;
}
