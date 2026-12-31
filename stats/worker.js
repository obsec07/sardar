// Visitor stats for the site: a small Cloudflare Worker with a D1 database.
//   POST /hit      one page opened, one writeup finished or one contact link clicked (from the site only)
//   GET  /         the login page, which turns into the stats once you are in
//   GET  /blogs, /blog?slug=, /pic/<id>   what people may see: published blogs and the pictures in them
//   POST /login    { name, pass }     POST /logout
//   behind the login: GET /stats, /visits, /desk, /desk/blog    POST /desk/save, /desk/act, /desk/pic, /desk/bring
// What is kept per visit: the minute, the page, where it came from, city, region, country, network name, kind of device, browser and system,
// and the first half of the IP address (49.37.x.x), which is deleted after 30 days. The rest goes after 13 months.
// Never kept: the full IP address, the browser's full description, or an id that ties two visits together.
import page from './page.html';
import seed from './seed.txt';
import { pages } from './pages.json';
import markdownit from './markdown-it.min.js';
import { desk, Oops } from './desk.js';
globalThis.markdownit = markdownit;
import { period, FILTERS, RANGES, TZ, HOUR, DAY } from './shared.js';
const PLACE = "city || '|' || region || '|' || country";

const TABLES = [
  `CREATE TABLE IF NOT EXISTS hits (ts INTEGER NOT NULL, kind INTEGER NOT NULL, page TEXT NOT NULL, what TEXT NOT NULL, source TEXT NOT NULL,
    country TEXT NOT NULL, region TEXT NOT NULL, city TEXT NOT NULL, network TEXT NOT NULL, ip TEXT NOT NULL, device TEXT NOT NULL, browser TEXT NOT NULL, system TEXT NOT NULL, v INTEGER NOT NULL, u INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS hits_ts ON hits (ts)',
  'CREATE TABLE IF NOT EXISTS days (day INTEGER PRIMARY KEY, n INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, until INTEGER NOT NULL)',
  `CREATE TABLE IF NOT EXISTS blogs (slug TEXT PRIMARY KEY, work TEXT NOT NULL, live TEXT, html TEXT NOT NULL DEFAULT '', figs TEXT, hold TEXT NOT NULL DEFAULT '', base INTEGER NOT NULL DEFAULT 0,
    bin INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  'CREATE TABLE IF NOT EXISTS versions (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL, ts INTEGER NOT NULL, what TEXT NOT NULL, post TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS versions_slug ON versions (slug, id)',
  'CREATE TABLE IF NOT EXISTS pics (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL)',
  'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS tries (who TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL)',
];
const PER_DAY = 20000, TRIES = 6, ALL_TRIES = 200, WAIT = 15 * 60e3, STAY = 7 * DAY, COOKIE = '__Host-stats';
let made = null;
const ready = env => (made ||= prepare(env).catch(e => { made = null; throw e; }));
// first run: make the tables and put in the blogs the site started with. The database reads the list itself, so this costs the server almost nothing.
// A blog nobody has touched in the panel follows the site's own copy; every other one is left alone.
async function prepare(env) {
  await env.DB.batch(TABLES.map(t => env.DB.prepare(t)));
  if ((await env.DB.prepare("SELECT v FROM meta WHERE k = 'seed'").first())?.v === env.VERSION) return;
  await env.DB.batch([env.DB.prepare(`INSERT INTO blogs (slug, work, live, figs, base, rev, updated) SELECT json_extract(value, '$.slug'), json_extract(value, '$.post'), json_extract(value, '$.post'), json_extract(value, '$.figs'), 1, 1, 0 FROM json_each(?1) WHERE 1
    ON CONFLICT (slug) DO UPDATE SET work = excluded.work, live = excluded.live, figs = excluded.figs WHERE blogs.base = 1 AND blogs.bin = 0 AND blogs.work = blogs.live`).bind(seed),
    env.DB.prepare("INSERT INTO meta VALUES ('seed', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(env.VERSION)]);
}
const SAFE = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow', 'x-frame-options': 'DENY', 'strict-transport-security': 'max-age=31536000' };
const json = (d, status = 200, more = {}) => new Response(JSON.stringify(d), { status, headers: { ...SAFE, 'content-type': 'application/json; charset=utf-8', ...more } });
const none = () => new Response(null, { status: 204, headers: SAFE });
const te = new TextEncoder(), hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''), bytes = h => Uint8Array.from(h.match(/../g) || [], x => parseInt(x, 16));
const sha = async s => hex(await crypto.subtle.digest('SHA-256', te.encode(s)));
const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1)); return d === 0; };
const body = async (req, max) => { if (Number(req.headers.get('content-length')) > max * 4) return null; const t = await req.text(); if (t.length > max) return null; try { const v = JSON.parse(t); return v && typeof v === 'object' ? v : null; } catch { return null; } };

