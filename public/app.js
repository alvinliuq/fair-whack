import { tapList } from './tap.js?v=1';
// Fair Whack beta — single-page app (no build step).
const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
// Store names and the stores shown: filled from /api/meta (stores that have products). These are the fallbacks.
const RET = { woolworths: 'Woolworths', coles: 'Coles', aldi: 'ALDI', jbhifi: 'JB Hi-Fi', costco: 'Costco', kmart: 'Kmart', bunnings: 'Bunnings', petbarn: 'Petbarn', bigw: 'BIG W', chemistwarehouse: 'Chemist Warehouse', thegoodguys: 'The Good Guys', target: 'Target', officeworks: 'Officeworks', ebgames: 'EB Games', peto: 'PetO', decathlon: 'Decathlon', harveynorman: 'Harvey Norman', petstock: 'PETstock', petcircle: 'Pet Circle' };
const STORES = ['woolworths', 'coles'];
function applyStores(meta) {
  if (!meta || !Array.isArray(meta.stores) || !meta.stores.length) return;
  for (const s of meta.stores) RET[s.id] = s.name;
  STORES.splice(0, STORES.length, ...meta.stores.map((s) => s.id));
}
// Store logos (shown at 88×88; files are 264×264 for 3x screens, supplied by Alvin 26 Nov): public/icons/stores/<id>.png. A store without one shows a coloured badge.
// Each store's own website (store page: framed globe button next to the search box).
const STORE_SITES = {
  woolworths: 'https://www.woolworths.com.au', coles: 'https://www.coles.com.au', aldi: 'https://www.aldi.com.au',
  jbhifi: 'https://www.jbhifi.com.au', costco: 'https://www.costco.com.au', kmart: 'https://www.kmart.com.au',
  bunnings: 'https://www.bunnings.com.au', petbarn: 'https://www.petbarn.com.au', bigw: 'https://www.bigw.com.au',
  chemistwarehouse: 'https://www.chemistwarehouse.com.au', thegoodguys: 'https://www.thegoodguys.com.au',
  target: 'https://www.target.com.au', officeworks: 'https://www.officeworks.com.au', ebgames: 'https://www.ebgames.com.au',
  peto: 'https://www.peto.com.au', decathlon: 'https://www.decathlon.com.au', harveynorman: 'https://www.harveynorman.com.au',
  petstock: 'https://www.petstock.com.au', petcircle: 'https://www.petcircle.com.au',
};
const ICON_GLOBE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/></svg>';
const STORE_LOGOS = Object.fromEntries(['woolworths', 'coles', 'aldi', 'jbhifi', 'costco', 'kmart', 'bunnings', 'petbarn', 'bigw', 'chemistwarehouse',
  'thegoodguys', 'target', 'officeworks', 'ebgames', 'peto', 'decathlon', 'harveynorman', 'petstock', 'petcircle'].map((r) => [r, `/icons/stores/${r}.png?v=2`]));
const storeLogo = (r, cls = '') => `<span class="slogo ${r} ${cls} ${STORE_LOGOS[r] ? 'has-img' : ''}" aria-hidden="true">${STORE_LOGOS[r] ? `<img src="${STORE_LOGOS[r]}" alt="" width="88" height="88" decoding="async">` : `<b>${(RET[r] || '?')[0]}</b>`}</span>`;
const MARK = '<svg class="mark" viewBox="34 57 100 102" aria-hidden="true"><polygon points="76,59 89,79 111,66 108,91 132,101 113,115 124,138 99,134 88,157 76,136 52,145 58,119 36,106 58,92 52,68" fill="#C8F169"/><path d="M84 82v37M69 106l15 16 15-16" fill="none" stroke="#5B2BE0" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const state = { me: null, profile: null, needsProfile: false, meta: null, vapid: null, saved: new Map(), products: new Map(), listCatSel: [], homeCatSel: [] };

// ---------- utils ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (c) => (c == null ? '—' : `$${(c / 100).toFixed(2)}`);
/** Cents saved against the was price (0 when there is no real discount). */
const saveC = (p) => (p && p.was != null && p.effective != null && p.was > p.effective ? p.was - p.effective : 0);
const SAVE = (p, tag = 'span') => (saveC(p) ? `<${tag} class="save-line num">Save ${money(saveC(p))}</${tag}>` : '');
const unitText = (p) => {
  if (p.unit == null || !p.unitBasis) return p.retailerUnit || '';
  return `${money(p.unit)} / ${p.unitBasis === 'each' ? 'each' : p.unitBasis}`;
};
const monthName = (key) => { const [y, m] = String(key || '').split('-').map(Number); return y ? new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : ''; };
const ago = (iso) => {
  if (!iso) return '';
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 14 ? `${d} days ago` : new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
};
const initials = (n) => esc(String(n || '?').replace(/[^A-Za-z ]/g, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?');
// ---------- profile photos (5 Dec) ----------
// Every initials circle carries data-av="<user id>". Whoever has a photo gets it laid over the circle: the versions
// are asked for in one batch (/api/avatars) and kept 10 minutes; the picture itself is cached for good by its version.
const avatarV = new Map();
let avAt = Date.now(), avTimer = 0, avRaf = 0;
const avWant = new Set();
const avatarUrl = (id, v, big) => `/api/avatar/${encodeURIComponent(id)}/${big ? 'l' : 's'}?v=${encodeURIComponent(v)}`;
function paintAvatar(el) {
  const id = el.dataset.av;
  if (!id) return;
  const v = avatarV.get(id);
  if (v === undefined) { avWant.add(id); return; }
  const big = el.classList.contains('big') || el.classList.contains('huge');
  const cur = el.querySelector(':scope > img.av-img');
  if (!v) { if (cur) cur.remove(); el.classList.remove('has-photo'); return; }
  const src = avatarUrl(id, v, big);
  if (cur && cur.getAttribute('src') === src) return;
  if (cur) cur.remove();
  const img = document.createElement('img');
  img.className = 'av-img'; img.alt = ''; img.decoding = 'async'; img.src = src;
  img.onerror = () => { img.remove(); el.classList.remove('has-photo'); el.closest('.faces')?.classList.toggle('show', !!el.closest('.faces')?.querySelector('.has-photo')); };
  el.appendChild(img);
  el.classList.add('has-photo');
  const g = el.closest('.faces'); if (g) g.classList.add('show');
}
function paintAvatars() {
  if (Date.now() - avAt > 10 * 60e3) { const mine = state.me && avatarV.get(state.me.id); avatarV.clear(); if (mine !== undefined) avatarV.set(state.me.id, mine); avAt = Date.now(); }
  document.querySelectorAll('[data-av]').forEach(paintAvatar);
  if (avWant.size && !avTimer) avTimer = setTimeout(async () => {
    const ids = [...avWant]; avWant.clear(); avTimer = 0;
    try { const r = await api(`/api/avatars?ids=${ids.map(encodeURIComponent).join(',')}`); for (const id of ids) avatarV.set(id, r.avatars?.[id] || ''); } catch { for (const id of ids) avatarV.set(id, ''); }
    document.querySelectorAll('[data-av]').forEach((el) => { if (ids.includes(el.dataset.av)) paintAvatar(el); });
  }, 30);
}
new MutationObserver(() => { cancelAnimationFrame(avRaf); avRaf = requestAnimationFrame(paintAvatars); }).observe(document.body, { childList: true, subtree: true });
/** After uploading or removing my photo: show the new one everywhere at once. */
function setMyAvatar(v) { if (!state.me) return; state.me.avatar = v || null; avatarV.set(state.me.id, v || ''); paintAvatars(); }
function setAvatar(key, v) { avatarV.set(key, v || ''); paintAvatars(); }
const thumb = (p) => `<div class="thumb">${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph',textContent:'${initials(p.brand || p.name)}'}))">` : `<span class="ph">${initials(p.brand || p.name)}</span>`}</div>`;
const qs = (o) => { const s = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== '' && v != null && v !== false) s.set(k, v === true ? '1' : v); const t = s.toString(); return t ? `?${t}` : ''; };
const isNew = (p) => state.meta?.newReady && p.firstSeen && state.meta.newSince && p.firstSeen > state.meta.newSince;

function toast(msg, action) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button class="toast-btn">${esc(action.label)}</button>` : ''}`;
  t.hidden = false;
  if (action) t.querySelector('.toast-btn').onclick = () => { t.hidden = true; action.run(); };
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), action ? 5000 : 2600);
}

async function api(path, opts = {}) {
  // Any change to My List makes the chat's "Share from My List" copy out of date.
  if (opts.method && opts.method !== 'GET' && /^\/api\/(lists|items)\b/.test(path)) socMod?.forgetList?.();
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/api/login')) {
    state.me = null;
    if (!location.hash.startsWith('#/login')) { try { sessionStorage.setItem('fw.next', location.hash); } catch {} }
    location.replace('#/login'); throw new Error('Please sign in');
  }
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  // Something changed (list, alert, settings, shares…): Home updates the next time it's shown.
  if ((opts.method || 'GET') !== 'GET' && !path.startsWith('/api/login')) { keptHome.dirty = true; pagesChanged(); }
  return data;
}

function badges(p, { stale = true } = {}) {
  const b = [];
  if (p.promoType === 'half_price') b.push('<span class="badge b-half">½ PRICE</span>');
  else if (p.special) b.push(`<span class="badge b-promo">${esc(p.multibuy ? p.promoText || 'Multibuy' : p.promoText || 'Special')}</span>`);
  if (p.discountFlag === 'low12') b.push('<span class="badge b-low">12-wk low</span>');
  if (p.discountFlag === 'inflated') b.push('<span class="badge b-inflated" title="The “was” price is higher than its usual price">Was price inflated</span>');
  if (isNew(p)) b.push('<span class="badge b-new">NEW</span>');
  if (stale && p.stale) b.push(`<span class="badge b-stale">Checked ${ago(p.checkedAt)}</span>`);
  return b.length ? `<div class="badges">${b.join('')}</div>` : '';
}

// ---------- hearts ----------
const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.6s-7.4-4.5-9.3-9.1C1.3 8.1 3.4 4.8 6.8 4.8c2 0 3.4 1.1 4.2 2.4h2c.8-1.3 2.2-2.4 4.2-2.4 3.4 0 5.5 3.3 4.1 6.7-1.9 4.6-9.3 9.1-9.3 9.1z"/></svg>';
const BELL = '<svg class="bell" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22a2.5 2.5 0 0 0 2.4-2h-4.8a2.5 2.5 0 0 0 2.4 2zm7-6V11a7 7 0 0 0-5.5-6.8V3.5a1.5 1.5 0 0 0-3 0v.7A7 7 0 0 0 5 11v5l-2 2v1h18v-1z"/></svg>';
// 💜 with a bell = on a list with alerts; 💜 alone = on a list, no alerts of its own; outline = not saved.
// A product counts as on your list if you saved it, or saved the same product at another store.
const savedFor = (id) => state.saved.get(id) || state.savedTwins?.get(id) || null;
const heartState = (id) => { const s = savedFor(id); return !s ? '' : s.alert_mode === 'off' ? 'quiet' : 'alert'; };
const heartLabel = (st) => (st === 'alert' ? 'On your list, alerts on — settings' : st === 'quiet' ? 'On your list, no alerts — settings' : 'Add to my list');
function heart(p) {
  state.products.set(p.id, p);
  const st = heartState(p.id);
  return `<button type="button" class="heart ${st ? 'on' : ''} ${st}" data-heart="${esc(p.id)}" aria-pressed="${!!st}" aria-label="${heartLabel(st)}">${HEART}${BELL}</button>`;
}
function refreshHearts() {
  document.querySelectorAll('[data-heart]').forEach((b) => {
    const st = heartState(b.dataset.heart);
    b.classList.toggle('on', !!st); b.classList.toggle('alert', st === 'alert'); b.classList.toggle('quiet', st === 'quiet');
    b.setAttribute('aria-pressed', !!st);
    b.setAttribute('aria-label', heartLabel(st));
  });
  const w = $('#watch');
  if (w) { const on = !!savedFor(w.dataset.pid); w.innerHTML = watchInner(on); w.classList.toggle('on', on); w.setAttribute('aria-pressed', on); }
}
// Product page actions: one big list button, then a white Share | Store bar (design option C, Dec 2026).
const SVG_HEART = '<svg class="h" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-9.2-8.6C1.3 8.4 3.2 5 6.6 5c2 0 3.4 1.1 4.4 2.6l1 1.4 1-1.4C14 6.1 15.4 5 17.4 5c3.4 0 5.3 3.4 3.8 6.4C19 15.6 12 20 12 20z"/></svg>';
const SVG_SHARE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 10.5l6.8-4M8.6 13.5l6.8 4"/></svg>';
const SVG_EXT = '<svg class="ext" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17L17 7M8 7h9v9"/></svg>';
const watchInner = (on) => on
  ? `${SVG_HEART}<span>On my list</span><span class="tick" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg></span>`
  : `${SVG_HEART}<span>Add to my list</span>`;
/** Product page, second price box: unit price first (Per 100g / Per 1L / Per unit), else price per use, never both. */
function secondFact(p) {
  if (p.unit != null && p.unitBasis) return `<div class="fact"><b class="num">${money(p.unit)}</b><span>Per ${p.unitBasis === 'each' ? 'unit' : esc(p.unitBasis)}</span></div>`;
  if (p.retailerUnit) return `<div class="fact"><b class="num">${esc(p.retailerUnit)}</b><span>Unit price</span></div>`;
  if (p.perUse) return `<div class="fact"><b class="num">${money(p.perUse)}</b><span>Per use${p.uses ? ` · ${p.uses} uses` : ''}</span></div>`;
  return '<div class="fact"><b class="num">—</b><span>Unit price</span></div>';
}
/** Product page "Where to buy" (design option D): this store and the same product at our other stores, each with a link to the store's website. */
function whereToBuy(p, offers) {
  const rows = offers?.length ? offers : [p];
  if (!rows.some((o) => o.id === p.id)) rows.unshift(p);
  const row = (o) => {
    const cur = o.id === p.id;
    const save = saveC(o) ? SAVE(o) : '';
    const unsure = o.trusted === false ? `<span class="unsure">Not confirmed · ${o.removed ? 'no longer sold' : o.verifyStatus === 'gone' ? 'taken off the store\'s website' : `checked ${ago(o.checkedAt)}`}</span>` : '';
    const info = `<span class="ret ${o.retailer}">${RET[o.retailer]}</span>${cur && rows.length > 1 ? '<span class="wtb-here">This item</span>' : ''}${save || unsure ? `<span class="wtb-note">${save}${unsure}</span>` : ''}`;
    return `<div class="wtb-row ${cur ? 'cur' : ''}">
      ${cur ? `<div class="wtb-l">${info}</div>` : `<a class="wtb-l" href="#/p/${encodeURIComponent(o.id)}" aria-label="${RET[o.retailer]}: see this product in Fair Whack">${info}</a>`}
      <div class="wtb-p"><b class="num" data-cents="${o.effective ?? ''}"${o.trusted === false ? ' data-unsure' : ''}>${money(o.effective)}${LP}</b>${unitText(o) ? `<span class="num">${esc(unitText(o))}</span>` : ''}</div>
      ${o.url ? `<a class="wtb-go" href="${esc(o.url)}" target="_blank" rel="noopener noreferrer" aria-label="View at ${RET[o.retailer]} (opens their website)">Shop${SVG_EXT}</a>` : '<span class="wtb-go off"></span>'}
    </div>`;
  };
  return `<h2>Where to buy</h2><div class="group wtb">${rows.map(row).join('')}</div>`;
}
async function loadSaved() {
  const { saved, twins = [], categories = [], groups = [] } = await api('/api/saved');
  state.listCats = categories; state.catGroups = groups;
  state.saved = new Map(saved.map((s) => [s.product_id, s]));
  const byItem = new Map(saved.map((s) => [s.id, s]));
  state.savedTwins = new Map(twins.filter((t) => !state.saved.has(t.product_id) && byItem.has(t.item_id)).map((t) => [t.product_id, byItem.get(t.item_id)]));
  refreshHearts();
}
async function onHeart(id) {
  const p = state.products.get(id) || { id, name: 'this product' };
  const saved = savedFor(id);
  const refresh = async () => { await loadSaved(); if (location.hash.startsWith('#/lists')) views.lists(); };
  if (saved) return editItemSheet(saved, p, refresh);
  if (!state.listCats?.length) await loadSaved();
  addToListSheet(p, refresh);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-heart]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  onHeart(b.dataset.heart).catch((err) => toast(err.message));
}, true);

function tile(p) {
  return `<a class="tile" href="#/p/${encodeURIComponent(p.id)}">
    ${thumb(p)}${badges(p)}
    <span class="ret ${p.retailer}">${RET[p.retailer]}</span>
    <div class="name">${esc(p.name)}</div>
    <div class="foot">
      <div class="price num">${money(p.effective)}${p.was ? `<small>${money(p.was)}</small>` : ''}${saveC(p) ? `<em class="save">Save ${money(saveC(p))}</em>` : ''}</div>
      ${p.multibuy ? `<div class="unit">${esc(p.promoText)} · ${money(p.price)} for 1</div>` : ''}
      <div class="unit num">${esc(unitText(p))}${p.perUse ? ` · ${money(p.perUse)}/use` : ''}</div>
      ${heart(p)}
    </div>
  </a>`;
}

const LP = '<span class="lp" hidden>Lowest</span>';
/** A store's price row. lp: mark the cheapest later with a "Lowest" pill (product page) instead of "Cheapest". */
function offerRow(o, best, lp = false) {
  const save = saveC(o) ? SAVE(o) : (o.saving ? `<span class="save-line num">Save ${money(o.saving)}</span>` : '');
  const unsure = o.trusted === false ? `<span class="unsure">Not confirmed · ${o.removed ? 'no longer sold' : o.verifyStatus === 'gone' ? 'taken off the store\'s website' : `checked ${ago(o.checkedAt)}`}</span>` : '';
  return `<a class="offer ${best && !lp ? 'best' : ''}" href="#/p/${encodeURIComponent(o.id)}">
    <div class="l"><span class="ret ${o.retailer}">${RET[o.retailer]}</span>${badges(o)}${best && !lp ? '<span class="tag-best">Cheapest</span>' : ''}</div>
    <div class="p num"${lp ? ` data-cents="${o.effective ?? ''}"${o.trusted === false ? ' data-unsure' : ''}` : ''}>${money(o.effective)}${lp ? LP : ''}</div>
    <div class="note">${o.was ? `<s class="was num">${money(o.was)}</s>` : ''}${save}${unsure}</div>
    <div class="u num">${esc(unitText(o))}${o.perUse ? ` · ${money(o.perUse)}/use` : ''}</div>
  </a>`;
}

function loading(n = 4, el = app) { el.innerHTML = `<div class="grid">${'<div class="skeleton"></div>'.repeat(n)}</div>`; }
function fail(e, el = app) { el.innerHTML = `<div class="empty"><b>Something went wrong</b>${esc(e.message)}<p><button class="btn small light" onclick="location.reload()">Try again</button></p></div>`; }
function chips(items, current, href, { all = 'All', cls = '' } = {}) {
  return `<div class="chips ${cls}">${all ? `<a class="chip ${!current ? 'on' : ''}" href="${href('')}">${esc(all)}</a>` : ''}${items.map((c) => `<a class="chip ${current === c.name ? 'on' : ''}" href="${href(c.name)}">${esc(c.name)}${c.count != null ? ` <span class="cnt">${c.count}</span>` : ''}</a>`).join('')}</div>`;
}

/** Paged product grid with "Load more". */
function pagedGrid(el, fetchPage, empty, keep = () => true) {
  let page = 0;
  const load = async () => {
    const d = await fetchPage(page);
    const items = d.items.filter(keep);
    if (page === 0) el.innerHTML = items.length || d.more ? '<div class="grid" data-g></div>' : `<div class="empty">${empty}</div>`;
    const g = el.querySelector('[data-g]');
    if (g) g.insertAdjacentHTML('beforeend', items.map(tile).join(''));
    el.querySelector('[data-more]')?.remove();
    if (d.more) {
      el.insertAdjacentHTML('beforeend', '<p class="center" data-more><button class="btn light">Load more</button></p>');
      el.querySelector('[data-more] button').onclick = () => { page++; load().catch((e) => toast(e.message)); };
    }
    return d;
  };
  loading(4, el);
  return load().catch((e) => fail(e, el));
}

// ---------- views ----------
const views = {};

views.login = (q) => {
  // From a shared deal (/deal?…&r=<code>): remember who invited them, and open the deal after signing in.
  const ref = q?.get('ref') || sessionStorage.getItem('fw.ref') || '';
  try { if (q?.get('ref')) sessionStorage.setItem('fw.ref', q.get('ref')); if (q?.get('next')) sessionStorage.setItem('fw.next', `#/${q.get('next')}`); } catch {}
  document.body.classList.add('anon');
  app.innerHTML = `<form class="login stack" id="f">
    ${MARK}
    <h1>Fair Whack</h1>
    <p class="tagline">Same trolley. Less whack.</p>
    <p class="lead">Keep one shopping list across Woolworths, Coles, ALDI, Kmart, JB Hi-Fi, Petbarn and more, compare prices, and get told when the things you buy go on special. Internal beta.</p>
    <div class="field"><label for="name">Your name</label><input id="name" name="name" autocomplete="name" placeholder="e.g. Sam Nguyen" required></div>
    <div class="field"><label for="code">Invite or design code</label><input id="code" name="code" autocomplete="off" autocapitalize="off" required value="${esc(q?.get('invite') || '')}"></div>
    <div class="err" id="err"></div>
    <button class="btn block">Sign in</button>
    <p class="small muted">Use the same name on every device to keep your lists. Specials are collected twice a week and prices may differ in store.</p>
  </form>`;
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api('/api/login', { method: 'POST', body: { name: fd.get('name'), code: fd.get('code'), ref: ref || undefined } });
      state.me = null; // route() reloads the profile
      document.body.classList.remove('anon');
      let next = '#/';
      try { next = sessionStorage.getItem('fw.next') || '#/'; sessionStorage.removeItem('fw.next'); sessionStorage.removeItem('fw.ref'); } catch {}
      if (!/^#\/[\w/?=&%.-]*$/.test(next) || next.startsWith('#/login')) next = '#/';
      if (location.hash === next) route(); else fwGo(next);
    } catch (err) { $('#err').textContent = err.message; }
  };
};

// ----- profile (required during the beta) -----
const AGE_LABEL = { '18-24': '18–24', '25-34': '25–34', '35-44': '35–44', '45-54': '45–54', '55-64': '55–64', '65+': '65+' };
const GENDER_LABEL = { male: 'Male', female: 'Female', other: 'Other' };
const HOUSE_LABEL = { 1: 'Just me', 2: '2', 3: '3', 4: '4', '5+': '5 or more' };

views.welcome = async () => {
  document.body.classList.add('onboarding');
  const here = stillHere();
  const opts = await api('/api/profile/options');
  if (!here()) return;
  const pr = state.profile || {};
  const radio = (name, values, labels, cur) => `<div class="pills">${values.map((v) => `<label class="pill"><input type="radio" name="${name}" value="${v}" ${cur === v ? 'checked' : ''}><span>${labels[v] || v}</span></label>`).join('')}</div>`;
  app.innerHTML = `<form id="pf" class="stack profile">
    <h1>${pr.done ? 'Your details' : `Welcome${state.me ? `, ${esc(state.me.name.split(' ')[0])}` : ''}!`}</h1>
    <p class="lead">${pr.done ? 'Update anytime.' : 'Four quick questions so we can show you deals that suit your household. Required during the beta.'}</p>
    <fieldset><legend>Age</legend>${radio('ageRange', opts.ageRanges, AGE_LABEL, pr.ageRange)}</fieldset>
    <fieldset><legend>Gender</legend>${radio('gender', opts.genders, GENDER_LABEL, pr.gender)}</fieldset>
    <fieldset><legend>People in your household</legend>${radio('household', opts.household, HOUSE_LABEL, pr.household)}</fieldset>
    <fieldset><legend>What do you want to hear about first? <span class="muted small">Pick any</span></legend>
      <div class="pills">${opts.categories.filter((c) => c !== 'Other').map((c) => `<label class="pill"><input type="checkbox" name="fav" value="${esc(c)}" ${(pr.favCategories || []).includes(c) ? 'checked' : ''}><span>${esc(c)}</span></label>`).join('')}</div></fieldset>
    <div class="err" id="err"></div>
    <button class="btn block">${pr.done ? 'Save' : 'Start saving'}</button>
    <p class="small muted">Only used inside Fair Whack to sort deals for you and to understand who uses the beta. Never shared.</p>
  </form>`;
  $('#pf').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api('/api/profile', { method: 'POST', body: { ageRange: fd.get('ageRange'), gender: fd.get('gender'), household: fd.get('household'), favCategories: fd.getAll('fav') } });
      const r = await api('/api/me'); state.profile = r.profile; state.needsProfile = r.needsProfile; profMod?.invalidate();
      document.body.classList.remove('onboarding');
      toast('Saved');
      fwGo(pr.done ? '#/profile' : '#/');
    } catch (err) { $('#err').textContent = err.message; }
  };
};

