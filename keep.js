// 한 번 열린 게임을 방문자 기기에 저장해 두고, 깃허브에 연결이 안 될 때 저장해 둔 것으로 엽니다.
//
// 켜고 끄는 곳은 /arcade/region.js 맨 아래의 STORE 입니다.
// 이 주소(github.io) 아래 모든 게임을 이 파일 하나가 맡습니다. 새 게임도 region.js 를 부르기만 하면 됩니다.
//
//   연결될 때     : 늘 깃허브의 새 버전을 엽니다. 저장본은 뒤에서 새것으로 바뀝니다.
//   연결 안 될 때 : 마지막으로 다 받아 둔 버전을 엽니다. 새 파일과 옛 파일은 섞이지 않습니다.
//
// 처음 열린 게임은 세 단계로 저장합니다.
//   1. 화면이 열리면서 받은 파일을 브라우저가 들고 있는 그대로 저장합니다. 연결이 곧바로 다시 끊겨도 됩니다.
//   2. 깃허브에 물어 전부 같은 버전인지 확인하고 새 칸에 다시 담습니다.
//   3. 아직 안 쓴 화면과 소리를 이어서 받습니다. 받다가 끊기면 다음에 남은 것만 받습니다.
//
// 깃허브 페이지는 저장소에 무엇이든 새로 올리면 그 저장소의 모든 파일에 새 표시(ETag)를 붙입니다.
// 그래서 화면(HTML) 한 장의 표시만 같으면 저장본이 최신이고, 나머지는 받지 않고 저장본에서 꺼냅니다.
//
// 문제가 생겨 급히 없애야 하면 이 파일 내용을 아래 두 줄로 바꿉니다. 방문자가 다음에 들어올 때 저장본까지 지워집니다.
//   self.addEventListener('install', function () { self.skipWaiting(); });
//   self.addEventListener('activate', function (e) { e.waitUntil(caches.keys().then(function (k) { return Promise.all(k.map(function (n) { return /^keep\d/.test(n) && caches.delete(n); })); }).then(function () { return self.registration.unregister(); })); });

'use strict';

const V = 'keep1';                  // 저장 방식을 바꾸면 숫자를 올립니다. 예전 방식의 저장본은 지워집니다
const INDEX = V + ':index';         // 게임마다 어떤 버전을 저장했는지 적어 두는 곳
const OUTSIDE = V + ':outside';     // 바깥에서 받아 쓰는 3D 부품과 글꼴
const WAIT = 6000;                  // 이만큼 기다려도 대답이 없으면 저장본으로 엽니다 (1000분의 1초)
const SPAN = 60000;                 // 한 번에 올라간 파일들은 올린 때가 1분 넘게 차이 나지 않습니다
const LIMIT = 80 * 1024 * 1024;     // 게임 하나에 저장하는 최대 크기
const GATE = '/arcade/region.js';   // 어느 저장본에나 꼭 같이 들어가는 파일. 연결되면 늘 새것을 씁니다
const NOT = new Set(['', 'aaffffffffff123', 'hyeomgyu', 'jibun-qr', 'kurly-scanner', 'zero-check', 'yt-autoplay']); // 게임이 아닌 곳은 건드리지 않습니다
const LIB = /^(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|unpkg\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)$/;
const TEXT = /(\/|\.(html?|m?js|css|json|webmanifest))$/i;
const CODE = /(\/|\.(html?|m?js|json|wasm))$/i;
const NAME = new RegExp('["\'`(=]\\s*((?:\\.{0,2}/)*[\\w@~%+\\-가-힣][^"\'`()=\\s<>?#\\\\{}$*:;,|&]*\\.' +
  '(?:html?|m?js|css|json|wasm|mp3|ogg|oga|opus|wav|flac|m4a|aac|mp4|webm|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|glb|gltf|webmanifest))(?=[?#"\'`)\\s>])', 'gi');