// one network: an IPv4 address, or the first 48 bits of an IPv6 one, because a single person can own billions of those
const wide = ip => { const [a, b] = ip.toLowerCase().split('::'), l = a ? a.split(':') : [], r = b ? b.split(':') : []; while (b !== undefined && l.length + r.length < 8) l.push('0'); return [...l, ...r].map(x => x.replace(/^0+(?=.)/, '')); };
function network(req) { const ip = req.headers.get('cf-connecting-ip') || ''; return ip.includes(':') ? wide(ip).slice(0, 3).join(':') : ip; }
// held in memory for a minute at most, never stored: stops one network from using up the free plan
const busy = new Map();
function flood(kind, req, max) { const k = kind + network(req), now = Date.now(); let e = busy.get(k); if (!e || now - e.at > 60e3) { if (busy.size > 5000) busy.clear(); busy.set(k, e = { at: now, n: 0 }); } return ++e.n > max; }

const SOURCES = [[/(^|\.)instagram\.com$|^ig$|^insta(gram)?$/, 'Instagram'], [/(^|\.)linkedin\.com$|^lnkd\.in$|^linkedin$/, 'LinkedIn'], [/(^|\.)github\.com$|^github$/, 'GitHub'], [/^t\.co$|(^|\.)(twitter|x)\.com$|^twitter$|^x$/, 'X'],
  [/(^|\.)google\.[a-z.]+$|^google$/, 'Google'], [/(^|\.)bing\.com$/, 'Bing'], [/duckduckgo/, 'DuckDuckGo'], [/(^|\.)reddit\.com$|^reddit$/, 'Reddit'], [/whatsapp|^wa\.me$/, 'WhatsApp'], [/^t\.me$|telegram/, 'Telegram'], [/discord/, 'Discord'],
  [/(^|\.)medium\.com$|^medium$/, 'Medium'], [/(^|\.)youtube\.com$|^youtu\.be$|^youtube$/, 'YouTube'], [/(^|\.)facebook\.com$|^facebook$/, 'Facebook'], [/hackthebox/, 'Hack The Box'], [/chatgpt\.com$|openai\.com$/, 'ChatGPT']];
const APPS = [[/Instagram/, 'Instagram'], [/LinkedInApp/, 'LinkedIn'], [/FBAN|FBAV/, 'Facebook'], [/Twitter/, 'X'], [/WhatsApp/, 'WhatsApp'], [/Telegram/, 'Telegram'], [/Discord/, 'Discord']];
function from(s, ua) {
  const t = typeof s === 'string' ? s.toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9.-]/g, '').slice(0, 60) : '';
  if (t) return (SOURCES.find(([r]) => r.test(t)) || [0, t])[1];
  return (APPS.find(([r]) => r.test(ua)) || [0, 'Direct or unknown'])[1];
}
function gear(ua, touch) {
  const pad = /iPad/.test(ua) || (/Macintosh/.test(ua) && touch);
  return { system: pad ? 'iPadOS' : /iPhone|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Other',
    device: pad || (/Android/.test(ua) && !/Mobile/.test(ua)) ? 'Tablet' : /Mobi|iPhone|iPod/.test(ua) ? 'Phone' : 'Computer',
    browser: /Edg(A|iOS)?\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\/|FxiOS/.test(ua) ? 'Firefox' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\/|AppleWebKit/.test(ua) ? 'Safari' : 'Other' };
}
const BOT = /bot\b|bot\/|crawl|spider|slurp|preview|externalhit|headless|lighthouse|curl|wget|python|go-http|java\/|axios|node|scrapy|phantom/i;