// ----- Home: your list (list picker + stores) · Shared with you · Bargains (store tiles) · Top 20 -----
const HOME_PICK = 'fw.homePick';
// When two stores have the same product at the same price, Home shows this store first (big supermarkets, then
// the general stores most testers use, then the rest).
const SAME_PRICE_ORDER = ['woolworths', 'coles', 'aldi', 'costco', 'chemistwarehouse', 'kmart', 'bigw', 'target', 'jbhifi', 'thegoodguys',
  'officeworks', 'bunnings', 'harveynorman', 'petbarn', 'petstock', 'petcircle', 'peto', 'ebgames', 'decathlon'];
function homePick() { try { return JSON.parse(localStorage.getItem(HOME_PICK)) || {}; } catch { return {}; } }
function saveHomePick(v) { try { localStorage.setItem(HOME_PICK, JSON.stringify(v)); } catch {} }

/** "Lowest" pill on Home tiles that are the lowest price anywhere (same comparison as the product page). */
const lowestSeen = new Map();
async function markHomeLowest(el, pool) {
  const ids = [...new Set(pool.map((o) => o.id))];
  const need = ids.filter((id) => !lowestSeen.has(id));
  if (need.length) {
    try { const r = await api(`/api/lowest?ids=${need.map(encodeURIComponent).join(',')}`); need.forEach((id) => lowestSeen.set(id, !!r.lowest?.[id])); } catch { return; }
  }
  el.querySelectorAll('a.tile').forEach((a) => {
    const id = decodeURIComponent(a.getAttribute('href').replace('#/p/', ''));
    // Sits on the photo's bottom-left corner, clear of the price rows and the heart.
    const ph = a.querySelector('.thumb');
    if (!ph || !lowestSeen.get(id) || a.querySelector('.lp')) return;
    ph.append(Object.assign(document.createElement('span'), { className: 'lp lp-photo', textContent: 'Lowest' }));
  });
}
function renderMine(el, d) {
  const pick = homePick();
  // Categories: "All categories" each time the app opens (kept in memory only), then any mix.
  const all = d.byStore || [];
  const catNames = [...(d.categories || []).map((c) => c.name), ...new Set(all.map((o) => o.listCat).filter((c) => !(d.categories || []).some((x) => x.name === c)))];
  const itemsIn = (c) => new Set(all.filter((o) => o.listCat === c).map((o) => o.itemId)).size;
  const counts = new Map(catNames.map((c) => [c, itemsIn(c)]));
  const shownCats = catNames.filter((c) => counts.get(c)).length;
  state.homeCatSel = (state.homeCatSel || []).filter((c) => counts.get(c));
  const csel = state.homeCatSel;
  const inList = all.filter((o) => !csel.length || csel.includes(o.listCat));
  const stores = STORES.filter((r) => inList.some((o) => o.retailer === r));
  const sel = (pick.stores || []).filter((r) => stores.includes(r)); // empty = All stores
  // Same product = matched across stores (canonical id), or the same name.
  const nameKey = (o) => String(o.name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const rank = (r) => { const i = SAME_PRICE_ORDER.indexOf(r); return i < 0 ? 99 : i; };
  let pool;
  if (sel.length) {
    // Single stores: every special on the list at those stores; a store listing the same thing twice shows once.
    const seen = new Set();
    pool = inList.filter((o) => sel.includes(o.retailer)).filter((o) => {
      const k = [o.id, `${o.retailer}|${o.canonical || o.id}`, `${o.retailer}|${nameKey(o)}|${o.effective}`];
      if (k.some((x) => seen.has(x))) return false; k.forEach((x) => seen.add(x)); return true;
    });
  } else {
    // All stores: one product = matched across stores (or the same name), on special at one or more stores.
    // Show only its lowest special; on a tie, the store whose price was checked most recently.
    const alias = new Map(); const groups = new Map();
    for (const o of inList) {
      const keys = [o.canonical && `c|${o.canonical}`, `n|${nameKey(o)}`].filter(Boolean);
      const k = keys.map((x) => alias.get(x)).find(Boolean) || keys[0];
      keys.forEach((x) => alias.set(x, k));
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(o);
    }
    const newer = (a, b) => String(b.checkedAt || '').localeCompare(String(a.checkedAt || '')) || rank(a.retailer) - rank(b.retailer);
    pool = [...groups.values()].map((g) => g.sort((a, b) => a.effective - b.effective || newer(a, b))[0])
      .sort((a, b) => (b.saving || 0) - (a.saving || 0));
  }
  if (sel.length) pool.sort((a, b) => (b.saving || 0) - (a.saving || 0));
  $('#minepick').innerHTML = '<a class="list-pick one" href="#/lists">My List ›</a>';
  const catRow = catToggles(catNames, counts, csel, new Set(all.map((o) => o.itemId)).size);
  const filters = catRow + storeToggles(stores, sel);
  let body;
  if (!inList.length) body = `<div class="rail-empty"><b>Nothing from your list is on special right now</b>Tap ♡ on any product to watch it.<p style="margin:10px 0 0"><a class="btn small" href="#/browse">Browse products</a></p></div>`;
  else body = `<div class="rail" tabindex="0" aria-label="Your items on special, swipe for more">${pool.map(tile).join('')}<div class="rail-end"><a href="#/lists"><span aria-hidden="true">→</span>See My List</a></div></div>`;
  el.innerHTML = filters + (inList.length ? `<p class="sec-sub" style="margin-top:0">${sel.length ? `${pool.length} on special` : `${pool.length} item${pool.length === 1 ? '' : 's'} on special · lowest price shown`}</p>` : '') + body;
  markHomeLowest(el, pool);
  bindStoreToggles(el, stores, sel, (next) => { saveHomePick({ ...homePick(), stores: next }); renderMine(el, d); });
  bindCatToggles(el, csel, shownCats, (next) => { state.homeCatSel = next; renderMine(el, d); });
}

function bargainTiles(el, stores) {
  if (!stores.length) { el.innerHTML = '<div class="rail-empty"><b>No specials yet</b>New specials arrive on Wednesdays and Saturdays.</div>'; return; }
  el.innerHTML = `<div class="store-grid" tabindex="0" aria-label="Stores with specials, swipe for more">${stores.map((s) => `
    <a class="store-tile" href="#/deals/${s.id}">
      ${s.newDeals ? '<span class="new-deals">New deals</span>' : ''}
      ${storeLogo(s.id, 'big')}
      <span class="st-name">${esc(s.name)}</span>
      ${s.upTo >= 5 ? `<b class="st-off">Up to ${s.upTo}% off</b>` : '<b class="st-off">&nbsp;</b>'}
      <span class="st-count">${s.specials.toLocaleString()} on special</span>
    </a>`).join('')}</div>`;
}

function topTwenty(el, d) {
  let g = '';
  const draw = () => {
    const items = g ? d.items.filter((p) => p.group === g).slice(0, 20) : d.items.filter((p) => p.top);
    el.innerHTML = `<div class="sec-head"><h2>${esc(d.title)}</h2></div>
      <p class="sec-sub">${d.forFamilies ? 'Added to lists this week by households like yours' : 'Most added to lists this week'}</p>
      ${d.groups.length ? `<div class="chips scroll" id="topcats"><a class="chip ${!g ? 'on' : ''}" data-g="" href="#">All categories</a>${d.groups.map((x) => `<a class="chip ${g === x ? 'on' : ''}" data-g="${esc(x)}" href="#">${esc(x)}</a>`).join('')}</div>` : ''}
      ${items.length ? `<div class="rail ranked" tabindex="0" aria-label="Top products, swipe for more">${items.map((p, i) => `<div class="rank-wrap"><span class="rank">${i + 1}</span>${tile(p)}</div>`).join('')}</div>`
        : '<div class="rail-empty"><b>Not enough lists yet</b>Products show up here once at least 2 people add them to a list.</div>'}`;
    el.querySelectorAll('[data-g]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); g = a.dataset.g; draw(); }));
  };
  draw();
}

views.home = async () => {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const meta = state.meta || {};
  const updRows = (meta.retailers || []).filter((r) => STORES.includes(r.retailer));
  const newest = updRows.map((r) => r.updated).filter(Boolean).sort().pop();
  const upd = updRows.length > 3 ? `${ago(newest)} · ${updRows.length} stores` : updRows.map((r) => `${RET[r.retailer]} ${ago(r.updated)}`).join(' · ');
  app.innerHTML = `
    <section class="hsec hero"><h1>G'day ${esc(state.me.name.split(' ')[0])}</h1>
      <p class="lead small">${upd ? `Prices updated ${upd}` : 'Waiting for the first price update.'}</p>
      ${!standalone && /iPhone|iPad/.test(navigator.userAgent) ? `<a class="notice info" style="display:block;text-decoration:none" href="#/install"><b>Add Fair Whack to your Home Screen</b> to get special alerts on iPhone →</a>` : ''}</section>
    <section class="hsec home-search">${searchBox('')}</section>
    <section class="hsec"><div class="sec-head"><h2>Deals on your list</h2><span id="minepick"></span></div>
      <div id="mine"><div class="skeleton" style="height:120px"></div></div></section>
    <section class="hsec"><div id="sharedrail"></div></section>
    <section class="hsec"><div class="sec-head" id="deals"><h2>Bargains you're missing</h2></div>
      <p class="sec-sub">Tap a store to see all its specials</p>
      <div id="bargains"><div class="skeleton" style="height:230px"></div></div></section>
    <section class="hsec"><div id="top20"></div></section>
    <section class="hsec"><div id="brandzone"></div></section>`;
  // Sections alternate background (clear / white); empty ones are skipped so the stripes stay even.
  const stripe = () => {
    let i = 0;
    app.querySelectorAll('.hsec:not(.hero):not(.home-search)').forEach((sec) => {
      const empty = !sec.textContent.trim() && !sec.querySelector('img, .skeleton');
      sec.hidden = empty;
      if (!empty) sec.classList.toggle('alt', i++ % 2 === 1);
    });
  };
  stripe();
  bindSearchBox();
  api('/api/digest').then((d) => { keptHome.digest = JSON.stringify(d); renderMine($('#mine'), d); }).catch((e) => fail(e, $('#mine')));
  soc().then((m) => m.homeRail($('#sharedrail'))).catch(() => {}).finally(stripe);
  api('/api/bargains/stores').then((d) => bargainTiles($('#bargains'), d.stores.filter((s) => STORES.includes(s.id)))).catch((e) => fail(e, $('#bargains')));
  api('/api/top20').then((d) => topTwenty($('#top20'), d)).catch(() => {}).finally(stripe);
  brd().then((m) => m.homeRail($('#brandzone'))).catch(() => {}).finally(stripe);
};

// ----- Browse: stores in 8 groups, then a store's range -----
const STORE_GROUPS = [
  ['Groceries', ['woolworths', 'coles', 'aldi', 'costco'], '🛒', '#E8F6EC'],
  ['Department Stores', ['kmart', 'bigw', 'target'], '🏬', '#FDEBEC'],
  ['Electronics', ['jbhifi', 'thegoodguys', 'harveynorman'], '🎧', '#FFF6D6'],
  ['Tools & Home', ['bunnings'], '🔨', '#E6F2EA'],
  ['Health & Beauty', ['chemistwarehouse'], '💊', '#FCE8F3'],
  ['Pets', ['petbarn', 'petstock', 'petcircle', 'peto'], '🐾', '#FFEFE2'],
  ['Office', ['officeworks'], '📎', '#E6F0FB'],
  ['Sports & Gaming', ['decathlon', 'ebgames'], '⚽', '#EEE7FB'],
];
// A store's filters. 'new' takes its label from the data ("New this week" / "New this month").
const BROWSE_SORTS = [['all', 'All products'], ['special', 'On special'], ['half', 'Half price'], ['popular', 'Most popular'], ['new', null], ['mine', 'On my list']];

/** Browse groups: 8 cards; tapping one lifts it and opens it into a panel of its stores. */
function openGroup(card, [name, ids, icon, bg], count, gi, again) {
  const from = card.getBoundingClientRect();
  const back = document.createElement('div'); back.className = 'grp-back';
  const panel = document.createElement('div'); panel.className = 'grp-panel'; panel.style.setProperty('--bg', bg);
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', name);
  panel.innerHTML = `<div class="grp-top"><span class="grp-icon" aria-hidden="true">${icon}</span><div><h2>${esc(name)}</h2><span class="small muted">${ids.length} store${ids.length > 1 ? 's' : ''}</span></div>
      <button class="grp-x" aria-label="Close">✕</button></div>
    <div class="grp-stores">${ids.map((r) => `<a class="store-tile" href="#/browse/${r}">${storeLogo(r, 'big')}<span class="st-name">${esc(RET[r])}</span><span class="st-count">${count(r).toLocaleString('en-AU')} products</span></a>`).join('')}</div>`;
  document.body.append(back, panel);
  const to = panel.getBoundingClientRect();
  card.style.visibility = 'hidden';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fromT = `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;
  const dur = reduce || again ? 0 : 340;
  // The open group is part of the address, so going back from a store lands here, not on the bare Browse page.
  history.replaceState(history.state, '', `#/browse?g=${gi}`);
  back.animate([{ opacity: 0 }, { opacity: 1 }], { duration: dur, fill: 'both' });
  // Lift first (a little bigger, deeper shadow), then grow into the panel.
  panel.animate([
    { transform: fromT, borderRadius: '18px', boxShadow: '0 1px 3px rgba(40,20,90,.1)' },
    { transform: `${fromT} translateY(-6px) scale(1.04)`, boxShadow: '0 18px 40px rgba(40,20,90,.28)', offset: 0.25 },
    { transform: 'none', borderRadius: '24px', boxShadow: '0 24px 60px rgba(40,20,90,.30)' },
  ], { duration: reduce || again ? 0 : 420, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' });
  if (!again) panel.querySelectorAll('.store-tile').forEach((t, i) => t.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: reduce ? 0 : 260, delay: reduce ? 0 : 220 + i * 50, fill: 'both' }));
  let closed = false;
  const close = (go) => {
    if (closed) return; closed = true;
    removeEventListener('fw:navigate', onHash);
    const now = card.getBoundingClientRect();
    const t = `translate(${now.left - to.left}px, ${now.top - to.top}px) scale(${now.width / to.width}, ${now.height / to.height})`;
    back.animate([{ opacity: 1 }, { opacity: 0 }], { duration: go ? 0 : dur, fill: 'both' });
    const a = panel.animate([{ transform: 'none', opacity: 1 }, { transform: t, opacity: 0.4 }], { duration: go ? 0 : 300, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'both' });
    a.onfinish = () => { panel.remove(); back.remove(); card.style.visibility = ''; };
    if (!go) history.replaceState(history.state, '', '#/browse');
  };
  const onHash = () => close(true);
  addEventListener('fw:navigate', onHash); // any move to another page (store tile, tab, back) closes it
  back.onclick = () => close();
  panel.querySelector('.grp-x').onclick = () => close();
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  panel.querySelector('.grp-x').focus({ preventScroll: true });
}

function browseGroups() {
  const grouped = new Set(STORE_GROUPS.flatMap(([, ids]) => ids));
  const extra = STORES.filter((r) => !grouped.has(r));
  return [...STORE_GROUPS, ...(extra.length ? [['More stores', extra, '🛍️', '#F1EEF8']] : [])]
    .map(([g, ids, icon, bg]) => [g, ids.filter((r) => STORES.includes(r)), icon, bg]).filter(([, ids]) => ids.length);
}

views.browse = async (q, store, via = 'browse') => {
  if (via === 'deals' && !STORES.includes(store)) { fwGo('#/'); return; }
  if (!STORES.includes(store)) {
    const meta = state.meta || {};
    const count = (r) => (meta.retailers || []).find((x) => x.retailer === r)?.products || 0;
    const groups = browseGroups();
    app.innerHTML = `<h1>Browse</h1><p class="lead">Pick a kind of shop, then a store, to walk its aisles and see what's new.</p>
      <div class="grp-grid">${groups.map(([g, ids, icon, bg], i) => `<button type="button" class="grp-card" data-g="${i}" style="--bg:${bg}">
        <span class="grp-icon" aria-hidden="true">${icon}</span>
        <b>${esc(g)}</b>
        <span class="small muted">${ids.length} store${ids.length > 1 ? 's' : ''} · ${ids.reduce((n, r) => n + count(r), 0).toLocaleString('en-AU')} products</span>
        <span class="grp-logos">${ids.slice(0, 4).map((r) => storeLogo(r, 'sm')).join('')}</span>
      </button>`).join('')}</div>`;
    app.querySelectorAll('.grp-card').forEach((b) => (b.onclick = () => openGroup(b, groups[+b.dataset.g], count, +b.dataset.g)));
    // Coming back from a store (swipe back or "‹"): the group's panel is open again.
    const g = q.get('g');
    if (g != null && groups[+g]) openGroup(app.querySelector(`.grp-card[data-g="${+g}"]`), groups[+g], count, +g, true);
    return;
  }
  const newLabel = state.meta?.newLabel || 'New this week';
  // One store page for both ways in: Browse (default All products, back to the store group) and a Home "Bargains"
  // tile (#/deals/<store>: default On special, back to Home, Home tab stays lit). Filters keep the way in.
  const fromHome = via === 'deals';
  const base = `#/${fromHome ? 'deals' : 'browse'}/${store}`;
  const f = { cat1: q.get('cat1') || '', cat2: q.get('cat2') || '', sort: BROWSE_SORTS.some(([k]) => k === q.get('sort')) ? q.get('sort') : (fromHome ? 'special' : 'all') };
  const link = (patch) => `${base}${qs({ ...f, ...patch })}`;
  const meta = (state.meta?.retailers || []).find((x) => x.retailer === store);
  const total = meta?.products || 0;
  const gi = browseGroups().findIndex(([, ids]) => ids.includes(store));
  const back = fromHome ? '<a class="back" href="#/">‹ Home</a>'
    : `<a class="back" href="#/browse${gi >= 0 ? `?g=${gi}` : ''}">‹ ${gi >= 0 ? esc(browseGroups()[gi][0]) : 'Browse'}</a>`;
  app.innerHTML = `${back}
    <div class="store-head">${storeLogo(store, 'big')}<div class="sh-t"><h1>${esc(RET[store])}</h1>
      <p class="small muted sh-count" id="shcount">${total.toLocaleString('en-AU')} products</p></div></div>
    <div class="store-bar">
      <form class="store-search" id="ssf" role="search" autocomplete="off"><svg class="ss-mag" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>
        <input type="search" name="q" value="${esc(q.get('q') || '')}" placeholder="Search ${esc(RET[store])}" enterkeyhint="search" aria-label="Search ${esc(RET[store])}" aria-autocomplete="list" aria-controls="ssugg">
        <button type="button" class="ss-clear" aria-label="Clear search"${q.get('q') ? '' : ' hidden'}>${ICON_X}</button>
        <div class="ss-list" id="ssugg" role="listbox" hidden></div></form>
      ${STORE_SITES[store] ? `<a class="sb-tool store-site" href="${STORE_SITES[store]}" target="_blank" rel="noopener noreferrer" aria-label="Open the ${esc(RET[store])} website">${ICON_GLOBE}</a>` : ''}
    </div>
    <div id="browsebody">
    <div id="c1"><div class="chips"><span class="chip">Loading aisles…</span></div></div><div id="c2"></div>
    <div class="chips sorts scroll" id="bsorts">${BROWSE_SORTS.map(([k, l]) => `<a class="chip ${k === 'new' ? 'ticket' : ''} ${f.sort === k ? 'on' : ''}" href="${link({ sort: k })}" data-replace>${esc(l || newLabel)}</a>`).join('')}</div>
    <p class="small muted" id="blabel" style="margin:0 0 8px"></p>
    <div id="res"></div></div><div id="searchres" hidden></div>`;
  app.querySelector('#bsorts .chip.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  // Header: "12,340 products · 1,280 on special"
  api(`/api/categories${qs({ retailer: store, scope: 'special' })}`).then((c) => {
    const n = c.categories.reduce((a, x) => a + x.count, 0);
    const el = $('#shcount');
    if (el) el.textContent = `${total.toLocaleString('en-AU')} products${n ? ` · ${n.toLocaleString('en-AU')} on special` : ''}`;
  }).catch(() => {});
  // Search this store: results replace the aisles until the box is cleared.
  const sf = $('#ssf'), sres = $('#searchres'), body = $('#browsebody');
  let seq = 0;
  const runSearch = async (v) => {
    v = v.trim();
    history.replaceState(history.state, '', `${base}${qs({ ...f, q: v })}`);
    if (v.length < 2) { sres.hidden = true; body.hidden = false; return; }
    const my = ++seq;
    body.hidden = true; sres.hidden = false;
    loading(4, sres);
    try {
      const d = await api(`/api/browse/search${qs({ retailer: store, q: v })}`);
      if (my !== seq) return;
      sres.innerHTML = d.items.length
        ? `<p class="small muted" style="margin:4px 0 8px">${d.total > d.items.length ? `First ${d.items.length} of ${d.total}` : `${d.items.length} result${d.items.length > 1 ? 's' : ''}`} at ${esc(RET[store])}</p><div class="grid">${d.items.map(tile).join('')}</div>`
        : `<div class="empty"><b>Nothing at ${esc(RET[store])} for “${esc(v)}”</b><a href="#/search?q=${encodeURIComponent(v)}">Search every store →</a></div>`;
    } catch (e) { if (my === seq) fail(e, sres); }
  };
  // Typing shows suggestions from this store only (no recent searches); results come on Enter or a picked suggestion.
  // Rows are chosen on lift, like the main search; the list closes on a pick, Enter or a tap outside, not on blur.
  const sl = $('#ssugg');
  let t, sseq = 0;
  const closeSugg = () => { clearTimeout(t); ++sseq; sl.hidden = true; sl.innerHTML = ''; };
  const submit = (v) => { closeSugg(); sf.q.blur(); runSearch(v); };
  // ✕ in the box: clears it and puts the aisles back (stays in this store).
  const clr = sf.querySelector('.ss-clear');
  const showClr = () => { clr.hidden = !sf.q.value; };
  clr.onclick = () => { sf.q.value = ''; showClr(); closeSugg(); runSearch(''); };
  sf.q.addEventListener('input', showClr);
  sf.q.addEventListener('input', () => {
    clearTimeout(t);
    const v = sf.q.value.trim();
    if (!v) { closeSugg(); runSearch(''); return; }
    if (v.length < 2) { closeSugg(); return; }
    t = setTimeout(async () => {
      const my = ++sseq;
      const { suggestions } = await api(`/api/suggest${qs({ q: v, retailer: store })}`).catch(() => ({ suggestions: [] }));
      if (my !== sseq || !sf.isConnected) return;
      sl.innerHTML = suggestions.map((x) => `<div class="ss-row" role="option" tabindex="-1" data-v="${esc(x.text)}">${x.kind === 'brand' ? '<span class="tag">Brand</span>' : ''}<span class="ss-t">${esc(x.text)}</span></div>`).join('');
      sl.hidden = !suggestions.length;
    }, 200);
  });
  tapList(sl, '.ss-row', (row) => { sf.q.value = row.dataset.v; submit(row.dataset.v); }, { onDrag: () => { if (document.activeElement === sf.q) sf.q.blur(); } });
  const outside = (e) => { if (!sf.isConnected) { document.removeEventListener('pointerdown', outside, true); return; } if (!sf.contains(e.target)) closeSugg(); };
  document.addEventListener('pointerdown', outside, true);
  sf.onsubmit = (e) => { e.preventDefault(); submit(sf.q.value); };
  if (q.get('q')) runSearch(q.get('q'));
  // Aisles follow the filter: only aisles with results, with how many in each.
  const scope = { special: 'special', half: 'half', new: 'new', mine: 'mine' }[f.sort] || '';
  api(`/api/categories${qs({ retailer: store, scope })}`).then((c) => {
    if (!$('#c1')) return;
    $('#c1').innerHTML = c.categories.length ? chips(c.categories, f.cat1, (name) => link({ cat1: name, cat2: '' }), { all: 'All aisles', cls: 'scroll' }) : '';
    const top = c.categories.find((x) => x.name === f.cat1);
    if (top && top.children.length > 1) $('#c2').innerHTML = chips(top.children, f.cat2, (name) => link({ cat2: name }), { all: `All ${f.cat1}`, cls: 'sub' });
    // Aisles and sorts swap the page in place: swiping back leaves the store, not the last aisle.
    app.querySelectorAll('#c1 a, #c2 a').forEach((a) => a.setAttribute('data-replace', ''));
    app.querySelector('#c1 .chip.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }).catch(() => {});
  const empty = {
    new: `<b>Nothing new ${newLabel.includes('month') ? 'this month' : 'this week'} yet</b>New arrivals show up after each Wednesday update.`,
    special: '<b>Nothing on special here right now</b>Try another aisle.',
    half: '<b>Nothing at half price here right now</b>Try On special for smaller discounts.',
    mine: `<b>Nothing from your lists here</b>Tap ♡ on a ${esc(RET[store])} product to add it.`,
  }[f.sort] || '<b>No products here</b>Try another aisle.';
  $('#blabel').textContent = {
    all: 'By aisle · most popular first in each aisle',
    special: 'Biggest discount first',
    half: 'Half price or better · biggest discount first',
    popular: 'Most added to lists, then most opened from search (30 days), then biggest discount',
  }[f.sort] || '';
  pagedGrid($('#res'), (page) => api(`/api/browse${qs({ retailer: store, cat1: f.cat1, cat2: f.cat2, sort: f.sort, page })}`), empty);
};

// ----- Search & Compare -----
const SEARCH_SORTS = [['relevance', 'Best match'], ['unit', 'Unit price'], ['saving', 'Biggest saving'], ['price_asc', 'Price: low to high'], ['price_desc', 'Price: high to low']];

const ICON_CAM = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>';
const ICON_LIB = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/></svg>';
const ICON_BAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8V5a1 1 0 0 1 1-1h3M17 4h3a1 1 0 0 1 1 1v3M21 16v3a1 1 0 0 1-1 1h-3M7 20H4a1 1 0 0 1-1-1v-3M7 8v8M10 8v8M13.5 8v8M17 8v8"/></svg>';

const ICON_BACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
function searchBox(term) {
  // Results page (eBay-style): ‹ in front of the bar goes back to the empty Search page.
  return `<form id="sf" class="searchbox" role="search" autocomplete="off">
    ${term ? `<button type="button" class="sb-tool sb-back" id="sb-back" aria-label="Back to Search">${ICON_BACK}</button>` : ''}
    <div class="sb-field"><input type="search" name="q" value="${esc(term)}" placeholder="Search products or brands" enterkeyhint="search" aria-label="Search products or brands" aria-haspopup="dialog" readonly></div>
    <button type="button" class="sb-tool" id="sb-photo" aria-label="Search with a photo">${ICON_CAM}</button>
    <button type="button" class="sb-tool" id="sb-scan" aria-label="Scan a barcode">${ICON_BAR}</button></form>`;
}
// Home keeps its page between visits; the search bar always comes back empty, and the search screen closed.
function resetHomeSearch() {
  closeSearchLayer(true);
  const form = app.querySelector('.home-search #sf');
  if (!form) return;
  form.reset(); form.q.value = ''; form.q.blur();
}
function bindSearchBox() {
  const form = $('#sf'), input = form.q;
  $('#sb-photo').onclick = photoSearch;
  $('#sb-scan').onclick = () => openScanner().catch((e) => toast(e.message));
  const back = $('#sb-back');
  if (back) back.onclick = searchBack;
  form.onsubmit = (e) => { e.preventDefault(); openSearchLayer(input); };
  // The bar on the page only opens the full-screen search (opened from the tap itself so the keyboard comes up).
  input.addEventListener('click', () => openSearchLayer(input));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSearchLayer(input); } });
}

/** On a Search & Compare results page (#/search?q=…), not the empty Search page. */
function onSearchResults(hash = location.hash) {
  const [path, query] = withoutMe(hash || '#/').slice(1).split('?');
  return path.replace(/\/$/, '') === '/search' && !!new URLSearchParams(query || '').get('q')?.trim();
}
/** ‹ on a results page (or a swipe from the left edge): the empty Search page, bar cleared, photo/barcode note gone. */
function searchBack() {
  state.via = null;
  closeSearchLayer(true);
  fwGo('#/search');
}

// ----- Full-screen search (eBay-style) -----
// Empty box: up to 8 recent searches (✕ each, Clear all). Typing: suggestions from 2 characters (↖ fills the box).
// A row is chosen only when the finger lifts without moving (a drag scrolls the list instead); it shows a pressed
// state for a moment first. Dragging the list puts the keyboard away. Cancel / back closes it.
const ICON_FILL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 17L7 7M7 15V7h8"/></svg>';
const ICON_X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
let sov = null;
function closeSearchLayer(fromPop) {
  if (!sov) return;
  const s = sov; sov = null;
  s.el.remove();
  document.body.classList.remove('sov-open');
  if (s.input) s.input.blur();
  if (!fromPop && history.state && history.state.sov) history.back();
}
let pendingSearch = '';
function openSearchLayer(pageInput) {
  if (sov) return;
  pageInput.blur();
  const el = document.createElement('div');
  el.className = 'sov';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Search');
  el.innerHTML = `<form class="sov-top" role="search" autocomplete="off">
      <div class="sov-field"><svg class="sov-mag" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>
        <input type="search" name="q" placeholder="Search products or brands" enterkeyhint="search" aria-label="Search products or brands" aria-controls="sovl" aria-autocomplete="list">
        <button type="button" class="sov-clear" aria-label="Clear" hidden>${ICON_X}</button></div>
      <button type="button" class="sov-cancel">Cancel</button></form>
    <div class="sov-list" id="sovl" role="listbox"></div>`;
  document.body.append(el);
  document.body.classList.add('sov-open');
  const form = el.querySelector('form'), input = form.q, list = el.querySelector('.sov-list'), clr = el.querySelector('.sov-clear');
  sov = { el, input: pageInput };
  if (!NO_HIST) history.pushState({ ...(history.state || {}), sov: 1 }, '', location.href); // Android back closes it
  input.value = pageInput.value;
  input.focus();

  let timer, seq = 0;
  const go = (v) => {
    v = v.trim(); if (!v) return;
    input.blur();
    pendingSearch = `#/search?q=${encodeURIComponent(v)}`;
    // Leave the search screen's history step first, then open the results (popstate above).
    if (history.state && history.state.sov) { const s = sov; sov = null; s.el.remove(); document.body.classList.remove('sov-open'); history.back(); }
    else { closeSearchLayer(true); const to = pendingSearch; pendingSearch = ''; fwGo(to); }
  };
  const showRecent = async () => {
    const my = ++seq;
    const { history: h } = await api('/api/search/history').catch(() => ({ history: [] }));
    if (my !== seq || input.value.trim()) return;
    const recent = h.slice(0, 8);
    list.innerHTML = recent.length ? `<div class="sov-head"><span>Recent</span><button type="button" class="linkbtn" data-act="clear">Clear all</button></div>
      ${recent.map((q) => `<div class="sov-row" role="option" data-v="${esc(q)}" data-act="go"><span class="sov-ic">↺</span><span class="sov-t">${esc(q)}</span>
        <button type="button" class="sov-side" data-act="del" aria-label="Remove ${esc(q)}">${ICON_X}</button></div>`).join('')}`
      : '<p class="sov-empty">Your recent searches will show here.</p>';
  };
  const showSuggest = (v) => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const my = ++seq;
      const { suggestions } = await api(`/api/suggest?q=${encodeURIComponent(v)}`).catch(() => ({ suggestions: [] }));
      if (my !== seq) return;
      list.innerHTML = suggestions.map((s) => `<div class="sov-row" role="option" data-v="${esc(s.text)}" data-act="go">
        <span class="sov-ic">${s.kind === 'brand' ? '<span class="tag">Brand</span>' : '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>'}</span><span class="sov-t">${esc(s.text)}</span>
        <button type="button" class="sov-side" data-act="fill" aria-label="Put ${esc(s.text)} in the search box">${ICON_FILL}</button></div>`).join('');
    }, 180);
  };
  const refresh = () => {
    const v = input.value.trim();
    clr.hidden = !input.value;
    if (!v) { clearTimeout(timer); showRecent(); }
    else if (v.length < 2) { clearTimeout(timer); ++seq; list.innerHTML = ''; }
    else showSuggest(v);
  };
  input.addEventListener('input', refresh);
  refresh();
  form.onsubmit = (e) => { e.preventDefault(); go(input.value); };
  clr.onclick = () => { input.value = ''; input.focus(); refresh(); };
  el.querySelector('.sov-cancel').onclick = () => closeSearchLayer();

  const act = async (t) => {
    const row = t.closest('.sov-row');
    const a = t.dataset.act;
    if (a === 'go') go(row.dataset.v);
    else if (a === 'fill') { input.value = `${row.dataset.v} `; input.focus(); refresh(); }
    else if (a === 'del') {
      row.remove();
      await api(`/api/search/history?q=${encodeURIComponent(row.dataset.v)}`, { method: 'DELETE' }).catch(() => {});
      if (!list.querySelector('.sov-row') && !input.value.trim()) showRecent();
    } else if (a === 'clear') {
      list.innerHTML = '<p class="sov-empty">Your recent searches will show here.</p>';
      await api('/api/search/history', { method: 'DELETE' }).catch(() => {});
    }
  };
  tapList(list, '[data-act]', act, { onDrag: () => { if (document.activeElement === input) input.blur(); } });
  // Dragging the list puts the keyboard away so more rows show.
  list.addEventListener('scroll', () => { if (document.activeElement === input) input.blur(); }, { passive: true });
}

