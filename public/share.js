// 共享账本：一个账本和别人一起记。每个人只写自己的那一份文件，别人的只读，所以不会互相盖掉。
// 内容用邀请码里的密钥加密后，存到发起人的 GitHub 私有仓库或腾讯云 COS，GitHub 上和备份用同一个仓库、不同的文件夹；钥匙另做一把。
// Gitee 的钥匙管整个账号，不能发出去：放在单独的共享仓库里，同伴用自己的账号和钥匙，邀请码里没有钥匙。
// 路径：share/账本编号/成员编号.enc
const ShareBook = (() => {
  const KEY = 'cat-ledger-share', REPO = 'cat-ledger-backup', GEREPO = 'cat-ledger-share', TAG = 'MAO1.';
  const { storeOf, clean, seal, unseal, random, hash, canon, fail } = CloudBackup.kit;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const okId = s => /^b[a-z0-9]{4,18}$/.test(s), okWho = s => /^[a-z0-9]{6}$/.test(s);
  let hooks, state = {}, busy = null, again = false, timer, probs = {};
  /* 同步到哪里了，只记在本机：seen 别人的文件版本；h、sha 自己上次传的内容和版本；old 自己传过的旧版本；sent 发出去还没收到回复的 */
  const load = () => { try { state = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { state = {}; } };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} };
  const place = id => ({ repo: REPO, gitee: GEREPO, dir: 'share/' + id, list: 'share/' + id + '/', note: '共享账本 ', file: n => /^[a-z0-9]{6}\.enc$/.test(n) });
  const store = (id, s) => storeOf(s.cred, s.repo, place(id));
  const print = p => hash(JSON.stringify(canon(p)));
  const newWho = () => random(6).toLowerCase();

  /* ---------- 邀请码 ----------
     编号~币种~钥匙~位置~加密码~发起人~名字~校验。常见的前后缀省掉，二维码才能小一点；校验用来发现少复制了一截 */
  const PAT = 'github_pat_', COS = '.myqcloud.com', OWN = '/' + REPO, OWNGE = '/' + GEREPO;
  const b64 = s => btoa(String.fromCharCode(...enc.encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64 = s => dec.decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt()));
  const sum = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(), 16777619); return (h >>> 0).toString(36).padStart(7, '0').slice(-5); };
  const invite = (id, s, name) => {
    const kind = CloudBackup.kindOf(s.cred), cut = (t, end) => t.endsWith(end) ? t.slice(0, -end.length) : t + '!';
    const t = [id, s.cur, ...(kind === 'gitee' ? ['e', '', cut(s.repo, OWNGE)] : kind === 'github' ? ['g', s.cred.startsWith(PAT) ? '.' + s.cred.slice(PAT.length) : s.cred, cut(s.repo, OWN)] : ['c', s.cred.id + '.' + s.cred.key, cut(s.cred.host, COS)]), s.code, s.by, b64(name)].join('~');
    return TAG + t + '~' + sum(t);
  };
  function parse(text) {
    try {
      const m = /MAO1\.([\w.~!\/-]+)/.exec(String(text).replace(/\s+/g, '')), f = m[1].split('~');
      if (f.length !== 9 || sum(f.slice(0, 8).join('~')) !== f[8].slice(0, 5)) throw 0;
      const [id, cur, kind, key, at, code, by, name] = f, back = (t, end) => t.endsWith('!') ? t.slice(0, -1) : t + end, gh = kind === 'g', ge = kind === 'e';
      const cred = ge ? '' : gh ? key[0] === '.' ? PAT + key.slice(1) : key : { host: back(at, COS), id: key.split('.')[0], key: key.split('.')[1] }, repo = ge ? back(at, OWNGE) : gh ? back(at, OWN) : cred.host, okRepo = /^[\w.-]{1,60}\/[\w.-]{1,100}$/.test(repo);
      const good = ge ? okRepo : gh ? /^[\w-]{20,300}$/.test(cred) && okRepo : kind === 'c' && CloudBackup.bucketOf(cred.host) && /^[\w-]{16,128}$/.test(cred.id) && /^[\w-]{16,128}$/.test(cred.key);
      if (!okId(id) || !good || !/^[0-9A-Z]{20}$/.test(code) || !okWho(by)) throw 0;
      return { id, name: unb64(name), s: { cur, cred, repo, code, by } };
    } catch { throw fail('invite'); }
  }

  /* ---------- 同步一个账本 ---------- */
  async function round(id) {
    const s = hooks.share(id), live = () => hooks.share(id)?.code === s.code && hooks.me(id) === me, me = hooks.me(id);
    if (!s || !me) return;
    const st = store(id, s), z = state[id] ??= {};
    z.seen ??= {}; z.old ??= []; z.sent ??= [];
    let odd = '';
    for (let i = 0; i < 5; i++) {
      const files = await st.list();
      for (const f of files) {
        if (f.name === me || z.seen[f.name] === f.sha) continue;
        let p;
        try { p = await unseal(s.code, await st.get(f.name)); } catch (e) { if (e.code !== 'code') throw e; odd = 'code'; continue; }
        if (!live()) return;
        if (!hooks.pull(id, f.name, p)) throw fail('full');
        z.seen[f.name] = f.sha; save();
      }
      const own = files.find(f => f.name === me);
      if (!own && z.sha && !z.old.includes(z.sha)) { z.old.push(z.sha); } // 刚传的可能还没列出来，下一轮再看
      else if (!own) { z.sha = ''; z.h = ''; }
      else if (own.sha !== z.sha && !z.old.includes(own.sha)) {
        // 不是这台手机记得的版本：要么上次传成功了没收到回复，要么是换手机前传的，把缺的账补回来
        const p = await unseal(s.code, await st.get(me)), h = await print(p);
        if (!live()) return;
        if (z.sent.includes(h)) z.h = h; else { if (!hooks.own(id, p)) throw fail('full'); z.h = ''; }
        z.sha = own.sha; save();
      }
      const data = hooks.mine(id), h = await print(data);
      if (h === z.h) break;
      z.sent = [...z.sent, h].slice(-5); save();
      const sha = await st.put(me, await seal(s.code, JSON.stringify(data)), z.sha);
      if (!live()) return;
      if (sha) { z.old = [...z.old, z.sha].filter(Boolean).slice(-8); z.sha = sha; z.h = h; z.sent = []; save(); break; }
      if (i === 4) throw fail('server');
      await new Promise(r => setTimeout(r, 300 + Math.random() * 900)); // 两个人同时传，错开再试
    }
    z.at = Date.now(); save();
    if (odd) throw fail(odd);
  }
  function sync() {
    clearTimeout(timer);
    if (busy) { again = true; return busy; }
    const ids = hooks.ids();
    for (const id in state) if (!ids.includes(id)) delete state[id];
    for (const id in probs) if (!ids.includes(id)) delete probs[id];
    if (!ids.length) return Promise.resolve();
    busy = (async () => { for (const id of ids) try { await round(id); delete probs[id]; } catch (e) { probs[id] = e.code || 'server'; } })()
      .finally(() => { busy = null; hooks.state(); if (again) { again = false; sync(); } });
    hooks.state();
    return busy;
  }

  return {
    invite, newWho, okId, okWho, sync,
    init(h) {
      hooks = h; load();
      const go = () => { if (!document.hidden && navigator.onLine) sync(); };
      addEventListener('online', go); document.addEventListener('visibilitychange', go);
      addEventListener('storage', e => { if (e.key === KEY && !busy) load(); });
      setInterval(go, 60000); setTimeout(go, 800);
    },
    touch() { if (!hooks || !hooks.ids().length) return; clearTimeout(timer); timer = setTimeout(sync, 1500); },
    /* 账从别处换进来以后（取回备份、撤销清空），本机记的进度就不准了 */
    reset(id) { if (id) delete state[id]; else state = {}; save(); this.touch(); },
    info: id => ({ at: state[id]?.at || 0, busy: !!busy, problem: probs[id] || '' }),
    /* 发起共享前检查钥匙 */
    async check(cred, id) { cred = clean(cred); const { repo } = await storeOf(cred, '', place(id)).check(); return { cred, repo }; },
    code: () => random(20),
    /* Gitee：我的用户名；换钥匙前试一下还能不能进；管理共享仓库里的人 */
    login: cred => storeOf(clean(cred), '', place('')).login(),
    async reach(id, cred) { await storeOf(clean(cred), hooks.share(id).repo, place(id)).list(); },
    mates: id => store(id, hooks.share(id)).mates(),
    invited: (id, name) => store(id, hooks.share(id)).invite(name),
    remove: (id, name) => store(id, hooks.share(id)).remove(name),
    /* 打开邀请码，读出这个账本是什么、已经有谁 */
    async open(text, mine) {
      const v = parse(text);
      if (!v.s.cred) { if (!mine) throw fail('need'); v.s.cred = clean(mine); } // Gitee：用自己的钥匙
      const st = store(v.id, v.s), who = {};
      let meta = null;
      for (const f of await st.list()) {
        const p = await unseal(v.s.code, await st.get(f.name));
        who[f.name] = { name: p.name, n: Object.keys(p.t || {}).length };
        if (f.name === v.s.by) meta = p.meta;
      }
      if (!meta) throw fail('gone');
      return { ...v, meta, who };
    },
  };
})();
