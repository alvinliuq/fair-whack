// Badges (phase 1, 4 Dec): Me menu card, My badges page, "Badge unlocked" pop-up, More page card, daily check-in.
// Look: Style D "Award Glyphs" — coin = one-off, medal on a ribbon = levels, trophy = limited, money bag = brand
// member, gift box = hidden. Worked out on the server (shared/badges.js); this file only draws them.
let ctx;
export function init(c) { ctx = c; }
const member = (lv) => (lv.index ? `${lv.name} member` : 'Member');

const ICONS = {
  smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 14a4 4 0 0 0 7 0M9 9.5h.01M15 9.5h.01',
  snag: 'M6.5 17.5c-1.6-1.6-1.6-4.1 0-5.7l5.3-5.3c1.6-1.6 4.1-1.6 5.7 0s1.6 4.1 0 5.7l-5.3 5.3c-1.6 1.6-4.1 1.6-5.7 0zM4 20l2.5-2.5M17.5 6.5L20 4',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4',
  phone: 'M7 2h10v20H7zM11 18h2',
  idcard: 'M3 5h18v14H3zM8 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5 16a3 3 0 0 1 6 0M14 9h4M14 13h4',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  fuel: 'M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M14 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V9l-3-3M6 8h6',
  road: 'M5 21L9 3M19 21L15 3M12 6v2M12 11v2M12 16v2',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  share: 'M4 12v8h16v-8M12 3v12M7 8l5-5 5 5',
  users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M22 21a7 7 0 0 0-4-6.3',
  flame: 'M12 22c4 0 7-3 7-7 0-5-5-7-5-12-3 2-4 5-4 7-1-1-2-2-2-4-2 2-3 5-3 8 0 5 3 8 7 8z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  chats: 'M4 5h12v9H8l-4 3zM20 9v9l-3-2h-6',
  house: 'M3 11l9-8 9 8M5 10v10h14V10M12 17s-3-1.8-3-3.6a1.6 1.6 0 0 1 3-.8 1.6 1.6 0 0 1 3 .8c0 1.8-3 3.6-3 3.6z',
  detective: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM21 21l-5.8-5.8M7.8 10.5l2 2 3.5-3.5',
  notsame: 'M3 6h7v7H3zM14 11h7v7h-7zM9 20L15 4',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z',
  tag: 'M3 12V3h9l9 9-9 9zM7.5 7.5h.01',
  repeat: 'M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3',
  sprout: 'M12 21V11M12 11c0-4 3-7 8-7 0 5-3 8-8 7zM12 14c0-3-2.5-5-7-5 0 4 2.5 6 7 5',
  owl: 'M19 14.5A7.5 7.5 0 1 1 9.5 5a6 6 0 0 0 9.5 9.5zM17 3v4M15 5h4',
  grill: 'M4 10h16M6 10a6 6 0 0 0 12 0M8 16l-2 5M16 16l2 5M9 6c0-1 1-1 1-2M13 6c0-1 1-1 1-2',
  paw: 'M12 20c-3 0-6-1.5-6-4s3-5 6-5 6 2.5 6 5-3 4-6 4zM6 9.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM10 6.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM14 6.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM18 9.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z',
  layers: 'M4 7l8-4 8 4-8 4zM4 12l8 4 8-4M4 17l8 4 8-4',
  q: 'M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7v.5M12 17h.01',
};
const TIER_COLOR = ['#5B2BE0', '#C97F3E', '#9AA3B2', '#E1AC14', '#5B2BE0'];
const LOCK = { c1: '#E6E1EF', c2: '#E6E1EF', c3: '#F1EEF6', ring: '#FFFFFF', ink: '#A39CB6' };