views.search = async (q) => {
  const term = q.get('q') || '';
  const sort = SEARCH_SORTS.some(([k]) => k === q.get('sort')) ? q.get('sort') : 'relevance';
  app.innerHTML = `<h1>Search &amp; Compare</h1>${searchBox(term)}<div id="via"></div><div id="body"></div>`;
  bindSearchBox();
  const body = $('#body');
  const via = state.via && state.via.query === term ? state.via : null;
  if (via) {
    $('#via').innerHTML = `<div class="via">${via.thumb ? `<img src="${via.thumb}" alt="">` : `<span class="sb-tool" style="width:40px;height:40px;border:0;background:#fff">${ICON_BAR}</span>`}
      <span>${via.kind === 'photo' ? 'From your photo' : `Barcode ${esc(via.code)}`}${via.label ? `: <b>${esc(via.label)}</b>` : ''}</span><span class="spacer"></span><button class="linkbtn" id="via-edit">Edit</button></div>`;
    $('#via-edit').onclick = () => openSearchLayer($('#sf input'));
  }
  if (!term) {
    body.innerHTML = `<h2>People are searching</h2><div id="hot" class="chips wrap"><span class="chip">…</span></div><div id="hist"></div>`;
    api('/api/search/hot').then((h) => { $('#hot').innerHTML = h.keywords.map((t) => `<a class="chip" href="#/search?q=${encodeURIComponent(t)}">${esc(t)}</a>`).join(''); }).catch(() => {});
    const renderHistory = async () => {
      const { history } = await api('/api/search/history');
      $('#hist').innerHTML = history.length ? `<h2>Search History <button class="linkbtn" id="clr">Clear all</button></h2>
        <div class="card list-rows hist">${history.map((h) => `<div class="r"><a class="n" href="#/search?q=${encodeURIComponent(h)}"><span class="muted">↺</span> ${esc(h)}</a><button class="x" data-del="${esc(h)}" aria-label="Remove ${esc(h)}">✕</button></div>`).join('')}</div>` : '';
      $('#hist').querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { await api(`/api/search/history?q=${encodeURIComponent(b.dataset.del)}`, { method: 'DELETE' }); renderHistory(); }));
      const clr = $('#clr');
      if (clr) clr.onclick = async () => { await api('/api/search/history', { method: 'DELETE' }); renderHistory(); };
    };
    renderHistory().catch(() => {});
    if (!/iPhone|iPad/.test(navigator.userAgent)) $('#sf input').focus();
    return;
  }
  body.innerHTML = `<div class="chips sorts">${SEARCH_SORTS.map(([k, l]) => `<a class="chip ${sort === k ? 'on' : ''}" href="#/search?q=${encodeURIComponent(term)}&sort=${k}" data-replace>${l}</a>`).join('')}</div><div id="res"><div class="skeleton"></div></div>`;
  try {
    // Re-sorting the same search is not logged again.
    const d = await api(`/api/search?q=${encodeURIComponent(term)}&sort=${sort}${q.get('sort') ? '&log=0' : ''}`);
    $('#res').innerHTML = d.groups.length ? `<p class="small muted">${d.groups.length}${d.groups.length >= 80 ? '+' : ''} products</p>` + d.groups.map((g) => `<div class="group">
        <a class="group-head" href="#/p/${encodeURIComponent(g.best.id)}">${thumb(g.best)}<div class="t"><div class="name">${esc(g.name)}</div><div class="small muted">${esc(g.size || '')}${g.offers.length > 1 ? ` · ${g.offers.length} stores` : ''}</div></div>${heart(g.best)}</a>
        ${g.offers.map((o, i) => offerRow(o, i === 0 && g.offers.length > 1 && (g.offers[1].effective ?? 1e12) > (o.effective ?? 0))).join('')}
      </div>`).join('') : `<div class="empty"><b>No matches</b>Try a shorter word or a brand name.</div>`;
    $('#res').insertAdjacentHTML('beforeend', '<div id="web"></div>');
    webPrices(term, $('#web'));
  } catch (e) { fail(e, $('#res')); }
};

/** One Google Shopping card (Search page and product page). lp: room for a "Lowest" pill. */
function webCard(r, lp = false) {
  return `<a class="web-card${r.ignored ? ' ignored' : ''}" href="${esc(r.link || '#')}" target="_blank" rel="noopener noreferrer">
      ${lp ? `<button class="wc-ignore" type="button" data-store="${esc(r.store || '')}" aria-pressed="${r.ignored ? 'true' : 'false'}" aria-label="${r.ignored ? 'Bring back' : 'Ignore'} ${esc(r.store || 'this shop')}">${r.ignored ? 'Undo' : 'Ignore'}</button>` : ''}
      <span class="wc-img">${r.thumb ? `<img src="${esc(r.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<b>?</b>'}</span>
      <span class="wc-store">${esc(r.store || 'Online shop')}${r.used ? ' · used' : ''}</span>
      <span class="wc-name">${esc(r.title)}</span>
      <span class="wc-price num"${lp && !r.ignored ? ` data-cents="${r.priceCents}"` : ''}>${money(r.priceCents)}${r.wasCents && r.wasCents > r.priceCents ? `<small>${money(r.wasCents)}</small>` : ''}${lp ? LP : ''}</span>
      ${r.match === 'close' ? '<span class="wc-note wc-close">Close match</span>' : r.sizeUnknown ? '<span class="wc-note">Size not shown</span>' : ''}
      ${r.delivery ? `<span class="wc-note">${esc(r.delivery)}</span>` : ''}
    </a>`;
}
// Google Shopping comparison (stage 6): other shops' prices for the same words, looked up at most once a day per keyword.
async function webPrices(term, el) {
  if (normQ(term).length < 2) return;
  el.innerHTML = '<div class="sec-head"><h2>Elsewhere online</h2></div><div class="skeleton" style="height:90px"></div>';
  let d;
  try { d = await api(`/api/search/web?q=${encodeURIComponent(term)}`); } catch { el.innerHTML = ''; return; }
  const rows = d.results || []; // Google's order (most relevant first): cheapest-first put spare parts and used items on top
  if (!rows.length) {
    const why = { budget: 'Paused for the rest of the month (beta budget).', month: 'This month’s lookups are used up; they reset on the 1st.', today: 'You’ve used today’s lookups. More tomorrow!' }[d.unavailable];
    el.innerHTML = why ? `<div class="sec-head"><h2>Elsewhere online</h2></div><p class="small muted">${why}</p>` : '';
    return;
  }
  el.innerHTML = `<div class="sec-head"><h2>Elsewhere online</h2><span class="small muted">Google Shopping</span></div>
    <div class="rail web-rail" tabindex="0" aria-label="Prices at other online shops, swipe for more">${rows.map((r) => webCard(r)).join('')}</div>
    <p class="small muted">Most relevant first. Checked ${ago(d.fetchedAt)}${d.stale ? ' (saved results)' : ''}. Shown as listed on Google Shopping, which may not include delivery. Opens the shop’s page.</p>`;
}
const normQ = (t) => String(t || '').trim();

// ----- search by photo -----
function pickFile(capture) {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
    if (capture) input.setAttribute('capture', 'environment');
    input.style.display = 'none';
    document.body.appendChild(input);
    input.onchange = () => { resolve(input.files[0] || null); input.remove(); };
    input.click();
  });
}
/** Shrink a photo to at most `max` px on its longest side, as a JPEG data URL. */
async function shrink(file, max = 768) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('That photo could not be opened')); i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return { dataUrl: c.toDataURL('image/jpeg', 0.82), canvas: c };
  } finally { URL.revokeObjectURL(url); }
}
function photoSearch() {
  sheet(`<h3>Search with a photo</h3><p class="small muted" style="margin-top:-6px">Snap the front of the pack. We'll work out what it is and compare prices.</p>
    <div class="pick"><button id="ph-cam"><span class="ic">${ICON_CAM}</span><span>Take a photo<small>Opens your camera</small></span></button>
    <button id="ph-lib"><span class="ic">${ICON_LIB}</span><span>Choose from your photos<small>Pick a photo you already have</small></span></button></div>`, (s, close) => {
    const go = async (capture) => {
      const file = await pickFile(capture);
      if (!file) return;
      close();
      runPhoto(file);
    };
    $('#ph-cam', s).onclick = () => go(true);
    $('#ph-lib', s).onclick = () => go(false);
  });
}
async function runPhoto(file) {
  let close = () => {};
  try {
    const { dataUrl } = await shrink(file);
    close = sheet(`<div class="busy"><img src="${dataUrl}" alt=""><div class="spin"></div><b>Looking at your photo…</b><span class="small muted">This takes a few seconds.</span></div>`);
    const r = await api('/api/search/photo', { method: 'POST', body: { image: dataUrl } });
    if (r.found) {
      close();
      state.via = { kind: 'photo', query: r.query, label: r.label, thumb: (await shrink(file, 120)).dataUrl };
      fwGo(`#/search?q=${encodeURIComponent(r.query)}`);
      return;
    }
    close();
    notFoundSheet(r.label ? `We think it's <b>${esc(r.label)}</b>, but couldn't find it at our stores yet.` : "We couldn't recognise a product in that photo.", r.label, photoSearch, 'Try another photo');
  } catch (e) { close(); toast(e.message); }
}
function notFoundSheet(msg, guess, retry, retryLabel, tip = 'Tip: get the brand name and product name in the shot, in good light.') {
  sheet(`<h3>No match yet</h3><p>${msg}</p>${tip ? `<p class="small muted">${tip}</p>` : ''}
    <form id="nf" class="stack"><div class="field"><label for="nfq">Search by name instead</label><input id="nfq" name="q" value="${esc(guess || '')}" placeholder="e.g. Tim Tam"></div>
    <div class="row"><button type="button" class="btn light" id="nf-retry">${esc(retryLabel)}</button><button class="btn" style="flex:1">Search</button></div></form>`, (s, close) => {
    $('#nf-retry', s).onclick = () => { close(); retry(); };
    $('#nf', s).onsubmit = (e) => { e.preventDefault(); const v = $('#nfq', s).value.trim(); if (!v) return; close(); fwGo(`#/search?q=${encodeURIComponent(v)}`); };
  });
}

// ----- scan a barcode -----
async function openScanner() {
  const { decodeImage, validBarcode } = await import('/barcode.js?v=4');
  const ov = document.createElement('div');
  ov.className = 'scanner';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-label', 'Scan a barcode');
  ov.innerHTML = `<video playsinline muted autoplay></video><div class="shade"><div class="frame"></div></div>
    <div class="top"><b>Scan a barcode</b><button class="x" aria-label="Close">✕</button></div>
    <div class="msg" hidden></div>
    <div class="bottom"><p class="hint">Line the barcode up inside the box</p>
      <form class="manual"><input inputmode="numeric" pattern="[0-9]*" placeholder="Or type the numbers" aria-label="Barcode number"><button class="btn ticket">Go</button></form>
      <button type="button" class="linkbtn" style="color:#E9E3FF;margin-top:12px" data-photo>Scan from a photo instead</button></div>`;
  document.body.appendChild(ov);
  const video = $('video', ov), msg = $('.msg', ov);
  let stream = null, timer = null, done = false, last = null;
  const stop = () => { done = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); stream = null; };
  const close = () => { stop(); ov.remove(); };
  const say = (html) => { msg.hidden = false; msg.innerHTML = html; $('.shade', ov).hidden = true; };
  $('.x', ov).onclick = close;
  const found = async (code) => {
    if (done) return;
    stop();
    navigator.vibrate?.(60);
    say(`<div class="spin" style="margin:0 auto 10px"></div>Found <b>${esc(code)}</b>. Looking it up…`);
    try {
      const r = await api(`/api/search/barcode?code=${encodeURIComponent(code)}`);
      if (r.found && r.productId) { close(); fwGo(`#/p/${encodeURIComponent(r.productId)}`); return; }
      if (r.found && r.query) { close(); state.via = { kind: 'barcode', code, query: r.query, label: r.label }; fwGo(`#/search?q=${encodeURIComponent(r.query)}`); return; }
      close();
      notFoundSheet(`We don't have barcode <b>${esc(code)}</b> yet. Not every product's barcode is in our data during the beta.`, '', () => openScanner().catch((e) => toast(e.message)), 'Scan again', '');
    } catch (e) { close(); toast(e.message); }
  };
  $('.manual', ov).onsubmit = (e) => {
    e.preventDefault();
    const v = $('.manual input', ov).value.replace(/\D/g, '');
    if (!validBarcode(v)) { toast('Check the numbers: a barcode has 8, 12 or 13 digits'); return; }
    found(v);
  };
  $('[data-photo]', ov).onclick = async () => {
    const file = await pickFile(false);
    if (!file) return;
    const { canvas } = await shrink(file, 1600);
    const ctx = canvas.getContext('2d');
    const hit = decodeImage(ctx.getImageData(0, 0, canvas.width, canvas.height), { lines: 61, from: 0.05, to: 0.95 });
    if (hit) found(hit.code); else toast("Couldn't read a barcode in that photo. Try a closer, sharper shot.");
  };
  if (!navigator.mediaDevices?.getUserMedia) { say('This browser can\'t open the camera here. Type the numbers under the barcode, or scan from a photo.'); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
  } catch (e) {
    say(e.name === 'NotAllowedError'
      ? '<b>Camera access is off for Fair Whack.</b><br>Allow the camera when asked, or turn it on in your phone\'s settings for this app. Meanwhile, type the numbers under the barcode below.'
      : 'The camera could not start. Type the numbers under the barcode below, or scan from a photo.');
    return;
  }
  if (done) { stop(); return; }
  video.srcObject = stream;
  await video.play().catch(() => {});
  try { stream.getVideoTracks()[0].applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {}); } catch {}
  let detector = null;
  if ('BarcodeDetector' in window) {
    try {
      const fmts = await window.BarcodeDetector.getSupportedFormats();
      if (fmts.includes('ean_13')) detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'].filter((f) => fmts.includes(f)) });
    } catch { detector = null; }
  }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const tick = async () => {
    if (done) return;
    try {
      const vw = video.videoWidth, vh = video.videoHeight;
      let code = null;
      if (vw && detector) {
        const r = await detector.detect(video);
        code = r[0]?.rawValue || null;
        if (code && code.length === 12) code = `0${code}`;
      } else if (vw) {
        // The middle band of the frame, matching the on-screen box, at up to 1280 px wide.
        const cw = Math.round(vw * 0.9), ch = Math.round(vh * 0.34);
        const k = Math.min(1, 1280 / cw);
        canvas.width = Math.round(cw * k); canvas.height = Math.round(ch * k);
        ctx.drawImage(video, (vw - cw) / 2, (vh - ch) / 2, cw, ch, 0, 0, canvas.width, canvas.height);
        const hit = decodeImage(ctx.getImageData(0, 0, canvas.width, canvas.height), { lines: 17, from: 0.1, to: 0.9 });
        code = hit ? hit.code : null;
        if (hit && hit.votes >= 3) last = code; // seen on several lines at once: accept straight away
      }
      if (code && validBarcode(code)) {
        if (code === last || detector) return found(code);
        last = code;
      }
    } catch {}
    timer = setTimeout(tick, 120);
  };
  tick();
}

