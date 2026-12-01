// Admin → Possible matches (#/adminmatches): decide the queue in batches.
// Each pair has a suggestion (shared/match-hint.js): ✅ likely same · ❌ likely different · ❓ unsure.
// Filter, tick, then "Same product" / "Different" for all ticked at once; swipe a card right (same) or left (different).
// Pairs that share a product are shown together: pick the right one, the rest become Different.
// Pairs reported by testers are decided one at a time. "Undo last batch" puts the last decision back.
let ctx;
export function init(c) { ctx = c; }

const $ = (s, el = document) => el.querySelector(s);
const PAGE = 40;
const HINT = { same: '✅ Likely same', different: '❌ Likely different', unsure: '❓ Unsure' };

const CSS = `
.mm-top { display: flex; align-items: center; gap: 8px; }
.mm-filters { display: flex; gap: 8px; flex-wrap: wrap; margin: 6px 0 10px; }
.mm-filters select { font: inherit; font-size: 13.5px; padding: 6px 8px; border-radius: 9px; border: 1px solid var(--line); background: var(--card); color: var(--ink); }
.mcard { position: relative; touch-action: pan-y; transition: transform .18s, opacity .18s; user-select: none; -webkit-user-select: none; }
.mcard.sel { outline: 2px solid var(--pine); outline-offset: -2px; }
.mcard .mhead, .mgroup .mhead { flex-wrap: wrap; display: flex; align-items: center; gap: 8px; font-size: 12.5px; margin-bottom: 8px; }
.mcard .mhead input { width: 20px; height: 20px; accent-color: var(--pine); margin: 0; }
.mhint { font-weight: 700; white-space: nowrap; }
.mcard .pair, .mgroup .pair { grid-template-columns: 1fr 1fr; gap: 10px; }
.mside { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.mside img, .mside .ph { width: 64px; height: 64px; object-fit: contain; background: #fff; border: 1px solid var(--line); border-radius: 10px; display: flex; align-items: center; justify-content: center; font-weight: 700; color: var(--ink-3); }
.mside .nm { font-size: 12.5px; line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.mside .pr { font-size: 12.5px; } .mside .pr b { font-size: 14px; }
.mside.row { flex-direction: row; align-items: center; gap: 10px; }
.mside.row img, .mside.row .ph { width: 52px; height: 52px; flex: none; }
.mcard .acts, .mgroup .acts { flex-wrap: wrap; display: flex; gap: 6px; justify-content: flex-end; margin-top: 6px; }
.mcard { padding: 10px 12px; }
.mcard .swipe-tag { position: absolute; top: 10px; font-weight: 800; font-size: 13px; padding: 4px 8px; border-radius: 8px; opacity: 0; pointer-events: none; }
.mcard .swipe-tag.l { right: 10px; background: #FDECEA; color: var(--warn); } .mcard .swipe-tag.r { left: 10px; background: #E8F5E9; color: #2E7D32; }
.mgroup { border: 1.5px dashed var(--pine); }
.mgroup .gopts { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.mgroup .gopt { position: relative; border: 1px solid var(--line); border-radius: 12px; padding: 8px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.mgroup .gopt:has(input:checked) { border-color: var(--pine); box-shadow: 0 0 0 1px var(--pine); }
.mgroup .gopt input { border-radius: 50%; position: absolute; top: 8px; right: 8px; width: 20px; height: 20px; accent-color: var(--pine); margin: 0; }
.mgroup .gopt .mhead { margin: 0; font-size: 11.5px; gap: 2px; flex-direction: column; align-items: flex-start; }
.mgroup .gopt .pair { grid-template-columns: 1fr; }
.mgroup .hubrow { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; padding-bottom: 8px; border-bottom: 1px solid var(--line); }
.mm-bar { position: sticky; bottom: calc(64px + var(--safe-b, 0px)); z-index: 3; display: flex; gap: 8px; align-items: center; padding: 10px 12px; margin: 12px -4px 0; background: var(--ink); color: #fff; border-radius: 14px; box-shadow: 0 6px 20px rgba(27,21,48,.25); }
.mm-bar .btn { flex: none; }
.mm-bar .n { flex: 1; font-weight: 700; font-size: 14px; }
.mm-big { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.mm-big img { width: 100%; aspect-ratio: 1; object-fit: contain; background: #fff; border: 1px solid var(--line); border-radius: 12px; }
`;

