// Estratégia: rede primeiro (sempre a versão mais nova quando o servidor está ligado) e cache como reserva (modo offline).
// Para forçar todos os aparelhos a baixar tudo de novo, troque o número em V.
const V = 'juno-stage-v22';
const FILES = ['./', './index.html', './firebase-sync.js', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => e.waitUntil(
  caches.open(V)
    .then(c => Promise.all(FILES.map(f => fetch(f, { cache: 'reload' }).then(r => { if (!r.ok) throw new Error(f); return c.put(f, r); })
      .catch(err => { if (f === './' || f === './index.html') throw err; /* ícones e manifest são opcionais */ }))))
    .then(() => self.skipWaiting())
));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())
));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(
    Promise.race([fetch(e.request.url, { cache: 'no-store' }), new Promise((_, rej) => setTimeout(rej, 2500))])
      .then(res => { if (res && res.ok) { const cp = res.clone(); caches.open(V).then(c => c.put(e.request, cp)); } return res; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});