/** Price history (design B): verdict, Now / Lowest / Usual, then one store's chart at a time with a $ scale on the left. */
function priceHistory(d) {
  const hist = d.history || [];
  if (hist.length < 2) return '<div class="card"><p class="small muted">Price history builds up week by week.</p></div>';
  const day = (t) => String(t).slice(0, 10);
  // One point per store per day (the last one recorded that day).
  const byRet = {};
  for (const h of hist) {
    const r = h.product_id.split(':')[0];
    const m = (byRet[r] ||= new Map());
    m.set(day(h.captured_at), { t: Date.parse(h.captured_at), c: h.price_cents, d: day(h.captured_at) });
  }
  const series = Object.fromEntries(Object.entries(byRet).map(([r, m]) => [r, [...m.values()].sort((a, b) => a.t - b.t)]));
  const offers = (d.offers || []).filter((o) => o.effective != null);
  const nowO = offers.find((o) => o.trusted !== false) || offers[0] || d.product;
  const now = nowO?.effective;
  const all = [...hist.map((h) => h.price_cents), ...offers.map((o) => o.effective)].filter((c) => c != null);
  const lowest = Math.min(...all);
  const lowAt = hist.filter((h) => h.price_cents === lowest).map((h) => h.captured_at).sort().pop();
  const wases = [...offers.map((o) => o.was), d.product?.was].filter((c) => c != null && c > lowest);
  const usual = wases.length ? Math.max(...wases) : null;
  const fmtDay = (t) => new Date(t).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
  const where = nowO?.retailer && RET[nowO.retailer] ? ` at ${RET[nowO.retailer]}` : '';
  let good = true, head, sub;
  if (now == null) { head = 'Price history'; sub = ''; good = false; }
  else if (now <= lowest) { head = 'Lowest price we\'ve seen.'; sub = `${money(now)} now${where}`; }
  else if (usual && now < usual) { head = 'Good price, not the lowest.'; sub = `${money(now)} now${where} · it was ${money(lowest)}${lowAt ? ` on ${fmtDay(lowAt)}` : ''}`; }
  else { good = false; head = 'Not the best time to buy.'; sub = `${money(now)} now${where} · it was ${money(lowest)}${lowAt ? ` on ${fmtDay(lowAt)}` : ''}`; }
  const third = usual ? ['Usual', usual] : ['Highest', Math.max(...all)];
  // Store tabs: cheapest now first, then any other store with history.
  const order = [...new Set([...offers.map((o) => o.retailer), ...Object.keys(series)])].filter((r) => series[r]);
  const pick = order[0];
  const W = 340, H = 128, L = 42, R = 334, T = 10, B = 100;
  const chart = (r) => {
    const pts = series[r];
    const cs = pts.map((x) => x.c);
    const steps = [100, 200, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000, 100000];
    const span = Math.max(Math.max(...cs) - Math.min(...cs), 100);
    const step = steps.find((v) => span / v <= 3) || 100000;
    let lo = Math.floor(Math.min(...cs) / step) * step, hi = Math.ceil(Math.max(...cs) / step) * step;
    if (hi === lo) { lo -= step; hi += step; }
    if (lo < 0) lo = 0;
    const y = (c) => B - ((c - lo) / (hi - lo)) * (B - T);
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    const x = (t) => (t1 === t0 ? (L + R) / 2 : L + ((t - t0) / (t1 - t0)) * (R - L));
    const label = (c) => `$${c % 100 ? (c / 100).toFixed(2) : c / 100}`;
    const ticks = []; for (let c = lo; c <= hi + 1; c += step) ticks.push(c);
    const grid = ticks.map((c) => `<line x1="${L}" x2="${W - 2}" y1="${y(c).toFixed(1)}" y2="${y(c).toFixed(1)}" class="${c === lo ? 'base' : ''}"/><text x="${L - 7}" y="${(y(c) + 3.5).toFixed(1)}">${label(c)}</text>`).join('');
    const xy = pts.map((p) => [x(p.t), y(p.c)]);
    const line = xy.length > 1 ? `<polyline points="${xy.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ')}"/>` : '';
    const dots = xy.map(([a, b], i) => `<circle cx="${a.toFixed(1)}" cy="${b.toFixed(1)}" r="${i === xy.length - 1 ? 5 : 3.5}"${i === xy.length - 1 ? ' class="last"' : ''}/>`).join('');
    const mid = pts.length > 2 ? pts.slice(1, -1).reduce((best, p) => (Math.abs(x(p.t) - (L + R) / 2) < Math.abs(x(best.t) - (L + R) / 2) ? p : best)) : null;
    const dates = [`<text x="${x(t0).toFixed(1)}" y="122" text-anchor="${t1 === t0 ? 'middle' : 'start'}">${fmtDay(t0)}</text>`];
    if (mid && x(mid.t) - x(t0) > 70 && x(t1) - x(mid.t) > 70) dates.push(`<text x="${x(mid.t).toFixed(1)}" y="122" text-anchor="middle">${fmtDay(mid.t)}</text>`);
    if (t1 !== t0) dates.push(`<text x="${x(t1).toFixed(1)}" y="122" text-anchor="end">${fmtDay(t1)}</text>`);
    const desc = `${RET[r] || r} price: ${pts.map((p) => `${money(p.c)} on ${fmtDay(p.t)}`).join(', ')}`;
    return `<svg class="ph-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(desc)}" style="--c: var(--${r}, #5B2BE0)"><g class="grid">${grid}</g><g class="plot">${line}${dots}</g><g class="dates">${dates.join('')}</g></svg>`;
  };
  const tabs = order.length > 1 ? `<div class="ph-tabs" role="group" aria-label="Store">${order.map((r) => `<button type="button" data-ph="${r}" aria-pressed="${r === pick}">${esc(RET[r] || r)}</button>`).join('')}</div>` : `<p class="small muted" style="margin:0 0 6px">${esc(RET[pick] || pick)}</p>`;
  return `<div class="card ph">
    <div class="ph-verdict ${good ? 'good' : 'meh'}"><span class="ic" aria-hidden="true">${good ? '✓' : '!'}</span><div><b>${head}</b>${sub ? `<br><span>${sub}</span>` : ''}</div></div>
    <div class="ph-nums">${now != null ? `<div><span>Now</span><b class="num">${money(now)}</b></div>` : ''}<div><span>Lowest</span><b class="num low">${money(lowest)}</b></div><div><span>${third[0]}</span><b class="num">${money(third[1])}</b></div></div>
    ${tabs}
    ${order.map((r) => `<div data-phc="${r}"${r === pick ? '' : ' hidden'}>${chart(r)}</div>`).join('')}
  </div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-ph]');
  if (!b) return;
  const box = b.closest('.ph');
  box.querySelectorAll('[data-ph]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  box.querySelectorAll('[data-phc]').forEach((c) => { c.hidden = c.dataset.phc !== b.dataset.ph; });
});

function sparkline(history) {
  if (history.length < 2) return '<p class="small muted">Price history builds up week by week.</p>';
  const byRet = {};
  for (const h of history) (byRet[h.product_id.split(':')[0]] ||= []).push(h);
  const all = history.map((h) => h.price_cents);
  const t0 = Date.parse(history[0].captured_at), t1 = Math.max(Date.parse(history[history.length - 1].captured_at), t0 + 1);
  const lo = Math.min(...all), hi = Math.max(...all), span = Math.max(hi - lo, 1);
  const W = 320, H = 80, P = 6;
  const x = (t) => P + ((Date.parse(t) - t0) / (t1 - t0)) * (W - 2 * P);
  const y = (c) => H - P - ((c - lo) / span) * (H - 2 * P);
  const col = (r) => (RET[r] ? `var(--${r})` : '#888');
  // Every second line dashed, so two stores stay apart even if their colours are close.
  const dashed = new Set(Object.keys(byRet).filter((_, i) => i % 2 === 1));
  const lines = Object.entries(byRet).map(([r, hs]) => `<polyline fill="none" stroke="${col(r)}"${dashed.has(r) ? ' stroke-dasharray="5 4"' : ''} stroke-width="2.5" stroke-linejoin="round" points="${hs.map((h) => `${x(h.captured_at).toFixed(1)},${y(h.price_cents).toFixed(1)}`).join(' ')}"/>`).join('');
  const legend = Object.keys(byRet).length > 1 ? `<div class="spark-legend">${Object.keys(byRet).map((r) => `<span><i class="${r} ${dashed.has(r) ? 'dash' : ''}"></i>${RET[r] || r}</span>`).join('')}</div>` : '';
  return `${legend}<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Price over the last 12 weeks">${lines}</svg>
    <div class="row small muted"><span>${new Date(t0).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</span><span class="spacer"></span><span>Low ${money(lo)} · High ${money(hi)}</span></div>`;
}

views.product = async (q, id) => {
  const here = stillHere();
  loading(1);
  try {
    // Opened from search results: counts towards the product's search popularity ("Most popular").
    const fromSearch = sessionStorage.getItem('fw.fromSearch') === id;
    if (fromSearch) sessionStorage.removeItem('fw.fromSearch');
    const d = await api(`/api/product/${encodeURIComponent(id)}${fromSearch ? '?from=search' : ''}`);
    if (!here()) return;
    const p = d.product;
    state.products.set(p.id, p);
    const on = !!savedFor(p.id);
    app.innerHTML = `
      <div class="hero">${thumb(p)}<div><span class="ret ${p.retailer}">${RET[p.retailer]}</span><h1>${esc(p.name)}</h1><div class="small muted">${esc(p.size || '')}${p.brand ? ` · ${esc(p.brand)}` : ''}</div>${badges(p, { stale: false })}</div></div>
      <div class="facts">
        <div class="fact"><b class="num" data-cents="${p.effective ?? ''}" data-self${p.trusted === false ? ' data-unsure' : ''}>${money(p.effective)}${LP}</b><span>${p.was ? `<s class="was num">${money(p.was)}</s>` : 'Current price'}${p.multibuy ? ` · ${esc(p.promoText)}` : ''}</span>${SAVE(p)}</div>
        ${secondFact(p)}
      </div>
      ${p.removed ? `<div class="notice warn" style="margin:10px 0"><b>No longer sold.</b> This product has been taken off ${esc(RET[p.retailer])}'s range and removed from Fair Whack.</div>` : ''}
      <p class="small ${p.trusted === false ? 'unsure-line' : 'muted'}" id="pchk">${p.verifyStatus === 'gone' ? `<b>No longer on ${RET[p.retailer]}'s website.</b>` : p.trusted === false ? `Not confirmed with ${RET[p.retailer]} since ${ago(p.checkedAt)} — this price may be out of date. Checking now…` : `✓ Checked ${ago(p.checkedAt)}.`} ${p.anomaly ? '<b>Unusual price change, being checked.</b>' : ''}</p>
      <button type="button" class="pr-link" id="preport"${p.removed ? ' hidden' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4h9l1 2h5v10h-7l-1-2H7v7z"/></svg>Price not right? Report it</button>
      <div class="pactions"><button type="button" class="btn pa-main ${on ? 'on' : ''}" id="watch" data-pid="${esc(p.id)}" aria-pressed="${on}">${watchInner(on)}</button><button type="button" class="pa-share" id="share" aria-label="Share this deal">${SVG_SHARE}<span>Share</span></button></div>
      ${whereToBuy(p, d.offers)}
      <h2>Price history</h2>${priceHistory(d)}
      <div id="pweb"></div>
      ${d.sizes.length ? `<h2>Other sizes</h2><div class="group">${d.sizes.map((o) => `<a class="offer" href="#/p/${encodeURIComponent(o.id)}"><div class="l"><span class="ret ${o.retailer}">${RET[o.retailer]}</span><span class="small">${esc(o.size || o.name)}</span></div><div class="p num">${money(o.effective)}</div><div></div><div class="u num">${esc(unitText(o))}</div></a>`).join('')}</div>` : ''}
      ${d.similar.length ? `<h2>Similar items, by unit price</h2><div class="grid">${d.similar.slice(0, 6).map(tile).join('')}</div>` : ''}
      ${state.me?.isAdmin ? '<div id="admincat"></div>' : ''}`;
    if (state.me?.isAdmin) {
      adminCategory(p, $('#admincat'));
      const ar = document.createElement('div');
      ar.innerHTML = p.removed ? '<button class="btn light block" id="aput" style="margin-top:10px">Put back in the app <span class="small muted">(admin)</span></button>'
        : '<button class="btn block report-btn" id="arm">Remove product — no longer sold <span class="small">(admin)</span></button>';
      $('#admincat').after(ar);
      const reload = () => { pagesChanged(); lowestSeen.clear(); views.product(q, id); };
      if ($('#arm')) $('#arm').onclick = () => removeProductSheet(p, reload);
      if ($('#aput')) $('#aput').onclick = async () => { try { await api(`/api/admin/product/${encodeURIComponent(p.id)}/remove`, { method: 'POST', body: { undo: true } }); toast('Put back in the app'); reload(); } catch (e) { toast(e.message); } };
    }
    $('#watch').onclick = () => onHeart(p.id).catch((e) => toast(e.message));
    $('#share').onclick = async () => (await soc()).shareSheet(p).catch((e) => toast(e.message));
    $('#preport').onclick = () => priceReportSheet(p, () => { if (here()) { pagesChanged(); lowestSeen.clear(); views.product(q, id); } });
    markLowest();
    productWeb(p, $('#pweb'));
    const ids = [p.id, ...d.offers.map((o) => o.id).filter((x) => x !== p.id)].slice(0, 4);
    api('/api/my-list/verify', { method: 'POST', body: { productIds: ids, context: 'product' } }).then((r) => {
      if (!here()) return;
      const got = r?.checked || [];
      if (got.some((x) => x.status === 'changed' || x.status === 'gone')) { pagesChanged(); lowestSeen.clear(); views.product(q, id); return; }
      const me = got.find((x) => x.id === p.id);
      const line = $('#pchk');
      if (line && me && me.status === 'ok') { line.className = 'small muted'; line.textContent = `✓ Checked with ${RET[p.retailer]} just now.`; }
      else if (line && me && me.status === 'failed') line.textContent = line.textContent.replace(' Checking now…', '');
      else if (line && !me && p.trusted === false) line.textContent = line.textContent.replace(' Checking now…', '');
    }).catch(() => {});
  } catch (e) { if (here()) fail(e); }
};
// "Price not right?" (4 Dec): the tester saw another price on the shop's own website. We check the shop's page
// straight away; a changed price is fixed for everyone, anything else goes to Admin → Price reports.
const PR_REASONS = [['price', 'Different price on the website'], ['special_ended', 'The special has ended'], ['special_missing', 'On special on the website, not here'], ['gone', 'Sold out or no longer sold'], ['other', 'Something else']];
function priceReportSheet(p, onFixed) {
  const store = RET[p.retailer] || p.retailer;
  sheet(`<h3>Report a wrong price</h3>
    <div class="pr-prod">${thumb(p)}<div><span class="ret ${p.retailer}">${esc(store)}</span><div class="small"><b>${esc(p.name)}</b>${p.size ? ` · ${esc(p.size)}` : ''}</div>
      <div class="small muted">Fair Whack shows <b class="num">${money(p.effective)}</b>${p.was ? ` <s class="num">${money(p.was)}</s>` : ''}</div></div></div>
    ${p.url && /^https?:/.test(p.url) ? `<a class="btn light block pr-site" href="${esc(p.url)}" target="_blank" rel="noopener">Check on ${esc(store)}'s website ↗</a>` : ''}
    <form id="prf" class="stack">
      <div class="field"><label>What's wrong?</label><div class="chips wrap pr-reasons">${PR_REASONS.map(([k, t]) => `<label class="chip pick"><input type="radio" name="reason" value="${k}">${t}</label>`).join('')}</div></div>
      <div class="field" id="prsite"><label for="prprice">Price on ${esc(store)}'s website <span class="muted">(optional)</span></label><input id="prprice" name="sitePrice" inputmode="decimal" placeholder="e.g. 4.50" autocomplete="off"></div>
      <div class="field"><label for="prnote">Anything else? <span class="muted">(optional)</span></label><textarea id="prnote" name="note" rows="2" maxlength="300" placeholder="e.g. it's a member price, or a different size"></textarea></div>
      <div class="row" style="gap:8px"><button type="button" class="btn light" id="prcancel" style="flex:1">Cancel</button><button class="btn" id="prsend" style="flex:1" disabled>Send report</button></div>
    </form>`, (sh, close) => {
    const f = $('#prf', sh), send = $('#prsend', sh);
    f.addEventListener('change', () => {
      const r = f.reason.value;
      send.disabled = !r;
      $('#prsite', sh).hidden = r === 'gone';
    });
    $('#prcancel', sh).onclick = close;
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (!f.reason.value) return;
      send.disabled = true; send.textContent = `Checking ${store}…`;
      try {
        const r = await api(`/api/product/${encodeURIComponent(p.id)}/price-report`, { method: 'POST', body: { reason: f.reason.value, sitePrice: f.reason.value === 'gone' ? null : f.sitePrice.value, note: f.note.value } });
        const np = r.product || p;
        const msg = r.outcome === 'fixed'
          ? `<b>Thanks — you were right.</b> ${esc(store)}'s website now shows <b class="num">${money(np.effective)}</b>${np.was ? ` (was <span class="num">${money(np.was)}</span>)` : ''}. We've fixed the price for everyone.`
          : r.outcome === 'gone'
            ? `<b>Thanks — you were right.</b> This product is no longer on ${esc(store)}'s website. We've marked it for everyone.`
            : r.outcome === 'confirmed'
              ? `<b>Thanks, we've got it.</b> We just checked ${esc(store)}'s website and it shows <b class="num">${money(np.effective)}</b>. Member, in-store or other-state prices can differ, so a person will look at your report.`
              : `<b>Thanks, we've got it.</b> We couldn't read ${esc(store)}'s website just now, so a person will check the price.`;
        const fixed = r.outcome === 'fixed' || r.outcome === 'gone';
        sh.querySelector('.panel').innerHTML = `<h3>${fixed ? '✓ Price fixed' : '✓ Report sent'}</h3><p class="pr-done">${msg}</p><button class="btn block" id="prok">Done</button>`;
        sh.querySelector('#prok').onclick = close;
        if (fixed) onFixed?.(); // the page behind the sheet shows the corrected price
      } catch (err) { send.disabled = false; send.textContent = 'Send report'; toast(err.message); }
    };
  });
}

