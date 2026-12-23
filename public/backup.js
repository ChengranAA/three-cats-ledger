// 自动云端备份：账单先存本机，加密后再上传到你自己的 Gitee 或 GitHub 私有仓库，或腾讯云 COS 存储桶。
// 按月份分文件，只上传有变化的月份。Gitee 和 GitHub 默认每天一次，腾讯云默认每笔都传，都可以改。Gitee 和 GitHub 会留下所有历史版本；腾讯云要打开“版本控制”才会留。
const CloudBackup = (() => {
  const KEY = 'cat-ledger-cloud', API = 'https://api.github.com', REPO = 'cat-ledger-backup', DIR = 'ledger';
  const ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // 去掉了容易看错的 I L O U
  const enc = new TextEncoder(), dec = new TextDecoder(), AAD = enc.encode('three-cats-ledger/v1');
  let cfg = null, pend = null, hooks, busy = null, again = false, timer, problem = '';
  const keys = new Map();

  const load = () => { try { cfg = JSON.parse(localStorage.getItem(KEY)); } catch { cfg = null; } };
  const save = () => cfg ? localStorage.setItem(KEY, JSON.stringify(cfg)) : localStorage.removeItem(KEY);
  const fail = code => Object.assign(new Error(code), { code });
  const random = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => ABC[b & 31]).join('');

  /* ---------- 加密：版本 1 字节 + 随机数 12 字节 + AES-GCM 密文（先压缩） ---------- */
  const tidy = s => String(s).toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
  const pretty = s => s.match(/.{4}/g).join('-');
  async function secret(code) {
    if (keys.has(code)) return keys.get(code);
    const base = await crypto.subtle.importKey('raw', enc.encode(code), 'HKDF', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: AAD, info: enc.encode('data') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    keys.set(code, key);
    return key;
  }
  const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  async function seal(code, text) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, await secret(code), await pipe(enc.encode(text), new CompressionStream('gzip'))));
    const out = new Uint8Array(13 + ct.length);
    out[0] = 1; out.set(iv, 1); out.set(ct, 13);
    return out;
  }
  async function unseal(code, buf) {
    const b = new Uint8Array(buf);
    try {
      if (b[0] !== 1) throw 0;
      const zip = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(1, 13), additionalData: AAD }, await secret(code), b.slice(13));
      return JSON.parse(dec.decode(await pipe(zip, new DecompressionStream('gzip'))));
    } catch { throw fail('code'); }
  }
  const base64 = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
  const hash = async s => base64(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s))));

  /* ---------- GitHub ---------- */
  async function gh(token, method, path, body, raw) {
    let r;
    try {
      r = await fetch(API + path, {
        method, cache: 'no-store', signal: AbortSignal.timeout(30000), body: body && JSON.stringify(body),
        headers: { Authorization: 'Bearer ' + token, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      });
    } catch { throw fail('offline'); }
    if (r.status === 401) throw fail('token');
    if (r.status === 429 || r.status >= 500) throw fail('server');
    if (r.status === 403) throw fail(r.headers.get('X-RateLimit-Remaining') === '0' || r.headers.get('Retry-After') ? 'server' : 'perm');
    return r;
  }
  /* 备份放在哪里。共享账本用同一套读写，只是换个地方，见 share.js */
  const HOME = { repo: REPO, gitee: REPO, dir: DIR, list: DIR + '/', note: '备份 ', file: n => isFile(n) };
  const isFile = n => /^(settings|\d{4}-\d\d)\.enc$/.test(n);
  /* 两种存储都提供同样的几个动作：
     check 检查钥匙并列出文件；get 下载；put 上传，返回新版本号，云端版本和 old 对不上时返回 null；ver 查云端现在的版本号 */
  function github({ token, repo }, at) {
    const url = name => `/repos/${repo}/contents/${at.dir}/${name}.enc`;
    const list = async () => {
      const d = await gh(token, 'GET', `/repos/${repo}/contents/${at.dir}`);
      if (!d.ok && d.status !== 404) throw fail('server');
      return d.ok ? (await d.json()).filter(f => at.file(f.name)).map(f => ({ name: f.name.slice(0, -4), sha: f.sha })) : [];
    };
    return {
      list,
      async check() {
        if (!/^[\w-]{20,300}$/.test(token)) throw fail('token');
        const me = await gh(token, 'GET', '/user');
        if (!me.ok) throw fail('token');
        repo = (await me.json()).login + '/' + at.repo;
        const r = await gh(token, 'GET', '/repos/' + repo);
        if (!r.ok) throw fail('repo');
        if (!(await r.json()).private) throw fail('public');
        return { repo, files: await list() };
      },
      async start() {},
      async get(name) {
        const r = await gh(token, 'GET', url(name), null, true);
        if (!r.ok) throw fail('server');
        return r.arrayBuffer();
      },
      async put(name, bytes, old) {
        const r = await gh(token, 'PUT', url(name), { message: at.note + name, content: base64(bytes), ...(old ? { sha: old } : {}) });
        if (r.ok) return (await r.json()).content.sha;
        if (r.status === 404) throw fail('repo');
        if (r.status !== 409 && r.status !== 422) throw fail('server');
        return null;
      },
      async ver(name) {
        const r = await gh(token, 'GET', url(name));
        if (r.status === 404) return '';
        if (!r.ok) throw fail('server');
        return (await r.json()).sha;
      },
    };
  }

  /* ---------- Gitee ----------
     和 GitHub 很像，不同的地方：仓库由我们建；新文件用 POST；没有的文件回空列表；钥匙管整个账号，所以共享时不能发给别人 */
  const GE = 'gitee:', GEAPI = 'https://gitee.com/api/v5';
  async function ge(token, method, path, body) {
    let r;
    try {
      r = await fetch(GEAPI + path, {
        method, cache: 'no-store', signal: AbortSignal.timeout(30000), body: body && JSON.stringify(body),
        headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      });
    } catch { throw fail('offline'); }
    if (r.status === 401) throw fail('token');
    if (r.status === 429 || r.status >= 500) throw fail('server');
    if (r.status === 403) throw fail(r.headers.get('X-RateLimit-Remaining') === '0' ? 'server' : 'perm');
    return r;
  }
  function gitee({ token, repo }, at) {
    token = token.slice(GE.length);
    const dir = () => `/repos/${repo}/contents/${at.dir}`, url = name => `${dir()}/${name}.enc`;
    const look = async path => { // 没有仓库，或者进不去，都是 404
      const r = await ge(token, 'GET', path);
      if (r.status === 404) throw fail('repo');
      if (!r.ok) throw fail('server');
      return r.json();
    };
    const list = async () => { const d = await look(dir()); return Array.isArray(d) ? d.filter(f => at.file(f.name)).map(f => ({ name: f.name.slice(0, -4), sha: f.sha })) : []; };
    const login = async () => {
      if (!/^\w{20,100}$/.test(token)) throw fail('token');
      const r = await ge(token, 'GET', '/user'), me = r.ok ? (await r.json()).login : '';
      if (!me) throw fail('token');
      return me;
    };
    const mate = name => `/repos/${repo}/collaborators/${encodeURIComponent(name)}`;
    return {
      list, login,
      async check() {
        repo = await login() + '/' + at.gitee;
        let r = await ge(token, 'GET', '/repos/' + repo);
        if (r.status === 404) {
          r = await ge(token, 'POST', '/user/repos', { name: at.gitee, path: at.gitee, description: '三只猫记账本，内容已加密', private: true, auto_init: true, has_issues: false, has_wiki: false });
          if (!r.ok) throw fail('make');
          r = await ge(token, 'GET', '/repos/' + repo);
        }
        if (!r.ok) throw fail('server');
        if ((await r.json()).private !== true) throw fail('public');
        return { repo, files: await list() };
      },
      async start() {},
      async get(name) {
        const d = await look(url(name));
        if (typeof d.content !== 'string') throw fail('server');
        return Uint8Array.from(atob(d.content.replace(/\s/g, '')), c => c.charCodeAt());
      },
      async put(name, bytes, old) {
        const r = await ge(token, old ? 'PUT' : 'POST', url(name), { message: at.note + name, content: base64(bytes), ...(old ? { sha: old } : {}) });
        if (r.ok) return (await r.json()).content.sha;
        if (r.status === 404) throw fail('repo');
        return null; // 版本对不上时回 400，重新查一次再决定
      },
      ver: async name => (await look(url(name))).sha || '',
      /* 共享仓库里的人。加人后对方可能还要在 Gitee 上接受，所以再查一次 */
      mates: async () => (await look(`/repos/${repo}/collaborators?per_page=100`)).map(x => String(x.login)).filter(n => n.toLowerCase() !== repo.split('/')[0].toLowerCase()),
      async invite(name) {
        const r = await ge(token, 'PUT', mate(name), { permission: 'push' });
        if (!r.ok) throw fail(r.status === 404 ? 'nouser' : 'invited');
        return (await ge(token, 'GET', mate(name))).ok;
      },
      async remove(name) { const r = await ge(token, 'DELETE', mate(name)); if (!r.ok && r.status !== 404) throw fail('server'); },
    };
  }

  /* ---------- 腾讯云 COS ---------- */
  const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  const hmac = async (k, text) => hex(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', enc.encode(k), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']), enc.encode(text)));
  const quote = t => encodeURIComponent(t).replace(/[!'()*]/g, c => '%' + c.charCodeAt().toString(16).toUpperCase());
  /* 签名规则见 https://cloud.tencent.com/document/product/436/7778 ，只签地址、参数和域名 */
  async function sign({ id, key: secretKey }, method, host, path, query, at = Math.floor(Date.now() / 1000)) {
    const time = `${at - 300};${at + 600}`, names = Object.keys(query).sort();
    const text = `${method.toLowerCase()}\n${path}\n${names.map(k => quote(k) + '=' + quote(query[k])).join('&')}\nhost=${quote(host)}\n`;
    const sig = await hmac(await hmac(secretKey, time), `sha1\n${time}\n${hex(await crypto.subtle.digest('SHA-1', enc.encode(text)))}\n`);
    return `q-sign-algorithm=sha1&q-ak=${id}&q-sign-time=${time}&q-key-time=${time}&q-header-list=host&q-url-param-list=${names.join(';')}&q-signature=${sig}`;
  }
  /* 从“访问域名”里认出存储桶和地域 */
  const bucketOf = host => { const m = /^(?:https?:\/\/)?([a-z0-9][a-z0-9-]*-(\d{5,}))\.cos\.([a-z0-9-]+)\.myqcloud\.com\/?$/.exec(String(host).trim().toLowerCase()); return m && { host: `${m[1]}.cos.${m[3]}.myqcloud.com`, bucket: m[1], appid: m[2], region: m[3] }; };
  function cos(cred, at) {
    const host = cred.host, base = 'https://' + host, tag = t => String(t || '').replace(/"/g, '').toLowerCase();
    let seen = {};
    async function call(method, path, query = {}, body) { // 列文件是每次备份的第一步，只在这一步判断跨域设置
      const q = Object.keys(query).sort().map(k => quote(k) + '=' + quote(query[k])).join('&');
      const Authorization = await sign(cred, method, host, path, query);
      let r;
      try {
        r = await fetch(base + path + (q && '?' + q), { method, body, cache: 'no-store', signal: AbortSignal.timeout(30000), headers: { Authorization, ...(body ? { 'Content-Type': 'application/octet-stream' } : {}) } });
      } catch {
        if (path !== '/') throw fail('offline');
        // 没连上，还是连上了但被跨域设置挡住？再发一个不看内容的请求来分辨
        try { await fetch(base + '/', { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(10000) }); } catch { throw fail('offline'); }
        throw fail('cors');
      }
      if (r.ok) return r;
      const why = /<Code>([^<]*)/.exec(await r.text().catch(() => ''))?.[1] || '';
      if (/Skewed|expired/i.test(why)) throw fail('clock');
      if (r.status === 401 || /InvalidAccessKeyId|SignatureDoesNotMatch/.test(why)) throw fail('token');
      if (r.status === 403) throw fail('perm');
      if (r.status === 404) throw fail(why === 'NoSuchKey' ? 'server' : 'repo');
      throw fail('server');
    }
    async function list() {
      const x = new DOMParser().parseFromString(await (await call('GET', '/', { prefix: at.list })).text(), 'text/xml');
      if (x.documentElement.localName !== 'ListBucketResult') throw fail('server');
      const now = {};
      for (const e of x.getElementsByTagName('Contents')) {
        const k = e.getElementsByTagName('Key')[0].textContent;
        if (!k.startsWith(at.dir + '/')) continue;
        const n = k.slice(at.dir.length + 1);
        if (at.file(n)) now[n.slice(0, -4)] = tag(e.getElementsByTagName('ETag')[0].textContent);
      }
      seen = now;
    }
    return {
      async check() {
        if (!bucketOf(host)) throw fail('host');
        if (!/^[\w-]{16,128}$/.test(cred.id) || !/^[\w-]{16,128}$/.test(cred.key)) throw fail('token');
        await list();
        // 不带钥匙也能读，说明存储桶是公开的。私有桶会回 403，或者干脆读不到回应
        let open = false;
        try { open = (await fetch(`${base}/${at.dir}/settings.enc`, { cache: 'no-store', signal: AbortSignal.timeout(10000) })).status !== 403; } catch {}
        if (open) throw fail('public');
        return { repo: host, files: Object.entries(seen).map(([name, sha]) => ({ name, sha })) };
      },
      start: list,
      list: async () => { await list(); return Object.entries(seen).map(([name, sha]) => ({ name, sha })); },
      get: async name => (await call('GET', `/${at.dir}/${name}.enc`)).arrayBuffer(),
      async put(name, bytes, old) {
        if ((seen[name] || '') !== (old || '')) return null; // COS 不会替我们核对版本，上传前自己比
        const r = await call('PUT', `/${at.dir}/${name}.enc`, {}, bytes);
        return seen[name] = tag(r.headers.get('ETag')) || '?';
      },
      ver: async name => seen[name] || '',
    };
  }
  /* 钥匙是一串字就是 GitHub；前面带 gitee: 的是 Gitee；是 {host,id,key} 就是腾讯云 */
  const kindOf = cred => typeof cred === 'object' ? 'cos' : String(cred).startsWith(GE) ? 'gitee' : 'github';
  const storeOf = (cred, repo, at = HOME) => typeof cred === 'object' ? cos(cred, at) : (kindOf(cred) === 'gitee' ? gitee : github)({ token: cred, repo }, at);
  const clean = cred => typeof cred === 'string' ? cred.replace(/\s+/g, '') : { host: bucketOf(cred.host)?.host || '', id: cred.id.trim(), key: cred.key.trim() };

  /* ---------- 上传有变化的部分 ---------- */
  const some = o => o && Object.keys(o).length ? o : undefined; // 没有共享账本时不写这一项，以前的备份才不会显得有变化
  function parts(book) {
    const out = { settings: { budget: book.budget, cur: book.cur, kinds: book.kinds, rates: book.rates, books: book.books, auto: book.auto || {}, bm: book.bm || {}, share: some(book.share) } };
    for (const id of Object.keys(book.t).sort()) {
      const t = book.t[id];
      if (/^\d{4}-\d\d-\d\d$/.test(t?.d)) (out[t.d.slice(0, 7)] ??= { t: {} }).t[id] = t;
    }
    return out;
  }
  const canon = v => v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v;
  /* 只看账的内容，不管是哪台手机传的 */
  const print = ({ v, dev, ...rest }) => hash(JSON.stringify(canon(rest)));
  async function todo(c) {
    const now = parts(hooks.get()), list = [];
    for (const name in c.done) if (!now[name]) now[name] = { t: {} }; // 这个月的账都删掉了
    for (const name in now) {
      const text = JSON.stringify({ v: 1, dev: c.dev, ...now[name] }), h = await print(now[name]);
      if (c.done[name]?.h !== h) list.push({ name, text, h });
    }
    return list;
  }
  async function upload(c, st, { name, text, h }) {
    const bytes = await seal(c.code, text);
    // 记下发出去过的内容：没收到回复时，下次能认出云端那份就是自己刚传的
    c.sent ??= {}; c.sent[name] = [...(c.sent[name] || []), h].slice(-5); save();
    for (let i = 0; i < 3; i++) {
      const sha = await st.put(name, bytes, c.done[name]?.sha);
      if (cfg !== c) return;
      if (sha) { c.done[name] = { h, sha }; delete c.sent[name]; save(); return; }
      // 云端的版本和记录的不一样：是自己传成功了却没收到回复就接着传，否则停下来让用户选
      const now = await st.ver(name);
      if (!now) { delete c.done[name]; continue; }
      let p;
      try { p = await unseal(c.code, await st.get(name)); } catch (e) { throw e.code === 'code' ? fail('conflict') : e; }
      if (![...c.sent[name], c.done[name]?.h].includes(await print(p))) throw fail('conflict');
      if (cfg !== c) return;
      c.done[name] = { h: '', sha: now };
    }
    throw fail('server');
  }
  async function round(c) {
    const st = storeOf(c.token, c.repo);
    let n = c.n || 0, list = await todo(c);
    if (list.length) await st.start();
    for (; list.length; n = c.n || 0, list = await todo(c)) for (const p of list) { if (cfg !== c) return; await upload(c, st, p); }
    return n; // 传到第几处改动为止；最后一次核对时又记的不算在内
  }
  /* ---------- 云端和手机对不上：先读出云端的账，等用户选 ---------- */
  const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
  const setting = b => ({ budget: b.budget || 0, cur: b.cur || 'CNY', kinds: b.kinds || {}, rates: b.rates || {}, books: b.books || {}, auto: b.auto || {}, bm: b.bm || {}, share: some(b.share) });
  const blank = b => !Object.keys(b.t).length && same(setting(b), setting({}));
  async function read(st, files, code) {
    const t = {}; let settings = {};
    for (const f of files) {
      const p = await unseal(code, await st.get(f.name));
      if (f.name === 'settings') settings = p; else Object.assign(t, p.t);
    }
    return { t, settings };
  }
  function compare() {
    const a = hooks.get().t, b = pend.t || {}, ka = Object.keys(a), kb = Object.keys(b), last = t => Object.values(t).map(x => x.d).sort().pop() || '';
    return { unreadable: !pend.t, phone: { n: ka.length, last: last(a) }, cloud: { n: kb.length, last: last(b) }, onlyPhone: ka.filter(k => !b[k]).length, onlyCloud: kb.filter(k => !a[k]).length, edited: ka.filter(k => b[k] && !same(a[k], b[k])).length };
  }
  function adopt({ cred, repo, code, files }) {
    cfg = { repo, token: cred, code, dev: cfg?.dev || random(12), ...(cfg?.pace && kindOf(cfg.token) === kindOf(cred) ? { pace: cfg.pace } : {}), done: Object.fromEntries(files.map(f => [f.name, { h: '', sha: f.sha }])), wait: Date.now() };
    pend = null; problem = ''; save();
    return now();
  }

  /* ---------- 什么时候自动传 ---------- */
  /* 每次上传在 Gitee 和 GitHub 上都是一条提交，所以默认攒着：隔天第一次打开时把之前的一起传，或者攒够 MANY 处就传 */
  const MANY = 20, dayOf = t => new Date(t).toDateString();
  const paceOf = c => c.pace || (kindOf(c.token) === 'cos' ? 'each' : 'day');
  const due = c => paceOf(c) === 'each' || (c.n || 0) >= MANY || !c.at || !!problem || dayOf(c.wait) !== dayOf(Date.now());
  function tick() { if (cfg?.wait && due(cfg)) now(); }

  function now() {
    if (!cfg || problem === 'conflict') return Promise.resolve();
    clearTimeout(timer);
    if (busy) { again = true; return busy; }
    const c = cfg;
    busy = round(c).then(n => {
      if (cfg !== c) return;
      problem = ''; c.at = Date.now(); c.n = Math.max(0, (c.n || 0) - n); c.wait = c.n ? Date.now() : 0; save();
    }, e => { if (cfg === c) problem = e.code || 'server'; })
      .finally(() => { busy = null; hooks.state(); if (again) { again = false; now(); } });
    hooks.state();
    return busy;
  }

  return {
    pretty,
    init(h) {
      hooks = h; load();
      addEventListener('online', tick);
      document.addEventListener('visibilitychange', tick);
      addEventListener('storage', e => { if (e.key === KEY && !busy) { load(); hooks.state(); } });
      setInterval(() => { if (!document.hidden) tick(); }, 60000);
      tick();
    },
    get able() { return isSecureContext && !!crypto.subtle && 'CompressionStream' in window; },
    get state() { return { on: !!cfg, kind: cfg ? kindOf(cfg.token) : 'github', code: cfg?.code, repo: cfg?.repo, at: cfg?.at, wait: cfg?.wait || 0, n: cfg?.n || 0, pace: cfg && paceOf(cfg), busy: !!busy, problem }; },
    touch(n = 1) { if (!cfg) return; cfg.wait ||= Date.now(); cfg.n = (cfg.n || 0) + n; save(); clearTimeout(timer); timer = setTimeout(tick, 1500); hooks.state(); },
    /* 清空账本这类大改动，不等到明天 */
    soon() { this.touch(MANY); },
    setPace(p) { if (!cfg) return; cfg.pace = p; save(); hooks.state(); tick(); },
    bucketOf, sign, kindOf,
    /* 备份正在用的 Gitee 钥匙，共享时接着用，不用再做一把 */
    get gitee() { return cfg && kindOf(cfg.token) === 'gitee' ? cfg.token : ''; },
    /* 是不是备份正在用的那把钥匙。共享要另做一把，不能把它发出去 */
    owns(cred) { try { const k = c => typeof c === 'object' ? c.id + c.key : c; return !!cfg && k(cfg.token) === k(clean(cred)); } catch { return false; } },
    /* 返回 'code' 表示云端已有备份，要先用恢复码取回，避免空账本盖掉它；'moved' 表示换了地方存，恢复码不变 */
    async connect(cred, codeText) {
      cred = clean(cred);
      const old = cfg, st = storeOf(cred), { repo, files } = await st.check();
      if (files.length && !codeText && !old) return 'code';
      const code = files.length ? tidy(codeText || old.code) : old?.code || random(20);
      if (code.length !== 20) throw fail('code');
      let got;
      try { got = await read(st, files, code); } catch (e) { if (e.code === 'code' && !codeText) return 'code'; throw e; }
      const next = { cred, repo, code, files, ...got };
      if (!files.length) { await adopt(next); return old ? 'moved' : 'new'; }
      const here = hooks.get(), equal = same(here.t, got.t) && same(setting(here), setting(got.settings));
      if (!equal && !blank(here)) { pend = next; return 'conflict'; } // 选之前，手机和云端都不动
      const n = equal ? Object.keys(got.t).length : hooks.replace(got.t, got.settings);
      await adopt(next);
      return { restored: n };
    },
    /* 冲突的两边各有多少账 */
    async inspect() {
      if (!pend) {
        const c = cfg, st = storeOf(c.token, c.repo), { files } = await st.check();
        let got = {};
        try { got = await read(st, files, c.code); } catch (e) { if (e.code !== 'code') throw e; }
        pend = { cred: c.token, repo: c.repo, code: c.code, files, ...got };
      }
      return compare();
    },
    /* phone：用手机上的覆盖云端；cloud：手机改用云端的 */
    async settle(side) {
      const p = pend;
      if (side === 'cloud') hooks.replace(p.t, p.settings);
      await adopt(p);
    },
    /* 先不选 */
    later() { pend = null; },
    async setToken(cred) {
      if (typeof cred !== 'string') cred = { ...cred, host: cfg.repo };
      cred = clean(cred);
      const { repo } = await storeOf(cred).check();
      if (repo !== cfg.repo) throw fail('repo');
      cfg.token = cred; problem = ''; save(); await now();
    },
    stop() { cfg = null; pend = null; problem = ''; clearTimeout(timer); save(); hooks.state(); },
    now,
    kit: { storeOf, clean, seal, unseal, random, hash, canon, fail },
  };
})();