let data = [], lastBatch = null, view = { hint: 'all', stores: 'all', shown: PAGE }, selected = new Set();

const pct = (x) => (x == null ? '–' : `${Math.round(x * 100)}%`);
const storesOf = (m) => [m.a_retailer, m.b_retailer].sort().join('|');

function img(src, label) {
  const { esc } = ctx;
  // Only a letter or digit goes into the fallback, so it can sit safely inside the onerror attribute.
  const ch = ((label || '').match(/[A-Za-z0-9]/) || ['?'])[0];
  const ph = `<span class="ph">${ch}</span>`;
  return src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.outerHTML='<span class=ph>${ch}</span>'">` : ph;
}
function side(m, k, row = false) {
  const { esc, RET, money } = ctx;
  return `<div class="mside ${row ? 'row' : ''}">${img(m[`${k}_image`], m[`${k}_name`])}<div style="min-width:0"><span class="ret ${m[`${k}_retailer`]}">${RET[m[`${k}_retailer`]] || m[`${k}_retailer`]}</span>
    <div class="nm" title="${esc(m[`${k}_name`])}">${esc(m[`${k}_name`])}</div><div class="pr"><b class="num">${money(m[`${k}_price`])}</b> <span class="muted">${esc(m[`${k}_size`] || '')}</span></div></div></div>`;
}
const facts = (m) => `<span class="mhint ${m.hint}">${HINT[m.hint]}</span><span class="muted">${ctx.esc(m.why)}${/^names /.test(m.why) ? '' : ` · names ${pct(m.name_sim)} alike`} · photos ${m.shape_sim == null ? 'not compared yet' : `${pct(m.shape_sim)} / ${pct(m.colour_sim)} alike`}</span>`;

/** Pairs that share a product, joined (a product in two pairs = "which one is it?"). */
function grouped(rows) {
  const parent = new Map();
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  for (const m of rows) for (const p of [m.a_id, m.b_id]) if (!parent.has(p)) parent.set(p, p);
  for (const m of rows) parent.set(find(m.a_id), find(m.b_id));
  const g = new Map();
  for (const m of rows) { const r = find(m.a_id); if (!g.has(r)) g.set(r, []); g.get(r).push(m); }
  // Only "one product, several possible twins" is shown as a group; other chains are shown pair by pair.
  return [...g.values()].flatMap((list) => (list.length > 1 && hubOf(list) ? [list] : list.map((m) => [m])));
}
/** The product every pair in the list shares, if there is one. */
function hubOf(g) {
  const ids = g.flatMap((m) => [m.a_id, m.b_id]);
  return ids.find((id) => ids.filter((x) => x === id).length === g.length) || null;
}

function filtered() {
  return data.filter((m) => m.status === 'pending' && (view.hint === 'all' || m.hint === view.hint) && (view.stores === 'all' || storesOf(m) === view.stores));
}

export async function page() {
  const { app, api, state } = ctx;
  if (!state.me?.isAdmin) { app.innerHTML = '<div class="empty">Admins only.</div>'; return; }
  if (!document.getElementById('mm-css')) document.head.append(Object.assign(document.createElement('style'), { id: 'mm-css', textContent: CSS }));
  app.innerHTML = '<p class="muted">Loading…</p>';
  const d = await api('/api/admin/matches');
  data = d.matches; lastBatch = d.lastBatch; selected = new Set(); view.shown = PAGE;
  render();
}

