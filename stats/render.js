// Turns a blog's text into the page. Used by the server when a blog is published and by the editor's live preview, so both look the same.
// Text can never become code: raw HTML is shown as text, links can't run anything, and pictures only come from the panel or the site itself.
export const GROUPS = { 'Research': ['Critical', 'High', 'Medium', 'Low'], 'Hack The Box': ['Insane', 'Hard', 'Medium', 'Easy'], 'Walkthrough': ['Insane', 'Hard', 'Medium', 'Easy'], 'Tools': [] };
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
export function render(post, figs, pic) {
  return maker(!!post.smart).render(post.text || '', { pic }).replaceAll('<table>', '<div class="scroll"><table>').replaceAll('</table>', '</table></div>').replaceAll('<p>Credits:', '<p class="credit">Credits:')
    .replace(/<p>(<figure class="shot">.*?<\/figure>)<\/p>/g, '$1').replace(/<p>\[\[([a-z:-]+)\]\]<\/p>/g, (all, k) => (figs && Object.hasOwn(figs, k) ? figs[k] : ''));
}
export const headline = post => (post.head ? maker(!!post.smart).renderInline(post.head, { pic: () => '' }).replace(/<(?!\/?(code|em|strong)>)[^>]*>/g, '') : maker(false).utils.escapeHtml(post.title));
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const showDate = d => { const [y, m, day] = String(d).split('-'); return `${day ? Number(day) + ' ' : ''}${MON[m - 1] || ''} ${y}`; };
export const byLine = p => `${p.level ? `<span class="tag ${p.level.toLowerCase()}">${p.level}</span>` : ''}${p.paid ? `<span class="tag pay">${p.paid.replace(/[<>&"]/g, '')} bounty</span>` : ''}${p.group === 'Walkthrough' ? 'Hack The Box' : `${p.group}, ${showDate(p.date)}`.replace(/ /g, p.paid ? '\u00a0' : ' ')}`;
// newest first, pinned ones on top; walkthroughs hardest first
const HARD = GROUPS.Walkthrough;
// locked ones come last
export const order = (a, b) => (a.lock ? 1 : 0) - (b.lock ? 1 : 0) || (a.lock && b.lock ? (a.pos || 0) - (b.pos || 0) : 0) || (a.group === 'Walkthrough' && b.group === 'Walkthrough' ? HARD.indexOf(a.level) - HARD.indexOf(b.level) || (a.short ? 1 : 0) - (b.short ? 1 : 0) || (a.pos || 0) - (b.pos || 0) : (b.pin ? 1 : 0) - (a.pin ? 1 : 0) || (a.date < b.date ? 1 : a.date > b.date ? -1 : (a.slug < b.slug ? -1 : 1)));