// 게임이 부르는 파일은 글에서 찾아냅니다. 이름을 조각내어 부르는 파일만 여기 적습니다. 안 적어도 한 번 쓰이면 저장됩니다.
const ALSO = {
  'friendhazard': 'gosiwon.html jjimjil.html esteem.html audio/crowd.flac audio/strings.mp3 audio/street.mp3 audio/birthday.mp3',
  'roach': 'care-voice.mp3 care-voice-slow.mp3 locales/en.js locales/ja.js locales/zh-Hans.js locales/zh-Hant.js',
  'sajudosa': 'locales/en.json locales/ja.json locales/zh-Hans.json locales/zh-Hant.json assets/player-unfate-benaida-ko-male.mp3 ' +
    'assets/player-unfate-knife-ko-male.mp3 assets/player-unfate-punch-ko-male.mp3 assets/player-unfate-shot-ko-male.mp3'
};

/* ── 적어 두기 ──────────────────────────────────────────── */

// 저장본 하나: box 저장 칸, tags 파일마다 붙은 버전 표시, made 올린 때, at 저장한 때, raw 1단계까지만 된 것, rest 아직 못 받은 파일, prev 바로 앞 버전
const index = new Map();     // 게임 → 저장본
const tabs = new Map();      // 열려 있는 화면 → { game, path, tag, box }   box 는 저장본에서 연 화면만
const recent = new Map();    // 게임 → 마지막으로 연 화면. 화면 번호를 알려 주지 않는 브라우저에서 씁니다
const checked = new Map();   // 게임 → 새 버전이 있는지 마지막으로 확인한 때
const building = new Set();  // 지금 채우고 있는 저장 칸
let loaded = false, off = false;

const read = async key => { const a = await (await caches.open(INDEX)).match(key); return a ? a.json() : null; };
const write = async (key, v) => { if (!off) await (await caches.open(INDEX)).put(key, new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } })); };

const last = new Map();
function save(g) {           // 여러 파일을 나란히 받으므로 적는 일은 차례대로 합니다
  const job = (last.get(g) || Promise.resolve()).then(() => index.has(g) && write('/__keep/' + g, index.get(g))).catch(() => {});
  last.set(g, job);
  return job;
}

const ready = (async () => {
  try {
    const c = await caches.has(INDEX) && await caches.open(INDEX);
    for (const k of c ? await c.keys() : []) {
      const m = /^\/__keep\/([^/]+)$/.exec(new URL(k.url).pathname);
      if (m) index.set(m[1], await (await c.match(k)).json());
    }
  } catch (x) {}
  loaded = true;
})();

async function note(id, t) {
  if (off) return;
  recent.set(t.game, t);
  if (id) tabs.set(id, t);
  try { await write('/__tab/' + (id || 'last-' + t.game), t); } catch (x) {}
}

async function tab(id, game) {
  if (tabs.has(id)) return tabs.get(id);
  try {
    const t = (id && await read('/__tab/' + id)) || recent.get(game) || await read('/__tab/last-' + game);
    if (t && t.game === game) { if (id) tabs.set(id, t); return t; }
  } catch (x) {}
  return null;
}

/* ── 자잘한 것 ──────────────────────────────────────────── */