function render() {
  const { app, esc, RET } = ctx;
  const reported = data.filter((m) => m.status === 'reported');
  const pending = data.filter((m) => m.status === 'pending');
  const count = (h) => pending.filter((m) => (view.stores === 'all' || storesOf(m) === view.stores) && (h === 'all' || m.hint === h)).length;
  const pairs = [...new Set(pending.map(storesOf))].sort();
  const rows = filtered();
  const groups = grouped(rows);
  const shownGroups = []; let n = 0;
  for (const g of groups) { if (n >= view.shown) break; shownGroups.push(g); n += g.length; }
  const singles = shownGroups.filter((g) => g.length === 1).map((g) => g[0]);
  const y = scrollY;
  app.innerHTML = `<div class="mm-top"><h1 style="flex:1">Possible matches</h1>${lastBatch ? `<button class="btn small ghost" id="undo">↶ Undo last batch (${lastBatch.count})</button>` : ''}</div>
    <p class="lead small">${pending.length} to decide${reported.length ? ` · ${reported.length} reported by testers` : ''}. Tick pairs and decide them together, or swipe a card: right = same product, left = different. Suggestions are only a guide: look at the photos.</p>
    ${reported.length ? `<h2>Reported by testers <span class="small muted">decide one at a time</span></h2><div class="stack">${reported.map((m) => `<div class="card mcard" data-id="${m.id}">
        <div class="mhead"><b class="hot">A tester says these are different</b><span class="muted">· now linked</span></div>
        <div class="pair">${side(m, 'a')}${side(m, 'b')}</div>
        <div class="acts"><button class="btn small danger" data-one="${m.id}" data-a="reject">Different</button><button class="btn small" data-one="${m.id}" data-a="approve">Same product</button></div></div>`).join('')}</div>` : ''}
    <h2>Queue</h2>
    <div class="chips wrap">${['all', 'same', 'different', 'unsure'].map((h) => `<button class="chip ${view.hint === h ? 'on' : ''}" data-hint="${h}">${h === 'all' ? 'All' : HINT[h]} ${count(h)}</button>`).join('')}</div>
    <div class="mm-filters"><select id="stores" aria-label="Stores"><option value="all">All stores</option>${pairs.map((p) => `<option value="${esc(p)}" ${view.stores === p ? 'selected' : ''}>${p.split('|').map((r) => RET[r] || r).join(' ↔ ')}</option>`).join('')}</select>
      <button class="btn small ghost" id="all">Tick all ${singles.length} shown</button>${selected.size ? '<button class="btn small ghost" id="none">Clear ticks</button>' : ''}</div>
    <div class="stack" id="list">${shownGroups.length ? shownGroups.map((g) => (g.length === 1 ? card(g[0]) : group(g))).join('') : '<p class="small muted">Nothing here.</p>'}</div>
    ${rows.length > n ? `<button class="btn ghost" id="more" style="width:100%;margin-top:10px">Show more (${rows.length - n} left)</button>` : ''}
    ${selected.size ? `<div class="mm-bar"><span class="n">${selected.size} ticked</span><button class="btn small danger" id="bdiff" style="color:#fff;border-color:#fff8">Different</button><button class="btn small" id="bsame">Same product</button></div>` : ''}`;
  scrollTo(0, y);
  wire(singles);
}

function card(m) {
  return `<div class="card mcard ${selected.has(m.id) ? 'sel' : ''}" data-id="${m.id}" data-swipe>
    <span class="swipe-tag r">SAME</span><span class="swipe-tag l">DIFFERENT</span>
    <label class="mhead"><input type="checkbox" data-tick="${m.id}" ${selected.has(m.id) ? 'checked' : ''}>${facts(m)}</label>
    <div class="pair" data-big="${m.id}">${side(m, 'a')}${side(m, 'b')}</div>
    <div class="acts"><button class="btn small danger" data-one="${m.id}" data-a="reject">Different</button><button class="btn small" data-one="${m.id}" data-a="approve">Same product</button></div></div>`;
}

function group(g) {
  const { esc, RET } = ctx;
  // The product every pair shares, shown once on top; each option shows only the other store's product.
  const hub = hubOf(g);
  const k = (m) => (m.a_id === hub ? 'a' : 'b'), o = (m) => (k(m) === 'a' ? 'b' : 'a');
  return `<div class="card mgroup" data-group="${g.map((m) => m.id).join(',')}">
    <div class="mhead small"><b>${g.length} possible twins for one product</b><span class="muted">· tick every one that is the same</span></div>
    ${hub ? `<div class="hubrow">${side(g[0], k(g[0]), true)}</div>` : ''}
    <div class="gopts">${g.map((m) => `<label class="gopt"><input type="checkbox" data-pick="${m.id}" data-store="${esc(m[`${o(m)}_retailer`])}"><div class="mhead">${facts(m)}</div>${hub ? side(m, o(m)) : `<div class="pair">${side(m, 'a', true)}${side(m, 'b', true)}</div>`}</label>`).join('')}</div>
    <div class="acts"><button class="btn small danger" data-gnone>All different</button><button class="btn small ghost" data-gall>All same</button><button class="btn small" data-gpick>Ticked are the same · rest different</button></div></div>`;
}