// where the visit came from, as Cloudflare already knows it. A city from an IP address is a good guess, not a position
const word = (v, max) => String(v || '').replace(/[^\p{L}\p{N} .,&'()/+-]/gu, '').trim().slice(0, max);
function spot(req) { const c = req.cf || {}; return [/^[A-Z]{2}$/.test(c.country || '') ? c.country : 'XX', word(c.region, 60), word(c.city, 60), word(c.asOrganization, 80), half(req.headers.get('cf-connecting-ip') || '')]; }
// the first half only: 49.37.x.x, or 2405:201:x for the longer kind
const half = ip => (/^\d+\.\d+\.\d+\.\d+$/.test(ip) ? ip.split('.').slice(0, 2).join('.') + '.x.x' : ip.includes(':') ? wide(ip).slice(0, 2).join(':') + ':x' : '');
let slugs = { at: 0, all: new Set() };
async function isBlog(slug, env) { if (!/^[a-z0-9-]{1,80}$/.test(slug)) return false; await ready(env); if (Date.now() - slugs.at > 60e3) slugs = { at: Date.now(), all: new Set((await env.DB.prepare('SELECT slug FROM blogs WHERE live IS NOT NULL AND bin = 0').all()).results.map(r => r.slug)) }; return slugs.all.has(slug); }
let fullDay = 0;
async function hit(req, env) {
  const ua = req.headers.get('user-agent') || '';
  if (req.headers.get('origin') !== env.SITE_ORIGIN || !ua || BOT.test(ua) || flood('hit', req, 60)) return none();
  const b = await body(req, 600);
  if (!b || typeof b.p !== 'string' || !(pages.includes(b.p) || await isBlog(b.p, env)) || ![0, 1, 2].includes(b.k) || (b.k === 2 && !['Email', 'GitHub', 'LinkedIn', 'Instagram'].includes(b.w))) return none();
  await ready(env);
  const now = Date.now(), day = Math.floor((now + TZ) / DAY), g = gear(ua, b.t === 1), first = b.k === 0;
  if (fullDay === day) return none();
  const { n } = await env.DB.prepare('INSERT INTO days (day, n) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET n = n + 1 RETURNING n').bind(day).first();
  if (n > PER_DAY) { fullDay = day; return none(); } // someone is flooding it: stop writing until tomorrow
  await env.DB.prepare('INSERT INTO hits VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(Math.floor(now / 60e3) * 60e3, b.k, b.p, b.k === 2 ? b.w : '', from(b.s, ua), ...spot(req), g.device, g.browser, g.system, first && b.v === 1 ? 1 : 0, first && b.u === 1 ? 1 : 0).run();
  return none();
}

// ---- login: the password is only here as a salted hash, and guessing is slowed down ----
async function passes(env, name, pass) {
  const [salt, rounds, want] = String(env.STATS_HASH || '').split('.');
  if (!want || !env.STATS_USER) return false;
  const key = await crypto.subtle.importKey('raw', te.encode(pass), 'PBKDF2', false, ['deriveBits']);
  const got = hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(salt), iterations: Number(rounds) }, key, 256));
  const okName = same(await sha(name.toLowerCase()), await sha(env.STATS_USER.toLowerCase())), okPass = same(got, want);
  return okName && okPass;
}
const mins = ms => { const n = Math.max(1, Math.ceil(ms / 60e3)); return `${n} minute${n === 1 ? '' : 's'}`; };
const pass_ = (env, token) => sha(`${token}|${env.STATS_HASH}`); // a login ends by itself when the password changes
async function login(req, env) {
  if (flood('login', req, 20)) return json({ error: 'Too many tries. Wait a minute.' }, 429);
  const b = await body(req, 1000);
  if (!b || typeof b.name !== 'string' || typeof b.pass !== 'string' || !b.name.trim() || !b.pass) return json({ error: 'Type your username and password.' }, 400);
  await ready(env);
  // tries are counted before the password is looked at, per network (under a keyed hash) and for everybody together
  const now = Date.now(), who = await sha(`${env.STATS_HASH}|${network(req)}`), add = env.DB.prepare(`INSERT INTO tries (who, n, until) VALUES (?1, 1, ?2) ON CONFLICT (who) DO UPDATE SET n = CASE WHEN until < ?3 THEN 1 ELSE n + 1 END, until = CASE WHEN until < ?3 THEN ?2 ELSE until END RETURNING n, until`);
  const t = await add.bind(who, now + WAIT, now).first();
  if (t.n > TRIES) return json({ error: `Too many tries. Wait ${mins(t.until - now)}.` }, 429);
  const all = await add.bind('everybody', now + HOUR, now).first();
  if (all.n > ALL_TRIES) return json({ error: `Somebody is guessing a lot, so logging in is closed for ${mins(all.until - now)}.` }, 429);
  if (!(await passes(env, b.name.trim(), b.pass))) { const left = TRIES - t.n; return json({ error: 'That username and password don’t match.' + (left <= 2 ? left ? ` ${left} ${left === 1 ? 'try' : 'tries'} left.` : ` Wait ${mins(t.until - now)} before you try again.` : '') }, 401); }
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.batch([env.DB.prepare('DELETE FROM tries WHERE who = ?').bind(who), env.DB.prepare("UPDATE tries SET n = MAX(0, n - 1) WHERE who = 'everybody'"), env.DB.prepare('INSERT INTO sessions VALUES (?, ?)').bind(await pass_(env, token), now + STAY)]);
  return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${STAY / 1000}` });
}
const token = req => (new RegExp(`(?:^|; )${COOKIE}=([0-9a-f]{64})(?:;|$)`).exec(req.headers.get('cookie') || '') || [])[1];
async function inside(req, env) {
  const t = token(req); if (!t) return false; await ready(env);
  return !!(await env.DB.prepare('SELECT 1 x FROM sessions WHERE id = ? AND until > ?').bind(await pass_(env, t), Date.now()).first());
}
async function logout(req, env) {
  const t = token(req); if (t) { await ready(env); await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await pass_(env, t)).run(); }
  return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0` });
}

