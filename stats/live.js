{// Turns a blog's text into the page. Used by the server when a blog is published and by the editor's live preview, so both look the same.
// Text can never become code: raw HTML is shown as text, links can't run anything, and pictures only come from the panel or the site itself.
const GROUPS = { 'Research': ['Critical', 'High', 'Medium', 'Low'], 'Hack The Box': ['Insane', 'Hard', 'Medium', 'Easy'], 'Walkthrough': ['Insane', 'Hard', 'Medium', 'Easy'], 'Tools': [] };
const makers = {};
function maker(smart) {
  if (makers[smart]) return makers[smart];
  const md = new markdownit('commonmark', { html: false, typographer: smart }).enable('table'); if (smart) md.enable(['replacements', 'smartquotes']);
  const esc = md.utils.escapeHtml;
  md.renderer.rules.image = (t, i, o, env) => {
    const src = String(t[i].attrGet('src') || ''), text = t[i].content, id = /^pic:([a-f0-9]{32})$/.exec(src), url = id ? env.pic(id[1]) : /^img\/[\w-]+\.(webp|jpg|png)$/.test(src) ? src : '';
    return url ? `<figure class="shot"><div class="sh"><img src="${esc(url)}" alt="${esc(text)}" loading="lazy"></div>${text ? `<figcaption>${esc(text)}</figcaption>` : ''}</figure>` : esc(text); };
  return makers[smart] = md;
}
function render(post, figs, pic) {
  return maker(!!post.smart).render(post.text || '', { pic }).replaceAll('<table>', '<div class="scroll"><table>').replaceAll('</table>', '</table></div>').replaceAll('<p>Credits:', '<p class="credit">Credits:')
    .replace(/<p>(<figure class="shot">.*?<\/figure>)<\/p>/g, '$1').replace(/<p>\[\[([a-z:-]+)\]\]<\/p>/g, (all, k) => (figs && Object.hasOwn(figs, k) ? figs[k] : ''));
}
const headline = post => (post.head ? maker(!!post.smart).renderInline(post.head, { pic: () => '' }).replace(/<(?!\/?(code|em|strong)>)[^>]*>/g, '') : maker(false).utils.escapeHtml(post.title));
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const showDate = d => { const [y, m, day] = String(d).split('-'); return `${day ? Number(day) + ' ' : ''}${MON[m - 1] || ''} ${y}`; };
const byLine = p => `${p.level ? `<span class="tag ${p.level.toLowerCase()}">${p.level}</span>` : ''}${p.paid ? `<span class="tag pay">${p.paid.replace(/[<>&"]/g, '')} bounty</span>` : ''}${p.group === 'Walkthrough' ? 'Hack The Box' : `${p.group}, ${showDate(p.date)}`.replace(/ /g, p.paid ? '\u00a0' : ' ')}`;
// newest first, pinned ones on top; walkthroughs hardest first
const HARD = GROUPS.Walkthrough;
// locked ones come last
const order = (a, b) => (a.lock ? 1 : 0) - (b.lock ? 1 : 0) || (a.lock && b.lock ? (a.pos || 0) - (b.pos || 0) : 0) || (a.group === 'Walkthrough' && b.group === 'Walkthrough' ? HARD.indexOf(a.level) - HARD.indexOf(b.level) || (a.short ? 1 : 0) - (b.short ? 1 : 0) || (a.pos || 0) - (b.pos || 0) : (b.pin ? 1 : 0) - (a.pin ? 1 : 0) || (a.date < b.date ? 1 : a.date > b.date ? -1 : (a.slug < b.slug ? -1 : 1)));
/* Keeps the page in step with the blog panel: shows new and changed blogs, takes unpublished ones away. The page works without it too.
   ask(slug) brings one blog's text, pic(id) gives a picture's address. */
function liveBlogs(ask, pic) {
  const $ = (q, r = document) => [...r.querySelectorAll(q)], box = document.querySelector('.stories'), known = new Map, el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const tag = p => { const s = el('span', 'tag ' + p.level.toLowerCase(), p.level); return s; }, extra = p => (p.group === 'Tools' ? 'tools' : 'writing');
  const row = p => { const li = el('li'), a = el('a'), s = el('span'), m = el('span', 'meta'); a.href = '#' + p.slug; if (p.lock) a.className = 'lk'; s.append(el('b', '', p.title), el('small', '', p.summary)); if (p.level) m.append(tag(p)); if (p.group !== 'Walkthrough') m.append(el('time', '', showDate(p.date))); a.append(s, m); li.append(a); return li; };
  const slim = p => { const li = el('li'), a = el('a'); a.href = '#' + p.slug; if (p.lock) a.className = 'lk'; a.append(el('span', '', p.title)); if (p.level) a.append(tag(p)); li.append(a); return li; };
  const LISTS = { Research: p => p.group === 'Research', 'Hack The Box': p => p.group === 'Hack The Box', walk: p => p.group === 'Walkthrough' && !p.short, short: p => p.group === 'Walkthrough' && p.short, all: p => p.group === 'Research' || p.group === 'Hack The Box' };
  const make = p => { const a = el('article', 'post'), back = () => { const b = el('a', 'back', 'Back to home'); b.href = '#' + extra(p); return b; }, next = el('a', 'next'); a.id = p.slug; a.hidden = true; next.append(el('small', '', 'Read next'), el('b')); a.append(back(), el('h1'), el('p', 'by'), el('div', 'text'), next, back()); box.querySelector('.hills').before(a); return a; };
  const fill = async (a, p) => { const t = a.querySelector('.text'); if (a.dataset.rev === String(p.rev)) return; if (!t.childElementCount) t.replaceChildren(el('p', '', 'Loading…'));
    try { const d = await ask(p.slug); a.dataset.rev = p.rev; a.querySelector('h1').innerHTML = d.h1; t.innerHTML = d.html.replace(/\{\{PIC\}\}([a-f0-9]{32})/g, (_, id) => pic(id)); if (typeof pictures === 'function') pictures(a); a.dispatchEvent(new Event('filled')); if (!a.hidden) document.title = a.querySelector('h1').textContent; }
    catch { if (t.textContent === 'Loading…') t.replaceChildren(el('p', '', 'This one didn’t load. Check your connection and open it again.')); } };
  let list = [], at = {};
  function apply(l) { list = l; at = Object.fromEntries(l.map(p => [p.slug, p])); const mine = $(':scope>.post[id]', box).filter(a => !a.matches('[id$=-list],#stats,#privacy')), now = l.filter(p => p.rev), gone = mine.filter(a => !at[a.id]);
    if (!now.length && !gone.length && !known.size && mine.length === l.length) return; // nothing differs from the page as it is
    for (const a of gone) a.remove();
    for (const p of now) { known.set(p.slug, p.rev); const a = document.getElementById(p.slug) || make(p); a.classList.toggle('am', p.group === 'Hack The Box' || p.group === 'Walkthrough'); a.classList.toggle('sealed', !!p.lock); if (a.dataset.rev !== String(p.rev)) a.querySelector('h1').textContent = p.title; a.querySelector('.by').innerHTML = byLine(p); }
    for (const o of $('[data-list]')) { const k = o.dataset.list; if (k === 'pick') { for (const li of [...o.children]) li.hidden = !at[li.querySelector('a').hash.slice(1)]; continue; } const r = l.filter(LISTS[k]); o.replaceChildren(...r.slice(0, +o.dataset.n || r.length).map(k === 'all' ? slim : row)); o.classList.toggle('empty', !r.length); }
    for (const e of $('[data-count]')) { const k = e.dataset.count, n = l.filter(k === 'boxes' ? p => p.group === 'Hack The Box' || p.group === 'Walkthrough' : LISTS[k]).length; e.textContent = e.dataset.say.replace('#', n); }
    const seq = [...l.filter(p => !p.lock && p.group !== 'Walkthrough' && p.group !== 'Tools'), ...l.filter(p => p.group === 'Tools')], walk = l.filter(p => p.group === 'Walkthrough');
    for (const s of [seq, walk]) s.forEach((p, i) => { const x = s[(i + 1) % s.length], e = document.getElementById(p.slug)?.querySelector('.next'); if (e) { e.hash = x.slug; e.querySelector('b').textContent = x.title; } });
    for (const p of l) { const e = p.lock && seq[0] && document.getElementById(p.slug)?.querySelector('.next'); if (e) { e.hash = seq[0].slug; e.querySelector('b').textContent = seq[0].title; } }
    // links in other places that lead to a blog that is gone, or back again
    for (const a of $('a[href^="#"],a[data-gone]')) { const k = a.dataset.gone || a.hash.slice(1); if (a.closest('[data-list],.back,.next')) continue; if (gone.some(g => g.id === k)) { a.dataset.gone = k; a.removeAttribute('href'); a.hidden = a.matches('.btn,.go2'); } else if (a.dataset.gone && at[k]) { a.href = '#' + k; delete a.dataset.gone; a.hidden = false; } }
    for (const e of $('[data-f]')) { const p = l.find(p => p.finding === e.dataset.f && (p.rev || !e.matches('a[href]'))) || l.find(p => p.finding === e.dataset.f), em = e.querySelector('em'), rd = e.querySelector('.rd'), say = p && p.lock ? 'Waiting for disclosure' : 'Read the writeup'; if (rd && p) rd.textContent = say;
      if (e.matches('a')) { if (p) { e.href = '#' + p.slug; delete e.dataset.gone; } if (em) em.hidden = !p; }
      else { const put = e.matches('div') ? e : e.parentElement, old = put.querySelector(`.go2[data-for="${CSS.escape(e.dataset.f)}"]`); if (!p) { old?.remove(); continue; } const a = old || el('a', 'go2', 'Read the writeup'); a.textContent = say; a.dataset.for = e.dataset.f; a.href = '#' + p.slug; if (!old) (e.matches('div') ? e.lastChild : e.nextElementSibling || e).after(a); } }
    route.refresh(); const h = at[location.hash.slice(1)]; if (h && h.rev) fill(document.getElementById(h.slug), h); }
  document.addEventListener('arrive', e => { const a = e.detail.post, p = a && at[a.id]; if (p && p.rev) fill(a, p); });
  return apply;
}
const U='__STATS_URL__',get=p=>fetch(U+p,{credentials:'omit'}).then(r=>r.ok?r.json():Promise.reject(r.status));get('/blogs').then(liveBlogs(s=>get('/blog?slug='+s),id=>U+'/pic/'+id)).catch(()=>{})}
// Counts a visit: which page, and which site it came from. No cookies and no id. The browser only remembers today's date and today's pages.
{const U='__STATS_URL__/hit',N=navigator,q=new URLSearchParams(location.search),get=(s,k)=>{try{return s.getItem(k)}catch{return null}},put=(s,k,v)=>{try{s.setItem(k,v)}catch{}};
const me=on=>{put(localStorage,'me',on?'':'1');const d=document.createElement('p');d.className='told';d.setAttribute('role','status');d.textContent=on?'Visits on this device count again.':'Visits on this device won’t be counted.';document.body.append(d);setTimeout(()=>d.remove(),6000)};if(q.has('me'))me(q.get('me')==='on');
document.querySelector('[data-me]')?.addEventListener('click',()=>me(false));
if(!get(localStorage,'me')&&!N.webdriver&&!N.globalPrivacyControl&&N.doNotTrack!=='1'){
let src=get(sessionStorage,'src');if(src===null){src=q.get('ref')||q.get('utm_source')||'';if(!src&&document.referrer)try{const r=new URL(document.referrer);if(r.origin!==location.origin)src=r.hostname}catch{}put(sessionStorage,'src',src)}
const today=()=>new Date().toLocaleDateString('en-CA'),seen=()=>{let s;try{s=JSON.parse(get(localStorage,'seen'))}catch{}return s&&s.d===today()&&Array.isArray(s.p)?s:{d:today(),p:[]}};
const send=(k,p,more)=>get(localStorage,'me')||fetch(U,{method:'POST',mode:'no-cors',credentials:'omit',referrerPolicy:'origin',keepalive:true,body:JSON.stringify({k,p,s:src,t:N.maxTouchPoints>1?1:0,...more})}).catch(()=>{});
let last='',end=null;const open=()=>{const e=document.getElementById(location.hash.slice(1)),p=e&&e.matches('.post')?e.id:'home';if(p===last)return;last=p;const s=seen(),v=s.p.length?0:1,u=s.p.includes(p)?0:1;if(u){s.p.push(p);put(localStorage,'seen',JSON.stringify(s))}send(0,p,{v,u});
if(end)end.disconnect();const n=e&&p!=='home'&&p!=='privacy'&&e.querySelector('.next');if(n&&!s.p.includes(p+'!')){const t=Date.now();end=new IntersectionObserver(x=>{if(!x.some(i=>i.isIntersecting)||Date.now()-t<15e3)return;end.disconnect();const s=seen();s.p.push(p+'!');put(localStorage,'seen',JSON.stringify(s));send(1,p)});end.observe(n)}};
open();addEventListener('hashchange',()=>setTimeout(open,50));
addEventListener('click',e=>{const a=e.target.closest('#contact a,[data-p=contact] a,.hero a.sq,.reach a,.sheet a'),w=a&&(a.protocol==='mailto:'?'Email':{'github.com':'GitHub','www.linkedin.com':'LinkedIn','instagram.com':'Instagram'}[a.hostname]);if(w)send(2,last,{w})})}}
