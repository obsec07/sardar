// The blog desk: what happens on save, publish, unpublish and undo. The server gives it a database, the preview gives it a plain list in memory.
// Every blog has a working copy ("work") and, once published, the copy people see ("live"). Saving never touches what people see.
import { render, headline, showDate, order, GROUPS } from './render.js';
const TAKEN = new Set(['home', 'about', 'findings', 'writing', 'chain', 'tools', 'contact', 'stats', 'privacy', 'research-list', 'box-list', 'bg', 'new']);
export class Oops extends Error { constructor(status, message) { super(message); this.status = status; } }
const str = (v, max) => (typeof v === 'string' ? v.replace(/\r/g, '').slice(0, max) : ''), line = (v, max) => str(v, max).replace(/\s+/g, ' ').trim();
export function clean(p, old = {}) {
  const group = Object.hasOwn(GROUPS, p.group) ? p.group : 'Research', date = /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/.test(p.date) ? p.date : '';
  const o = { title: line(p.title, 140), head: line(p.head, 240), summary: line(p.summary, 260), date, group, level: GROUPS[group].includes(p.level) ? p.level : '', finding: line(p.finding, 80), paid: group === 'Research' && /^[€$£₹]?\d[\d,.]{0,12}( ?(EUR|USD|INR|GBP))?$/.test(line(p.paid, 20)) ? line(p.paid, 20) : '', pin: !!p.pin, text: str(p.text, 200000) };
  if (old.short) o.short = true; if (old.smart) o.smart = true; if (old.pos) o.pos = old.pos; if (old.lock) o.lock = true; if (/^locked-\d{1,3}$/.test(old.opens)) o.opens = old.opens; return o; // set by the first import only
}
export const slugOf = t => t.toLowerCase().normalize('NFKD').replace(/[’'`]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/, '');
// pictures drawn for the first blogs: only these plain tags, nothing that could run or load anything
export const safeFig = h => typeof h === 'string' && h.length < 20000 && h.replace(/<\/?(figure|figcaption|div|b|ol|ul|li|mark|pre|i|span|h5|p|small|br|u|table|thead|tbody|tr|td|th|code)( class="[\w -]*")?>/g, '').replace(/<img src="img\/[\w-]+\.webp"( (width|height)="\d+"| loading="lazy"| alt="[^"<>]*")*>/g, '').search(/[<>]/) < 0;
const SAME = (a, b) => JSON.stringify(a) === JSON.stringify(b), GAP = 10 * 60e3;

export function desk(db, clock = Date.now) {
  const need = async slug => { const r = typeof slug === 'string' && await db.get(slug); if (!r || r.bin < 0) throw new Oops(404, 'That blog isn’t here any more.'); return r; };
  const put = async (r, rev) => { r.updated = clock(); if (!(await db.put(r, rev))) throw new Oops(409, 'This blog was changed on another device. Open it again to get the newest one.'); return r.rev; };
  const mine = async (slug, rev) => { const r = await need(slug); if (r.rev !== rev) throw new Oops(409, 'This blog was changed on another device. Open it again to get the newest one.'); return r; };
  const state = r => (r.bin ? 'bin' : !r.live ? 'draft' : r.changed ? 'changed' : 'live');
  // a locked entry stands on the site for a writeup that waits for disclosure. It goes when the writeup is published, and comes back when that is taken off
  const swap = async (r, show) => { const l = r.work.opens && await db.get(r.work.opens); if (!l || !l.work.lock || l.bin || !!l.live === show) return; l.live = show ? l.work : null; l.html = show ? render(l.work, null, () => '') : ''; l.base = 0; await put(l, l.rev); };
  const D = {
    list: async () => { const all = await db.all(), has = new Set(all.filter(r => r.bin >= 0).map(r => r.work.opens)); return all.filter(r => r.bin >= 0 && !(r.work.lock && has.has(r.slug))).map(r => ({ slug: r.slug, lock: r.work.lock || !!r.work.opens && !r.live && !r.bin, title: r.work.title || 'No title yet', date: r.work.date, group: r.work.group, level: r.work.level, pin: r.work.pin, short: r.work.short, pos: r.work.pos, state: state(r), hold: r.hold, updated: r.updated })).sort((a, b) => (a.state === 'live' ? 1 : 0) - (b.state === 'live' ? 1 : 0) || order(a, b)); },
    open: async slug => { const r = await need(slug); return { slug, post: r.work, state: state({ ...r, changed: r.live && !SAME(r.work, r.live) }), hold: r.hold, rev: r.rev, updated: r.updated, figs: r.figs || {}, versions: await db.versions(slug) }; },
    save: async ({ slug, rev, post }) => {
      if (!post || typeof post !== 'object') throw new Oops(400, 'Nothing to save.');
      if (!slug) { const p = clean(post); let s = slugOf(p.title) || 'blog', n = 1; while (TAKEN.has(s) || await db.get(s)) s = `${(slugOf(p.title) || 'blog').slice(0, 64)}-${++n}`;
        const r = { slug: s, work: p, live: null, html: '', figs: null, hold: '', base: 0, bin: 0, rev: 0 }; return { slug: s, rev: await put(r, null) }; }
      const r = await mine(slug, rev), p = clean(post, r.work); if (SAME(p, r.work)) return { slug, rev };
      const last = (await db.versions(slug))[0]; if (!last || clock() - last.ts > GAP) await db.keep(slug, r.updated || clock(), 'Saved', r.work);
      r.work = p; return { slug, rev: await put(r, rev) }; },
    act: async ({ slug, rev, what, id }) => {
      const r = await mine(slug, rev);
      if (what === 'publish') { const miss = [!r.work.title && 'a title', !r.work.date && r.work.group !== 'Walkthrough' && 'a date', !r.work.text.trim() && 'some text'].filter(Boolean); if (miss.length) throw new Oops(400, `Add ${miss.join(' and ')} first.`);
        r.live = r.work; r.html = render(r.work, r.figs, k => `{{PIC}}${k}`); r.base = 0; r.bin = 0; r.hold = ''; await db.keep(slug, clock(), 'Published', r.work); }
      else if (what === 'unpublish') { r.live = null; r.html = ''; r.base = 0; }
      else if (what === 'bin') { r.live = null; r.html = ''; r.base = 0; r.bin = clock(); }
      else if (what === 'unbin') r.bin = 0;
      else if (what === 'erase') { if (!r.bin) throw new Oops(400, 'Put it in the bin first.'); await db.forget(slug); Object.assign(r, { work: clean({}), live: null, html: '', figs: null, hold: '', base: 0, bin: -1 }); } // only the address stays, so an old copy can't come back
      else if (what === 'revert') { if (!r.live) throw new Oops(400, 'This one isn’t on the site.'); await db.keep(slug, clock(), 'Before going back', r.work); r.work = r.live; }
      else if (what === 'version') { const v = await db.version(slug, id); if (!v) throw new Oops(404, 'That version is gone.'); await db.keep(slug, clock(), 'Before going back', r.work); r.work = clean(v, r.work); }
      else throw new Oops(400, 'Don’t know that one.');
      const n = await put(r, rev); if (['publish', 'unpublish', 'bin'].includes(what)) await swap(r, !r.live); return { slug, rev: n }; },
    // blogs from a private file, as drafts. One that is already here is left alone
    bring: async file => { if (!file || file.kind !== 'sardar-blogs' || !Array.isArray(file.blogs) || file.blogs.length > 100) throw new Oops(400, 'That isn’t a blogs file.'); let n = 0;
      for (const b of file.blogs) { if (!/^[a-z0-9-]{1,80}$/.test(b.slug) || TAKEN.has(b.slug) || !b.post || Object.entries(b.figs || {}).some(([k, v]) => !/^[a-z:-]{1,30}$/.test(k) || !safeFig(v))) throw new Oops(400, 'Something in that file isn’t right, so nothing after it was added.'); if (await db.get(b.slug)) continue;
        await put({ slug: b.slug, work: clean(b.post, b.post), live: null, html: '', figs: b.figs || null, hold: line(b.hold, 200), base: 0, bin: 0, rev: 0 }, null); n++; } return { added: n }; },
    shown: async () => (await db.all()).filter(r => r.live && !r.bin).map(r => ({ slug: r.slug, title: r.live.title, summary: r.live.summary, date: r.live.date, group: r.live.group, level: r.live.level, finding: r.live.finding, paid: r.live.paid, pin: r.live.pin, lock: r.live.lock, short: r.live.short, pos: r.live.pos, ...(r.base ? {} : { rev: r.rev }) })).sort(order),
    read: async slug => { const r = typeof slug === 'string' && await db.get(slug); if (!r || !r.live || r.bin) throw new Oops(404, 'That blog isn’t on the site.'); return { h1: headline(r.live), html: r.html || render(r.live, r.figs, k => `{{PIC}}${k}`) }; },
  };
  return D;
}
// for the preview: the same rules, kept in memory until the page closes
export function memory(seed) {
  const m = new Map(), v = []; let n = 0; const copy = x => (x == null ? x : JSON.parse(JSON.stringify(x)));
  for (const b of seed) m.set(b.slug, { slug: b.slug, work: b.post, live: b.hold ? null : b.post, html: '', figs: b.figs || null, hold: b.hold || '', base: b.hold ? 0 : 1, bin: 0, rev: 1, updated: b.at || 0 });
  return { all: async () => [...m.values()].map(r => ({ ...copy(r), changed: r.live && !SAME(r.work, r.live) })), get: async s => copy(m.get(s)), put: async (r, rev) => { const o = m.get(r.slug); if (rev === null ? o : !o || o.rev !== rev) return false; r.rev = (rev || 0) + 1; m.set(r.slug, copy(r)); return true; },
    versions: async s => v.filter(x => x.slug === s).map(({ id, ts, what }) => ({ id, ts, what })).reverse().slice(0, 30), version: async (s, id) => copy(v.find(x => x.slug === s && x.id === id)?.post), forget: async s => { for (let i = v.length; i--;) if (v[i].slug === s) v.splice(i, 1); }, keep: async (slug, ts, what, post) => { v.push({ id: ++n, slug, ts, what, post: copy(post) }); } };
}