const COLUMN = { ...Object.fromEntries(FILTERS.map(k => [k, k])), place: PLACE }; // the only names that ever reach the database
async function stats(url, env, now) {
  const q = url.searchParams, range = Object.hasOwn(RANGES, q.get('range')) ? q.get('range') : '30d', p = period(range, now), on = FILTERS.filter(k => q.get(k));
  const args = on.map(k => q.get(k).slice(0, 160)), and = on.map(k => ` AND ${COLUMN[k]} = ?`).join(''), who = q.get('page') ? 'u' : 'v'; // names come from FILTERS, never from the address
  const W = `FROM hits WHERE ts >= ? AND ts <= ?${and}`, now_ = [p.from, now, ...args], old_ = [p.from - p.len, now - p.len, ...args];
  const SUM = `COALESCE(SUM(${who} * (kind = 0)), 0) visitors, COALESCE(SUM(kind = 0), 0) views, COALESCE(SUM(kind = 1), 0) finished`;
  const run = (sql, a) => env.DB.prepare(sql).bind(...a);
  // four passes over the visits, whatever the page shows: the free plan counts every row that is read
  const [slots, old, pages, people, last, start] = (await env.DB.batch([
    run(`SELECT (ts - ${p.from}) / ${p.unit} i, ((ts + ${TZ}) / ${DAY} + 3) % 7 * 12 + (ts + ${TZ}) % ${DAY} / ${2 * HOUR} c, ${SUM} ${W} GROUP BY 1, 2`, now_),
    run(`SELECT ${SUM} ${W}`, old_),
    run(`SELECT page, what, SUM(kind = 0) n, SUM(kind = 1) done, SUM(kind = 2) taps ${W} GROUP BY 1, 2`, now_),
    run(`SELECT source, country, ${PLACE} place, network, device, browser, system, SUM(${who}) n ${W} AND kind = 0 GROUP BY 1, 2, 3, 4, 5, 6, 7 HAVING n > 0 ORDER BY n DESC LIMIT 5000`, now_),
    run(`SELECT COUNT(*) n ${W} AND kind = 0`, [now - 300e3 + 1, now, ...args]),
    run('SELECT MIN(ts) t FROM hits', []),
  ])).map(x => x.results);
  const series = Array.from({ length: p.n }, (_, i) => ({ t: p.from + i * p.unit, visitors: 0, views: 0, finished: 0 })), hours = Array(84).fill(0), total = { visitors: 0, views: 0, finished: 0 };
  for (const s of slots) { hours[s.c] += s.views; for (const k in total) { total[k] += s[k]; if (series[s.i]) series[s.i][k] += s[k]; } }
  const top = (rows, key, n, max) => { const m = new Map(); for (const r of rows) if (r[n]) m.set(r[key], (m.get(r[key]) || 0) + r[n]); return [...m].map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n || (a.k < b.k ? -1 : 1)).slice(0, max); };
  const done = Object.fromEntries(pages.filter(r => !r.what).map(r => [r.page, r.done])), by = k => top(people, k, 'n', 60);
  return { now, unit: p.unit, series, hours, total, before: start[0].t && start[0].t <= p.from - p.len + DAY ? old[0] : null, pages: top(pages, 'page', 'n', 80).map(x => ({ ...x, done: done[x.k] || 0 })),
    sources: by('source'), countries: by('country'), places: by('place'), networks: by('network'), devices: by('device'), browsers: by('browser'), systems: by('system'), clicks: top(pages, 'what', 'taps', 9), lately: last[0].n };
}

