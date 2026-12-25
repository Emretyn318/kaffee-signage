// Kaffee Schütz oynatıcı — service worker (sürüm 1.4.0)
//
// 1) Sayfa (kabuk): önce internetten dener (güncel sürüm), olmazsa cihazdaki kopyayı verir.
//    Böylece ekran internet yokken açılırsa da son oynatıcı yüklenir.
// 2) Medya (Supabase signage deposundaki resim ve videolar): önce cihazdaki kopya.
//    Her dosya bir kez tam iner, sonra hep cihazdan oynar; video için parça (Range) istekleri
//    cihazdaki kopyadan karşılanır. Dosya adları her yüklemede değiştiği için kopya eskimez;
//    kullanılmayan dosyaları oynatıcı sayfası siler (index.html → temizlik kuralı).
// 3) Sürüm: bu dosyadaki SURUM değişince tarayıcı yeni service worker'ı kurar; eski kabuk
//    kopyası silinir, medya kopyasına dokunulmaz.

var SURUM = '1.4.0';
var SHELL = 'sig-shell-v2';
var MEDIA = 'sig-media-v1';           // sayfayla ortak ad; değiştirilirse bütün videolar yeniden iner
var MEDIA_PREFIX = 'https://qeawswbursiypqovychg.supabase.co/storage/v1/object/public/signage/';

self.addEventListener('install', function () { self.skipWaiting(); });

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) {
        return k.indexOf('sig-shell-') === 0 && k !== SHELL;
      }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);

  if (req.url.indexOf(MEDIA_PREFIX) === 0) {
    e.respondWith(medya(req, url.origin + url.pathname));
    return;
  }

  if (url.origin !== self.location.origin) return;           // Supabase API vb.: dokunma
  if (url.pathname.indexOf('/kaffee-signage/player/') !== 0) return;
  e.respondWith(kabuk(req, url.origin + url.pathname));      // ?code=, ?t= parametresinden bağımsız
});

function kabuk(req, key) {
  return sure(fetch(req), 8000).then(function (res) {
    if (res && res.ok) {
      var copy = res.clone();
      caches.open(SHELL).then(function (c) { return c.put(key, copy); }).catch(function () {});
    }
    return res;
  }).catch(function () {
    return caches.open(SHELL).then(function (c) { return c.match(key); }).then(function (hit) {
      return hit || new Response('Bağlantı bekleniyor', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    });
  });
}

function medya(req, key) {
  return caches.open(MEDIA).then(function (c) {
    return c.match(key).then(function (hit) {
      if (hit) return hit;
      // Cihazda yok: tamamını indir, sakla, saklanan kopyadan ver.
      return fetch(key, { mode: 'cors', credentials: 'omit' }).then(function (res) {
        if (!res || res.status !== 200) return res;
        return c.put(key, res.clone()).then(function () {
          return c.match(key).then(function (saved) { return saved || res; });
        }, function () { return res; });             // yer yoksa saklamadan oynat
      });
    });
  }).then(function (res) {
    return parca(req, res);
  }).catch(function () {
    return Response.error();                          // internet yok ve kopya yok: sayfa sonrakine geçer
  });
}

// Video oynatıcı "bytes=…" ile parça ister; tam kopyadan istenen parçayı 206 olarak ver.
function parca(req, res) {
  var range = req.headers.get('range');
  if (!range || !res || res.status !== 200) return res;
  var tip = res.headers.get('Content-Type') || 'application/octet-stream';
  return res.blob().then(function (b) {
    var n = b.size, m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!m || (m[1] === '' && m[2] === '')) {
      return new Response(b, { status: 200, headers: { 'Content-Type': tip, 'Content-Length': String(n), 'Accept-Ranges': 'bytes' } });
    }
    var bas, son;
    if (m[1] === '') { bas = Math.max(0, n - Number(m[2])); son = n - 1; }   // son N bayt
    else { bas = Number(m[1]); son = m[2] === '' ? n - 1 : Math.min(Number(m[2]), n - 1); }
    if (bas >= n || bas > son) {
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + n } });
    }
    return new Response(b.slice(bas, son + 1), {
      status: 206,
      headers: {
        'Content-Type': tip,
        'Content-Length': String(son - bas + 1),
        'Content-Range': 'bytes ' + bas + '-' + son + '/' + n,
        'Accept-Ranges': 'bytes'
      }
    });
  });
}

function sure(p, ms) {
  return new Promise(function (resolve, reject) {
    var t = setTimeout(function () { reject(new Error('timeout')); }, ms);
    p.then(function (r) { clearTimeout(t); resolve(r); }, function (err) { clearTimeout(t); reject(err); });
  });
}