async function decide(approve, reject, { confirm = true, sameStore = [] } = {}) {
  const { api, toast, sheet } = ctx;
  const go = async () => {
    try {
      const r = await api('/api/admin/matches/batch', { method: 'POST', body: { approve, reject, sameStore: sameStore.length > 0 } });
      const done = new Set([...approve, ...reject].filter((id) => !r.skipped.some((s) => s.id === id)));
      for (const m of data) if (done.has(m.id)) m.status = 'done';
      data = data.filter((m) => m.status !== 'done');
      for (const id of done) selected.delete(id);
      if (r.batch) lastBatch = { id: r.batch, count: done.size };
      const parts = [r.approved && `${r.approved} linked`, r.rejected && `${r.rejected} marked different`].filter(Boolean).join(', ') || 'Nothing changed';
      toast(r.skipped.length ? `${parts}. ${r.skipped.length} skipped: ${r.skipped[0].why}` : parts);
      render();
    } catch (e) { toast(e.message); }
  };
  if (!confirm) return go();
  const what = [approve.length && `link <b>${approve.length}</b> pair${approve.length === 1 ? '' : 's'} as the same product`, reject.length && `mark <b>${reject.length}</b> as different`].filter(Boolean).join(' and ');
  sheet(`<h3>Decide ${approve.length + reject.length} pairs?</h3><div class="confirm"><span>This will ${what} for everyone.</span>
    ${sameStore.length ? `<span class="small"><b>${sameStore.map((r) => ctx.RET[r] || r).join(', ')}</b>: more than one listing will be linked as the same product, and the comparison will show each of their prices.</span>` : ''}
    <span class="small muted">You can undo the whole batch afterwards with “Undo last batch”.</span>
    <div class="row"><button class="btn light" id="no" style="flex:1">Cancel</button><button class="btn ${approve.length ? '' : 'danger-solid'}" id="yes" style="flex:1">Confirm</button></div></div>`, (s, close) => {
    $('#no', s).onclick = close;
    $('#yes', s).onclick = () => { close(); go(); };
  });
}