const flat = p => p.replace(/\/index\.html$/, '/');
const tag = a => (a.headers.get('etag') || '').replace(/^W\//, '').replace(/^"|"$/g, '').replace(/-(gzip|br)$/, '') || a.headers.get('last-modified') || '';
const time = a => Date.parse(a.headers.get('last-modified') || '') || 0;
const first = p => p.split('/')[1] || '';
const sleep = ms => new Promise(go => setTimeout(go, ms));

// 브라우저가 옛 파일을 따로 들고 있다가 쓰지 않게, 늘 여기를 거치도록 표시를 바꿉니다.
function clean(a) {
  if (!a || a.status !== 200 || a.type === 'opaque' || a.redirected) return a;
  const h = new Headers(a.headers);
  h.set('Cache-Control', 'no-cache');
  return new Response(a.body, { status: 200, statusText: a.statusText, headers: h });
}

// 저장할 모양: 압축이 풀린 내용이므로 압축 표시를 떼고 실제 크기를 적습니다.
function packed(a, body) {
  const h = new Headers(a.headers);
  h.delete('Content-Encoding'); h.delete('Vary');
  h.set('Content-Length', String(body.byteLength));
  return new Response(body, { status: 200, headers: h });
}

// 소리나 영상은 앞뒤를 잘라 달라고 하는 일이 있습니다.
async function cut(r, a) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(r.headers.get('range') || '');
  if (!m || (!m[1] && !m[2]) || a.status !== 200) return a;
  const all = await a.blob(), size = all.size;
  const from = m[1] ? +m[1] : Math.max(0, size - m[2]), to = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (from > to) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
  const h = new Headers(a.headers);
  h.set('Content-Range', 'bytes ' + from + '-' + to + '/' + size);
  h.set('Content-Length', String(to - from + 1));
  h.set('Accept-Ranges', 'bytes');
  return new Response(all.slice(from, to + 1, all.type), { status: 206, statusText: 'Partial Content', headers: h });
}

const broken = a => a.status >= 500 || a.status === 429;

const pick = async (n, path) => (await caches.open(n.box)).match(flat(path), { ignoreVary: true });

// 이 화면과 똑같은 버전의 저장본. 확인이 덜 된 것(raw)은 그것으로 연 화면에만 씁니다.
const twin = (n, t) => t && [n, n.prev].find(x => x && x.tags[t.path] === t.tag && (!x.raw || x.box === t.box)) || null;

// 대답이 늦거나 끊기면 저장본으로
function either(live, kept, ms = WAIT) {
  return new Promise(done => {
    const timer = setTimeout(done, ms, kept);
    live.then(a => { clearTimeout(timer); done(broken(a) ? kept : a); }, () => { clearTimeout(timer); done(kept); });
  });
}

/* ── 열기 ───────────────────────────────────────────────── */

self.addEventListener('fetch', e => {
  const r = e.request;
  if (off || r.method !== 'GET') return;
  const u = new URL(r.url), near = u.origin === location.origin;
  if (!near && !(u.protocol === 'https:' && LIB.test(u.hostname))) return;
  let g = '';
  if (r.mode === 'navigate') g = near ? first(u.pathname) : '';
  else if (tabs.has(e.clientId)) g = tabs.get(e.clientId).game;
  else if (r.referrer.indexOf(location.origin + '/') === 0) g = first(new URL(r.referrer).pathname);
  else if (near) g = first(u.pathname);
  if (NOT.has(g) || (loaded && !index.has(g))) return;   // 저장본이 없는 곳은 원래대로 둡니다
  e.respondWith(r.mode === 'navigate' ? page(e, r, u, g) : near ? part(e, r, u, g) : outside(r));
});

async function page(e, r, u, g) {
  const born = Date.now(), live = fetch(r, { cache: 'no-cache' });
  live.catch(() => {});
  await ready;
  const n = index.get(g), path = flat(u.pathname);
  if (!n) return live;
  // 끊겼을 때 열 것. 새 버전을 아직 다 못 받았으면 다 받아 둔 앞 버전을 엽니다.
  const from = [n.rest.length && n.prev && n.prev.full && n.prev, n, n.prev].find(x => x && x.tags[path]);
  const kept = from ? await pick(from, path) : n.tags[path + '/'] ? Response.redirect(location.origin + path + '/' + u.search) : null;
  const a = await (kept ? either(live, kept) : live);
  if (!a.ok) return a;                               // 없는 주소이거나, 끝에 / 를 붙인 주소로 넘기는 대답
  const own = a === kept ? from : twin(n, { path, tag: tag(a) });    // 지금 깃허브에 있는 것과 같은 버전의 저장본
  const copy = a === kept ? kept : own && await pick(own, path);
  e.waitUntil(note(e.resultingClientId, { game: g, path, tag: tag(copy || a), box: copy ? own.box : '', born }));
  if (!own) checked.delete(g);                       // 새 버전이 올라왔으니 저장본도 곧 바꿉니다
  if (copy && a !== kept && a.body) a.body.cancel().catch(() => {});
  return copy || a;
}