/** Admins only: the product's category (decides its Top 20 group and My List category), with a hand fix that pipeline runs keep. */
async function adminCategory(p, el) {
  let d;
  try { d = await api(`/api/admin/product/${encodeURIComponent(p.id)}/category`); } catch { return; }
  const draw = (cat, fixed) => {
    el.innerHTML = `<h2>Category <span class="small muted">(admin)</span></h2><div class="card admin-cat">
      <select id="acat" aria-label="Product category">${d.categories.map((c) => `<option${c === cat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <span class="small muted">${fixed ? 'Fixed by hand' : 'Automatic'}</span>${fixed ? '<button type="button" class="btn small light" id="aauto">Back to automatic</button>' : ''}</div>`;
    const put = async (category) => {
      try { const r = await api(`/api/admin/product/${encodeURIComponent(p.id)}/category`, { method: 'PUT', body: { category } }); p.category = r.category; draw(r.category, r.fixed); toast('Category saved'); }
      catch (e) { toast(e.message); }
    };
    $('#acat', el).onchange = (e) => put(e.target.value);
    const a = $('#aauto', el); if (a) a.onclick = () => put(null);
  };
  draw(d.fixed || p.category, d.fixed);
}
/** Show "Lowest" on the cheapest price on the product page (our stores and Google Shopping), when there are 2+ to compare. */
function markLowest() {
  // Unconfirmed prices (not read in the last 24 hours) are never called the lowest and don't count against others.
  app.querySelectorAll('[data-unsure] .lp').forEach((x) => { x.hidden = true; });
  const els = [...app.querySelectorAll('[data-cents]')].filter((e) => e.dataset.cents !== '' && !('unsure' in e.dataset));
  // Prices compared: each store row, plus the page's own price when it has no row of its own (only one of our stores).
  const ownRow = !!app.querySelector('.group [data-cents]');
  const n = els.filter((e) => !('self' in e.dataset)).length + (ownRow ? 0 : 1);
  const min = Math.min(...els.map((e) => +e.dataset.cents));
  els.forEach((e) => { const pill = e.querySelector('.lp'); if (pill) pill.hidden = !(n > 1 && +e.dataset.cents === min); });
}
/** The same product at other online shops (Google Shopping), cheapest first, then "Search by product photo". */
async function productWeb(p, el) {
  el.innerHTML = '<h2>Other shops online</h2><div class="skeleton" style="height:70px"></div>';
  let d;
  try { d = await api(`/api/product/${encodeURIComponent(p.id)}/web`); } catch { d = { results: [] }; }
  if (!el.isConnected) return;
  const rows = d.results || [];
  const why = { budget: 'Paused for the rest of the month (beta budget).', month: 'This month’s lookups are used up; they reset on the 1st.', today: 'You’ve used today’s lookups. More tomorrow!' }[d.unavailable];
  const lensBtn = d.canLens ? `<button class="btn light lens-btn" type="button" id="lens-go">${ICON_CAM}<span>Search by product photo</span></button>` : '';
  const lensBox = '<div id="plens"></div>';
  if (!rows.length) {
    el.innerHTML = `<h2>Other shops online</h2><p class="small muted">${why || 'No other online shops found for this product yet.'}</p>${lensBtn}${lensBox}`;
  } else {
    el.innerHTML = `<div class="sec-head"><h2>Other shops online</h2><span class="small muted">Google Shopping</span></div>
    <div class="rail web-rail" tabindex="0" aria-label="Prices at other online shops, cheapest first, swipe for more">${rows.map((r) => webCard(r, true)).join('')}</div>
    <p class="small muted">Cheapest first. Checked ${ago(d.fetchedAt)}${d.stale ? ' (saved results)' : ''}. As listed on Google Shopping, which may not include delivery. Opens the shop’s page. Tap Ignore on a shop you don’t trust or a wrong match: it turns grey and isn’t counted for Lowest. “Size not shown”: the listing doesn’t say the pack size, check it before you buy. “Close match”: added when fewer than 5 shops have the exact product; it may be a different version, so check it, or tap Ignore.</p>${lensBtn}${lensBox}`;
    const wire = () => el.querySelectorAll('.wc-ignore').forEach((b) => b.onclick = async (e) => {
      e.preventDefault(); e.stopPropagation();
      const on = b.getAttribute('aria-pressed') !== 'true';
      try {
        await api(`/api/product/${encodeURIComponent(p.id)}/web/ignore`, { method: 'PUT', body: { store: b.dataset.store, on } });
        const r = rows.find((x) => (x.store || '') === b.dataset.store);
        if (r) r.ignored = on;
        lowestSeen.clear();
        b.closest('.web-card').outerHTML = webCard(r, true);
        wire(); markLowest();
      } catch (err) { toast(err.message); }
    });
    wire();
    markLowest();
  }
  // Someone already searched this product by photo today: show those results straight away (costs nothing).
  if (d.lens) lensShow(d.lens, $('#plens', el));
  const go = $('#lens-go', el);
  if (go) go.onclick = async () => {
    const box = $('#plens', el);
    go.disabled = true;
    box.innerHTML = '<div class="sec-head"><h2>Found by photo</h2></div><div class="skeleton" style="height:90px"></div>';
    try { lensShow(await api(`/api/product/${encodeURIComponent(p.id)}/lens`, { method: 'POST' }), box); } catch (err) { box.innerHTML = ''; toast(err.message); }
    go.disabled = false;
  };
}
/** "Search by product photo" results (Google Lens): every shop found, most similar first, not checked by us. */
function lensShow(d, box) {
  if (!box) return;
  const rows = d.results || [];
  const why = { budget: 'Paused for the rest of the month (beta budget).', month: 'This month’s lookups are used up; they reset on the 1st.', today: 'You’ve used today’s photo searches. More tomorrow!', error: 'The photo search didn’t work this time. Try again later.', 'not set up': 'Photo search isn’t switched on yet.' }[d.unavailable];
  if (!rows.length) {
    box.innerHTML = `<div class="sec-head"><h2>Found by photo</h2></div><p class="small muted">${why || 'No other online shops found for this product yet.'}</p>`;
    return;
  }
  box.innerHTML = `<div class="sec-head"><h2>Found by photo</h2><span class="small muted">${rows.length} result${rows.length === 1 ? '' : 's'} · Google Lens</span></div>
    <div class="rail web-rail" tabindex="0" aria-label="Shops found by photo, most similar first, swipe for more">${rows.map((r) => webCard(r)).join('')}</div>
    <p class="small muted">Shops whose product photo looks like this one, most similar first; used items left out. Checked ${ago(d.fetchedAt)}${d.stale ? ' (saved results)' : ''}. Not checked by us: it may be a different model, size or an accessory, so check before you buy. Not counted for Lowest. Opens the shop’s page.</p>`;
}

// ----- sheets -----
function sheet(html, onMount, onClose) {
  const s = $('#sheet');
  s.innerHTML = `<div class="panel" role="dialog" aria-modal="true">${html}</div>`;
  s.hidden = false;
  const close = () => { s.hidden = true; s.innerHTML = ''; onClose?.(); };
  s.onclick = (e) => { if (e.target === s) close(); };
  onMount?.(s, close);
  return close;
}

function alertOptions(cur = 'any', target = null, price = null) {
  const on = cur !== 'off';
  const sub = [['any', 'Any special'], ['half', 'Half price only'], ['target', 'Below my price']];
  return `<div class="alert-kinds">
    <label class="opt ${on ? 'on' : ''}" data-kind="alert"><input type="radio" name="kind" value="alert" ${on ? 'checked' : ''}><span class="hk alert">${HEART}${BELL}</span>
      <div><b>Alerts</b><span>A notification of its own when it goes on special</span>
      <div class="subopts">${sub.map(([k, t]) => `<label class="sub ${(on ? cur : 'any') === k ? 'on' : ''}"><input type="radio" name="mode" value="${k}" ${(on ? cur : 'any') === k ? 'checked' : ''}>${t}</label>`).join('')}</div>
      <div class="field target-field" ${(on ? cur : '') === 'target' ? '' : 'hidden'}><input name="target" inputmode="decimal" placeholder="${price ? (price / 100 * 0.7).toFixed(2) : '5.00'}" value="${target ? (target / 100).toFixed(2) : ''}" aria-label="Target price in dollars"></div></div></label>
    <label class="opt ${on ? '' : 'on'}" data-kind="off"><input type="radio" name="kind" value="off" ${on ? '' : 'checked'}><span class="hk quiet">${HEART}</span>
      <div><b>No alerts</b><span>Just keep it on my list. It still counts in the Wednesday and Saturday summary.</span></div></label></div>`;
}
function bindOpts(s) {
  s.querySelectorAll('[data-kind]').forEach((o) => o.addEventListener('click', () => {
    s.querySelectorAll('[data-kind]').forEach((x) => x.classList.toggle('on', x === o));
    o.querySelector('input[name=kind]').checked = true;
  }));
  s.querySelectorAll('.subopts label').forEach((l) => l.addEventListener('click', (e) => {
    e.stopPropagation();
    l.querySelector('input').checked = true;
    s.querySelectorAll('.subopts label').forEach((x) => x.classList.toggle('on', x === l));
    const alert = s.querySelector('[data-kind=alert]');
    s.querySelectorAll('[data-kind]').forEach((x) => x.classList.toggle('on', x === alert));
    alert.querySelector('input[name=kind]').checked = true;
    s.querySelector('.target-field').hidden = l.querySelector('input').value !== 'target';
  }));
  s.querySelector('.target-field input')?.addEventListener('click', (e) => e.stopPropagation());
}
function readOpts(s) {
  if (s.querySelector('input[name=kind]:checked')?.value === 'off') return { alert_mode: 'off', target_cents: null };
  const mode = s.querySelector('input[name=mode]:checked')?.value || 'any';
  const t = parseFloat(String(s.querySelector('input[name=target]')?.value || '').replace(/[^0-9.]/g, ''));
  if (mode === 'target' && !(t > 0)) throw new Error('Enter a target price');
  return { alert_mode: mode, target_cents: mode === 'target' ? Math.round(t * 100) : null };
}

// ----- My List categories: fixed (Top 20 groups + Other) and the person's own -----
/** The category a product goes in unless one is picked: its Top 20 group, else Other. */
const autoCat = (p) => (state.catGroups || []).find(([, cats]) => cats.includes(p?.category))?.[0] || 'Other';
/** Category chips for the add / edit sheets, with "+ New category" typed in place. */
function catPicker(cur) {
  return `<div class="cat-pick"><p class="small muted" style="margin:0 0 6px">Category</p>
    <div class="chips wrap" id="cats">${(state.listCats || []).map((c) => `<button type="button" class="chip ${c.name === cur ? 'on' : ''}" data-cat="${esc(c.name)}" aria-pressed="${c.name === cur}">${esc(c.name)}</button>`).join('')}
    <button type="button" class="chip add" id="newcat">+ New category</button></div>
    <div class="newcat-row" id="newrow" hidden><input id="newname" maxlength="30" placeholder="e.g. Weekly shop" aria-label="New category name"><button type="button" class="btn small" id="newok">Add</button></div></div>`;
}
function bindCatPicker(s) {
  const box = $('#cats', s);
  const pick = (name) => box.querySelectorAll('[data-cat]').forEach((x) => { const on = x.dataset.cat === name; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
  box.addEventListener('click', (e) => { const c = e.target.closest('[data-cat]'); if (c) pick(c.dataset.cat); });
  $('#newcat', s).onclick = () => { $('#newrow', s).hidden = false; $('#newname', s).focus(); };
  const make = async () => {
    try {
      const c = await api('/api/list-categories', { method: 'POST', body: { name: $('#newname', s).value } });
      state.listCats = [...(state.listCats || []), { ...c, key: `c:${c.id}` }];
      $('#newcat', s).insertAdjacentHTML('beforebegin', `<button type="button" class="chip" data-cat="${esc(c.name)}">${esc(c.name)}</button>`);
      pick(c.name); $('#newname', s).value = ''; $('#newrow', s).hidden = true;
    } catch (err) { $('#e', s).textContent = err.message; }
  };
  $('#newok', s).onclick = make;
  $('#newname', s).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); make(); } };
  return () => box.querySelector('.chip.on')?.dataset.cat || null;
}

function addToListSheet(p, done) {
  sheet(`<h3>Add “${esc(p.name)}”</h3>
    ${catPicker(autoCat(p))}
    ${alertOptions('any', null, p.price)}
    <div class="err" id="e"></div><button class="btn block" id="ok">Add to My List</button>`, (s, close) => {
    bindOpts(s);
    const cat = bindCatPicker(s);
    $('#ok', s).onclick = async () => {
      try {
        await api('/api/my-list/items', { method: 'POST', body: { product_id: p.id, category: cat(), ...readOpts(s) } });
        close(); toast(`Added to My List · ${cat()} · checking the price with ${RET[p.retailer] || 'the store'}…`); await done?.(); maybeAskPush();
        // Check the price on the store's own website straight away and correct it if it has changed.
        verifyList([p.id]).then((r) => {
          const x = r?.checked?.find((c) => c.id === p.id);
          if (!x) return;
          const store = RET[x.retailer] || 'the store';
          if (x.status === 'changed') toast(`Price updated from ${store}'s website: ${money(x.price)} (was showing ${money(x.before)})`);
          else if (x.status === 'ok') toast(`✓ Price checked with ${store}: ${money(x.price)}`);
          else if (x.status === 'gone') toast(`${store} no longer lists this product on its website`);
        });
      } catch (e) { $('#e', s).textContent = e.message; }
    };
  });
}

/** Alert settings for an item already on a list, with a confirmed "Remove". */
function editItemSheet(item, p, done) {
  const mode = item.alert_mode || item.alertMode;
  const target = item.target_cents ?? item.target;
  sheet(`<h3>${esc(p.name)}</h3><p class="small muted" style="margin-top:-6px">On My List.</p>
    ${catPicker(item.category || autoCat(p))}
    ${alertOptions(mode, target, p.price)}
    <div class="err" id="e"></div>
    <div id="acts" class="row"><button class="btn danger" id="rm">Remove from list</button><button class="btn" id="ok" style="flex:1">Save</button></div>`, (s, close) => {
    bindOpts(s);
    const cat = bindCatPicker(s);
    $('#ok', s).onclick = async () => {
      try { await api(`/api/items/${item.id}`, { method: 'PATCH', body: { ...readOpts(s), category: cat() } }); close(); toast('Saved'); await done?.(); } catch (e) { $('#e', s).textContent = e.message; }
    };
    $('#rm', s).onclick = () => {
      $('#acts', s).innerHTML = `<div class="confirm"><b>Remove this item from My List?</b><span class="small muted">You'll stop getting alerts for it.</span>
        <div class="row"><button class="btn light" id="no" style="flex:1">Keep it</button><button class="btn danger-solid" id="yes" style="flex:1">Remove</button></div></div>`;
      $('#no', s).onclick = () => { close(); editItemSheet(item, p, done); };
      $('#yes', s).onclick = async () => { await api(`/api/items/${item.id}`, { method: 'DELETE' }); close(); toast('Removed from your list'); await done?.(); };
    };
  });
}

// ----- My List -----
const MODE_LABEL = { any: 'Alerts', half: 'Alerts: ½ price', target: 'Alerts: below target', off: 'No alerts' };
const LIST_STORES = 'fw.listStores';
const listStores = () => { try { return JSON.parse(localStorage.getItem(LIST_STORES) || '{}'); } catch { return {}; } };
function setListStores(id, arr) { const m = listStores(); if (arr.length) m[id] = arr; else delete m[id]; try { localStorage.setItem(LIST_STORES, JSON.stringify(m)); } catch {} }

function storeLabel(sel) { return !sel.length ? 'All stores' : sel.length === 1 ? RET[sel[0]] : `${sel.length} stores`; }

function itemRow(i, sel) {
  state.products.set(i.product.id, i.product);
  const offers = sel.length ? i.offers.filter((o) => sel.includes(o.retailer)) : i.offers;
  const best = offers[0];
  if (!best) return '';
  // Swipe the row left to show the remove button (bindSwipeRemove).
  return `<div class="swipe" data-item="${esc(i.id)}" data-name="${esc(i.product.name)}"><button type="button" class="swipe-del" tabindex="-1" aria-label="Remove ${esc(i.product.name)}">${TRASH}</button><div class="r item">
    <a href="#/p/${encodeURIComponent(best.id)}" class="li-thumb" tabindex="-1" aria-hidden="true">${thumb(i.product.image ? i.product : best)}</a>
    <a href="#/p/${encodeURIComponent(best.id)}" class="n" style="text-decoration:none"><div>${esc(i.product.name)}</div>
      <div class="small"><span class="ret ${best.retailer}">${RET[best.retailer]}</span> ${best.special ? (best.promoType === 'half_price' ? '<span class="badge b-half">½ PRICE</span>' : '<span class="badge b-promo">Special</span>') : ''} <span class="muted">· ${MODE_LABEL[i.alertMode]}${i.alertMode === 'target' && i.target ? ` ${money(i.target)}` : ''}</span></div>
      ${checkLine(best)}
      ${new Set(i.offers.map((o) => o.retailer)).size > 1 ? `<span class="same-tag" data-same="${esc(i.id)}">Same product in ${new Set(i.offers.map((o) => o.retailer)).size - 1} other store${new Set(i.offers.map((o) => o.retailer)).size > 2 ? 's' : ''} ›</span>` : ''}</a>
    <div style="text-align:right"><div class="num" style="font-weight:800">${money(best.effective)}</div>${best.was ? `<div class="small muted num" style="text-decoration:line-through">${money(best.was)}</div>` : ''}${SAVE(best, 'div')}</div>
    ${heart(i.product)}
  </div></div>`;
}
/** One line under each My List item: when its price was last confirmed on the store's own website. */
function checkLine(o) {
  const at = o.verifiedAt, st = o.verifyStatus;
  if (o.removed) return '<div class="vline warn">No longer sold · removed from Fair Whack</div>';
  if (st === 'gone') return '<div class="vline warn">Taken off the store\'s website</div>';
  if (st === 'unverifiable') return '<div class="vline">Google Shopping price · unconfirmed</div>';
  if ((st === 'ok' || st === 'changed') && at && Date.now() - Date.parse(at) < 36 * 3600000) {
    const d = new Date(at), today = d.toDateString() === new Date().toDateString();
    return `<div class="vline ok">✓ Checked ${today ? d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }) : ago(at)}</div>`;
  }
  if (live.running) return '<div class="vline">Checking with the store…</div>';
  if (st === 'failed') return '<div class="vline">Not yet confirmed with the store</div>';
  return o.checkedAt ? `<div class="vline">Price from ${ago(o.checkedAt)}</div>` : '';
}

// ----- Live price check (2 Dec) -----
// My List prices are confirmed on each store's own website: right after an item is added, whenever the app is
// opened, and when it comes back after 15 minutes away. The server skips anything checked in the last hour.
const live = { running: null, lastAt: 0 };
let listQuiet = false;
function verifyList(productIds) {
  if (!productIds && live.running) return live.running;
  const job = api('/api/my-list/verify', { method: 'POST', body: productIds ? { productIds } : {} })
    .then((r) => { live.lastAt = Date.now(); return r; })
    .catch(() => null)
    .finally(() => { if (!productIds) live.running = null; });
  if (!productIds) live.running = job;
  if (!productIds && location.hash.startsWith('#/lists')) { listQuiet = true; views.lists(); } // show "Checking…"
  job.then((r) => {
    const touched = (r?.checked || []).some((x) => x.status === 'changed' || x.status === 'gone');
    const onList = location.hash.startsWith('#/lists');
    if (onList && (r?.checked?.length || !productIds)) { listQuiet = true; views.lists(); }
    if (!touched) return;
    pagesChanged();
    const name = (location.hash.slice(1) || '/').split('?')[0].split('/').filter(Boolean)[0] || 'home';
    if (name === 'home' && $('#mine')) api('/api/digest').then((d) => { keptHome.digest = JSON.stringify(d); keepRails(() => renderMine($('#mine'), d)); }).catch(() => {});
    else keptHome.dirty = true;
  });
  return job;
}
const TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>';

/**
 * My List: swipe a product row left to show a red round remove button; tapping it asks first, then removes.
 * Only a clearly sideways swipe counts (scrolling up and down is untouched). One row open at a time: touching
 * anywhere else closes it, and tapping the open row only closes it.
 */
function bindSwipeRemove(root, onRemoved) {
  bindSwipe(root, (w, close) => {
    const name = w.dataset.name;
    let removed = false;
    sheet(`<div class="confirm"><b>Remove this item from My List?</b><span class="small muted">${esc(name)} · You'll stop getting alerts for it.</span>
      <div class="row"><button class="btn light" id="no" style="flex:1">Keep it</button><button class="btn danger-solid" id="yes" style="flex:1">Remove</button></div><div class="err" id="e"></div></div>`, (s, closeSheet) => {
      $('#no', s).onclick = closeSheet;
      $('#yes', s).onclick = async () => {
        try { await api(`/api/items/${encodeURIComponent(w.dataset.item)}`, { method: 'DELETE' }); removed = true; closeSheet(); toast('Removed from your list'); await onRemoved?.(); }
        catch (x) { $('#e', s).textContent = x.message; }
      };
    }, () => { if (!removed) close(w); });
  });
}
/**
 * Swipe a row left to show a red round delete button (My List items, Chats). `.swipe` wraps the button and the row
 * (`.r`); onDelete(wrapper, closeRow) runs when the button is tapped (ask first there).
 */
function bindSwipe(root, onDelete) {
  const W = 58; // button (38px, same as the heart) + margins
  let open = null, g = null, justSwiped = false;
  const rowOf = (w) => w.querySelector(':scope > .r');
  const setX = (w, x, anim) => { const r = rowOf(w); r.style.transition = anim ? 'transform .2s ease-out' : 'none'; r.style.transform = x ? `translateX(${x}px)` : ''; w.classList.toggle('open', x < 0); };
  const close = (w = open) => { if (w) setX(w, 0, true); if (w === open) open = null; };
  root.addEventListener('touchstart', (e) => {
    const w = e.target.closest('.swipe');
    if (open && open !== w) close();
    if (!w || e.target.closest('.swipe-del') || e.touches.length !== 1) { g = null; return; }
    const t = e.touches[0];
    g = { w, x0: t.clientX, y0: t.clientY, base: w === open ? -W : 0, dir: null, x: 0 };
  }, { passive: true });
  root.addEventListener('touchmove', (e) => {
    if (!g) return;
    const t = e.touches[0], dx = t.clientX - g.x0, dy = t.clientY - g.y0;
    if (!g.dir) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.3) g.dir = 'x';
      else if (Math.abs(dy) > 10) { g = null; return; }
      else return;
    }
    e.preventDefault();
    let x = g.base + dx;
    if (x > 0) x = 0;
    if (x < -W) x = -W - (-W - x) * 0.25; // a little give past the button, no further
    g.x = x; setX(g.w, x, false);
  }, { passive: false });
  const end = () => {
    if (!g) return;
    if (g.dir === 'x') {
      justSwiped = true; setTimeout(() => { justSwiped = false; }, 350);
      if (g.x < -W / 2) { setX(g.w, -W, true); open = g.w; } else close(g.w);
    }
    g = null;
  };
  root.addEventListener('touchend', end);
  root.addEventListener('touchcancel', end);
  // A swipe is not a tap; a tap on the open row just closes it.
  root.addEventListener('click', (e) => {
    const w = e.target.closest('.swipe');
    if (e.target.closest('.swipe-del')) {
      e.preventDefault(); e.stopPropagation();
      onDelete(w, close);
      return;
    }
    if (justSwiped || (w && w === open)) { e.preventDefault(); e.stopPropagation(); if (!justSwiped) close(w); }
  }, true);
  // Touching outside the list also closes an open row.
  const outside = (e) => { if (!root.isConnected) { document.removeEventListener('touchstart', outside, true); return; } if (open && !open.contains(e.target)) close(); };
  document.addEventListener('touchstart', outside, { capture: true, passive: true });
}

const listStoresOf = (l) => STORES.filter((r) => l.items.some((i) => i.offers.some((o) => o.retailer === r)));
const CAT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 12.6V4.5a1 1 0 0 1 1-1h8.1l8 8a1.4 1.4 0 0 1 0 2l-7.1 7.1a1.4 1.4 0 0 1-2 0z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="8.2" cy="8.2" r="1.7" fill="currentColor"/></svg>';
/** Store filter, the same everywhere: "All stores" + each store, swipe for more, pick any mix. */
function storeToggles(stores, sel) {
  if (stores.length < 2) return '';
  return `<div class="toggles" role="group" aria-label="Stores">
      <button type="button" class="toggle all" data-store="" aria-pressed="${!sel.length}">All stores</button>
      ${stores.map((r) => `<button type="button" class="toggle ${r}" data-store="${r}" aria-pressed="${sel.includes(r)}"><span class="sdot" aria-hidden="true"></span>${RET[r]}</button>`).join('')}
    </div>`;
}
function bindStoreToggles(el, stores, sel, save) {
  el.querySelectorAll('.toggles [data-store]').forEach((b) => (b.onclick = () => {
    const r = b.dataset.store;
    const x = b.closest('.toggles').scrollLeft;
    let next = r ? (sel.includes(r) ? sel.filter((y) => y !== r) : [...sel, r]) : [];
    if (next.length === stores.length) next = [];
    save(next);
    const t = el.querySelector('.toggles[aria-label=Stores]'); if (t) t.scrollLeft = x;
  }));
}
/** My List sections folded shut (kept on this device). */
const LIST_FOLD = 'fw.listFolded';
const listFolded = () => { try { return new Set(JSON.parse(localStorage.getItem(LIST_FOLD) || '[]')); } catch { return new Set(); } };
function setListFolded(set) { try { localStorage.setItem(LIST_FOLD, JSON.stringify([...set])); } catch {} }

/** Category toggles: "All categories" + each category that has something, with counts; swipe for more, pick any mix. */
function catToggles(cats, counts, sel, total) {
  const shown = cats.filter((c) => counts.get(c));
  if (shown.length < 2) return '';
  return `<div class="toggles cat-toggles" role="group" aria-label="Categories">
    <button type="button" class="toggle all" data-cat="" aria-pressed="${!sel.length}">All categories <span class="n">${total}</span></button>
    ${shown.map((c) => `<button type="button" class="toggle" data-cat="${esc(c)}" aria-pressed="${sel.includes(c)}">${esc(c)} <span class="n">${counts.get(c)}</span></button>`).join('')}</div>`;
}
function bindCatToggles(el, sel, shown, save) {
  el.querySelectorAll('.cat-toggles [data-cat]').forEach((b) => (b.onclick = () => {
    const x = b.closest('.cat-toggles').scrollLeft;
    save(nextCats(sel, b.dataset.cat, shown));
    const t = el.querySelector('.cat-toggles'); if (t) t.scrollLeft = x;
  }));
}
/** Next selection after tapping a category toggle (all of them picked = All). */
function nextCats(sel, c, shownCount) {
  let next = c ? (sel.includes(c) ? sel.filter((x) => x !== c) : [...sel, c]) : [];
  if (next.length >= shownCount) next = [];
  return next;
}

