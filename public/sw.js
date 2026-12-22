// 先用本机缓存秒开，同时在后台取新版本，下次打开生效。
// 换图、加图或改代码后把 V 加一，并把 index.html 里的 ?v= 改成一样，否则浏览器会继续用旧图。
const V = 25;
const CACHE = `cat-ledger-v${V}`;
const ART = 'add plane gym baby tool music camera cut bed bulb ticket bell bg bicycle books bubble-tea bus cake card cash cat-ink cat-orange cat-tabby clothes cloud clover coffee coins coral crown daisy face-black-cry face-black-laugh face-black-wink face-orange-happy face-orange-sleep face-orange-stars face-orange-surprise face-tabby-blush face-tabby-cool face-tabby-love fish-blue fish-gold fishbone gift heart housing key ledger letter meal medal medical money-bag movie next paw-coral pet-food phone pie-chart piggy-bank previous receipt savings search shopping sparkles star statistics strawberry sun tag taxi train tree trophy wallet yarn'.split(' ').map(n => `art/${n}.webp?v=${V}`);
const SHELL = ['./', 'backup.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'icon-180.png', ...ART];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, {cache: 'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('cat-ledger-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  const fresh = fetch(url.href, {cache: 'no-cache'}).then(async r => {
    if (r.ok) await (await caches.open(CACHE)).put(key, r.clone());
    return r;
  });
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith(caches.match(key).then(hit => hit || fresh));
});