async function part(e, r, u, g) {
  await ready;
  const n = index.get(g);
  if (!n) return fetch(r);
  const ranged = r.headers.has('range'), hard = r.cache === 'reload' || r.cache === 'no-store';
  const live = () => fetch(ranged ? r : new Request(r, { cache: hard ? r.cache : 'no-cache' }));
  if (u.pathname === GATE) return gate(e, n, live(), g);
  const path = flat(u.pathname), inside = path.indexOf('/' + g + '/') === 0;   // 오락실은 다른 게임의 아이콘도 빌려 씁니다
  const mine = inside && twin(n, await tab(e.clientId, g));
  const kept = mine && await pick(mine, path);
  if (kept) return cut(r, clean(kept));
  // 저장본에 없거나 버전이 다르면 깃허브에서 받습니다. 끊겼을 때 그림과 소리만 다른 저장본에서 빌립니다.
  const spare = inside && CODE.test(path) ? null : await pick(n, path) || (n.prev && await pick(n.prev, path));
  const a = await (spare ? either(live(), spare) : live());
  if (mine && a !== spare && a.status === 200 && !ranged) e.waitUntil(learn(g, mine, path, a.clone()).catch(() => {}));
  return cut(r, clean(a));
}

// 한국 기기에서는 이 파일이 와야 화면이 나옵니다. 화면 한 장을 받느라 이미 오래 기다렸으면 여기서 또 6초를 기다리지 않습니다.
async function gate(e, n, live, g) {
  live.catch(() => {});
  const kept = await pick(n, GATE), t = await tab(e.clientId, g), spent = t && t.born ? Date.now() - t.born : 0;
  const a = await (kept ? either(live, kept, Math.max(1500, WAIT - spent)) : live);
  const renew = async x => {
    if (!x.ok || tag(x) === n.tags[GATE]) return;
    const body = await x.arrayBuffer();
    await (await caches.open(n.box)).put(GATE, packed(x, body));
    n.tags[GATE] = tag(x);
  };
  if (a !== kept) await renew(a.clone());
  else e.waitUntil(live.then(renew).catch(() => {}));   // 늦게라도 오면 다음에 열 때 쓰게 바꿔 둡니다
  return clean(a);
}

async function outside(r) {
  const kept = await (await caches.open(OUTSIDE)).match(r.url, { ignoreVary: true });
  return kept || fetch(r);
}

/* ── 저장하기 ───────────────────────────────────────────── */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (/^keep\d/.test(k) && k.indexOf(V + ':') !== 0) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('message', e => {
  const m = e.data || {}, g = String(m.keep || '');
  if (m.forget) { e.waitUntil(forget()); return; }
  if (off || !/^[\w.-]+$/.test(g) || NOT.has(g)) return;
  e.waitUntil(keep(g, { id: e.source && e.source.id, path: flat(String(m.path || '/' + g + '/')), url: String(m.url || ''), made: +m.made || 0, seen: (m.seen || []).slice(0, 900).map(String) }));
});

// 저장해 둔 것을 전부 지우고 이 기능도 뺍니다.
async function forget() {
  off = true;
  index.clear(); tabs.clear(); recent.clear();
  for (const k of await caches.keys()) if (/^keep\d/.test(k)) await caches.delete(k);
  await self.registration.unregister();
}

const jobs = new Map();
async function keep(g, m) {
  while (jobs.has(g)) await jobs.get(g);
  if (off) return;
  const job = work(g, m).catch(() => {});
  jobs.set(g, job);
  await job;
  jobs.delete(g);
  await tidy().catch(() => {});
}