/** Colours of a badge's glyph. A medal shows its next level's metal while locked? No: locked is grey. */
function colours(b, tierOverride) {
  const tier = tierOverride ?? b.tier;
  if (!b.lit && tierOverride == null) return LOCK;
  switch (b.shape) {
    case 'medal': return tier >= 4 ? { c1: '#5B2BE0', c2: '#1B1530', c3: '#C8F169', ring: '#C8F169', ink: '#C8F169' }
      : { c1: TIER_COLOR[Math.max(tier, 1)], c2: '#5B2BE0', c3: '#C8F169', ring: '#FFFFFF', ink: '#FFFFFF' };
    case 'trophy': return { c1: '#5B2BE0', c2: '#5B2BE0', c3: '#C8F169', ring: '#FFFFFF', ink: '#C8F169' };
    case 'bag': return { c1: '#C8F169', c2: '#C8F169', c3: '#5B2BE0', ring: '#FFFFFF', ink: '#4A1FC4' };
    case 'gift': return { c1: '#1B1530', c2: '#1B1530', c3: '#C8F169', ring: '#FFFFFF', ink: '#1B1530' };
    default: return { c1: '#5B2BE0', c2: '#5B2BE0', c3: '#C8F169', ring: '#FFFFFF', ink: '#FFFFFF' };
  }
}