// the newest visits, page by page. The panel puts the ones that belong together in one row
async function visits(url, env, now) {
  const q = url.searchParams, before = Number(q.get('before')) || now;
  const rows = (await env.DB.prepare('SELECT rowid id, ts, page, source, country, region, city, network, ip, device, browser, system FROM hits WHERE kind = 0 AND ts <= ? ORDER BY ts DESC, rowid DESC LIMIT 200').bind(before).all()).results;
  return { now, rows, more: rows.length === 200 };
}

// ---- blogs ----
const parse = r => r && { ...r, work: JSON.parse(r.work), live: r.live ? JSON.parse(r.live) : null, figs: r.figs ? JSON.parse(r.figs) : null };
const store = env => ({
  all: async () => (await env.DB.prepare("SELECT slug, json_remove(work, '$.text') work, json_remove(live, '$.text') live, live IS NOT NULL AND work != live changed, hold, base, bin, rev, updated FROM blogs").all()).results.map(parse),
  get: async s => parse(await env.DB.prepare('SELECT * FROM blogs WHERE slug = ?').bind(s).first()),
  put: async (r, rev) => { const v = [JSON.stringify(r.work), r.live ? JSON.stringify(r.live) : null, r.html, r.figs ? JSON.stringify(r.figs) : null, r.hold, r.base ? 1 : 0, r.bin, (rev || 0) + 1, r.updated, r.slug];
    const x = await (rev === null ? env.DB.prepare('INSERT OR IGNORE INTO blogs (work, live, html, figs, hold, base, bin, rev, updated, slug) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(...v)
      : env.DB.prepare('UPDATE blogs SET work = ?, live = ?, html = ?, figs = ?, hold = ?, base = ?, bin = ?, rev = ?, updated = ? WHERE slug = ? AND rev = ?').bind(...v, rev)).run();
    if (x.meta.changes !== 1) return false; r.rev = (rev || 0) + 1; slugs.at = 0; return true; },
  versions: async s => (await env.DB.prepare('SELECT id, ts, what FROM versions WHERE slug = ? ORDER BY id DESC LIMIT 30').bind(s).all()).results,
  version: async (s, id) => { const r = Number.isInteger(id) && await env.DB.prepare('SELECT post FROM versions WHERE slug = ? AND id = ?').bind(s, id).first(); return r ? JSON.parse(r.post) : null; },
  forget: s => env.DB.prepare('DELETE FROM versions WHERE slug = ?').bind(s).run(),
  keep: (s, ts, what, post) => env.DB.batch([env.DB.prepare('INSERT INTO versions (slug, ts, what, post) VALUES (?,?,?,?)').bind(s, ts, what, JSON.stringify(post)), env.DB.prepare('DELETE FROM versions WHERE slug = ?1 AND id NOT IN (SELECT id FROM versions WHERE slug = ?1 ORDER BY id DESC LIMIT 30)').bind(s)]),
});
// what a picture really is, from its first bytes. The panel redraws every picture before it sends it, which drops the place, time and phone model; anything that still carries them is refused
const KINDS = [['image/jpeg', b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], ['image/webp', b => b[0] === 82 && b[1] === 73 && b[2] === 70 && b[8] === 87 && b[9] === 69 && b[10] === 66 && b[11] === 80], ['image/png', b => b[0] === 0x89 && b[1] === 80 && b[2] === 78 && b[3] === 71]];
const has = (b, s) => { const w = te.encode(s); outer: for (let i = b.indexOf(w[0]); i >= 0; i = b.indexOf(w[0], i + 1)) { for (let j = 1; j < w.length; j++) if (b[i + j] !== w[j]) continue outer; return true; } return false; };
async function addPic(req, env) {
  if (Number(req.headers.get('content-length')) > 1.5e6) throw new Oops(413, 'That picture is too big.');
  const b = new Uint8Array(await req.arrayBuffer()), kind = b.length < 1.5e6 && KINDS.find(([, is]) => is(b)); if (!kind) throw new Oops(400, 'That isn’t a picture I can use.');
  const head = b.subarray(0, 4096); if (has(head, 'Exif') || has(head, 'ns.adobe.com')) throw new Oops(400, 'That picture still has hidden details in it. Add it again.');
  const id = hex(crypto.getRandomValues(new Uint8Array(16))); await env.DB.prepare('INSERT INTO pics VALUES (?,?,?,?)').bind(id, Date.now(), kind[0], b).run(); return { id };
}
async function pic(id, req, env) { // people get a picture only while a published blog shows it
  await ready(env); const seen = await env.DB.prepare('SELECT 1 x FROM blogs WHERE live IS NOT NULL AND bin = 0 AND instr(html, ?) LIMIT 1').bind(id).first(); if (!seen && !(await inside(req, env))) return json({ error: 'No such picture.' }, 404);
  const r = await env.DB.prepare('SELECT type, data FROM pics WHERE id = ?').bind(id).first(); if (!r) return json({ error: 'No such picture.' }, 404);
  return new Response(new Uint8Array(r.data), { headers: { ...SAFE, 'content-type': r.type, 'cache-control': seen ? 'public, max-age=3600' : 'private, no-store', 'cross-origin-resource-policy': 'cross-origin', 'content-security-policy': "default-src 'none'" } });
}

function home(env) {
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
  return new Response(page.replaceAll('__NONCE__', nonce).replaceAll('__SITE__', env.SITE_URL), { headers: { ...SAFE, 'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' blob: data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'` } });
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url), at = `${req.method} ${url.pathname}`;
    try {
      if (at === 'POST /hit') return await hit(req, env);
      if (at === 'GET /') return home(env);
      if (at === 'GET /health') return json({ ok: true, version: env.VERSION || '' });
      const open = { 'access-control-allow-origin': env.SITE_ORIGIN, vary: 'origin', 'cache-control': 'no-cache' }, D = desk(store(env)), id = /^GET \/pic\/([a-f0-9]{32})$/.exec(at);
      if (at === 'GET /blogs') { await ready(env); return json(await D.shown(), 200, open); }
      if (at === 'GET /blog') { await ready(env); return json(await D.read(url.searchParams.get('slug')), 200, open); }
      if (id) return await pic(id[1], req, env);
      if (req.method === 'POST' && req.headers.get('origin') !== url.origin) return json({ error: 'Not from here.' }, 403);
      if (at === 'POST /login') return await login(req, env);
      if (at === 'POST /logout') return await logout(req, env);
      // everything from here on needs the login
      if (!(await inside(req, env))) return json({ error: 'Log in first.' }, 401);
      if (at === 'GET /stats') return json(await stats(url, env, Date.now()));
      if (at === 'GET /visits') return json(await visits(url, env, Date.now()));
      if (at === 'GET /desk') return json(await D.list());
      if (at === 'GET /desk/blog') return json(await D.open(url.searchParams.get('slug')));
      if (at === 'POST /desk/pic') return json(await addPic(req, env));
      const max = { 'POST /desk/save': 260000, 'POST /desk/act': 1000, 'POST /desk/bring': 1500000 }[at];
      if (max) { const b = await body(req, max); if (!b) return json({ error: 'That didn’t arrive in one piece. Try again.' }, 400); return json(await D[{ save: 'save', act: 'act', bring: 'bring' }[url.pathname.slice(6)]](b)); }
      return json({ error: 'Nothing here.' }, 404);
    } catch (e) { if (e instanceof Oops) return json({ error: e.message }, e.status); console.error(e); return url.pathname === '/hit' ? none() : json({ error: 'The server had a problem. Try again in a minute.' }, 500); }
  },
  // every night: cut old IP parts, forget old visits, old logins and old tries
  async scheduled(_, env) {
    await ready(env); const now = Date.now();
    await env.DB.batch([env.DB.prepare('DELETE FROM hits WHERE ts < ?').bind(now - 400 * DAY), env.DB.prepare("UPDATE hits SET ip = '' WHERE ts < ? AND ip != ''").bind(now - 30 * DAY), env.DB.prepare('DELETE FROM days WHERE day < ?').bind(Math.floor((now + TZ) / DAY) - 2),
      env.DB.prepare('DELETE FROM sessions WHERE until < ?').bind(now), env.DB.prepare('DELETE FROM tries WHERE until < ?').bind(now),
      // pictures that no blog and no older version uses
      env.DB.prepare('DELETE FROM pics WHERE ts < ? AND NOT EXISTS (SELECT 1 FROM blogs WHERE instr(work, pics.id) OR instr(live, pics.id)) AND NOT EXISTS (SELECT 1 FROM versions WHERE instr(post, pics.id))').bind(now - 2 * DAY)]);
  },
};