async function work(g, m) {
  await ready;
  const home = '/' + g + '/', near = new Map(), far = [];     // near 는 화면이 쓴 파일: 저장할 이름 → 부른 주소 그대로
  if (m.path.indexOf(home) === 0) near.set(m.path, m.url);
  for (const s of m.seen) {
    let u; try { u = new URL(s); } catch (x) { continue; }
    const p = flat(u.pathname);
    if (u.origin === location.origin) { if (p !== GATE && !near.has(p) && (p.indexOf(home) === 0 || !CODE.test(p))) near.set(p, u.href); }
    else if (u.protocol === 'https:' && LIB.test(u.hostname)) far.push(u.href);
  }
  await Promise.all([libs(far), game(g, m, home, near).catch(() => {})]);
}

async function game(g, m, home, near) {
  let n = index.get(g);
  if (!n && near.has(m.path)) n = await start(g, home, near, m.path, null, null).catch(() => null);
  else if (n && n.raw) {                             // 지난번에도 확인을 못 했으면 이번에 새로 쓴 파일만 보탭니다
    for (const p of near.keys()) if (!n.tags[p]) { const a = await held(near.get(p)); if (a && !apart(n, home, p, a)) await put(n, home, p, a); }
    await save(g);
  }
  if (!n || n.raw || Date.now() - (checked.get(g) || 0) > 60000) {
    const head = await ask(home, 3);
    if (!head.ok) return;
    checked.set(g, Date.now());
    if (!n || n.raw || n.tags[home] !== tag(head)) n = await start(g, home, near, home, head, n);
  }
  if (m.id && !tabs.has(m.id) && m.made) {           // 저장 기능이 켜지기 전에 열린 화면이 어느 버전인지 맞춰 봅니다
    const a = await pick(n, m.path);
    if (a && Math.abs(time(a) - m.made) < 1500) await note(m.id, { game: g, path: m.path, tag: n.tags[m.path] });
  }
  for (const p of near.keys()) later(n, p, true);
  await fill(g, n, home);
  if (n.prev && !n.rest.length && Date.now() - n.at > 3600000) { await caches.delete(n.prev.box); n.prev = null; await save(g); }
}

/* ── 받기 ───────────────────────────────────────────────── */

async function call(url, cache, more) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 20000);
  try { return await fetch(url, Object.assign({ cache, priority: 'low', signal: stop.signal }, more)); } finally { clearTimeout(timer); }
}

// 네트워크가 끊기면 몇 번 다시 받아 보고, 그래도 안 되면 던집니다. 없는 파일(404)은 그대로 돌려줍니다.
async function ask(path, times) {
  for (let i = 0; ; i++) {
    try {
      const a = await call(path, 'no-cache');
      if (!broken(a)) return a;
      throw new Error('server');
    } catch (x) {
      if (i >= times) throw x;
      await sleep(1500 * Math.pow(2.5, i));
    }
  }
}

// 깃허브에 묻지 않고 브라우저가 들고 있는 것만 꺼냅니다.
async function held(url) {
  try { const a = await call(url, 'only-if-cached', { mode: 'same-origin' }); return a.status === 200 ? a : null; } catch (x) { return null; }
}

function names(text, from, home, maps, bare) {
  const out = new Set();
  const add = (name, base) => {
    let u; try { u = new URL(name, location.origin + base); } catch (x) { return; }
    if (u.origin === location.origin && u.pathname.indexOf(home) === 0) out.add(flat(u.pathname));
  };
  for (const m of text.matchAll(NAME)) {
    if (bare && /^[^./]/.test(m[1])) bare.add(m[1]);
    const map = maps.find(k => m[1].indexOf(k[0]) === 0);
    if (map) { add(map[1] + m[1].slice(map[0].length), home); continue; }
    add(m[1], home);
    if (from !== home) add(m[1], from);
  }
  return out;
}

// 받을 이름에 올립니다. sure 는 글에서 찾은 이름이 아니라 실제로 쓰인 적이 있는 파일
function later(n, p, sure) {
  if (sure && !n.sure[p]) n.sure[p] = 1;
  if (n.tags[p] || n.none[p] || n.rest.indexOf(p) >= 0 || n.rest.length + Object.keys(n.tags).length > 600) return;
  n.rest.push(p);
}

