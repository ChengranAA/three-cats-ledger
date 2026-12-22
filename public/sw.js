// 新版本先在后台下载好，等用户点“更新”才换上；没点就一直用旧版，断网也能开。
// 换图、加图或改代码后把 V 加一，把 index.html 里的 ?v= 改成一样，再把 NEWS 写成这次改了什么。
const V = 26;
const NEWS = '以后有新版本会先问你，点了才更新，更新前可以先备份。';
const NAME = v => `cat-ledger-v${v}`, CACHE = NAME(V);
const ART = 'add plane gym baby tool music camera cut bed bulb ticket bell bg bicycle books bubble-tea bus cake card cash cat-ink cat-orange cat-tabby clothes cloud clover coffee coins coral crown daisy face-black-cry face-black-laugh face-black-wink face-orange-happy face-orange-sleep face-orange-stars face-orange-surprise face-tabby-blush face-tabby-cool face-tabby-love fish-blue fish-gold fishbone gift heart housing key ledger letter meal medal medical money-bag movie next paw-coral pet-food phone pie-chart piggy-bank previous receipt savings search shopping sparkles star statistics strawberry sun tag taxi train tree trophy wallet yarn'.split(' ').map(n => `art/${n}.webp?v=${V}`);
const SHELL = ['./', 'backup.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'icon-180.png', ...ART];

// 正在用哪一版，记在单独的缓存里
const PIN = 'three-cats-use';
let use = 0;
const pin = async v => { await (await caches.open(PIN)).put('use', new Response(String(v))); use = v; };
async function using() {
  if (use) return use;
  const r = await caches.match('use', {cacheName: PIN}), v = r ? +await r.text() : 0;
  // 第一次安装、从没有这个功能的旧版升上来、或旧版的缓存被系统清掉了，就直接用新版
  if (v && await caches.match('./', {cacheName: NAME(v)})) use = v; else await pin(V);
  return use;
}
const tidy = async () => { const u = await using(); for (const k of await caches.keys()) if (k.startsWith('cat-ledger-') && k !== NAME(u) && k !== CACHE) await caches.delete(k); };

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, {cache: 'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => { e.waitUntil(tidy().then(() => self.clients.claim())); });
self.addEventListener('message', e => {
  e.waitUntil((async () => {
    if (e.data === 'update') { await pin(V); await tidy(); }
    e.ports[0]?.postMessage({v: V, use: await using(), news: NEWS});
  })());
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(using().then(u => caches.match(key, {cacheName: NAME(u)})).then(hit => hit || fetch(e.request)));
});