function listBody(l, cats) {
  const stores = listStoresOf(l);
  const sel = (listStores()[l.id] || []).filter((r) => stores.includes(r));
  if (!l.items.length) return '<div class="card"><div class="empty" style="padding:14px">Your list is empty. Tap ♡ on any product to add it here.</div></div>';
  // My List shows every category; each section folds on its own (no category filter here).
  const groups = cats
    .map((c) => [c, l.items.filter((i) => i.category === c).map((i) => itemRow(i, sel)).filter(Boolean)])
    .filter(([, rows]) => rows.length);
  if (!groups.length) return `<div class="card"><div class="empty" style="padding:14px">Nothing here at ${sel.map((r) => RET[r]).join(' or ')}.</div></div>`;
  const folded = listFolded();
  return groups.map(([c, rows]) => { const shut = folded.has(c); const sp = l.items.filter((i) => i.category === c && i.best.special).length;
    // 5 Dec, option B: one white card per category — icon tile, name, then count + lime "on special" pill on the right.
    return `<section class="cat-sec mcat ${shut ? 'shut' : ''}" data-cat="${esc(c)}"><div class="card"><button type="button" class="cat-h" aria-expanded="${!shut}"><span class="cic" aria-hidden="true">${catIcon(c)}</span><span class="cn">${esc(c)}</span><span class="cpc">${sp ? `<span class="csp">${sp} on special</span>` : ''}</span><span class="cc">${rows.length} item${rows.length === 1 ? '' : 's'}</span><svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button><div class="list-rows">${rows.join('')}</div></div></section>`; }).join('');
}
const UPDOWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
/** Icon for a My List category; your own categories get the tag. */
const CI = (d) => `<svg viewBox="0 0 24 24"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const CAT_ICONS = [
  [/fresh|fruit|veg/i, 'M12 7c-3-2-7 0-7 4.5S8 21 12 19c4 2 7-3 7-7.5S15 5 12 7zM12 7c0-2 1-3.5 3-4'],
  [/food|drink|pantry|snack|liquor/i, 'M9 3h6M10 3v3.5L7.5 10v9.5a1.5 1.5 0 0 0 1.5 1.5h6a1.5 1.5 0 0 0 1.5-1.5V10L14 6.5V3M7.5 13h9'],
  [/clean|household/i, 'M9 8h6l1 4v8.5a.5.5 0 0 1-.5.5h-7a.5.5 0 0 1-.5-.5V12zM10 8V5h3l3 1.5M13 5V3.5'],
  [/health|beauty/i, 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z'],
  [/baby|kid/i, 'M4 9h11a5 5 0 0 1-5 5H8a4 4 0 0 1-4-4zM15 9V5.5a2.5 2.5 0 0 1 4 0M7 18a1.5 1.5 0 1 0 0 .1M14 18a1.5 1.5 0 1 0 0 .1'],
  [/pet/i, 'M8 4.5a1.8 2.2 0 1 0 0 .1M16 4.5a1.8 2.2 0 1 0 0 .1M4.5 10a1.7 2 0 1 0 0 .1M19.5 10a1.7 2 0 1 0 0 .1M12 12c-3 0-5.5 4-5 6s3 2 5 1 4 1 5-1-2-6-5-6z'],
  [/electronic/i, 'M5 6h14v9H5zM3 19h18'],
  [/game|toy/i, 'M7 8h10a4 4 0 0 1 4 4.5l-.6 3.2a2.5 2.5 0 0 1-4.3 1.2L14.5 15h-5l-1.6 1.9a2.5 2.5 0 0 1-4.3-1.2L3 12.5A4 4 0 0 1 7 8zM8 10.5v3M6.5 12h3M15.5 11.5h.01M17.5 13h.01'],
  [/home|hardware|tool/i, 'M14.5 6.5a4 4 0 0 0 5 5L20 12l-8 8a2.1 2.1 0 0 1-3-3l8-8zM14.5 6.5L17 4'],
  [/cloth|shoe|fashion/i, 'M8 3l4 2 4-2 5 4-3 3-2-1v12H8V9l-2 1-3-3z'],
  [/sport|outdoor/i, 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3.5 9.5c5 1 12 1 17 0M3.5 14.5c5-1 12-1 17 0'],
  [/office|school/i, 'M5 4h11l3 3v13H5zM8 10h8M8 14h8M8 18h5'],
];
const catIcon = (c) => { const hit = CAT_ICONS.find(([re]) => re.test(c)); return hit ? CI(hit[1]) : CAT_ICON; };

views.lists = async () => {
  const here = stillHere();
  const quiet = listQuiet; listQuiet = false;
  const y = window.scrollY;
  if (!quiet) loading(2);
  if (!quiet && !live.running && Date.now() - live.lastAt > 60000) setTimeout(() => verifyList(), 0);
  try {
    const { lists, categories = [] } = await api('/api/lists');
    if (!here()) return;
    if (quiet) requestAnimationFrame(() => window.scrollTo(0, y));
    const l = lists[0];
    state.listCats = categories;
    const cats = [...categories.map((c) => c.name), ...new Set(l.items.map((i) => i.category).filter((c) => !categories.some((x) => x.name === c)))];
    const counts = new Map();
    for (const i of l.items) counts.set(i.category, (counts.get(i.category) || 0) + 1);
    const stores = listStoresOf(l);
    const onSpecial = l.items.filter((i) => i.best.special).length;
    const draw = () => {
      const ssel = (listStores()[l.id] || []).filter((r) => stores.includes(r));
      app.innerHTML = `<div class="title-row"><h1>My List</h1><span class="spacer"></span>
          <button class="round-btn" id="mancats" aria-label="Categories">${CAT_ICON}</button></div>
        <p class="lead small">${l.items.length} item${l.items.length === 1 ? '' : 's'}${onSpecial ? ` · <span class="hot">${onSpecial} on special</span>` : ''}. Prices are the cheapest matching offer at the stores you pick. ${HEART_KEY}</p>
        ${storeToggles(stores, ssel)}
        <div class="fold-row mfold"><span class="fold-n" id="foldn"></span><button type="button" class="fold-all" id="foldall"></button></div>
        <div id="listbody">${listBody(l, cats)}</div>
        <div id="pushbox" style="margin-top:14px"></div>`;
      bindStoreToggles(app, stores, ssel, (next) => { setListStores(l.id, next); draw(); });
      // Fold a category by tapping its heading; "Collapse all" / "Expand all" for every one shown.
      const fa = $('#foldall');
      const shownCats = [...app.querySelectorAll('.cat-sec')].map((x) => x.dataset.cat);
      const syncAll = () => { const f = listFolded(); const allShut = shownCats.length && shownCats.every((c) => f.has(c)); fa.innerHTML = `${UPDOWN}${allShut ? 'Expand all' : 'Collapse all'}`; fa.hidden = shownCats.length < 2; $('#foldn').textContent = shownCats.length > 1 ? `${shownCats.length} categories` : ''; return allShut; };
      syncAll();
      app.querySelectorAll('.cat-h').forEach((h) => (h.onclick = () => {
        const c = h.closest('.cat-sec').dataset.cat; const f = listFolded();
        if (f.has(c)) f.delete(c); else f.add(c);
        setListFolded(f); draw();
      }));
      fa.onclick = () => { const f = listFolded(); const open = syncAll(); shownCats.forEach((c) => (open ? f.delete(c) : f.add(c))); setListFolded(f); draw(); };
      $('#mancats').onclick = () => categorySheet(() => views.lists());
      renderPushBox($('#pushbox'));
      bindSwipeRemove($('#listbody'), async () => { await loadSaved().catch(() => {}); views.lists(); });
    };
    draw();
  } catch (e) { if (here()) fail(e); }
};
const HEART_KEY = '<span class="hkey"><span class="hk alert sm">' + HEART + BELL + '</span> alerts on · <span class="hk quiet sm">' + HEART + '</span> no alerts</span>';

/** Categories: one list in the order used everywhere. Hold ≡ and drag to move; your own ones can be renamed or removed. */
const PEN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
function categorySheet(onDone) {
  let changed = false;
  sheet(`<h3>Categories</h3><p class="small muted" style="margin-top:-4px">Hold ≡ for a moment, then drag to set the order on My List and Home.</p>
    <div class="card list-rows reorder cat-order" id="catrows"></div>
    <div class="newcat-row"><input id="newname" maxlength="30" placeholder="New category, e.g. Weekly shop" aria-label="New category name"><button type="button" class="btn small" id="newok">Add</button></div>
    <div class="err" id="e"></div><button class="btn block" id="ok">Done</button>`, (s, close) => {
    const box = $('#catrows', s);
    const cats = () => state.listCats || [];
    const err = (x) => { $('#e', s).textContent = x ? x.message : ''; };
    const draw = () => {
      box.innerHTML = cats().map((c, i) => `<div class="r ro-row" data-i="${i}"><span class="grip" aria-hidden="true"><span>≡</span></span><span class="n"><b>${esc(c.name)}</b>${c.fixed ? '' : ' <span class="own-tag">Yours</span>'}</span>
        ${c.fixed ? '' : `<button type="button" class="ic-btn" data-ren="${i}" aria-label="Rename ${esc(c.name)}">${PEN}</button><button type="button" class="ic-btn" data-del="${i}" aria-label="Remove ${esc(c.name)}">✕</button>`}</div>`).join('');
    };
    draw();
    const saveOrder = async () => {
      try { await api('/api/list-categories/order', { method: 'PUT', body: { keys: cats().map((c) => c.key) } }); changed = true; } catch (x) { err(x); }
    };
    // Reorder: hold ≡ (about 0.2 s) and drag. Only ≡ starts a drag, so swiping anywhere else scrolls the sheet,
    // and moving before the hold ends is a scroll too. While dragging: the row lifts, the others slide out of
    // the way, a dashed purple slot shows where it will land, and the sheet scrolls near its top or bottom edge.
    const panel = box.closest('.panel') || box;
    const HOLD_MS = 200, SLOP = 8, EDGE = 70;
    let drag = null, hold = null;
    const rows = () => [...box.querySelectorAll('.ro-row')];
    const slot = document.createElement('div'); slot.className = 'drop-slot';
    const cancelHold = () => { if (hold) { clearTimeout(hold.t); hold = null; } };
    const lift = (row, y) => {
      const all = rows();
      drag = { row, all, from: all.indexOf(row), to: all.indexOf(row), y0: y, y, s0: panel.scrollTop,
        tops: all.map((r) => r.offsetTop), hs: all.map((r) => r.offsetHeight) };
      drag.h = drag.hs[drag.from];
      box.classList.add('sorting');
      row.classList.add('dragging');
      slot.style.height = `${drag.h}px`; slot.style.top = `${drag.tops[drag.from]}px`;
      box.appendChild(slot);
      try { navigator.vibrate?.(12); } catch {}
      tick();
    };
    const place = () => {
      const d = drag; if (!d) return;
      const dy = d.y - d.y0 + (panel.scrollTop - d.s0);
      d.row.style.transform = `translateY(${dy}px) scale(1.03)`;
      // Target: where the lifted row's middle is, against the other rows' resting middles.
      const mid = d.tops[d.from] + dy + d.h / 2;
      let to = d.from;
      d.all.forEach((r, i) => { if (i === d.from) return; const m = d.tops[i] + d.hs[i] / 2; if (i > d.from && mid > m) to = Math.max(to, i); if (i < d.from && mid < m) to = Math.min(to, i); });
      if (to !== d.to || !d.placed) {
        d.to = to; d.placed = true;
        d.all.forEach((r, i) => {
          if (i === d.from) return;
          const shift = d.from < to && i > d.from && i <= to ? -d.h : d.from > to && i >= to && i < d.from ? d.h : 0;
          r.style.transform = shift ? `translateY(${shift}px)` : '';
        });
        const top = to > d.from ? d.tops[to] + d.hs[to] - d.h : d.tops[to];
        slot.style.top = `${top}px`;
        d.slotTop = top;
      }
    };
    // Scroll the sheet while the finger is near its top or bottom edge.
    const tick = () => {
      if (!drag) return;
      const r = panel.getBoundingClientRect();
      const v = drag.y < r.top + EDGE ? -Math.ceil((r.top + EDGE - drag.y) / 6) : drag.y > r.bottom - EDGE ? Math.ceil((drag.y - (r.bottom - EDGE)) / 6) : 0;
      if (v) { const before = panel.scrollTop; panel.scrollTop += v; if (panel.scrollTop !== before) place(); }
      requestAnimationFrame(tick);
    };
    const drop = () => {
      cancelHold();
      const d = drag; if (!d) return;
      drag = null;
      // Settle into the slot, then save the new order.
      d.row.style.transition = 'transform .16s ease-out';
      d.row.style.transform = `translateY(${(d.slotTop ?? d.tops[d.from]) - d.tops[d.from]}px)`;
      setTimeout(() => {
        slot.remove(); box.classList.remove('sorting');
        const { from, to } = d;
        if (from !== to) { const list = [...cats()]; const [x] = list.splice(from, 1); list.splice(to, 0, x); state.listCats = list; saveOrder(); }
        draw();
      }, 170);
    };
    const press = (e, x, y, touch) => {
      const grip = e.target.closest('.grip');
      const row = grip && grip.closest('.ro-row');
      if (!row || drag) return;
      if (!touch) { e.preventDefault(); lift(row, y); return; } // mouse: drag at once
      cancelHold();
      hold = { x, y, t: setTimeout(() => { hold = null; lift(row, y); }, HOLD_MS) };
    };
    const moveTo = (x, y) => {
      if (hold && (Math.abs(x - hold.x) > SLOP || Math.abs(y - hold.y) > SLOP)) cancelHold(); // moved too soon: a scroll
      if (drag) { drag.y = y; place(); }
    };
    box.addEventListener('touchstart', (e) => { if (e.touches.length === 1) press(e, e.touches[0].clientX, e.touches[0].clientY, true); }, { passive: true });
    box.addEventListener('touchmove', (e) => {
      if (drag) e.preventDefault(); // dragging: the sheet must not scroll under the finger
      moveTo(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: false });
    box.addEventListener('touchend', drop);
    box.addEventListener('touchcancel', drop);
    box.addEventListener('contextmenu', (e) => { if (e.target.closest('.grip')) e.preventDefault(); });
    box.addEventListener('mousedown', (e) => { if (e.button === 0) press(e, e.clientX, e.clientY, false); });
    const mm = (e) => { if (!box.isConnected) { document.removeEventListener('mousemove', mm); document.removeEventListener('mouseup', mu); return; } if (drag) moveTo(e.clientX, e.clientY); };
    const mu = () => { if (drag) drop(); };
    document.addEventListener('mousemove', mm);
    document.addEventListener('mouseup', mu);
    box.addEventListener('click', (e) => {
      const ren = e.target.closest('[data-ren]'); const del = e.target.closest('[data-del]');
      if (!ren && !del) return;
      const c = cats()[+(ren || del).dataset[ren ? 'ren' : 'del']];
      const row = (ren || del).closest('.ro-row');
      err();
      if (ren) {
        row.innerHTML = `<input class="ren-in" maxlength="30" value="${esc(c.name)}" aria-label="New name"><button type="button" class="btn small light" data-x>Cancel</button><button type="button" class="btn small" data-save>Save</button>`;
        const inp = row.querySelector('input'); inp.focus(); inp.select();
        const save = async () => {
          try { await api(`/api/list-categories/${c.id}`, { method: 'PATCH', body: { name: inp.value } }); c.name = inp.value.replace(/\s+/g, ' ').trim(); changed = true; draw(); } catch (x) { err(x); }
        };
        row.querySelector('[data-save]').onclick = save;
        inp.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); save(); } };
        row.querySelector('[data-x]').onclick = draw;
      } else {
        row.innerHTML = `<div class="confirm" style="flex:1"><b>Remove “${esc(c.name)}”?</b><span class="small muted">Its items stay on My List and go back to their own category.</span>
          <div class="row"><button class="btn light" data-x style="flex:1">Keep it</button><button class="btn danger-solid" data-yes style="flex:1">Remove</button></div></div>`;
        row.querySelector('[data-x]').onclick = draw;
        row.querySelector('[data-yes]').onclick = async () => {
          try { await api(`/api/list-categories/${c.id}`, { method: 'DELETE' }); state.listCats = cats().filter((x) => x.key !== c.key); state.listCatSel = (state.listCatSel || []).filter((x) => x !== c.name); changed = true; draw(); } catch (x) { err(x); }
        };
      }
    });
    const add = async () => {
      try { const c = await api('/api/list-categories', { method: 'POST', body: { name: $('#newname', s).value } }); state.listCats = [...cats(), { ...c, key: `c:${c.id}` }]; $('#newname', s).value = ''; err(); changed = true; draw(); box.lastElementChild?.scrollIntoView({ block: 'nearest' }); } catch (x) { err(x); }
    };
    $('#newok', s).onclick = add;
    $('#newname', s).onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); add(); } };
    $('#ok', s).onclick = () => close();
  }, () => { if (changed) { loadSaved().catch(() => {}); onDone?.(); } });
}
/** Same product at every store, for one list item: compare, add another store's, or say it isn't the same. */
views.same = async (q, itemId) => {
  const here = stillHere();
  loading(1);
  const d = await api(`/api/items/${encodeURIComponent(itemId)}/same`);
  if (!here()) return;
  const p = d.product;
  state.products.set(p.id, p);
  const cheapest = d.offers[0];
  const others = d.offers.filter((o) => o.id !== p.id);
  const row = (o, hidden) => `<div class="offer same-row ${!hidden && o.id === cheapest.id && d.offers.length > 1 ? 'best' : ''} ${hidden ? 'hidden-row' : ''}">
      <a class="same-main" href="#/p/${encodeURIComponent(o.id)}">${thumb(o)}<span class="l"><span class="ret ${o.retailer}">${RET[o.retailer]}</span>${hidden ? '' : badges(o)}${!hidden && o.id === cheapest.id && d.offers.length > 1 ? '<span class="tag-best">Cheapest</span>' : ''}
        <span class="small">${esc(o.name)}${o.size && !o.name.toLowerCase().includes(String(o.size).toLowerCase()) ? ` · ${esc(o.size)}` : ''}</span>${o.id === p.id ? '<span class="small muted">On your list</span>' : ''}</span></a>
      <span class="p num">${money(o.effective)}${o.was ? `<small class="muted was">${money(o.was)}</small>` : ''}${SAVE(o, 'small')}<small class="muted">${esc(unitText(o))}</small></span>
      <span class="acts">${hidden ? `<button class="btn small light" data-putback="${esc(o.id)}">Put back</button>` : heart(o)}</span>
    </div>`;
  app.innerHTML = `<a class="back" href="#/lists">‹ My List</a>
    <div class="hero">${thumb(p)}<div><h1>${esc(p.name)}</h1><div class="small muted">${esc(p.size || '')}${p.brand ? ` · ${esc(p.brand)}` : ''} · My List · ${esc(d.item.category || '')}</div></div></div>
    <p class="small muted">Same product at ${d.offers.length} store${d.offers.length === 1 ? '' : 's'}, cheapest first. Tap ♡ to add a store's one to My List.</p>
    <div class="group same-list">${d.offers.map((o) => row(o, false)).join('')}</div>
    ${d.offers.length === 1 ? '<div class="empty">No other store has this product right now.</div>' : ''}
    ${others.length ? `<button class="btn light block report-btn" id="report"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4h9l1 2h5v10h-7l-1-2H7v7z"/></svg>Wrong match? Report a product</button>` : ''}
    ${d.hidden.length ? `<h3 class="hidden-h">Hidden from this comparison</h3><p class="small muted" style="margin-top:-6px">You said these aren't the same product. Put one back if that was a mistake.</p>
      <div class="group same-list">${d.hidden.map((o) => row(o, true)).join('')}</div>` : ''}`;
  const putBack = async (id, quiet) => {
    await api(`/api/items/${encodeURIComponent(itemId)}/not-same/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!quiet) toast('Put back in the comparison');
    views.same(q, itemId);
  };
  app.querySelectorAll('[data-putback]').forEach((b) => (b.onclick = () => putBack(b.dataset.putback).catch((e) => toast(e.message))));
  const rep = $('#report');
  if (rep) rep.onclick = () => sheet(`<h3>Which one isn't the same?</h3>
      <p class="small muted" style="margin-top:-4px">It will be hidden from this comparison for you, and we'll check the match. You can put it back any time.</p>
      <div class="card list-rows store-pick" id="rp">${others.map((o) => `<label class="r sp-row"><input type="radio" name="o" value="${esc(o.id)}"><span class="dot ret ${o.retailer}"></span><span class="n"><b>${RET[o.retailer]}</b><span class="small muted" style="display:block">${esc(o.name)}</span></span></label>`).join('')}</div>
      <div class="row" style="gap:8px"><button class="btn light" id="cancel" style="flex:1">Cancel</button><button class="btn danger" id="ok" style="flex:1" disabled>Not the same</button></div>`, (sh, close) => {
    const ok = $('#ok', sh);
    if (others.length === 1) { $('input', sh).checked = true; ok.disabled = false; }
    sh.addEventListener('change', () => { ok.disabled = !$('input:checked', sh); });
    $('#cancel', sh).onclick = close;
    ok.onclick = async () => {
      const id = $('input:checked', sh)?.value;
      if (!id) return;
      ok.disabled = true;
      try {
        await api(`/api/items/${encodeURIComponent(itemId)}/not-same`, { method: 'POST', body: { product_id: id } });
        close();
        await views.same(q, itemId);
        toast('Hidden from this comparison', { label: 'Undo', run: () => putBack(id, true).then(() => toast('Put back')).catch((e) => toast(e.message)) });
      } catch (e) { ok.disabled = false; toast(e.message); }
    };
  });
};

// ---------- push ----------
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
function b64ToU8(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
async function currentSub() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}
async function enablePush() {
  const key = state.vapid;
  if (!key) throw new Error('Alerts are not configured on the server yet');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications were not allowed. You can turn them on in Settings.');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(key) }));
  await api('/api/push/subscribe', { method: 'POST', body: sub.toJSON() });
}
async function disablePush() {
  const sub = await currentSub();
  if (sub) { await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }); await sub.unsubscribe(); }
}
async function renderPushBox(el) {
  if (!el) return;
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (!pushSupported()) {
    el.innerHTML = ios && !standalone
      ? `<div class="notice">To get alerts on iPhone, first <a href="#/install">add Fair Whack to your Home Screen</a>, then open it from there.</div>`
      : `<div class="notice">This browser can't receive alerts. You'll still see specials on the Home screen.</div>`;
    return;
  }
  const sub = await currentSub().catch(() => null);
  el.innerHTML = sub
    ? `<div class="notice info row"><span>🔔 Special alerts are on for this device. Around 8am on Wednesdays and Saturdays: a summary of your list, plus a note for each 💜🔔 item on special (at most 5 a day).</span><span class="spacer"></span><button class="btn small light" id="poff">Turn off</button></div>`
    : `<div class="card row"><span>🔔 Get a heads-up when your items go on special.</span><span class="spacer"></span><button class="btn small ticket" id="pon">Turn on</button></div>`;
  const on = $('#pon', el), off = $('#poff', el);
  if (on) on.onclick = async () => { try { await enablePush(); toast('Alerts on'); renderPushBox(el); } catch (e) { toast(e.message); } };
  if (off) off.onclick = async () => { await disablePush(); toast('Alerts off'); renderPushBox(el); };
}
async function maybeAskPush() {
  if (!pushSupported() || localStorage.getItem('fw_push_asked')) return;
  const sub = await currentSub().catch(() => null);
  if (sub) return;
  try { localStorage.setItem('fw_push_asked', '1'); } catch {}
  sheet(`<h3>Want a heads-up?</h3><p>On Wednesday and Saturday mornings we'll tell you how many items on your list are on special, and send a note of its own for each 💜🔔 item (the ones with a bell) (at most 5 a day).</p>
    <div class="row"><button class="btn light" id="no">Not now</button><button class="btn ticket" id="yes" style="flex:1">Turn on alerts</button></div>`, (s, close) => {
    $('#no', s).onclick = close;
    $('#yes', s).onclick = async () => { close(); try { await enablePush(); toast('Alerts on'); } catch (e) { toast(e.message); } };
  });
}