const drop = (n, p) => { const i = n.rest.indexOf(p); if (i >= 0) n.rest.splice(i, 1); };

// 올린 때가 다른 파일. 새로 올린 직후에는 새것과 옛것이 섞여 나올 수 있습니다.
const apart = (n, home, p, a) => !n.loose && p !== GATE && p.indexOf(home) === 0 && n.made && time(a) && Math.abs(time(a) - n.made) > SPAN;

// 섞여 보이는 것이 10분 뒤에도 그대로면 원래 그런 것으로 보고 받아들입니다.
async function mixed(g, n, home) {
  const was = await read('/__mixed/' + g), key = n.tags[home];
  if (was && was.tag === key && Date.now() - was.at > 600000) { n.loose = true; return; }
  if (!was || was.tag !== key) await write('/__mixed/' + g, { tag: key, at: Date.now() });
  throw new Error('mixed');
}

// 파일 하나를 저장본에 넣고, 그 안에 적힌 다른 파일 이름을 받을 이름에 올립니다.
async function put(n, home, p, a) {
  const body = await a.arrayBuffer();
  if (n.size + body.byteLength > LIMIT) { n.none[p] = 1; drop(n, p); return; }
  await (await caches.open(n.box)).put(p, packed(a, body));
  n.size += body.byteLength;
  n.tags[p] = tag(a);
  drop(n, p);
  if (!TEXT.test(p) || p === GATE || p.indexOf(home) !== 0) return;
  if (!bare.has(n.box)) bare.set(n.box, new Set());
  // 글자 묶음마다 파일이 나뉜 글꼴은 수백 개라 이름을 모으지 않습니다. 화면에 쓰인 것만 저장됩니다.
  const text = new TextDecoder().decode(body).replace(/@font-face\s*{[^}]*unicode-range[^}]*}/gi, ''), short = bare.get(n.box);
  const m = /(\/|\.html?)$/.test(p) && /<script[^>]*importmap[^>]*>([\s\S]*?)<\/script>/i.exec(text);
  if (m) {                                           // "three/addons/" 처럼 줄여 부르는 이름을 실제 자리로 바꿉니다
    try { const all = JSON.parse(m[1]).imports; for (const k in all) if (/\/$/.test(k) && !n.maps.some(q => q[0] === k)) n.maps.push([k, all[k]]); } catch (x) {}
    names('"' + [...short].join('" "') + '"', home, home, n.maps).forEach(q => later(n, q));
  }
  names(text, p, home, n.maps, short).forEach(q => later(n, q));
}
const bare = new Map();      // 저장 칸 → 글에서 본 줄임 이름들

// 화면이 이미 쓴 파일만 모아 새 저장본을 만듭니다. 나머지는 fill 이 이어서 받습니다.
// 깃허브에서 받아 온 첫 화면(head)이 없으면 1단계입니다. 지금 화면(main)부터 전부 브라우저가 들고 있는 것으로 채웁니다.
async function start(g, home, near, main, head, old) {
  const raw = !head, box = V + ':' + g + ':' + Date.now().toString(36);
  const n = { box, tags: {}, made: 0, at: Date.now(), size: 0, raw, rest: [], none: {}, sure: {}, hits: {}, maps: [], prev: null, loose: false };
  building.add(box);
  try {
    if (raw) head = await held(near.get(main));
    const door = await (raw ? held(GATE) : ask(GATE, 4));
    if (!head || !door || door.status !== 200) throw new Error('gate');
    n.made = time(head);
    await put(n, home, main, head);
    await put(n, home, GATE, door);
    const line = [...near.keys()].filter(p => p !== main && (raw || CODE.test(p)));
    let bad = null;
    await Promise.all([0, 1, 2, 3].map(async () => {
      while (line.length && !bad) {
        const p = line.shift();
        try {
          const a = await (raw ? held(near.get(p)) : ask(p, 4));
          if (!a || a.status !== 200) continue;
          if (apart(n, home, p, a)) { if (raw) throw new Error('mixed'); await mixed(g, n, home); }
          await put(n, home, p, a);
        } catch (x) { bad = bad || x; }
      }
    }));
    if (bad) throw bad;
    for (const p of near.keys()) later(n, p, true);
    for (const p in old ? old.tags : {}) later(n, p, true);
    (ALSO[g] || '').split(' ').forEach(f => f && later(n, home + f, true));
    if (old && !old.raw) n.prev = old.rest.length && old.prev ? old.prev : { box: old.box, tags: old.tags, made: old.made, full: !old.rest.length };
    if (off) throw new Error('off');
    index.set(g, n);
    await save(g);
    return n;
  } catch (x) {
    await caches.delete(box);
    checked.delete(g);
    throw x;
  } finally {
    building.delete(box);
  }
}

