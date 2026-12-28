/* ===========================================================
 * Service Worker
 * - 预缓存仅保留页面外壳（HTML 首页、离线页、3 个 CSS、2 个 JS），约 170 KB（原 640 KB）
 * - 缓存名称带版本号；激活时清理旧命名空间与历史遗留缓存
 * - 运行时缓存上限 80 条，超出淘汰最旧
 * - 只拦截同源 GET；不拦截第三方（GA / 百度 / Disqus / 广告等）
 * - 去掉 cache-bust 查询串：依赖 GitHub Pages 的 ETag / Last-Modified 做条件请求
 * - 保留 GitHub Pages 目录缺斜杠的跳转修正与导航更新提示
 * ========================================================== */
const VERSION = 'v2';
const CACHE_PREFIX = 'asa-';
const PRECACHE = CACHE_PREFIX + 'precache-' + VERSION;
const RUNTIME = CACHE_PREFIX + 'runtime-' + VERSION;
const MAX_RUNTIME_ENTRIES = 80;

const PRECACHE_LIST = [
  '/',
  '/offline.html',
  '/css/bootstrap.min.css',
  '/css/hux-blog.min.css',
  '/css/icons.css',
  '/js/app.js',
  '/js/snackbar.js'
];

/* 上游主题遗留的缓存名，激活时一并清理 */
const LEGACY_CACHES = [
  'precache-v1', 'runtime', 'main-precache-v1', 'main-runtime', 'main-precache-then-runtime'
];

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

function notifyClients(message) {
  return self.clients.matchAll().then(function (clients) {
    clients.forEach(function (client) { client.postMessage(message); });
  });
}

/* 内容变化提示：比较 Last-Modified，不同则通知页面弹出刷新提示 */
function revalidate(cached, fresh) {
  if (!cached || !fresh) return undefined;
  var a = cached.headers.get('last-modified');
  var b = fresh.headers.get('last-modified');
  if (a !== b) return notifyClients({ command: 'UPDATE_FOUND', url: fresh.url });
  return undefined;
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
  var network = fetch(req).then(function (resp) {
    if (resp && resp.ok) {
      var copy = resp.clone();
      caches.open(RUNTIME).then(function (cache) {
        return cache.put(cacheKey, copy).then(function () { return trimRuntime(RUNTIME); });
      });
    }
    return resp;
  });

  event.respondWith(
    caches.match(cacheKey).then(function (cached) {
      if (cached) {
        /* stale-while-revalidate：先返回缓存，后台更新 */
        event.waitUntil(network.catch(function () { /* offline: ignore */ }));
        if (isNavigation(req)) {
          event.waitUntil(network.then(function (fresh) { return revalidate(cached, fresh); }).catch(function () { /* ignore */ }));
        }
        return cached;
      }
      return network.catch(function () {
        return caches.match('/offline.html');
      });
    })
  );
});