function wire(singles) {
  const { app, api, toast, sheet } = ctx;
  app.querySelectorAll('[data-hint]').forEach((b) => (b.onclick = () => { view.hint = b.dataset.hint; view.shown = PAGE; render(); }));
  $('#stores', app).onchange = (e) => { view.stores = e.target.value; view.shown = PAGE; render(); };
  $('#all', app).onclick = () => { singles.forEach((m) => selected.add(m.id)); render(); };
  if ($('#none', app)) $('#none', app).onclick = () => { selected.clear(); render(); };
  if ($('#more', app)) $('#more', app).onclick = () => { view.shown += PAGE; render(); };
  if ($('#bsame', app)) $('#bsame', app).onclick = () => decide([...selected], []);
  if ($('#bdiff', app)) $('#bdiff', app).onclick = () => decide([], [...selected]);
  if ($('#undo', app)) $('#undo', app).onclick = () => sheet(`<h3>Undo the last batch?</h3><div class="confirm"><span>${lastBatch.count} pair${lastBatch.count === 1 ? '' : 's'} go back to the queue, and their products are linked as they were before.</span>
    <div class="row"><button class="btn light" id="no" style="flex:1">Cancel</button><button class="btn" id="yes" style="flex:1">Undo</button></div></div>`, (s, close) => {
    $('#no', s).onclick = close;
    $('#yes', s).onclick = async () => { close(); try { const r = await api('/api/admin/matches/undo', { method: 'POST', body: {} }); toast(`${r.restored} pairs back in the queue`); page(); } catch (e) { toast(e.message); } };
  });
  app.querySelectorAll('[data-tick]').forEach((c) => (c.onchange = () => { const id = Number(c.dataset.tick); c.checked ? selected.add(id) : selected.delete(id); render(); }));
  // Reported pairs: the existing one-pair endpoint (it also splits a linked pair).
  app.querySelectorAll('[data-one]').forEach((b) => (b.onclick = async () => {
    const id = Number(b.dataset.one), m = data.find((x) => x.id === id);
    if (m?.status === 'reported') {
      try { await api(`/api/admin/matches/${id}`, { method: 'POST', body: { action: b.dataset.a } }); data = data.filter((x) => x.id !== id); toast('Saved'); render(); } catch (e) { toast(e.message); }
    } else decide(b.dataset.a === 'approve' ? [id] : [], b.dataset.a === 'approve' ? [] : [id], { confirm: false });
  }));
  app.querySelectorAll('[data-group]').forEach((g) => {
    const ids = g.dataset.group.split(',').map(Number);
    $('[data-gnone]', g).onclick = () => decide([], ids);
    const storesOfPicks = (ids2) => ids2.map((id) => g.querySelector(`[data-pick="${id}"]`).dataset.store);
    const twice = (ids2) => { const st = storesOfPicks(ids2); return [...new Set(st.filter((x, i) => st.indexOf(x) !== i))]; };
    $('[data-gpick]', g).onclick = () => {
      const picks = [...g.querySelectorAll('[data-pick]:checked')].map((c) => Number(c.dataset.pick));
      if (!picks.length) { toast('Tick the ones that are the same product first'); return; }
      decide(picks, ids.filter((x) => !picks.includes(x)), { sameStore: twice(picks) });
    };
    $('[data-gall]', g).onclick = () => decide(ids, [], { sameStore: twice(ids) });
  });
  app.querySelectorAll('[data-big]').forEach((p) => (p.onclick = () => {
    if (p.closest('[data-swipe]')?.dataset.moved) return; // the end of a swipe, not a tap
    const m = data.find((x) => x.id === Number(p.dataset.big)); if (!m) return;
    const { esc, RET } = ctx;
    sheet(`<h3>Same product?</h3><div class="mm-big">${['a', 'b'].map((k) => `<div>${m[`${k}_image`] ? `<img src="${esc(m[`${k}_image`])}" alt="" referrerpolicy="no-referrer">` : ''}<div class="small"><b>${RET[m[`${k}_retailer`]]}</b> ${esc(m[`${k}_name`])} ${esc(m[`${k}_size`] || '')}</div></div>`).join('')}</div>
      <div class="row" style="margin-top:12px"><button class="btn danger" id="d" style="flex:1">Different</button><button class="btn" id="s" style="flex:1">Same product</button></div>`, (s, close) => {
      $('#d', s).onclick = () => { close(); decide([], [m.id], { confirm: false }); };
      $('#s', s).onclick = () => { close(); decide([m.id], [], { confirm: false }); };
    });
  }));
  app.querySelectorAll('[data-swipe]').forEach(swipe);
}

/** Swipe a card: right = same product, left = different (one pair, no confirmation; undo is there). */
function swipe(el) {
  let x0 = null, y0 = 0, dx = 0, locked = null;
  const tagL = $('.swipe-tag.l', el), tagR = $('.swipe-tag.r', el);
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || e.clientX < 30 || e.target.closest('button, input')) return; // left edge = page back
    x0 = e.clientX; y0 = e.clientY; dx = 0; locked = null; delete el.dataset.moved;
  });
  el.addEventListener('pointermove', (e) => {
    if (x0 == null) return;
    dx = e.clientX - x0;
    if (locked == null && Math.abs(dx) + Math.abs(e.clientY - y0) > 10) locked = Math.abs(dx) > Math.abs(e.clientY - y0) * 1.5;
    if (!locked) return;
    el.dataset.moved = '1';
    el.style.transition = 'none';
    el.style.transform = `translateX(${dx}px) rotate(${dx / 40}deg)`;
    tagR.style.opacity = Math.max(0, Math.min(1, dx / 90)); tagL.style.opacity = Math.max(0, Math.min(1, -dx / 90));
  });
  const end = () => {
    if (x0 == null) return;
    x0 = null; el.style.transition = '';
    if (locked && Math.abs(dx) > 110) {
      const id = Number(el.dataset.id);
      el.style.transform = `translateX(${dx > 0 ? 120 : -120}%)`; el.style.opacity = '0';
      setTimeout(() => decide(dx > 0 ? [id] : [], dx > 0 ? [] : [id], { confirm: false }), 160);
    } else { el.style.transform = ''; tagL.style.opacity = tagR.style.opacity = 0; }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}