/** The badge glyph as SVG (100 x 110 artboard), `w` pixels wide. */
export function glyph(b, w = 56, tierOverride) {
  const c = colours(b, tierOverride);
  const d = ICONS[b.icon] || ICONS.q;
  const ic = (tx, ty, sc, sw) => `<g transform="translate(${tx} ${ty}) scale(${sc})"><path d="${d}" fill="none" stroke="${c.ink}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  const h = Math.round(w * 1.1);
  let body;
  if (b.shape === 'medal') {
    body = `<polygon points="24,4 46,4 58,44 38,44" fill="${c.c2}"/><polygon points="54,4 76,4 62,44 42,44" fill="${c.c2}"/><polygon points="47,4 53,4 50,14" fill="${c.c3}"/>
      <circle cx="50" cy="72" r="34" fill="${c.c1}"/><circle cx="50" cy="72" r="27" fill="${c.ring}"/><circle cx="50" cy="72" r="22" fill="${c.c1}"/>${ic(36, 58, 1.17, 2.4)}`;
  } else if (b.shape === 'trophy') {
    body = `<path d="M28 18h-12c0 16 8 24 16 24M72 18h12c0 16-8 24-16 24" fill="none" stroke="${c.c1}" stroke-width="6" stroke-linecap="round"/>
      <path d="M26 10h48v26c0 17-11 28-24 28S26 53 26 36z" fill="${c.c1}"/><rect x="44" y="62" width="12" height="16" fill="${c.c1}"/><rect x="28" y="78" width="44" height="14" rx="4" fill="${c.c3}"/>${ic(36, 20, 1.17, 2.4)}`;
  } else if (b.shape === 'bag') {
    body = `<path d="M36 8c4 4 10 6 14 6s10-2 14-6l-4 16H40z" fill="${c.c1}"/><path d="M40 26h20c18 8 28 26 28 44 0 20-16 30-38 30S12 90 12 70c0-18 10-36 28-44z" fill="${c.c1}"/>
      <rect x="36" y="22" width="28" height="8" rx="4" fill="${c.c3}"/>${ic(33.2, 50, 1.4, 2.3)}`;
  } else if (b.shape === 'gift') {
    body = `<path d="M50 30c-6-14-26-18-24-6 1 6 12 6 24 6zM50 30c6-14 26-18 24-6-1 6-12 6-24 6z" fill="none" stroke="${c.c1}" stroke-width="6" stroke-linejoin="round"/>
      <rect x="12" y="32" width="76" height="18" rx="3" fill="${c.c1}"/><rect x="18" y="52" width="64" height="48" rx="3" fill="${c.c1}"/><rect x="46" y="32" width="8" height="68" fill="${c.c3}"/>
      <circle cx="50" cy="76" r="16" fill="${c.c3}"/>${ic(37.4, 63.4, 1.05, 2.5)}`;
  } else {
    body = `<circle cx="50" cy="56" r="44" fill="${c.c1}"/><circle cx="50" cy="56" r="35" fill="#FFFFFF"/><circle cx="50" cy="56" r="29" fill="${c.c1}"/>${ic(32, 38, 1.5, 2.3)}`;
  }
  return `<svg class="bd-glyph" viewBox="0 0 100 110" width="${w}" height="${h}" aria-hidden="true">${body}</svg>`;
}

const tierLabel = (b) => (b.soon ? b.soon : b.lit ? (b.tierName || (b.kind === 'limited' ? 'Limited' : b.kind === 'hidden' ? 'Hidden' : 'Unlocked')) : 'Locked');
const progressOf = (b) => (b.next && b.value != null ? Math.min(1, b.value / b.next.at) : b.lit ? 1 : 0);

// ---------- data ----------
// The last badge state is kept on the phone, so badge screens draw at once and refresh behind (4 Dec speed-up).
let cache = null, cacheAt = 0;
const storeKey = () => `fw.badges.${ctx.state.me?.id}`;
export function stored() {
  if (cache) return cache;
  try { const x = JSON.parse(localStorage.getItem(storeKey()) || 'null'); if (x?.badges) return x; } catch {}
  return null;
}
const remember = (d) => {
  cache = d; cacheAt = Date.now();
  try { localStorage.setItem(storeKey(), JSON.stringify({ ...d, fresh: [] })); } catch {}
  return d;
};
export async function data(fresh) {
  if (!fresh && cache && Date.now() - cacheAt < 30000) return cache;
  return remember(await ctx.api('/api/badges'));
}

// ---------- daily check-in, app events, unlock pop-ups ----------
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' });
const once = (key) => { try { if (localStorage.getItem(key) === today()) return false; localStorage.setItem(key, today()); } catch {} return true; };

/** Opening the app: check in once a day, note a Home Screen launch, then show anything just unlocked. */
export async function start() {
  try {
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    if (standalone) event('pwa');
    if (!once(`fw.checkin.${ctx.state.me?.id}`)) { await poke(); return; }
    const r = remember(await ctx.api('/api/badges/checkin', { method: 'POST', body: {} }));
    if (r.checkedIn) ctx.toast(`+2 points · ${r.streak.days} day${r.streak.days === 1 ? '' : 's'} in a row`);
    showFresh(r);
  } catch {}
}
/** Something worth a badge may have happened: look again (at most every 20 seconds) and celebrate. */
let pokedAt = 0;
export async function poke(force) {
  if (!force && Date.now() - pokedAt < 20000) return;
  pokedAt = Date.now();
  try { showFresh(await data(true)); } catch {}
}
export function event(kind) {
  if (!once(`fw.ev.${kind}.${ctx.state.me?.id}`)) return;
  ctx.api('/api/badges/event', { method: 'POST', body: { kind } }).then(() => setTimeout(() => poke(true), 400)).catch(() => {});
}

let showing = false;
function showFresh(d) {
  if (showing || !d?.fresh?.length) return;
  const queue = [...d.fresh].sort((a, b) => (a.tier - b.tier));
  // Several at once (a new tester's history): one pop-up per badge, highest level of each only.
  const top = new Map();
  for (const f of queue) top.set(f.id, f);
  const list = [...top.values()];
  const pts = queue.reduce((s, f) => s + f.points, 0);
  showing = true;
  const next = (i) => {
    if (i >= list.length) { showing = false; ctx.api('/api/badges/seen', { method: 'POST', body: { ids: [...top.keys()] } }).catch(() => {}); cache = null; return; }
    const f = list[i];
    const b = d.badges.find((x) => x.id === f.id);
    if (!b) { next(i + 1); return; }
    popup(b, f, i === 0 && list.length > 1 ? { more: list.length - 1, pts } : null, () => next(i + 1));
  };
  next(0);
}

function confetti() {
  const colors = ['#C8F169', '#B9A6FF', '#FFFFFF', '#E1AC14', '#8F6BFF'];
  return Array.from({ length: 22 }, (_, i) => `<i style="left:${(i * 47) % 100}%;background:${colors[i % colors.length]};animation-delay:${(i % 7) * 0.12}s;transform:rotate(${(i * 37) % 180}deg)"></i>`).join('');
}

function popup(b, f, multi, done) {
  const { esc } = ctx;
  const wrap = document.createElement('div');
  wrap.className = 'bd-pop';
  const nextLine = b.next && b.next.tier > (f.tier || 0) ? `<div class="bd-next"><span>Next: ${esc(b.next.name)}</span><span>${b.value} / ${b.next.at} ${esc(b.unit || '')}</span></div><div class="pbar"><i style="width:${Math.round(progressOf(b) * 100)}%"></i></div>` : '';
  wrap.innerHTML = `<div class="bd-confetti" aria-hidden="true">${confetti()}</div>
    <div class="bd-card" role="dialog" aria-modal="true" aria-label="Badge unlocked">
      <div class="bd-hero">${glyph(b, 132, f.tier || b.tier)}</div>
      <span class="bd-kicker">Badge unlocked</span>
      <b class="bd-title">${esc(b.name)}</b>
      ${f.tierName ? `<span class="bd-tier t${f.tier}">${esc(f.tierName)}${b.maxTier ? ` · level ${f.tier} of ${b.maxTier}` : ''}</span>` : ''}
      <p>${esc(b.line)}</p>
      <span class="bd-pts">+${f.points} points</span>
      ${multi ? `<p class="small muted">And ${multi.more} more badge${multi.more === 1 ? '' : 's'} · ${multi.pts} points in all</p>` : ''}
      ${nextLine}
      <div class="bd-actions"><button class="btn" data-go>See my badges</button><button class="btn light" data-ok>Nice one</button></div>
    </div>`;
  document.body.appendChild(wrap);
  const close = (go) => { wrap.remove(); removeEventListener('fw:navigate', onNav); if (go) { showing = false; ctx.api('/api/badges/seen', { method: 'POST', body: { all: true } }).catch(() => {}); cache = null; location.hash = '#/badges'; } else done(); };
  const onNav = () => { wrap.remove(); removeEventListener('fw:navigate', onNav); done(); };
  addEventListener('fw:navigate', onNav);
  wrap.querySelector('[data-ok]').onclick = () => close(false);
  wrap.querySelector('[data-go]').onclick = () => close(true);
  wrap.onclick = (e) => { if (e.target === wrap) close(false); };
}

// ---------- Me menu card and More page card ----------
export async function meCard(el, d0) {
  if (!el) return;
  const { esc } = ctx;
  if (!d0) { const st = stored(); if (st) meCard(el, st); }
  try {
    const d = d0 || await data();
    const show = d.showcase.map((id) => d.badges.find((b) => b.id === id)).filter(Boolean);
    const lv = d.level;
    const pct = lv.nextAt ? Math.round(((lv.points - lv.from) / (lv.nextAt - lv.from)) * 100) : 100;
    el.innerHTML = `<a class="bd-mecard" href="#/badges">
      <div class="bd-row"><b>My badges</b><span class="small muted">${d.litCount} of ${d.total} unlocked</span><span class="bd-chev" aria-hidden="true">›</span></div>
      <div class="bd-show">${show.map((b) => `<span class="bd-mini">${glyph(b, 50)}<span>${esc(b.name)}</span></span>`).join('')}${d.litCount > show.length ? `<span class="bd-more">+${d.litCount - show.length}</span>` : ''}</div>
      <div class="bd-row small"><b class="bd-lv">${esc(member(lv))} · ${lv.points.toLocaleString('en-AU')} pts</b><span class="muted">${lv.nextAt ? `${(lv.nextAt - lv.points).toLocaleString('en-AU')} pts to ${esc(lv.next)}` : 'Top level'}</span></div>
      <div class="pbar"><i style="width:${pct}%"></i></div></a>`;
  } catch { if (!stored()) el.innerHTML = ''; }
}

export async function moreCard(el, d0) {
  if (!el) return;
  const { esc } = ctx;
  if (!d0) { const st = stored(); if (st) moreCard(el, st); }
  try {
    const d = d0 || await data();
    const n = nearest(d.badges, 1)[0];
    el.innerHTML = `<a class="card bd-morecard" href="#/badges">
      ${n ? `<div class="bd-near">${glyph(n, 52)}<div><span class="bd-kick">Next up</span><b>${esc(n.name)}${n.next ? ` · ${esc(n.next.name)}` : ''}</b>
        <div class="pbar"><i style="width:${Math.round(progressOf(n) * 100)}%"></i></div><span class="small muted">${esc(hint(n))}</span></div></div>` : ''}
      <div class="bd-row small bd-foot"><span><b>${d.litCount}</b> of ${d.total} unlocked · ${esc(member(d.level))}</span><span class="bd-all">All badges ›</span></div></a>`;
  } catch { if (!stored()) el.innerHTML = ''; }
}

/** Closest to unlocking: badges with a next level and some progress, then the rest. */
function nearest(list, n) {
  return list.filter((b) => !b.soon && b.next && b.value != null && b.kind !== 'hidden')
    .map((b) => [b, progressOf(b)]).filter(([, p]) => p < 1).sort((a, b) => b[1] - a[1]).slice(0, n).map(([b]) => b);
}
function hint(b) {
  if (b.next && b.value != null) return `${b.value} / ${b.next.at} ${b.unit || ''}`.trim();
  return b.how || '';
}

// ---------- My badges page ----------
export async function wallPage() {
  const { app, esc } = ctx;
  const page = location.hash;
  const st = stored();
  if (st) drawWall(st); else app.innerHTML = '<h1>My badges</h1><p class="muted">Loading…</p>';
  let d;
  try { d = await data(true); } catch (e) { if (!st) app.innerHTML = `<h1>My badges</h1><p class="muted">${esc(e.message)}</p>`; return; }
  if (location.hash !== page) return; // moved on meanwhile
  const y = scrollY;
  drawWall(d);
  if (st) scrollTo(0, y);
  showFresh(d);
}

function drawWall(d) {
  const { app, esc } = ctx;
  const lv = d.level;
  const pct = lv.nextAt ? Math.round(((lv.points - lv.from) / (lv.nextAt - lv.from)) * 100) : 100;
  const ring = Math.round((d.litCount / d.total) * 100);
  const series = [];
  for (const b of d.badges) { let s = series.find((x) => x.name === b.series); if (!s) series.push(s = { name: b.series, items: [] }); s.items.push(b); }
  const cell = (b) => `<button class="bd-cell ${b.lit ? 'lit' : ''}" data-id="${esc(b.id)}">${glyph(b, 58)}<b>${esc(b.name)}</b><span>${esc(b.lit ? tierLabel(b) : b.soon || (b.next && b.value ? hint(b) : 'Locked'))}</span></button>`;
  app.innerHTML = `<h1>My badges</h1>
    <div class="bd-hero-card">
      <div class="bd-ring" style="background:conic-gradient(#C8F169 0 ${ring}%, rgba(255,255,255,.2) ${ring}% 100%)"><div><b>${d.litCount}</b><span>of ${d.total}</span></div></div>
      <div class="bd-hero-txt"><span class="bd-pill">${esc(member(lv))}</span><b>${lv.points.toLocaleString('en-AU')} pts</b>
        <div class="pbar"><i style="width:${pct}%"></i></div>
        <span>${lv.nextAt ? `${(lv.nextAt - lv.points).toLocaleString('en-AU')} pts to ${esc(lv.next)}` : 'Top level reached'} · 🔥 ${d.streak.days} day${d.streak.days === 1 ? '' : 's'} · ${d.streak.weeks} week${d.streak.weeks === 1 ? '' : 's'} in a row</span></div>
    </div>
    <p class="small muted bd-rules">Open the app every day: 2 pts, +20 for 7 days in a row. Open it Wednesday to Friday each week, after the new specials: +30 / +60 / +100 / +250 at 4 / 8 / 12 / 26 weeks in a row.</p>
    ${nearest(d.badges, 3).length ? `<h2 class="sec-title">Almost there</h2>${nearest(d.badges, 3).map((b) => `<button class="card bd-nearrow" data-id="${esc(b.id)}">${glyph(b, 46)}<div><div class="bd-row"><b>${esc(b.name)}${b.next ? ` · ${esc(b.next.name)}` : ''}</b><span class="bd-count">${b.value} / ${b.next.at}</span></div><div class="pbar"><i style="width:${Math.round(progressOf(b) * 100)}%"></i></div><span class="small muted">${esc(b.unit || '')}</span></div></button>`).join('')}` : ''}
    ${series.map((s) => `<div class="bd-series"><div class="bd-row"><h2 class="sec-title">${esc(s.name)}</h2><span class="small muted">${s.items.filter((b) => b.lit).length} / ${s.items.length}</span></div>
      <div class="bd-grid">${s.items.map(cell).join('')}</div></div>`).join('')}`;
  app.querySelectorAll('[data-id]').forEach((x) => x.addEventListener('click', () => detail(d.badges.find((b) => b.id === x.dataset.id))));
}

function detail(b) {
  const { esc, sheet, api, toast } = ctx;
  if (!b) return;
  const levels = b.kind === 'tier' && b.maxTier ? `<div class="bd-levels">${Array.from({ length: b.maxTier }, (_, i) => `<span class="${b.tier >= i + 1 ? 'on' : ''}">${glyph(b, 40, b.tier >= i + 1 ? i + 1 : undefined)}<small>${['Bronze', 'Silver', 'Gold', 'Legend'][i]}</small></span>`).join('')}</div>` : '';
  const progress = b.next && b.value != null ? `<div class="bd-next"><span>Next: ${esc(b.next.name)}</span><span>${b.value} / ${b.next.at}</span></div><div class="pbar"><i style="width:${Math.round(progressOf(b) * 100)}%"></i></div>` : '';
  const vis = [['everyone', 'Everyone'], ['friends', 'Friends'], ['me', 'Only me']];
  sheet(`<div class="bd-detail">${glyph(b, 120)}<h3>${esc(b.name)}</h3><span class="bd-tier t${b.tier}">${esc(tierLabel(b))}</span><p>${esc(b.line)}</p>
      ${b.how && !b.lit ? `<p class="small muted">How: ${esc(b.how)}</p>` : b.unit && b.kind === 'tier' ? `<p class="small muted">Levels: ${esc(b.how || '')}</p>` : ''}
      ${progress}${levels}
      ${b.lit ? `<p class="small muted">Unlocked ${new Date(b.unlockedAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
      <div class="bd-set"><b>Who can see it</b><div class="seg" role="radiogroup">${vis.map(([k, t]) => `<button role="radio" aria-checked="${b.vis === k}" class="${b.vis === k ? 'on' : ''}" data-vis="${k}">${t}</button>`).join('')}</div></div>
      <label class="bd-set bd-pin"><span><b>Show on my card</b><span class="small muted">Pin up to 3 badges. Friends see them on your card.</span></span><input type="checkbox" ${b.pinned ? 'checked' : ''} data-pin></label>` : ''}
      <button class="btn light block" data-close>Close</button></div>`, (s, close) => {
    s.querySelector('[data-close]').onclick = close;
    s.querySelectorAll('[data-vis]').forEach((x) => x.addEventListener('click', async () => {
      try {
        await api(`/api/badges/${b.id}/prefs`, { method: 'PUT', body: { vis: x.dataset.vis } });
        b.vis = x.dataset.vis; cache = null;
        s.querySelectorAll('[data-vis]').forEach((y) => { y.classList.toggle('on', y === x); y.setAttribute('aria-checked', String(y === x)); });
      } catch (e) { toast(e.message); }
    }));
    const pin = s.querySelector('[data-pin]');
    if (pin) pin.addEventListener('change', async () => {
      try { await api(`/api/badges/${b.id}/prefs`, { method: 'PUT', body: { pinned: pin.checked } }); b.pinned = pin.checked; cache = null; }
      catch (e) { pin.checked = !pin.checked; toast(e.message); }
    });
  });
}

/** A friend's showcase (up to 3 badges they let you see), for their chat info and friend pages. */
export async function friendShowcase(el, userId) {
  if (!el) return;
  const { esc } = ctx;
  try {
    const d = await ctx.api(`/api/badges/user/${encodeURIComponent(userId)}`);
    const show = d.showcase.map((id) => d.badges.find((b) => b.id === id)).filter(Boolean);
    el.innerHTML = show.length ? `<div class="bd-friend"><span class="small muted">Badges</span><div class="bd-show">${show.map((b) => `<span class="bd-mini">${glyph(b, 40)}<span>${esc(b.name)}</span></span>`).join('')}</div>${d.badges.length > show.length ? `<span class="small muted">${d.badges.length} badges in all</span>` : ''}</div>` : '';
  } catch { el.innerHTML = ''; }
}
