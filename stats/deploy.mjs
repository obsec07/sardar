// Run by .github/workflows/site.yml on every push. Puts the page together in _site/ and, once the three secrets are set,
// the private stats server on Cloudflare. Without the secrets the site goes out without stats and without a login link.
import { pbkdf2Sync, randomBytes, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..'), env = process.env, out = path.join(root, '_site');
const CF = env.CF_API || 'https://api.cloudflare.com/client/v4', NAME = 'sardar-stats', ROUNDS = 25000;
const site = (env.SITE_URL || '').replace(/\/*$/, '/'), read = f => readFileSync(path.join(here, f), 'utf8');

async function cf(p, method = 'GET', body) {
  const r = await fetch(CF + p, { method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20e3), headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'content-type': 'application/json' } });
  const j = await r.json().catch(() => ({})); if (r.ok && j.success !== false) return j.result;
  throw Object.assign(Error(`Cloudflare said ${r.status}: ${(j.errors || []).map(e => e.message).join('; ') || 'no reason given'}`), { status: r.status, codes: (j.errors || []).map(e => e.code) });
}
async function server() {
  const { CLOUDFLARE_API_TOKEN: key, STATS_USER: user, STATS_PASSWORD: pass } = env, missing = Object.entries({ CLOUDFLARE_API_TOKEN: key, STATS_USER: user, STATS_PASSWORD: pass }).filter(x => !x[1]).map(x => x[0]);
  if (missing.length) { console.log(`::notice::Visitor stats are off. Missing secrets: ${missing.join(', ')}.`); return ''; }
  if (pass.length < 10) throw Error('STATS_PASSWORD is too short. Use at least 10 characters.');
  const acc = env.CLOUDFLARE_ACCOUNT_ID || (await cf('/accounts?per_page=50'))[0]?.id; if (!acc) throw Error('The Cloudflare token can’t see an account. Make it from the "Edit Cloudflare Workers" template.');
  let sub; try { sub = (await cf(`/accounts/${acc}/workers/subdomain`)).subdomain; } catch (e) { if (e.status !== 404 && !e.codes.includes(10007)) throw e; }
  if (!sub) { const name = `${(env.GITHUB_REPOSITORY_OWNER || 'site').toLowerCase()}-${randomBytes(2).toString('hex')}`; sub = (await cf(`/accounts/${acc}/workers/subdomain`, 'PUT', { subdomain: name })).subdomain || name; }
  const db = (await cf(`/accounts/${acc}/d1/database?name=${NAME}&per_page=100`)).find(d => d.name === NAME) || await cf(`/accounts/${acc}/d1/database`, 'POST', { name: NAME });
  const version = createHash('sha256').update(['worker.js', 'shared.js', 'render.js', 'desk.js', 'page.html', 'pages.json', 'seed.txt'].map(read).join('')).digest('hex').slice(0, 12), url = `https://${NAME}.${sub}.workers.dev`;
  const salt = createHash('sha256').update(`${NAME}|${acc}|${db.uuid}`).digest().subarray(0, 16), hash = `${salt.toString('hex')}.${ROUNDS}.${pbkdf2Sync(pass, salt, ROUNDS, 32, 'sha256').toString('hex')}`; // only this leaves GitHub, never the password. Same password, same hash, so a new version doesn't log you out
  const config = path.join(here, '.deploy.json'), secrets = path.join(here, '.deploy.secrets.json');
  try {
    writeFileSync(config, JSON.stringify({ ...JSON.parse(read('wrangler.json')), name: NAME, d1_databases: [{ binding: 'DB', database_name: NAME, database_id: db.uuid }], vars: { SITE_URL: site, SITE_ORIGIN: new URL(site).origin, VERSION: version } }));
    writeFileSync(secrets, JSON.stringify({ STATS_USER: user, STATS_HASH: hash }), { mode: 0o600 });
    const { STATS_PASSWORD, ...clean } = env, w = spawnSync(env.WRANGLER || 'npx --yes wrangler@4', ['deploy', '--config', config, '--secrets-file', secrets], { shell: true, stdio: 'inherit', cwd: here, env: { ...clean, CLOUDFLARE_ACCOUNT_ID: acc } });
    if (w.status !== 0) throw Error('Cloudflare did not accept the server. The lines above say why.');
  } finally { rmSync(config, { force: true }); rmSync(secrets, { force: true }); }
  return url;
}
let url = ''; try { url = await server(); if (url) console.log(`Stats: ${url}`); } catch (e) { console.log(`::error::Visitor stats: ${e.message}`); process.exitCode = env.STATS_MUST_WORK ? 1 : 0; }
let html = readFileSync(path.join(root, 'index.html'), 'utf8');
if (url) html = html.replace('<!--login-->', () => `<a href="#privacy">Privacy</a><a href="${url}/" rel="nofollow">Log in</a>`).replace('<!--note-->', () => read('note.html')).replace('<!--count-->', () => `<script>${read('live.js').replaceAll('__STATS_URL__', url)}</script>`);
rmSync(out, { recursive: true, force: true }); mkdirSync(out); writeFileSync(path.join(out, 'index.html'), html); for (const f of ['img', 'robots.txt', 'sitemap.xml', '404.html']) cpSync(path.join(root, f), path.join(out, f), { recursive: true }); writeFileSync(path.join(out, '.nojekyll'), '');
