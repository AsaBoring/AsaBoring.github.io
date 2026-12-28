/* ===========================================================
 * sw-registration.js
 * ===========================================================
 * 注册 Service Worker（离线缓存 + 版本更新提示）
 * ========================================================== */

var hadController = !!(navigator.serviceWorker && navigator.serviceWorker.controller);

function handleRegistration(registration) {
  registration.onupdatefound = function () {
    var installingWorker = registration.installing;
    if (!installingWorker) return;
    installingWorker.onstatechange = function () {
      if (installingWorker.state !== 'installed') return;
      if (navigator.serviceWorker.controller) {
        console.log('SW: updated');
      } else {
        console.log('SW: installed (first visit)');
        createSnackbar({
          message: '页面已缓存，可离线浏览',
          duration: 2500
        });
      }
    };
  };
}

if (navigator.serviceWorker) {
  navigator.serviceWorker
    .register('/sw.js')
    .then(function (registration) { handleRegistration(registration); })
    .catch(function (error) { console.log('ServiceWorker registration failed: ', error); });

  /* 旧版 SW 被新版替换后提示刷新（首次安装不提示） */
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (!hadController) return;
    hadController = false;
    createSnackbar({
      message: '站点已更新',
      actionText: '刷新',
      action: function () { location.reload(); }
    });
  });

  /* 兼容旧消息：页面收到 SW 主动通知时同样提示 */
  navigator.serviceWorker.onmessage = function (e) {
    var data = e.data || {};
    if (data.command === 'UPDATE_FOUND') {
      createSnackbar({
        message: '站点已更新',
        actionText: '刷新',
        action: function () { location.reload(); }
      });
    }
  };
}
