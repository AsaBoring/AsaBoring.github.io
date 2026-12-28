/* ===========================================================
 * Service Worker (v3)
 * - 页面导航（HTML）与 CSS/JS：网络优先，失败才回退缓存 —— 保证部署后首次访问即拿到新版
 * - 图片/字体/图标：缓存优先 + 后台更新（stale-while-revalidate）
 * - 预缓存仅页面外壳（离线页 + 3 个 CSS + 2 个 JS），约 100 KB
 * - 缓存名带版本号；激活时清理旧版本命名空间与上游遗留缓存
 * - 只拦截同源 GET；不拦截第三方（GA / 百度 / Disqus / 广告等）
 * - 去掉 cache-bust 查询串：依赖 GitHub Pages 的 ETag / Last-Modified 做条件请求
 * - 保留 GitHub Pages 目录缺斜杠的 308 修正
 * ========================================================== */
const VERSION = 'v3';
const CACHE_PREFIX = 'asa-';
const PRECACHE = CACHE_PREFIX + 'precache-' + VERSION;
const RUNTIME = CACHE_PREFIX + 'runtime-' + VERSION;
const MAX_RUNTIME_ENTRIES = 80;

const PRECACHE_LIST = [
  '/offline.html',
  '/css/bootstrap.min.css',
  '/css/hux-blog.min.css',
  '/css/icons.css',
  '/js/app.js',
  '/js/snackbar.js'
];

/* 旧版命名空间，激活时一并清理 */
const LEGACY_CACHES = [
  'precache-v1', 'runtime', 'main-precache-v1', 'main-runtime', 'main-precache-then-runtime',
  'asa-precache-v1', 'asa-runtime-v1', 'asa-precache-v2', 'asa-runtime-v2'
];

const STATIC_ASSET_RE = /\.(?:css|js|mjs)$/i;
const PASSIVE_ASSET_RE = /\.(?:png|jpe?g|webp|gif|svg|ico|woff2?|ttf|eot|otf|mp4|webm)$/i;

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(PRECACHE).then(function (cache) {
      return cache.addAll(PRECACHE_LIST);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(names.map(function (name) {
        if (name === PRECACHE || name === RUNTIME) return undefined;
        if (name.indexOf(CACHE_PREFIX) === 0 || LEGACY_CACHES.indexOf(name) !== -1) return caches.delete(name);
        return undefined;
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function isNavigation(req) {
  return req.mode === 'navigate' ||
    (req.method === 'GET' && (req.headers.get('accept') || '').indexOf('text/html') !== -1);
}

function hasExtension(req) {
  return /\.\w+$/.test(new URL(req.url).pathname);
}

function trimRuntime(name) {
  return caches.open(name).then(function (cache) {
    return cache.keys().then(function (keys) {
      if (keys.length > MAX_RUNTIME_ENTRIES) return cache.delete(keys[0]);
      return undefined;
    });
  });
}

function putRuntime(cacheKey, resp) {
  if (!resp || !resp.ok) return Promise.resolve();
  var copy = resp.clone();
  return caches.open(RUNTIME).then(function (cache) {
    return cache.put(cacheKey, copy).then(function () { return trimRuntime(RUNTIME); });
  }).catch(function () { /* quota / private mode: ignore */ });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // 第三方请求不拦截

  /* GitHub Pages 对 /dir?x 不会自动补斜杠，这里做 308 跳转 */
  if (isNavigation(req) && url.pathname.slice(-1) !== '/' && !hasExtension(req)) {
    url.pathname += '/';
    event.respondWith(Response.redirect(url.href, 308));
    return;
  }

  var cacheKey = req;

  /* 1) HTML 与 CSS/JS：网络优先，失败回退缓存 */
  if (isNavigation(req) || STATIC_ASSET_RE.test(url.pathname)) {
    event.respondWith(
      fetch(req).then(function (resp) {
        event.waitUntil(putRuntime(cacheKey, resp));
        return resp;
      }).catch(function () {
        return caches.match(cacheKey).then(function (cached) {
          if (cached) return cached;
          if (isNavigation(req)) return caches.match('/offline.html');
          return Response.error();
        });
      })
    );
    return;
  }

  /* 2) 图片/字体等被动资源：缓存优先 + 后台更新 */
  if (PASSIVE_ASSET_RE.test(url.pathname)) {
    event.respondWith(
      caches.match(cacheKey).then(function (cached) {
        var network = fetch(req).then(function (resp) {
          event.waitUntil(putRuntime(cacheKey, resp));
          return resp;
        });
        if (cached) {
          event.waitUntil(network.then(function () { /* refresh cache */ }).catch(function () {}));
          return cached;
        }
        return network.catch(function () { return Response.error(); });
      })
    );
    return;
  }

  /* 3) 其他同源请求（search.json、feed.xml 等）：网络优先，失败回退缓存 */
  event.respondWith(
    fetch(req).then(function (resp) {
      event.waitUntil(putRuntime(cacheKey, resp));
      return resp;
    }).catch(function () {
      return caches.match(cacheKey).then(function (cached) {
        return cached || Response.error();
      });
    })
  );
});