// 아직 없는 파일을 이어서 받습니다. 코드부터 받고, 받을 때마다 적어 둡니다.
async function fill(g, n, home) {
  const taken = new Set();
  let busy = 0, fails = 0;
  const one = async p => {
    const kind = p.replace(/[^/]*?(\.\w+)?$/, '$1'), h = n.hits[kind] || (n.hits[kind] = { yes: 0, no: 0 });
    if (!n.sure[p] && h.no > 2 && !h.yes) { drop(n, p); return; }      // 글에만 있고 실제로는 없는 이름들
    const a = await ask(p, 3);
    if (a.status !== 200) { if (!n.sure[p]) h.no++; n.none[p] = 1; drop(n, p); return; }
    if (apart(n, home, p, a)) await mixed(g, n, home);
    h.yes++;
    await put(n, home, p, a);
    await save(g);
  };
  await Promise.all([0, 1, 2, 3].map(async () => {
    while (!off && fails < 3 && index.get(g) === n) {
      const left = n.rest.filter(p => !taken.has(p)), p = left.find(q => CODE.test(q)) || left[0];
      if (!p) { if (!busy) return; await sleep(60); continue; }
      taken.add(p); busy++;
      try { await one(p); } catch (x) { fails++; if (x.message === 'mixed') { fails = 9; checked.delete(g); } }
      busy--;
    }
  }));
  if (!n.rest.length) bare.delete(n.box);
  if (index.get(g) === n) await save(g);
}

async function learn(g, n, path, a) {
  const body = await a.arrayBuffer(), top = index.get(g);
  if (off || !top || (top !== n && top.prev !== n) || apart(n, '/' + g + '/', path, a) || (top.size || 0) + body.byteLength > LIMIT) return;
  await (await caches.open(n.box)).put(path, packed(a, body));
  top.size += body.byteLength;
  n.tags[path] = tag(a);
  if (n.rest) drop(n, path);
  await save(g);
}

async function libs(list) {
  const c = await caches.open(OUTSIDE);
  let count = (await c.keys()).length;
  for (const u of new Set(list)) {
    if (count > 900) return;
    if (await c.match(u, { ignoreVary: true })) continue;
    try { const a = await call(u, 'default', { mode: 'cors', credentials: 'omit' }); if (a.status === 200) { await c.put(u, a); count++; } } catch (x) {}
  }
}

// 닫힌 화면의 기록과 쓰지 않는 칸을 치웁니다.
async function tidy() {
  if (off) return;
  const open = new Set((await self.clients.matchAll({ includeUncontrolled: true, type: 'all' })).map(c => c.id));
  for (const id of tabs.keys()) if (!open.has(id)) tabs.delete(id);
  const c = await caches.open(INDEX);
  for (const k of await c.keys()) {
    const m = /^\/__tab\/(?!last-)(.+)$/.exec(new URL(k.url).pathname);
    if (m && !open.has(m[1])) await c.delete(k);
  }
  for (const k of await caches.keys()) {
    if (k.indexOf(V + ':') !== 0 || k === INDEX || k === OUTSIDE || building.has(k)) continue;
    if (![...index.values()].some(n => n.box === k || (n.prev && n.prev.box === k))) await caches.delete(k);
  }
}