// ----- More, profile, Save More modules (FW2.0): public/profile.js, loaded on demand -----
const logout = async () => { await api('/api/logout', { method: 'POST' }); state.me = null; state.saved = new Map(); state.savedTwins = new Map(); fwGo('#/login'); };
let profMod;
async function prof() {
  if (!profMod) { profMod = await import('/profile.js?v=20'); profMod.init({ api, esc, toast, app, state, logout, badges: bdg, badgeEvent, sheet, setMyAvatar, initials, setHomeStores: (stores) => saveHomePick({ ...homePick(), stores: stores.filter((r) => STORES.includes(r)) }) }); }
  return profMod;
}
views.more = async () => (await prof()).more();
// Badges, points and check-ins (4 Dec, public/badges.js): Me menu card, My badges page, unlock pop-ups.
let bdgMod;
async function bdg() {
  if (!bdgMod) { bdgMod = await import('/badges.js?v=2'); bdgMod.init({ api, esc, toast, app, state, sheet }); }
  return bdgMod;
}
const badgeEvent = (kind) => { bdg().then((m) => m.event(kind)).catch(() => {}); };
views.badges = async () => (await bdg()).wallPage();
// Friends and sharing (Me button, top right on every page).
let socMod;
async function soc() {
  if (!socMod) { socMod = await import('/social.js?v=27'); socMod.init({ api, esc, toast, app, state, logout, sheet, badges: bdg, RET, money, thumb, heart, ago, tile, markMe, refreshHearts, bindSwipe, TRASH, catIcon, SAVE, UPDOWN }); }
  return socMod;
}
// FW2.2 "Your Brands, Your Deals" (public/brands.js): Home rail, campaign pages, brand alerts, Admin → Brand deals.
let brdMod;
async function brd() {
  if (!brdMod) { brdMod = await import('/brands.js?v=12'); brdMod.init({ api, esc, toast, app, state, sheet, RET, money, heart, thumb, shrink, pickFile }); }
  return brdMod;
}
views.brand = async (q, id) => (await brd()).page(id);
views.brands = async () => (await brd()).allPage();
views.following = async () => (await brd()).followingPage();
views.earn = async () => (await brd()).earnPage();
views.adminbrands = async () => (await brd()).adminPage();
// Admin → Possible matches in batches (public/admin-matches.js).
let amMod;
views.adminmatches = async () => {
  if (!amMod) { amMod = await import('/admin-matches.js?v=5'); amMod.init({ api, esc, toast, app, state, sheet, RET, money }); }
  try { await amMod.page(); } catch (e) { fail(e); }
};
views.admincampaign = async (q, id) => (await brd()).campaignEditor(id);
views.friends = async () => (await soc()).friendsPage();
views.account = async () => (await soc()).accountPage();
views.shared = async () => (await soc()).sharedPage();
// Chats v2: list, chat screens (1:1 and group), chat info, privacy (public/convo.js).
let cvMod;
async function cv() {
  if (!cvMod) {
    const s = await soc();
    cvMod = await import('/convo.js?v=14');
    cvMod.init({ api, esc, toast, app, state, sheet, badges: bdg, RET, money, thumb, ago, tile, heart, refreshHearts, bindSwipe, TRASH, soc: s, cropPhoto: async (f, o) => (await prof()).cropPhoto(f, o), setAvatar });
  }
  return cvMod;
}
views.chats = async () => (await cv()).chatsPage();
views.privacy = async () => (await cv()).privacyPage();
views.adminchat = async () => (await soc()).adminReportsPage();
// Admin → Price reports (4 Dec): what the live check couldn't settle. Set the right price, check the shop again, or dismiss.
const PR_LABEL = Object.fromEntries(PR_REASONS);
const PR_CHECK = { changed: 'fixed by live check', ok: 'shop page shows our price', gone: 'no longer on the website', failed: "couldn't read the shop page", unverifiable: 'no shop page we can read', skipped: 'checked minutes before' };
/** Opening the app (5 Dec): products taken off My List because they're no longer sold. Shown once. */
function listRemovalsNotice(rows) {
  const line = (x) => `<li><b>${esc(x.name || 'A product')}</b> is no longer sold at ${esc(RET[x.retailer] || x.retailer || 'the store')}.</li>`;
  sheet(`<h3>${rows.length === 1 ? 'Removed from your list' : `${rows.length} items removed from your list`}</h3>
    <p class="small muted" style="margin-top:0">${rows.length === 1 ? 'This product has' : 'These products have'} been taken off your list because ${rows.length === 1 ? "it's" : "they're"} no longer sold:</p>
    <ul class="lr-list">${rows.map(line).join('')}</ul>
    <button class="btn block" id="lrok">OK</button>`, (sh, close) => { $('#lrok', sh).onclick = close; });
  api('/api/list-removals/seen', { method: 'POST', body: {} }).catch(() => {});
  loadSaved().catch(() => {});
}
/** Admin: confirm, then remove a product that is no longer sold. */
async function removeProductSheet(p, done) {
  const store = RET[p.retailer] || p.retailer;
  let pv = null;
  try { pv = await api(`/api/admin/product/${encodeURIComponent(p.id)}/remove-preview`); } catch (e) { toast(e.message); return; }
  const people = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
  const others = pv.otherStores.map((r) => RET[r] || r);
  const lists = !pv.leave && !pv.stay ? 'Nobody has it on My List.'
    : [pv.leave ? `<b>Taken off ${people(pv.leave)}'s My List</b> — they'll be told next time they open Fair Whack.` : '',
      pv.stay ? `<b>Stays on ${people(pv.stay)}'s My List</b> — still sold at ${esc(others.join(', '))}, so only ${esc(store)}'s listing goes.` : ''].filter(Boolean).join(' ');
  sheet(`<h3>${others.length ? `Remove ${esc(store)}'s listing?` : 'Remove this product?'}</h3>
    <div class="pr-prod">${thumb(p)}<div><span class="ret ${p.retailer}">${esc(store)}</span><div class="small"><b>${esc(p.name)}</b>${p.size ? ` · ${esc(p.size)}` : ''}</div></div></div>
    ${others.length ? `<div class="notice" style="margin:0 0 10px">Also sold at <b>${esc(others.join(', '))}</b>. Only the ${esc(store)} listing is removed; the product stays in Fair Whack.</div>` : ''}
    <p class="small">The ${esc(store)} listing disappears from search, Browse, Home, deals and price comparisons for everyone, and data runs won't bring it back. ${lists}</p>
    <p class="small muted">You can put it back from Admin → Price reports; it returns to those lists too.</p>
    <div class="row" style="gap:8px"><button class="btn light" id="rmno" style="flex:1">Cancel</button><button class="btn danger-solid" id="rmyes" style="flex:1">Remove</button></div>`, (sh, close) => {
    $('#rmno', sh).onclick = close;
    $('#rmyes', sh).onclick = async (e) => {
      e.target.disabled = true;
      try {
        const r = await api(`/api/admin/product/${encodeURIComponent(p.id)}/remove`, { method: 'POST', body: {} });
        close(); pagesChanged(); lowestSeen.clear();
        toast(r.lists?.removed ? `Removed — taken off ${people(r.lists.removed)}'s list` : 'Removed'); done?.();
      }
      catch (err) { e.target.disabled = false; toast(err.message); }
    };
  });
}
views.adminprices = async () => {
  if (!state.me?.isAdmin) { app.innerHTML = '<div class="empty">Admins only.</div>'; return; }
  const here = stillHere();
  loading(2);
  let d;
  try { d = await api('/api/admin/price-reports'); } catch (e) { if (here()) fail(e); return; }
  if (!here()) return;
  const gone = (r) => r.reason === 'gone' || r.check === 'gone' || r.product?.verifyStatus === 'gone';
  const card = (r) => {
    const p = r.product;
    const store = p ? RET[p.retailer] || p.retailer : '';
    return `<div class="card admin-pr" data-r="${r.id}">
      <div class="pr-head">${p ? thumb(p) : ''}<div style="flex:1;min-width:0">${p ? `<span class="ret ${p.retailer}">${esc(store)}</span> <a class="small" href="#/p/${encodeURIComponent(p.id)}"><b>${esc(p.name)}</b></a>${p.size ? `<span class="small muted"> · ${esc(p.size)}</span>` : ''}` : `<span class="small muted">${esc(r.productId)} (removed)</span>`}
        <div class="small muted">${esc(r.reporter)} · ${ago(r.createdAt)} · <b>${esc(PR_LABEL[r.reason] || r.reason)}</b></div></div></div>
      <div class="pr-nums"><span>App showed <b class="num">${money(r.app)}</b>${r.appWas ? ` <s class="num muted">${money(r.appWas)}</s>` : ''}</span>${r.site ? `<span>Tester saw <b class="num">${money(r.site)}</b></span>` : ''}<span>Live check: <b>${esc(PR_CHECK[r.check] || r.check || '—')}</b>${r.checkPrice && ['ok', 'changed'].includes(r.check) ? ` <span class="num">${money(r.checkPrice)}</span>` : ''}</span>${p ? `<span>Now <b class="num">${money(p.effective)}</b>${p.was ? ` <s class="num muted">${money(p.was)}</s>` : ''}</span>` : ''}</div>
      ${r.note ? `<p class="small" style="margin:0 0 8px">“${esc(r.note)}”</p>` : ''}
      ${r.status === 'open' && gone(r) ? `<div class="notice warn" style="margin:0 0 8px"><b>${r.check === 'gone' || p?.verifyStatus === 'gone' ? `Confirmed: no longer on ${esc(store)}'s website.` : `Reported as no longer sold.`}</b> Open the shop page to check, then remove it from Fair Whack.</div>
        <div class="pr-fix">${p?.url ? `<a class="btn small light" href="${esc(p.url)}" target="_blank" rel="noopener">Shop page ↗</a>` : ''}${p && !p.removed ? '<button class="btn small danger-solid" data-remove>Remove product</button>' : ''}<button class="btn small light" data-act="recheck">Check again</button><button class="btn small ghost" data-act="dismiss">Still sold</button></div>`
      : r.status === 'open' ? `<div class="pr-fix">${p?.url ? `<a class="btn small light" href="${esc(p.url)}" target="_blank" rel="noopener">Shop page ↗</a>` : ''}
        <input data-price inputmode="decimal" placeholder="Price" aria-label="Right price" value="${r.site ? (r.site / 100).toFixed(2) : ''}"><input data-was inputmode="decimal" placeholder="Was price" aria-label="Was price">
        <button class="btn small" data-act="fix">Set price</button><button class="btn small light" data-act="recheck">Check again</button><button class="btn small ghost" data-act="dismiss">Price was right</button>${p && !p.removed ? '<button class="btn small danger" data-remove>Remove product</button>' : ''}</div>`
        : `<div class="row small muted" style="gap:8px"><span style="flex:1">${r.resolution === 'removed' ? '🗑 Product removed' : r.status === 'fixed' ? `✓ Fixed ${r.resolution === 'manual' ? 'by hand' : 'by live check'}${r.check === 'gone' ? ' — no longer on the website' : ''}` : 'Dismissed — price was right'} ${ago(r.resolvedAt)}</span>${p && !p.removed ? '<button class="btn small danger" data-remove>Remove product</button>' : ''}</div>`}
    </div>`;
  };
  app.innerHTML = `<a class="back" href="#/admin">‹ Admin</a><h1>Price reports</h1>
    <p class="small muted">Prices testers said don't match the shop's website, and products Fair Whack's own checks found no longer sold. Each was live-checked; these are the ones waiting for you. A price you set stays until the next data run or live check reads the shop again.</p>
    <h2>To check <span class="small muted">${d.open.length}</span></h2>
    <div class="stack">${d.open.map(card).join('') || '<div class="empty">Nothing to check. 🎉</div>'}</div>
    ${d.recent.length ? `<h2>Done (last 14 days)</h2><div class="stack">${d.recent.map(card).join('')}</div>` : ''}
    ${d.removed?.length ? `<h2>Removed products <span class="small muted">${d.removed.length}</span></h2><p class="small muted" style="margin-top:-6px">Hidden everywhere in the app; data runs don't bring them back.</p>
      <div class="card list-rows">${d.removed.map((p) => `<div class="row" style="gap:10px;padding:8px 0"><span style="flex:1;min-width:0"><span class="ret ${p.retailer}">${esc(RET[p.retailer] || p.retailer)}</span> <span class="small"><b>${esc(p.name)}</b></span><span class="small muted"> · removed ${ago(p.removedAt)}</span></span><button class="btn small light" data-putback="${esc(p.id)}">Put back</button></div>`).join('')}</div>` : ''}`;
  app.querySelectorAll('[data-remove]').forEach((b) => (b.onclick = () => {
    const r = [...d.open, ...d.recent].find((x) => String(x.id) === b.closest('[data-r]').dataset.r);
    removeProductSheet(r.product, () => views.adminprices());
  }));
  app.querySelectorAll('[data-putback]').forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try { const r = await api(`/api/admin/product/${encodeURIComponent(b.dataset.putback)}/remove`, { method: 'POST', body: { undo: true } }); pagesChanged(); toast(r.lists?.restored ? `Put back — returned to ${r.lists.restored} list${r.lists.restored === 1 ? '' : 's'}` : 'Put back in the app'); views.adminprices(); }
    catch (e) { b.disabled = false; toast(e.message); }
  }));
  app.querySelectorAll('[data-act]').forEach((b) => (b.onclick = async () => {
    const box = b.closest('[data-r]');
    const body = { action: b.dataset.act };
    if (body.action === 'fix') { body.price = $('[data-price]', box).value; body.was = $('[data-was]', box).value; }
    b.disabled = true;
    try {
      const r = await api(`/api/admin/price-reports/${box.dataset.r}`, { method: 'POST', body });
      if (body.action === 'recheck') toast(r.check === 'changed' ? `Fixed: shop now shows ${money(r.price)}` : r.check === 'gone' ? 'No longer on the website — marked' : r.check === 'ok' ? `Shop page still shows ${money(r.price)}` : "Couldn't read the shop page");
      else toast(body.action === 'fix' ? 'Price set' : 'Dismissed');
      pagesChanged(); lowestSeen.clear();
      views.adminprices();
    } catch (e) { b.disabled = false; toast(e.message); }
  }));
};
views.settings = () => {
  app.innerHTML = `<h1>Settings</h1><div class="card menu">
    <a href="#/alerts"><span class="ic">🔔</span><span>Alerts<span class="sub">Turn special alerts on or off for this device</span></span></a>
    <a href="#/privacy"><span class="ic">🔒</span><span>Privacy<span class="sub">Who can add you to groups</span></span></a>
    <a href="#/install"><span class="ic">📲</span><span>Add to Home Screen<span class="sub">Install on iPhone or Android</span></span></a>
    <a href="#/about"><span class="ic">ℹ️</span><span>About the prices<span class="sub">Where they come from and how often</span></span></a>
    <a href="#/earn"><span class="ic">🤝</span><span>How Fair Whack makes money<span class="sub">Partner brands, and what they can't change</span></span></a></div>`;
};
views.profile = async (q, section) => (section ? (await prof()).editor(section) : (await prof()).hub());
views.bills = async (q) => (await prof()).modulePage('bills', q);
views.fueltest = async () => (await prof()).modulePage('fueltest');
let fuelMod;
views.fuel = async (q) => {
  if (!fuelMod) { fuelMod = await import('/fuel.js?v=12'); fuelMod.init({ api, esc, toast, app, state, sheet, badgeEvent, profileChanged: () => profMod?.invalidate() }); }
  return fuelMod.page(q);
};

views.alerts = () => { app.innerHTML = '<h1>Alerts</h1><p class="lead">Around 8am on Wednesdays and Saturdays: one summary of how many items on your list are on special, plus a notification of its own for each 💜🔔 item (with a bell) that goes on special (💜 items without a bell only count in the summary). At most 5 a day. Friends\' requests and shared products arrive straight away.</p><div id="pb"></div><div id="bab"></div>'; renderPushBox($('#pb')); brd().then((m) => m.alertsBox($('#bab'))).catch(() => {}); };

views.install = () => {
  app.innerHTML = `<h1>Add to Home Screen</h1>
    <div class="card"><b>iPhone / iPad (Safari)</b><ol class="steps">
      <li>Open this site in <b>Safari</b> (not Chrome or the Gmail browser).</li>
      <li>Tap the <b>Share</b> button (square with an arrow).</li>
      <li>Scroll and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
      <li>Open <b>Fair Whack</b> from your Home Screen, go to <b>My List</b> and tap <b>Turn on</b> alerts.</li>
    </ol><p class="small muted">Alerts need iOS 16.4 or later.</p></div>
    <div class="card" style="margin-top:10px"><b>Android (Chrome)</b><ol class="steps"><li>Tap the <b>⋮</b> menu.</li><li>Tap <b>Install app</b> or <b>Add to Home screen</b>.</li></ol></div>`;
};

views.about = () => {
  app.innerHTML = `<h1>About the prices</h1><div class="card stack small">
    <p><b>Stores:</b> during the beta Fair Whack covers ${STORES.map((r) => `<b>${RET[r]}</b>`).join(', ')} (Victorian prices where a store prices by state). A store appears once its first prices are in.</p>
    <p><b>How often:</b> specials are collected early on Wednesday (every store) and Saturday (stores other than the supermarkets, whose specials change on Wednesdays). Each store's full range is refreshed every four weeks, and anything on someone's list is refreshed every Wednesday.</p>
    <p><b>Browse</b> uses each store's own aisles, so it looks like their website. <b>“All stores”</b> uses a combined set of categories.</p>
    <p><b>“New”</b> means we saw the product for the first time this week (this month once the beta has run for a month).</p>
    <p><b>Unit prices</b> are worked out by us (per 100g, per litre or per item) so different sizes compare fairly. <b>Per use</b> uses the count printed on the pack, e.g. “40 washes”.</p>
    <p><b>Photo and barcode search:</b> a photo is read by an AI model to work out the product name, then searched like typed words; it isn't kept. Barcodes are matched to the stores' own barcode data, then to Open Food Facts by name. Not every product has a barcode in our data yet.</p>
    <p><b>“12-wk low”</b> means the lowest price we've seen in 12 weeks. <b>“Was price inflated”</b> means the “was” price is more than 10% above what it usually sold for.</p>
    <p>Prices can change or differ in store. Always check before you buy. This beta is for internal testing only and is not connected to or endorsed by any supermarket.</p></div>`;
};

views.admin = async () => {
  if (!state.me?.isAdmin) { app.innerHTML = '<div class="empty">Admins only.</div>'; return; }
  loading(2);
  try {
    const o = await api('/api/admin/overview');
    const pct = Math.min(100, (o.spendUsd / o.budgetUsd) * 100);
    const counts = o.counts.filter((c) => STORES.includes(c.retailer));
    const tally = (key, labels) => { const m = {}; for (const u of o.users) { const k = u[key] || '—'; m[k] = (m[k] || 0) + 1; } return Object.entries(m).map(([k, n]) => `${labels[k] || k}: ${n}`).join(' · '); };
    const warn = (o.storeWarnings || []).filter((w) => STORES.includes(w.retailer));
    app.innerHTML = `<h1>Admin</h1>
      ${warn.length ? `<div class="notice warn admin-warn"><b>⚠️ Specials not updated at ${warn.length} store${warn.length === 1 ? '' : 's'}</b>
        <ul>${warn.map((w) => `<li><b>${RET[w.retailer] || w.retailer}</b>: ${w.failedAt ? `last run failed ${ago(w.failedAt)}` : 'no failed run, but no update'}${w.lastOk ? ` · last good update ${ago(w.lastOk)}` : ' · never updated'}${w.why ? `<div class="small muted">${esc(w.why)}</div>` : ''}</li>`).join('')}</ul>
        <p class="small">A failed Wednesday or Saturday run is retried at 5pm the same day. To run one now: GitHub → Actions → Pipeline → Run workflow (weekly, or saturday), with the store in “Only this retailer”.</p></div>` : ''}
      <a class="card row" href="#/adminchat" style="text-decoration:none;margin-bottom:10px"><span>💬 <b>Chat reports</b> <span class="small muted">Messages and people testers reported</span></span><span class="spacer"></span>›</a>
      <a class="card row" href="#/adminbrands" style="text-decoration:none;margin-bottom:10px"><span>🏷️ <b>Brand deals</b> <span class="small muted">Your Brands, Your Deals: brands, campaigns, results</span></span><span class="spacer"></span>›</a>
      <div class="card"><div class="row"><b>Data spend · ${esc(monthName(o.month))}</b><span class="spacer"></span><b class="num">$${o.spendUsd.toFixed(2)} / $${o.budgetUsd}</b></div>
        <div class="meter ${o.level !== 'ok' ? 'hot' : ''}" style="margin-top:8px"><i style="width:${pct}%"></i></div>
        <p class="small muted">Apify $${o.spendBy.apify.toFixed(2)} · Zyte $${o.spendBy.zyte.toFixed(2)} (estimate) · SerpApi $${o.spendBy.serpapi.toFixed(2)} (plan fee) · Google Shopping lookups ${o.serpUsed}/${o.serpCap}</p>
        <p class="small muted">${o.level === 'hard' ? '<b>Hard stop reached:</b> nothing runs until the 1st.' : o.level === 'soft' ? '<b>Soft limit reached:</b> only specials and list refreshes run.' : 'All jobs running.'} At $${o.softUsd} a month, catalogue crawls stop. At $${o.hardUsd}, everything stops. Resets on the 1st (Melbourne time). The services' own figures are the final word.</p></div>
      <h2>Products</h2><div class="card" style="overflow-x:auto"><table class="t"><tr><th>Store</th><th>Products</th><th>Last 28d</th><th>Specials</th><th>Matched</th><th>Updated</th></tr>
        ${counts.map((c) => `<tr><td>${RET[c.retailer] || c.retailer}</td><td class="num">${c.products}</td><td class="num">${c.fresh28}</td><td class="num">${c.specials}</td><td class="num">${c.matched}</td><td>${ago(c.updated)}</td></tr>`).join('')}</table></div>
      <div class="row"><h2 style="flex:1;justify-content:flex-start;gap:8px">Testers <span class="small muted">${o.users.length}</span></h2><button class="btn small ghost" id="csv">Download list (CSV)</button></div>
      <div class="card small stack"><div><b>Age</b> ${tally('age_range', AGE_LABEL)}</div><div><b>Gender</b> ${tally('gender', GENDER_LABEL)}</div><div><b>Household</b> ${tally('household_size', HOUSE_LABEL)}</div></div>
      <div class="card" style="overflow-x:auto;margin-top:10px"><table class="t"><tr><th>Name</th><th>Last active</th><th>Age</th><th>Gender</th><th>Home</th><th>Watching</th><th>Searches</th><th>Alerts</th><th></th></tr>
        ${o.users.map((u) => `<tr><td>${esc(u.name)}${u.is_admin ? ' <span class="small muted">admin</span>' : ''}${u.is_design ? ' <span class="small muted">design review</span>' : ''}</td><td>${ago(u.last_active_at) || '—'}</td><td>${AGE_LABEL[u.age_range] || '—'}</td><td>${GENDER_LABEL[u.gender] || '—'}</td><td>${HOUSE_LABEL[u.household_size] || '—'}</td><td class="num">${u.items}</td><td class="num">${u.searches ?? 0}</td><td>${u.devices ? '🔔' : '—'}</td><td>${u.id === o.me ? '<span class="small muted">you</span>' : `<button class="btn small ghost" data-u="${esc(u.id)}">Manage</button>`}</td></tr>`).join('')}</table></div>
      ${o.removed.length ? `<div class="card small stack" style="margin-top:10px"><div><b>Removed</b> <span class="muted">These names cannot sign in.</span></div>
        ${o.removed.map((r) => `<div class="row"><span style="flex:1">${esc(r.name)} <span class="muted">removed ${ago(r.removed_at)}</span></span><button class="btn small ghost" data-back="${esc(r.id)}">Allow back</button></div>`).join('')}</div>` : ''}
      <a class="card row" href="#/adminprices" style="text-decoration:none;margin-top:10px"><span>🏷️ <b>Price reports${o.pending.prices ? ` · ${o.pending.prices} to check` : ''}</b> <span class="small muted">Prices testers said don't match the shop's website</span></span><span class="spacer"></span>›</a>
      <h2>Possible matches</h2>
      <a class="card row" href="#/adminmatches" style="text-decoration:none"><span>🔗 <b>${o.pending.matches} pairs to decide</b> <span class="small muted">${o.pending.reported ? `${o.pending.reported} reported by testers · ` : ''}decide many at once, with photos and suggestions</span></span><span class="spacer"></span>›</a>
      <h2>Data runs</h2><div class="card" style="overflow-x:auto"><table class="t"><tr><th>When</th><th>Job</th><th>Status</th><th>Items</th><th>$</th><th>Note</th></tr>
        ${o.runs.map((r) => `<tr><td>${ago(r.started_at)}</td><td>${r.mode} ${RET[r.retailer] || r.retailer || ''}${r.provider && r.provider !== 'apify' ? ` <span class="muted">${esc(r.provider)}</span>` : ''}</td><td>${r.status}</td><td class="num">${r.items ?? ''}</td><td class="num">${(r.cost_usd || 0).toFixed(2)}</td><td class="small">${esc((r.message || '').slice(0, 140))}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No runs yet</td></tr>'}</table></div>`;
    app.querySelectorAll('[data-u]').forEach((b) => (b.onclick = () => testerSheet(o.users.find((u) => u.id === b.dataset.u), o.users.filter((u) => u.id !== b.dataset.u))));
    app.querySelectorAll('[data-back]').forEach((b) => (b.onclick = async () => { await api('/api/admin/users', { method: 'POST', body: { action: 'restore', id: b.dataset.back } }); toast('They can sign in again'); views.admin(); }));
    $('#csv').onclick = () => downloadTesters(o.users);
  } catch (e) { fail(e); }
};

