/* حافظ service worker — offline first */
var CACHE = 'hafez-v2.38.63-a34c2658';
var ASSETS = [
  './', 'index.html', 'styles.css', 'app.js', 'decks.js', 'readings.js', 'dict-freedict.js',
  'manifest.webmanifest', 'cairo-arabic.woff2', 'cairo-latin.woff2',
  'icon-192.png', 'icon-512.png', 'icon-180.png'
];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(ASSETS.map(function (u) {
      return c.add(new Request(u, { cache: 'reload' })).catch(function () {});
    }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.map(function (k) {
      // بنمسح كاش حافظ بس — نفس الـorigin فيه تطبيقات تانية ومسح كاشها بيكسر الأوفلاين عندها
      if (k !== CACHE && k.indexOf('hafez-') === 0) return caches.delete(k);
    }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req, { cache: 'no-cache' }).then(function (res) {
        if (!url.search) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
        return res;
      }).catch(function () {
        return caches.match(req).then(function (r) { return r || caches.match('index.html'); });
      })
    );
    return;
  }
  // network-first للملفات الأساسية: المستخدم بيشوف النسخة الجديدة من أول فتحة، والكاش شبكة أمان للأوفلاين
  e.respondWith(
    new Promise(function (resolve) {
      var done = false;
      var fallback = function () {
        if (done) return;
        done = true;
        caches.match(req).then(function (hit) { resolve(hit || Response.error()); });
      };
      var timer = setTimeout(fallback, 2500);
      fetch(req).then(function (res) {
        if (done) { return; }
        done = true;
        clearTimeout(timer);
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
        }
        resolve(res);
      }).catch(function () { clearTimeout(timer); fallback(); });
    })
  );
});

/* الضغط على التذكير اليومي بيفتح التطبيق */
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var target = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) { if ('focus' in list[i]) return list[i].focus(); }
    if (self.clients.openWindow) return self.clients.openWindow(target);
  }));
});