/** Admin: remove a tester, or merge two names used by the same person. Both ask for confirmation. */
function testerSheet(u, others) {
  const main = () => sheet(`<h3>${esc(u.name)}</h3>
    <p class="small muted" style="margin-top:-6px">Joined ${ago(u.created_at) || '—'} · last active ${ago(u.last_active_at) || '—'} · watching ${u.items} item${u.items === 1 ? '' : 's'}</p>
    ${others.length ? `<div class="field"><label for="into">Same person as another tester? Move this tester's lists and alerts to</label>
      <select id="into"><option value="">Choose a tester…</option>${others.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></div>
      <button class="btn ghost" id="merge" style="width:100%;margin-top:8px">Merge into the chosen tester</button>` : ''}
    <div class="err" id="e"></div>
    <button class="btn danger" id="rm" style="width:100%;margin-top:14px">Remove from the beta</button>`, (s, close) => {
    const run = async (body, done) => { try { await api('/api/admin/users', { method: 'POST', body }); close(); toast(done); views.admin(); } catch (e) { close(); toast(e.message); } };
    const ask = (title, note, yes, body, done) => sheet(`<h3>${esc(u.name)}</h3><div class="confirm"><b>${title}</b><span class="small muted">${note}</span>
      <div class="row"><button class="btn light" id="no" style="flex:1">Cancel</button><button class="btn danger-solid" id="yes" style="flex:1">${yes}</button></div></div>`, (c) => {
      $('#no', c).onclick = main;
      $('#yes', c).onclick = () => run(body, done);
    });
    if ($('#merge', s)) $('#merge', s).onclick = () => {
      const into = others.find((x) => x.id === $('#into', s).value);
      if (!into) { $('#e', s).textContent = 'Choose the tester to merge into'; return; }
      ask(`Merge ${esc(u.name)} into ${esc(into.name)}?`, `${esc(into.name)} keeps everything from both. The name "${esc(u.name)}" is deleted and is signed out. This cannot be undone.`,
        'Merge', { action: 'merge', id: u.id, into: into.id }, `Merged into ${into.name}`);
    };
    $('#rm', s).onclick = () => ask(`Remove ${esc(u.name)} from the beta?`, 'Their lists and alerts are deleted and they are signed out straight away. They cannot sign in again with this name unless you allow it.',
      'Remove', { action: 'remove', id: u.id }, `${u.name} removed`);
  });
  main();
}

/** Admin: the tester table as a CSV file (opens in Excel or Numbers). */
function downloadTesters(users) {
  const day = (iso) => (iso ? iso.slice(0, 10) : '');
  const favs = (u) => { try { return (JSON.parse(u.fav_categories || '[]') || []).join('; '); } catch { return ''; } };
  const rows = [['Name', 'Admin', 'Design review', 'Joined', 'Last active', 'Age', 'Gender', 'Household', 'Favourite categories', 'Items watched', 'Searches', 'Alert devices'],
    ...users.map((u) => [u.name, u.is_admin ? 'yes' : '', u.is_design ? 'yes' : '', day(u.created_at), day(u.last_active_at), AGE_LABEL[u.age_range] || '', GENDER_LABEL[u.gender] || '', HOUSE_LABEL[u.household_size] || '', favs(u), u.items, u.searches ?? 0, u.devices])];
  // Quote every cell; a leading ' stops spreadsheet apps treating a typed name as a formula.
  const cell = (v) => { let t = String(v ?? ''); if (/^[=+\-@]/.test(t)) t = `'${t}`; return `"${t.replace(/"/g, '""')}"`; };
  const csv = '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `fair-whack-testers-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- router ----------
// ----- Pages are kept, not reloaded -----
// Going back to a page you saw in the last 15 minutes shows it as it was (scroll included), with no new
// requests. Home is handled the same way (keptHome). A change (list, alerts, settings…) drops the kept
// pages whose content depends on it; store, specials and search pages only need their hearts updated.
const KEEP_MS = 15 * 60000;
const KEEPABLE = /^#\/(p\/|same\/|deals\/|browse\/[a-z]|search\?|lists$|more$)/;
const LIST_INDEPENDENT = /^#\/(deals\/|browse\/|search\?)/;
const keptPages = new Map(); // hash -> { nodes, y, rails, at }
let leftHash = null, shownHash = null;
function keepPage(hash) {
  if (!hash || !KEEPABLE.test(hash) || hash.split('?')[0] !== shownHash || !app.childNodes.length) return;
  keptPages.delete(hash);
  keptPages.set(hash, { nodes: [...app.childNodes], y: keptHome.lastPageY, rails: [...app.querySelectorAll('.rail, .store-grid, .chips')].map((r) => [r, r.scrollLeft]), at: Date.now() });
  while (keptPages.size > 12) keptPages.delete(keptPages.keys().next().value);
}
function restorePage(hash) {
  const k = keptPages.get(hash);
  if (!k) return false;
  keptPages.delete(hash);
  if (Date.now() - k.at > KEEP_MS) return false;
  app.replaceChildren(...k.nodes);
  refreshHearts();
  for (const [r, x] of k.rails) r.scrollLeft = x;
  requestAnimationFrame(() => { window.scrollTo(0, k.y || 0); for (const [r, x] of k.rails) r.scrollLeft = x; });
  return true;
}
function pagesChanged() { for (const h of [...keptPages.keys()]) if (!LIST_INDEPENDENT.test(h)) keptPages.delete(h); }
// Away from the app for 15 minutes or more: everything is loaded fresh when you come back.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (hiddenAt && Date.now() - hiddenAt >= KEEP_MS) {
    keptPages.clear(); keptHome.nodes = null;
    if (state.me && !state.needsProfile) verifyList();
    const name = (location.hash.slice(1) || '/').split('?')[0].split('/').filter(Boolean)[0] || 'home';
    if (name === 'home' && state.me) route(); // Home on screen: reload it
  }
  hiddenAt = 0;
  // Back in the app: bring the Chats / Me counts and the Home Screen icon number up to date.
  if (state.me && !state.needsProfile) soc().then((m) => m.refreshBadge()).catch(() => {});
});

// Pages that load before they show: if you've moved on while one was loading (tapped Home, Back, another tab),
// it must not draw over the page you're now on. stillHere() at the start of a view, check it after each load.
let routeSeq = 0;
const stillHere = () => { const s = routeSeq; return () => s === routeSeq; };
const keptHome = { nodes: null, y: 0, lastY: 0, at: 0, leaving: false, dirty: false, digest: '' };
/** Re-draw part of Home without losing how far each swipe row was scrolled. */
async function keepRails(draw) {
  const pos = [...app.querySelectorAll('.rail, .store-grid')].map((r) => [r.closest('[id]')?.id, r.scrollLeft]);
  await draw();
  for (const [id, x] of pos) { const r = id && document.getElementById(id)?.querySelector('.rail, .store-grid'); if (r) r.scrollLeft = x; }
}
addEventListener('scroll', () => { if (keptHome.leaving) keptHome.lastY = scrollY; keptHome.lastPageY = scrollY; }, { passive: true });
// The Me menu marks the page it was opened on (…?me=1), so going back from a page opened from the menu
// (Friends, My account, My profile…) shows the menu again instead of leaving it.
const withoutMe = (h) => h.replace(/([?&])me=1(&|$)/, (m, a, b) => (b ? a : '')).replace(/[?&]$/, '') || '#/';
const withMe = (h) => (/[?&]me=1\b/.test(h) ? h : `${h || '#/'}${h.includes('?') ? '&' : '?'}me=1`);
function markMe(on) { history.replaceState(history.state, '', on ? withMe(location.hash) : withoutMe(location.hash)); }
// The 5 tab pages (Home, Browse, Search, My List, More) are the top level: history depth 0. Opening a page inside
// a tab adds one real browser history step (depth 1, 2…), so the back arrow, a swipe from the left edge, the phone's
// own back gesture (iPhone Safari) and Android's back button all go back the same way, to the page it came from.
// Going to a tab page goes back down to depth 0 and replaces that step, so on a tab page there is nothing to go back
// to, and a forward swipe there is undone straight away.
// If the steps are ever lost (e.g. the app was reloaded on a product page), the back arrow goes to the highlighted tab.
const TAB_ROOTS = ['home', 'browse', 'search', 'lists', 'more'];
function isTabRoot(hash = location.hash) {
  const parts = withoutMe(hash || '#/').slice(1).split('?')[0].split('/').filter(Boolean);
  const name = parts[0] || 'home';
  return TAB_ROOTS.includes(name) && parts.length <= 1;
}
const TAB_HOME = { home: '#/', browse: '#/browse', search: '#/search', lists: '#/lists', more: '#/more' };
const isRootHash = (h) => isTabRoot(h) || /^#\/(login|welcome)\b/.test(h || '');
const depth = () => history.state?.fwd || 0;
const curTab = () => document.querySelector('#tabs a.on')?.dataset.tab || 'home';
// iPhone/iPad: the phone's own edge swipe goes to ANY page left in the browser's history, back or forward, and pages
// can't be removed from it. So on iOS the app adds nothing to the history at all (every move replaces the current
// entry): on a tab page there is nothing to swipe to. Pages inside a tab keep their way back in iosStack, used by the
// back arrow and the app's own swipe from the left edge. Android has no forward swipe, so it keeps real history steps.
const NO_HIST = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let iosStack = [];
let shownDepth = depth(), pendingRoot = null, bouncing = false, lastPop = 0, lastRouted = null;
try { sessionStorage.removeItem('fw.back'); } catch {} // the old way back (before real history steps)
function navTo(fromHash) { leftHash = withoutMe(fromHash || '#/'); route(); }
// Chats (3 Dec): going back from any chat or group (back arrow, swipe from the left edge, phone back) always lands on
// Chats. Moving from one chat to another (e.g. starting a group from a 1:1 chat) replaces the step, so chats never
// stack up; a chat opened from Chats goes back by a real step, one opened from anywhere else replaces itself with Chats.
const isChatHash = (h) => /^#\/(chat|group)\//.test(withoutMe(h || ''));
/** Go to a page. replace: true = this move is not a step to come back to (tabs inside a page). */
function fwGo(to, { replace = false } = {}) {
  to = String(to || '#/');
  if (to.startsWith('/#')) to = to.slice(1);
  const cur = location.hash || '#/';
  if (to === cur || (to === '#/' && cur === '')) { route(); return; }
  const chatHop = isChatHash(cur) && isChatHash(to);
  if (chatHop) replace = true;
  if (NO_HIST) {
    if (isRootHash(to)) iosStack = [];
    else if (!replace) iosStack = [...iosStack, cur].slice(-40);
    history.replaceState({ fwd: 0 }, '', to); shownDepth = 0;
    navTo(cur); return;
  }
  const d = depth();
  if (isRootHash(to)) {
    // Back down to the tab level first (popstate below finishes the move), so nothing is left to go back to.
    if (d > 0) { pendingRoot = to; history.go(-d); return; }
    history.replaceState({ fwd: 0 }, '', to);
    trimForward();
  } else if (history.state?.sov) {
    // Leaving from the full-screen search: its step is a copy of the page under it, so use it for the new page.
    history.replaceState({ fwd: d + 1 }, '', to);
  } else if (replace) {
    history.replaceState({ fwd: d, ...(chatHop && history.state?.fromChats ? { fromChats: 1 } : {}) }, '', to);
  } else {
    history.pushState({ fwd: d + 1, ...(isChatHash(to) && /^#\/chats\b/.test(withoutMe(cur)) ? { fromChats: 1 } : {}) }, '', to);
  }
  shownDepth = depth();
  navTo(cur);
}
/** One step back from a page inside a tab: where it came from, or else its tab page. */
function fwBack() {
  if (isChatHash(location.hash)) {
    if (NO_HIST) {
      const cur = location.hash;
      while (iosStack.length && isChatHash(iosStack[iosStack.length - 1])) iosStack.pop();
      if (/^#\/chats\b/.test(withoutMe(iosStack[iosStack.length - 1] || ''))) iosStack.pop();
      history.replaceState({ fwd: 0 }, '', '#/chats');
      navTo(cur); return;
    }
    if (depth() > 0 && history.state?.fromChats) { history.back(); return; }
    fwGo('#/chats', { replace: true }); return;
  }
  if (NO_HIST) {
    const cur = location.hash || '#/', prev = iosStack.pop();
    history.replaceState({ fwd: 0 }, '', prev || TAB_HOME[curTab()] || '#/');
    navTo(cur); return;
  }
  if (depth() > 0) { history.back(); return; }
  fwGo(TAB_HOME[curTab()] || '#/');
}
// Going back to a tab page leaves the page you came from as a "forward" step, and iPhone's swipe from the right edge
// would bring it back. trimForward() replaces it: a new step pushed here drops everything forward, and going back
// off it leaves only a placeholder copy of this same tab page ahead, which is undone at once if it is ever reached.
let trimming = false, trimTimer = 0;
function trimForward() {
  clearTimeout(trimTimer);
  trimTimer = setTimeout(() => {
    if (NO_HIST || sov || trimming || pendingRoot !== null || pendingSearch || depth() !== 0 || !isRootHash(location.hash || '#/')) return;
    trimming = true;
    history.pushState({ fwd: 0, trim: 1 }, '', location.hash || '#/');
    history.back();
  }, 60);
}
addEventListener('popstate', () => {
  if (trimming) { trimming = false; shownDepth = depth(); return; } // our own step off the placeholder
  lastPop = Date.now();
  if (sov) { closeSearchLayer(true); shownDepth = depth(); trimForward(); return; }
  if (pendingSearch) { const to = pendingSearch; pendingSearch = ''; shownDepth = depth(); fwGo(to); return; }
  const d = depth();
  if (bouncing) { bouncing = false; shownDepth = d; trimForward(); return; }
  if (pendingRoot !== null) {
    const to = pendingRoot, from = lastRouted; pendingRoot = null;
    history.replaceState({ fwd: 0 }, '', to); shownDepth = 0;
    navTo(from); trimForward(); return;
  }
  // A forward swipe on a tab page: undo it (tab pages have no forward). The placeholder and an old search-screen
  // step are forward steps too.
  const st = history.state || {};
  if (isRootHash(lastRouted) && (d > shownDepth || st.trim || st.sov)) { bouncing = true; history.go(st.trim || st.sov ? -1 : shownDepth - d); return; }
  shownDepth = d; // a different page: the hashchange that follows shows it
  if (d === 0) trimForward(); // back on a tab page: drop the page you came from
});
window.fwGo = fwGo; window.fwBack = fwBack;
// Every link to an app page goes through fwGo. data-replace links (tabs inside a page) don't add a step back.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#/"], a[href="#"]');
  if (!a || a.getAttribute('href') === '#' || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank') return;
  e.preventDefault();
  fwGo(a.getAttribute('href'), { replace: a.hasAttribute('data-replace') });
});
// Back arrow (top left) and a swipe from the left edge: only on pages inside a tab.
function updateBackBtn() { document.body.classList.toggle('sub-page', !!state.me && !isTabRoot() && !/^#\/(login|welcome)/.test(location.hash)); }
$('#back-btn')?.addEventListener('click', () => fwBack());
let edge = null;
document.addEventListener('touchstart', (e) => {
  const t = e.touches[0];
  edge = (document.body.classList.contains('sub-page') || (onSearchResults() && !sov)) && e.touches.length === 1 && t.clientX < 28 && $('#sheet').hidden ? { x: t.clientX, y: t.clientY, at: Date.now() } : null;
}, { passive: true });
// On iOS the page follows the finger while swiping back from the left edge (the phone's own swipe has nothing to show).
const swipeEl = () => document.querySelector('#app');
document.addEventListener('touchmove', (e) => {
  if (!edge || !NO_HIST) return;
  const t = e.touches[0], dx = t.clientX - edge.x;
  if (!edge.moving && (Math.abs(t.clientY - edge.y) > 30 && Math.abs(t.clientY - edge.y) > dx)) { edge = null; return; }
  if (dx > 8) { edge.moving = true; const el = swipeEl(); if (el) { el.style.transition = 'none'; el.style.transform = `translateX(${dx}px)`; } }
}, { passive: true });
const settleSwipe = (done) => {
  const el = swipeEl(); if (!el || !el.style.transform) return done && done();
  if (done) {
    el.style.transition = 'transform .16s ease-out'; el.style.transform = `translateX(${innerWidth}px)`;
    setTimeout(() => { el.style.transition = 'none'; el.style.transform = ''; done(); }, 160);
  } else {
    el.style.transition = 'transform .18s ease-out'; el.style.transform = '';
    setTimeout(() => { el.style.transition = ''; }, 200);
  }
};
document.addEventListener('touchcancel', () => { if (edge && NO_HIST) settleSwipe(); edge = null; }, { passive: true });
document.addEventListener('touchend', (e) => {
  if (!edge) return;
  const t = e.changedTouches[0];
  if (NO_HIST) {
    const go = t.clientX - edge.x > 70 && Math.abs(t.clientY - edge.y) < 80;
    settleSwipe(go ? () => { if (onSearchResults()) searchBack(); else fwBack(); } : null);
    edge = null; return;
  }
  if (t.clientX - edge.x > 70 && Math.abs(t.clientY - edge.y) < 60) {
    // iPhone Safari / Chrome have their own edge-swipe back: let it go first, and only step in if it didn't.
    const at = edge.at;
    setTimeout(() => { if (lastPop >= at) return; if (onSearchResults()) searchBack(); else fwBack(); }, 350);
  }
  edge = null;
}, { passive: true });
// A notification tapped while the app is open: the service worker asks the page to go there (no new history entry).
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.fwGo) fwGo(e.data.fwGo); });

async function route() {
  if (/[?&]me=1\b/.test(location.hash)) {
    history.replaceState(history.state, '', withoutMe(location.hash));
    if (state.me) setTimeout(() => soc().then((m) => m.meSheet()).catch(() => {}), 0);
  }
  lastRouted = location.hash || '#/';
  const seq = ++routeSeq;
  // Every page change comes through here (links, back, tabs). Pop-ups that close when the page changes listen for
  // this, not for hashchange, which does not fire for moves that add a history step.
  dispatchEvent(new Event('fw:navigate'));
  const [path, query] = (location.hash.slice(1) || '/').split('?');
  const q = new URLSearchParams(query || '');
  const parts = path.split('/').filter(Boolean);
  if (!state.me && parts[0] !== 'login') {
    try {
      const r = await api('/api/me');
      state.me = r.user; state.profile = r.profile; state.needsProfile = r.needsProfile; state.vapid = r.vapidPublicKey; state.stickers = !!r.stickers; avatarV.set(r.user.id, r.user.avatar || '');
      [state.meta] = await Promise.all([api('/api/meta').catch(() => null), loadSaved().catch(() => {})]);
      applyStores(state.meta);
      if (!r.needsProfile) setTimeout(() => verifyList(), 1500); // opening the app: confirm My List prices
      if (!r.needsProfile && r.listRemovals?.length) setTimeout(() => listRemovalsNotice(r.listRemovals), 800);
      if (!r.needsProfile) setTimeout(() => bdg().then((m) => m.start()).catch(() => {}), 2500); // daily check-in, new badges
    } catch { return; } // api() sends to login
  }
  if (state.me) document.body.classList.remove('anon');
  const name = parts[0] || 'home';
  // Profile is required during the beta.
  closeSearchLayer(true);
  if (state.me && state.needsProfile && name !== 'welcome' && name !== 'login') { fwGo('#/welcome'); return; }
  document.body.classList.toggle('onboarding', name === 'welcome' && state.needsProfile);
  document.body.classList.toggle('on-search', name === 'search');
  document.body.classList.toggle('on-store', (name === 'browse' || name === 'deals') && !!parts[1]);
  updateBackBtn();
  const tab = { home: 'home', digest: 'home', deals: 'home', brand: 'home', brands: 'home', browse: 'browse', search: 'search', p: 'search', lists: 'lists', same: 'lists' }[name] || 'more';
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  $('#sheet').hidden = true;
  // Friend requests badge: checked at most once a minute, not on every page.
  if (state.me && !state.needsProfile && Date.now() - (route.badgeAt || 0) > 60000) { route.badgeAt = Date.now(); soc().then((m) => m.refreshBadge()).catch(() => {}); }
  // New badges after something worth one (list, alerts, shares…): looked for at most every 45 seconds.
  if (state.me && !state.needsProfile && bdgMod && Date.now() - (route.bdgAt || 0) > 45000) { route.bdgAt = Date.now(); bdgMod.poke(); }
  const isHome = !parts.length || name === 'home';
  // Only keep it if Home is really what's on screen (a page that finished loading late must never be kept as Home).
  if (keptHome.leaving && !app.querySelector('.home-search')) { keptHome.leaving = false; keptHome.nodes = null; }
  if (keptHome.leaving) {
    keptHome.nodes = [...app.childNodes]; keptHome.y = keptHome.lastY; keptHome.at = Date.now();
    // Swipe rows lose their position when taken off the page: note it now, put it back on return.
    keptHome.rails = [...app.querySelectorAll('.rail, .store-grid')].map((r) => [r, r.scrollLeft]);
  }
  keptHome.leaving = false;
  keepPage(leftHash); leftHash = null;
  // Home stays exactly as you left it (scroll positions included) until you close the app.
  // Only after a change (list, alerts, settings, shares) does it quietly update the parts that changed.
  if (isHome && keptHome.nodes && keptHome.nodes.some((n) => n.querySelector?.('.home-search') || n.classList?.contains('home-search')) && Date.now() - keptHome.at < KEEP_MS && !q.toString()) {
    app.replaceChildren(...keptHome.nodes);
    resetHomeSearch();
    keptHome.nodes = null; keptHome.leaving = true;
    refreshHearts();
    for (const [r, x] of keptHome.rails || []) r.scrollLeft = x;
    requestAnimationFrame(() => { window.scrollTo(0, keptHome.y || 0); for (const [r, x] of keptHome.rails || []) r.scrollLeft = x; });
    if (keptHome.dirty) {
      keptHome.dirty = false;
      api('/api/digest').then((d) => { if ($('#mine') && JSON.stringify(d) !== keptHome.digest) { keptHome.digest = JSON.stringify(d); keepRails(() => renderMine($('#mine'), d)); } }).catch(() => {});
      soc().then((m) => keepRails(() => m.homeRail($('#sharedrail')))).catch(() => {});
      if ($('#brandzone')) brd().then((m) => keepRails(() => m.homeRail($('#brandzone')))).catch(() => {});
    }
    return;
  }
  if (isHome) keptHome.nodes = null;
  if (!isHome && restorePage(location.hash)) { shownHash = location.hash.split('?')[0]; return; }
  shownHash = location.hash.split('?')[0];
  if (!q.get('store') && !q.get('cat') && !q.get('sort')) window.scrollTo(0, 0);
  if (isHome) keptHome.leaving = true;
  try {
    if (name === 'login') return views.login(q);
    if (name === 'p') return await views.product(q, decodeURIComponent(parts.slice(1).join('/')));
    if (name === 'browse') return await views.browse(q, parts[1]);
    if (name === 'digest') return await views.home(q);
    if (name === 'profile') return await views.profile(q, parts[1]);
    if (name === 'deals') return await views.browse(q, parts[1], 'deals');
    if (name === 'same') return await views.same(q, decodeURIComponent(parts[1] || ''));
    if (name === 'brand' || name === 'admincampaign') return await views[name](q, decodeURIComponent(parts[1] || ''));
    if (name === 'add') return await (await soc()).addPage(decodeURIComponent(parts[1] || ''));
    if (name === 'chat') return await (await cv()).convoPage(decodeURIComponent(parts[1] || ''));
    if (name === 'group') return await (await cv()).convoPage(`g:${decodeURIComponent(parts[1] || '')}`);
    if (name === 'chatinfo') return await (await cv()).infoPage(decodeURIComponent(parts[1] || ''));
    return await (views[name] || views.home)(q);
  } catch (e) { if (seq === routeSeq) fail(e); }
}

// Tapping Home while already on Home also clears the search bar (no hashchange fires then).
document.querySelector('#tabs a[data-tab="home"]')?.addEventListener('click', () => resetHomeSearch());
// Tab bar bubble: slides (with a little squish) to the tapped tab, and follows route changes.
(() => {
  const nav = document.getElementById('tabs');
  if (!nav) return;
  const b = Object.assign(document.createElement('span'), { className: 'tab-bubble' });
  b.setAttribute('aria-hidden', 'true');
  nav.prepend(b);
  const place = (a, anim) => {
    if (!a) return;
    const nr = nav.getBoundingClientRect(), ar = a.getBoundingClientRect();
    if (!ar.width) return;
    b.style.width = `${ar.width - 4}px`;
    b.style.transform = `translateX(${ar.left - nr.left + 2 - nav.clientLeft}px)`;
    if (anim) { b.classList.remove('go'); void b.offsetWidth; b.classList.add('go'); }
  };
  const cur = () => nav.querySelector('a.on');
  nav.addEventListener('pointerdown', (e) => { const a = e.target.closest('a'); if (a) place(a, true); });
  new MutationObserver(() => place(cur(), false)).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'] });
  addEventListener('resize', () => place(cur(), false));
  requestAnimationFrame(() => place(cur(), false));
})();
// Remember a product opened from search results (Search & Compare, or a store's own search box).
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#/p/"]');
  if (!a) return;
  const h = location.hash;
  if (h.startsWith('#/search') || (a.closest('#searchres') && (h.startsWith('#/browse/') || h.startsWith('#/deals/')))) {
    try { sessionStorage.setItem('fw.fromSearch', decodeURIComponent(a.getAttribute('href').slice(4).split('?')[0])); } catch { /* private mode */ }
  }
}, true);
$('#me-btn').onclick = async () => { if (state.me) (await soc()).meSheet().catch((e) => toast(e.message)); };
// "Same product in other stores" on My List opens the comparison for that item (one listener for the app).
document.addEventListener('click', (e) => {
  const t = e.target.closest('.listcard [data-same]');
  if (!t) return;
  e.preventDefault(); e.stopPropagation();
  fwGo(`#/same/${encodeURIComponent(t.dataset.same)}`);
}, true);
addEventListener('hashchange', (e) => {
  if (bouncing || (location.hash || '#/') === lastRouted) return; // already shown (or a forward swipe being undone)
  leftHash = withoutMe(new URL(e.oldURL).hash || '#/'); route();
});
// Tabs inside a page (Fuel: Nearby/Route/Saved, Bills: Electricity/Gas) are data-replace links: fwGo with replace.
// Keep the app at its own size: no pinch zoom (iPhone ignores user-scalable=no in Safari).
['gesturestart', 'gesturechange', 'gestureend'].forEach((t) => document.addEventListener(t, (e) => e.preventDefault(), { passive: false }));
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
// If iPhone did zoom in on a field, settle back once the field is left.
document.addEventListener('focusout', () => { if (window.visualViewport && visualViewport.scale > 1) window.scrollTo(window.scrollX, window.scrollY); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
route();
trimForward(); // forward steps left from before a reload
