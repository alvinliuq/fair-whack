// Chats v2 (3 Dec, evening): the Chats list, one chat screen for 1:1 and group chats, and the chat info page.
// Talks to /api/conv (shared/convo-api.js). Group management sheets (members, notice, rename, add people…) come
// from social.js (ctx.soc).
//
// Speed: the Chats list and each chat are kept in memory, so going in and out shows them at once while fresh data
// loads in the background; touching a chat in the list starts loading it before the finger lifts.
//
// Messages, WhatsApp-style: long-press a message for reactions and Reply / Copy / Forward / Edit / Info / Delete;
// swipe a message right to reply; ticks on your own messages (✓ sent, ✓✓ delivered, purple ✓✓ read); "typing…";
// an "unread messages" line; ↓ jumps to new messages; dates stay at the top while scrolling; @mentions in groups.
let ctx;
export function init(c) { ctx = c; }
const $ = (s, el = document) => el.querySelector(s);
const E = (s) => ctx.esc(s);
const enc = encodeURIComponent;
const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const EDIT_MS = 15 * 60e3;
const POLL_MS = 3000;

// ---------- memory: list + chats ----------
let listCache = null;
const convCache = new Map(); // key -> { conv, msgs: Map, readers, myReadAt, now, more }
const prefetching = new Map();
export function forget(key) { if (key) convCache.delete(key); else { convCache.clear(); listCache = null; } }

const keyFromHash = (h) => {
  const [, kind, id] = String(h || '').match(/^#\/(chat|group)\/([^?]+)/) || [];
  if (!kind) return null;
  return kind === 'group' ? `g:${decodeURIComponent(id)}` : decodeURIComponent(id);
};
const hashOf = (key) => (key.startsWith('g:') ? `#/group/${enc(key.slice(2))}` : `#/chat/${enc(key)}`);

function prefetch(key) {
  if (convCache.has(key) || prefetching.has(key)) return;
  const p = ctx.api(`/api/conv/${enc(key)}`).then((d) => { if (!d.gone) storeConv(key, d); }).catch(() => {}).finally(() => prefetching.delete(key));
  prefetching.set(key, p);
}
function storeConv(key, d) {
  const c = { conv: d.conv, msgs: new Map(d.messages.map((m) => [m.id, m])), readers: d.readers || [], myReadAt: d.myReadAt, now: d.now, more: d.more, typing: d.typing || [] };
  convCache.set(key, c);
  return c;
}

// ---------- Chats list ----------
export async function chatsPage() {
  const { app, api } = ctx;
  const draw = (d) => {
    if (location.hash.split('?')[0] !== '#/chats') return;
    renderList(d);
  };
  if (listCache) draw(listCache);
  else app.innerHTML = '<div class="row chats-head"><h1>Chats</h1></div><div class="chats-skel"><div></div><div></div><div></div></div>';
  try {
    const d = await api('/api/conv');
    listCache = d;
    draw(d);
  } catch (e) { if (!listCache) app.innerHTML = `<h1>Chats</h1><div class="empty"><b>Can't load your chats</b>${E(e.message)}</div>`; }
}

const tickSvg = (n, read) => `<span class="ticks ${read ? 'read' : ''}" aria-label="${read ? 'Read' : n === 2 ? 'Delivered' : 'Sent'}">${n === 2 ? '✓✓' : '✓'}</span>`;

function renderList(d) {
  const { app, ago } = ctx;
  const soc = ctx.soc;
  const q = ($('#chat-q')?.value || '').trim();
  const row = (c) => {
    const avatar = c.kind === 'group' ? groupAv(c.group?.id, c.gone ? 'gone' : '') : `<span class="avatar" data-av="${E(c.key)}">${E(soc.initials(c.title))}</span>`;
    return `<div class="swipe" data-key="${E(c.key)}" data-kind="${c.kind}" data-gone="${c.gone || ''}" data-count="${c.group?.count ?? ''}" data-name="${E(c.title)}"><button type="button" class="swipe-del" tabindex="-1" aria-label="Delete chat with ${E(c.title)}">${ctx.TRASH}</button>
      <a class="r chat-row ${c.unread ? 'new' : ''} ${c.gone ? 'gone' : ''}" href="${hashOf(c.key)}" data-key="${E(c.key)}">${avatar}
        <span class="n"><span class="top"><b>${E(c.title)}</b>${c.pinned ? '<span class="pin" title="Pinned">📌</span>' : ''}${c.muted ? '<span class="mute" title="Muted">🔕</span>' : ''}${c.last ? `<span class="small muted">${ago(c.last.at)}</span>` : ''}</span>
          <span class="small ${c.unread ? '' : 'muted'} last">${c.last ? E(c.last.text) : 'Say hi, or share a find'}</span></span>
        ${c.unread ? `<span class="pill ${c.muted ? 'muted' : ''}">${c.unread}</span>` : ''}</a></div>`;
  };
  const invites = (d.invites || []).map((i) => `<div class="r invite" data-inv="${E(i.id)}"><span class="avatar grp" aria-hidden="true">👥</span>
      <span class="n"><b>${E(i.title)}</b><span class="small muted">${E(i.by)} invited you to this group</span></span>
      <button class="btn small" data-join="1">Join</button><button class="btn small light" data-join="0">Decline</button></div>`).join('');
  const scrollY = window.scrollY;
  app.innerHTML = `<div class="row chats-head"><h1>Chats</h1><span class="spacer"></span>
      <button class="icon-btn" id="chat-search-btn" aria-label="Search chats"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg></button>
      ${d.friendCount >= 2 ? '<button class="btn small" id="newgroup">＋ New group</button>' : ''}</div>
    <div class="chat-search" id="chat-search" ${q ? '' : 'hidden'}><input id="chat-q" type="search" placeholder="Search chats, messages and shared products" value="${E(q)}" autocomplete="off"></div>
    <div id="chat-results"></div>
    ${invites ? `<h2 class="small-h">Group invitations</h2><div class="card list-rows invites">${invites}</div>` : ''}
    <div id="chat-list">${d.chats.length ? `<div class="card list-rows chats">${d.chats.map(row).join('')}</div>`
      : '<div class="empty"><b>No chats yet</b>Add friends to chat and share good finds. <a href="#/friends">Add friends</a></div>'}</div>
    <div id="pymk"></div>
    <p class="small muted center" style="margin-top:14px">Only friends can message you. Long-press a chat to pin or mute it. <a href="#/friends">My friends</a></p>`;
  window.scrollTo(0, scrollY);
  soc.suggestions($('#pymk'), () => { soc.invalidate(); listCache = null; chatsPage(); });
  $('#newgroup')?.addEventListener('click', () => soc.newGroupSheet());
  $('#chat-search-btn').onclick = () => { const s = $('#chat-search'); s.hidden = !s.hidden; if (!s.hidden) $('#chat-q').focus(); else { $('#chat-q').value = ''; search(d, ''); } };
  let t = 0;
  $('#chat-q').addEventListener('input', (e) => { clearTimeout(t); const v = e.target.value; filterRows(v); t = setTimeout(() => search(d, v), 280); });
  if (q) { filterRows(q); search(d, q); }
  // Touching a chat starts loading it.
  $('#chat-list')?.addEventListener('touchstart', (e) => { const a = e.target.closest('a.chat-row'); if (a) prefetch(a.dataset.key); }, { passive: true });
  $('#chat-list')?.addEventListener('mouseover', (e) => { const a = e.target.closest('a.chat-row'); if (a) prefetch(a.dataset.key); });
  // Long-press a chat: pin / mute / delete.
  longPress($('#chat-list'), 'a.chat-row', (a) => rowMenu(d.chats.find((c) => c.key === a.dataset.key)));
  $('.invites')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-join]');
    if (!b) return;
    const id = b.closest('[data-inv]').dataset.inv;
    try {
      const r = await ctx.api(`/api/group-invites/${enc(id)}`, { method: 'POST', body: { accept: b.dataset.join === '1' } });
      listCache = null;
      if (r.joined) window.fwGo(`#/group/${enc(r.groupId)}`); else chatsPage();
    } catch (err) { ctx.toast(err.message); }
  });
  const list = $('.chats');
  if (list) ctx.bindSwipe(list, (w, close) => deleteChat(w.dataset, close, w));
}

function filterRows(q) {
  const s = q.trim().toLowerCase();
  document.querySelectorAll('#chat-list .swipe').forEach((w) => { w.hidden = !!s && !w.dataset.name.toLowerCase().includes(s); });
}
async function search(d, q) {
  const box = $('#chat-results');
  if (!box) return;
  if (q.trim().length < 2) { box.innerHTML = ''; return; }
  const r = await ctx.api(`/api/chat-search?q=${enc(q.trim())}`).catch(() => ({ messages: [] }));
  if ($('#chat-q')?.value !== q) return;
  const hl = (t) => E(t).replace(new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), (x) => `<mark>${x}</mark>`);
  box.innerHTML = r.messages.length ? `<h2 class="small-h">Messages</h2><div class="card list-rows">${r.messages.map((m) => `<a class="r chat-row" href="${hashOf(m.key)}?m=${enc(m.id)}">
      <span class="n"><span class="top"><b>${E(m.title)}</b><span class="small muted">${ctx.ago(m.at)}</span></span><span class="small muted last">${E(m.from)}: ${hl(m.text || '')}</span></span></a>`).join('')}</div>`
    : '<p class="small muted" style="margin:8px 4px">No messages found.</p>';
}

function rowMenu(c) {
  if (!c) return;
  if (c.gone) { deleteChat({ key: c.key, kind: c.kind, gone: c.gone, name: c.title }); return; }
  ctx.sheet(`<h3>${E(c.title)}</h3><div class="card menu">
    <button data-act="pin"><span class="ic">📌</span><span>${c.pinned ? 'Unpin' : 'Pin to top'}<span class="sub">Up to 3 chats stay at the top</span></span></button>
    <button data-act="mute"><span class="ic">${c.muted ? '🔔' : '🔕'}</span><span>${c.muted ? 'Unmute' : 'Mute notifications'}<span class="sub">${c.muted ? 'Get notifications from this chat again' : '8 hours, 1 week or always'}</span></span></button>
    <a href="#/chatinfo/${enc(c.key)}"><span class="ic">ℹ️</span><span>Chat info<span class="sub">Shared deals${c.kind === 'group' ? ', members' : ''} and settings</span></span></a>
    <button data-act="del" class="danger"><span class="ic">🗑️</span><span>Delete chat<span class="sub">${c.kind === 'group' ? 'Clears it for you. You stay in the group' : 'Clears it for you'}</span></span></button></div>`);
  $('#sheet [data-act=pin]').onclick = () => setPrefs(c.key, { pin: !c.pinned }, c.pinned ? 'Unpinned' : 'Pinned');
  $('#sheet [data-act=mute]').onclick = () => (c.muted ? setPrefs(c.key, { mute: null }, 'Unmuted') : muteSheet(c.key));
  $('#sheet [data-act=del]').onclick = () => deleteChat({ key: c.key, kind: c.kind, gone: c.gone || '', name: c.title, count: c.group?.count });
}

async function setPrefs(key, body, msg, after) {
  try {
    await ctx.api(`/api/conv/${enc(key)}/prefs`, { method: 'PUT', body });
    $('#sheet').hidden = true; ctx.toast(msg); listCache = null;
    const c = convCache.get(key);
    if (c?.conv) { if ('pin' in body) c.conv.pinned = !!body.pin; if ('mute' in body) c.conv.muted = !!body.mute; }
    if (after) after(); else if (location.hash.startsWith('#/chats')) chatsPage();
  } catch (e) { ctx.toast(e.message); }
}
function muteSheet(key, after) {
  ctx.sheet(`<h3>Mute notifications</h3><p class="small muted" style="margin-top:-4px">You won't be notified about new messages${key.startsWith('g:') ? ', unless someone @mentions you' : ''}. They still arrive in the chat.</p>
    <div class="card menu">${[['8h', '8 hours'], ['1w', '1 week'], ['always', 'Always']].map(([v, l]) => `<button data-mute="${v}"><span class="ic">🔕</span><span>${l}</span></button>`).join('')}</div>`);
  document.querySelectorAll('#sheet [data-mute]').forEach((b) => (b.onclick = () => setPrefs(key, { mute: b.dataset.mute }, 'Muted', after)));
}

function deleteChat(ds, close, w) {
  const { sheet, api, toast } = ctx;
  const group = ds.kind === 'group', gone = ds.gone;
  const alone = group && !gone && String(ds.count) === '1';
  let done = false;
  sheet(`<div class="confirm"><b>${gone ? `Delete “${E(ds.name)}” from your chats?` : alone ? `Delete “${E(ds.name)}” and dissolve the group?` : group ? `Delete the chat “${E(ds.name)}”?` : `Delete your chat with ${E(ds.name)}?`}</b>
    <span class="small muted">${gone ? 'The group no longer exists for you.' : alone ? "You're the only one left in this group. Deleting it dissolves the group and deletes all its messages." : group ? 'Its messages are cleared for you and it leaves your Chats until someone writes again. You stay in the group.' : `All messages and shared products in this chat are deleted for you. It shows again if you or ${E(ds.name)} send something new.`}</span>
    <div class="row"><button class="btn light" id="no" style="flex:1">Cancel</button><button class="btn danger-solid" id="yes" style="flex:1">Delete</button></div><div class="err" id="e"></div></div>`, (sh, closeSheet) => {
    $('#no', sh).onclick = closeSheet;
    $('#yes', sh).onclick = async () => {
      try {
        await api(`/api/conv/${enc(ds.key)}`, { method: 'DELETE' });
        done = true; closeSheet(); toast(alone ? 'Group dissolved' : 'Chat deleted'); convCache.delete(ds.key);
        if (listCache) listCache.chats = listCache.chats.filter((c) => c.key !== ds.key);
        ctx.soc.invalidate(); ctx.soc.refreshBadge();
        if (location.hash.startsWith('#/chats')) { if (listCache) renderList(listCache); chatsPage(); } else window.fwGo('#/chats', { replace: true });
      } catch (x) { $('#e', sh).textContent = x.message; }
    };
  }, () => { if (!done && close && w) close(w); });
}

// ---------- long press (touch hold or right-click) ----------
function longPress(root, sel, fn) {
  if (!root) return;
  let t = 0, start = null, fired = false;
  root.addEventListener('touchstart', (e) => {
    const el = e.target.closest(sel);
    if (!el || e.touches.length !== 1) return;
    fired = false;
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    clearTimeout(t);
    t = setTimeout(() => { fired = true; el.classList.add('held'); setTimeout(() => el.classList.remove('held'), 250); navigator.vibrate?.(10); fn(el); }, 450);
  }, { passive: true });
  root.addEventListener('touchmove', (e) => { if (start && Math.hypot(e.touches[0].clientX - start.x, e.touches[0].clientY - start.y) > 10) clearTimeout(t); }, { passive: true });
  root.addEventListener('touchend', () => { clearTimeout(t); start = null; }, { passive: true });
  root.addEventListener('touchcancel', () => { clearTimeout(t); start = null; }, { passive: true });
  // A hold is not a tap.
  root.addEventListener('click', (e) => { if (fired && e.target.closest(sel)) { e.preventDefault(); e.stopPropagation(); fired = false; } }, true);
  root.addEventListener('contextmenu', (e) => { const el = e.target.closest(sel); if (el) { e.preventDefault(); fn(el); } });
}

// ---------- one chat ----------
let poll = null;
function stopPoll() { if (poll) { clearInterval(poll); poll = null; } }
addEventListener('fw:navigate', stopPoll);

const dayLabel = (iso) => {
  const d = new Date(iso), now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
};
const hhmm = (iso) => new Date(iso).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });

export async function convoPage(key) {
  const { app, api, toast } = ctx;
  stopPoll();
  const hash = location.hash.split('?')[0];
  const jumpTo = (location.hash.match(/[?&]m=([^&]+)/) || [])[1];
  let c = convCache.get(key);
  if (!c) {
    app.innerHTML = '<div class="chat-skel"><div class="h"></div><div class="b l"></div><div class="b r"></div><div class="b l"></div></div>';
    try {
      const d = prefetching.has(key) ? (await prefetching.get(key), convCache.get(key) ? null : await api(`/api/conv/${enc(key)}`)) : await api(`/api/conv/${enc(key)}`);
      if (d?.gone) { gonePage(key, d.gone); return; }
      c = d ? storeConv(key, d) : convCache.get(key);
    } catch (e) { app.innerHTML = `<div class="empty"><b>Can't open this chat</b>${E(e.message)}<p><a href="#/chats">Chats</a></p></div>`; return; }
    if (location.hash.split('?')[0] !== hash) return;
  }
  const conv = c.conv;
  const isGroup = conv.kind === 'group';
  const msgs = c.msgs;
  const unreadFrom = c.myReadAt; // the "unread messages" line goes before the first message after this
  let lastAt = c.now, readers = c.readers, typing = c.typing || [];
  let quote = null, editing = null, newBelow = 0;
  document.body.classList.add('on-chat');
  addEventListener('fw:navigate', () => document.body.classList.remove('on-chat'), { once: true });

  app.innerHTML = `<div class="chat-head">
      <a class="who-head" href="#/chatinfo/${enc(key)}" aria-label="Chat info">${isGroup ? groupAv(conv.group?.id) : `<span class="avatar" data-av="${E(key)}">${E(ctx.soc.initials(conv.title))}</span>`}
        <span class="t"><b id="c-title">${E(conv.title)}</b><span class="small muted" id="c-sub"></span></span></a>
      ${isGroup ? '' : '<button class="linkbtn chat-addp" aria-label="Add people to start a group chat"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6.5 7-6.5s7 2.5 7 6.5"/><path d="M19 8v6M16 11h6"/></svg></button>'}
      <a class="linkbtn chat-menu" href="#/chatinfo/${enc(key)}" aria-label="Chat info and settings">•••</a></div>
    <div id="g-top"></div>
    <div class="chat-log" id="log" aria-live="polite">${c.more ? '<button class="linkbtn small older" id="older">Show earlier messages</button>' : ''}<div id="msgs"></div></div>
    <button class="jump" id="jump" hidden aria-label="Go to newest messages"><span id="jump-n"></span>↓</button>
    <div class="chat-dock">
      <div class="mention-pick" id="mention" hidden></div>
      <div class="compose-ctx" id="cctx" hidden></div>
      <form class="chat-compose" id="compose">
        <button type="button" class="plus" id="pick" aria-label="Share a product or recommend a friend">＋</button>
        <textarea name="t" rows="1" maxlength="2000" placeholder="${isGroup ? 'Message the group' : `Message ${E(conv.title)}`}" aria-label="Message"></textarea>
        ${ctx.state.stickers ? `<button type="button" class="stk" id="stk" aria-label="Stickers and GIFs">${ICON.sticker}</button>` : ''}
        <button class="send" aria-label="Send"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 20l18-8L3 4v6l12 2-12 2z"/></svg></button>
      </form></div>`;
  // The chat header and the date labels stay put under the app's top bar while scrolling.
  const sizes = () => {
    const tb = document.querySelector('.topbar'), ch = $('.chat-head');
    if (tb) document.documentElement.style.setProperty('--tb-h', tb.offsetHeight + 'px');
    if (ch) document.documentElement.style.setProperty('--ch-h', ch.offsetHeight + 'px');
    document.documentElement.style.setProperty('--gt-h', ($('#g-top')?.offsetHeight || 0) + 'px');
  };
  sizes();
  const box = $('#msgs');
  const sub = () => {
    const s = $('#c-sub');
    if (!s) return;
    if (typing.length) { s.textContent = isGroup ? `${typing.join(', ')} ${typing.length === 1 ? 'is' : 'are'} typing…` : 'typing…'; s.classList.add('typing'); return; }
    s.classList.remove('typing');
    s.textContent = isGroup ? `${conv.group.members.length === 1 ? 'Only you' : `${conv.group.members.length} people`}${conv.muted ? ' · muted' : ''}` : `User ID: ${conv.friend.handle || ''}${conv.muted ? ' · muted' : ''}`;
  };
  const top = () => {
    const el = $('#g-top');
    if (!el || !isGroup) return;
    const g = conv.group;
    el.innerHTML = (g.notice ? `<button type="button" class="grp-notice" id="g-notice"><span aria-hidden="true">📌</span><span class="txt"><b>Notice</b> ${E(g.notice.text)}</span></button>`
      : g.isOwner ? '<button type="button" class="grp-notice empty" id="g-notice"><span aria-hidden="true">📌</span><span class="txt">Add a group notice</span></button>' : '')
      + (g.members.length === 1 ? '<div class="alone-note">You\'re the only one left. Add people to keep the group going — if you leave it or delete it from Chats, the group is dissolved and its messages deleted.</div>' : '')
      + (g.isOwner && g.approvals?.length ? `<button type="button" class="g-approve" id="g-approve">👋 ${g.approvals.length} ${g.approvals.length === 1 ? 'person is' : 'people are'} waiting for your approval</button>` : '');
    $('#g-notice')?.addEventListener('click', () => (g.isOwner ? ctx.soc.noticeSheet(g, refreshFull) : ctx.sheet(`<h3>📌 Group notice</h3><p>${E(g.notice.text)}</p><p class="small muted">${g.notice.by ? `Posted by ${E(g.notice.by)}` : ''}</p>`)));
    $('#g-approve')?.addEventListener('click', () => approvalsSheet(conv, refreshFull));
    sizes();
  };
  sub(); top();

  const nearBottom = () => window.innerHeight + window.scrollY >= document.body.scrollHeight - 140;
  const ticksFor = (m) => {
    if (!m.mine || m.deleted || m.kind === 'event' || m.kind === 'added') return '';
    const read = readers.length && readers.every((r) => r.readAt && r.readAt >= m.createdAt);
    const delivered = readers.length && readers.every((r) => (r.seenAt && r.seenAt >= m.createdAt) || (r.readAt && r.readAt >= m.createdAt));
    return tickSvg(delivered || read ? 2 : 1, read);
  };
  let unreadShown = false;
  const draw = (keep) => {
    const stick = !keep || nearBottom();
    const list = [...msgs.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    let prevDay = '', prev = null, html = '', lineDone = false;
    const firstUnread = unreadFrom ? list.find((m) => !m.mine && m.createdAt > unreadFrom && m.kind !== 'event') : null;
    const unreadN = firstUnread ? list.filter((m) => !m.mine && m.createdAt >= firstUnread.createdAt && m.kind !== 'event').length : 0;
    for (const m of list) {
      const day = new Date(m.createdAt).toDateString();
      if (day !== prevDay) { html += `<div class="day"><span>${dayLabel(m.createdAt)}</span></div>`; prevDay = day; prev = null; }
      if (m === firstUnread && !lineDone) { html += `<div class="unread-line" id="unread-line"><span>${unreadN} unread message${unreadN === 1 ? '' : 's'}</span></div>`; lineDone = true; }
      const showName = isGroup && !m.mine && m.kind !== 'event' && m.kind !== 'added' && (!prev || prev.from.id !== m.from.id || prev.kind === 'event');
      let one = renderMsg(m, { isGroup, showName, ticks: ticksFor(m), conv });
      // Groups: a small photo beside the first of someone's messages, as on WhatsApp; their later ones line up with it.
      if (isGroup && !m.mine && one.startsWith('<div class="msg them">')) one = `<div class="msg them gav">${showName ? `<span class="avatar mini" data-av="${E(m.from.id)}" aria-hidden="true">${E(ctx.soc.initials(m.from.name))}</span>` : ''}` + one.slice('<div class="msg them">'.length);
      html += one;
      prev = m;
    }
    box.innerHTML = html;
    ctx.refreshHearts?.();
    if (!unreadShown && firstUnread && !jumpTo) {
      unreadShown = true;
      requestAnimationFrame(() => { const l = $('#unread-line'); if (l) window.scrollTo(0, l.getBoundingClientRect().top + window.scrollY - 120); });
    } else if (stick) requestAnimationFrame(() => window.scrollTo(0, document.body.scrollHeight));
  };
  draw();
  if (jumpTo) requestAnimationFrame(() => flash(jumpTo));
  if (!unreadFrom) unreadShown = true;

  // Newest at the bottom; if you've scrolled up and something new comes in, ↓ shows how many.
  const jump = $('#jump');
  const onScroll = () => { if (nearBottom()) { newBelow = 0; jump.hidden = true; } };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('fw:navigate', () => removeEventListener('scroll', onScroll), { once: true });
  jump.onclick = () => { window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }); newBelow = 0; jump.hidden = true; };

  const save = () => { c.now = lastAt; c.readers = readers; c.myReadAt = new Date().toISOString(); c.typing = []; };
  const after = () => { ctx.soc.invalidate(); ctx.soc.refreshBadge(); listCache = null; };
  // Fresh data now (the cached copy may be old), then every few seconds while open.
  const tick = async (full) => {
    if (location.hash.split('?')[0] !== hash || (document.hidden && !full)) return;
    try {
      const r = await api(`/api/conv/${enc(key)}?after=${enc(lastAt)}&read=1${full ? '&full=1' : ''}`);
      if (location.hash.split('?')[0] !== hash) return;
      if (r.gone) { convCache.delete(key); gonePage(key, r.gone); stopPoll(); return; }
      let changed = false;
      lastAt = r.now;
      const fresh = r.messages.filter((m) => !msgs.has(m.id));
      for (const m of r.messages) { msgs.set(m.id, m); changed = true; }
      for (const m of r.messages) if (m.mine && m.kind === 'gif') for (const [id, t] of msgs) if (t.pending && t.gif?.id === m.gif?.id) msgs.delete(id);
      for (const m of r.updates || []) {
        if (!msgs.has(m.id)) continue;
        if (m.removed) msgs.delete(m.id); else msgs.set(m.id, { ...msgs.get(m.id), ...m });
        changed = true;
      }
      for (const m of msgs.values()) {
        if (Date.parse(m.createdAt) < Date.now() - 14 * 86400e3 || m.kind === 'event') continue;
        const rx = r.reactions?.[m.id] || { mine: null, counts: {}, by: [] };
        if (JSON.stringify(rx) !== JSON.stringify(m.reactions)) { m.reactions = rx; changed = true; }
      }
      if (JSON.stringify(r.readers) !== JSON.stringify(readers)) { readers = r.readers; changed = true; }
      if (JSON.stringify(r.typing) !== JSON.stringify(typing)) { typing = r.typing; sub(); }
      if (r.conv) { Object.assign(conv, r.conv); $('#c-title').textContent = conv.title; sub(); top(); }
      if (changed) {
        const wasNear = nearBottom();
        draw(true);
        if (!wasNear && fresh.some((m) => !m.mine)) { newBelow += fresh.filter((m) => !m.mine).length; $('#jump-n').textContent = newBelow; jump.hidden = false; }
      }
      if (fresh.some((m) => !m.mine)) after();
      save();
    } catch (e) {
      // The group no longer exists (e.g. dissolved from another device): back to Chats.
      if (isGroup && /not in this group/.test(e.message || '') && location.hash.split('?')[0] === hash) {
        stopPoll(); convCache.delete(key); listCache = null; ctx.soc.invalidate();
        toast('This group no longer exists'); window.fwGo('#/chats', { replace: true });
      }
    }
  };
  const refreshFull = () => tick(true);
  tick(true).then(after);
  poll = setInterval(() => tick(false), POLL_MS);

  // ----- composing -----
  const ta = $('#compose textarea');
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; };
  let lastTyping = 0;
  ta.addEventListener('input', () => {
    grow();
    if (Date.now() - lastTyping > 3000 && ta.value.trim()) { lastTyping = Date.now(); api(`/api/conv/${enc(key)}/typing`, { method: 'POST' }).catch(() => {}); }
    if (isGroup) mentionPicker();
  });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover: hover)').matches) { e.preventDefault(); $('#compose').requestSubmit(); } });
  const showCtx = () => {
    const el = $('#cctx');
    if (editing) { el.hidden = false; el.innerHTML = `<span class="bar"></span><span class="q"><b>Editing message</b><span class="small muted">${E((editing.text || '').slice(0, 90))}</span></span><button type="button" class="x" aria-label="Cancel editing">✕</button>`; }
    else if (quote) { el.hidden = false; el.innerHTML = `<span class="bar"></span>${quote.kind === 'product' && quote.best ? `<span class="qthumb">${ctx.thumb(quote.best)}</span>` : quote.kind === 'gif' && quote.gif ? `<span class="qthumb"><img src="${E(quote.gif.url)}" alt=""></span>` : ''}<span class="q"><b>${E(quote.mine ? 'You' : quote.from.name)}</b><span class="small muted">${E(quoteText(quote))}</span></span><button type="button" class="x" aria-label="Cancel reply">✕</button>`; }
    else { el.hidden = true; el.innerHTML = ''; }
    el.querySelector('.x')?.addEventListener('click', () => { if (editing) { editing = null; ta.value = ''; grow(); } quote = null; showCtx(); });
  };
  const reply = (m) => { quote = m; editing = null; showCtx(); ta.focus(); };
  const send = async (payload) => {
    const r = await api(`/api/conv/${enc(key)}`, { method: 'POST', body: { ...payload, ...(quote && !payload.forwarded ? { quote_id: quote.id } : {}) } });
    msgs.set(r.message.id, r.message); quote = null; showCtx(); draw(); after();
  };
  // A sticker shows in the chat at once (from the picture already loaded in the panel) while it is sent.
  const sendGif = async (g) => {
    const tmp = `tmp-${Date.now()}`, q0 = quote;
    msgs.set(tmp, { id: tmp, kind: 'gif', mine: true, pending: true, from: { id: '', name: 'You' }, gif: { ...g }, createdAt: new Date().toISOString(), reactions: {},
      quote: q0 ? { id: q0.id, mine: q0.mine, from: q0.mine ? 'You' : q0.from.name, kind: q0.kind, text: quoteText(q0), ...(q0.gif ? { gif: q0.gif } : {}) } : null });
    quote = null; showCtx(); draw();
    try {
      const r = await api(`/api/conv/${enc(key)}`, { method: 'POST', body: { gif: g, ...(q0 ? { quote_id: q0.id } : {}) } });
      msgs.delete(tmp);
      msgs.set(r.message.id, { ...r.message, gif: { ...r.message.gif, preview: g.preview } });
      draw(); after();
    } catch (err) { msgs.delete(tmp); draw(); toast(err.message); }
  };
  $('#stk')?.addEventListener('click', () => gifSheet(sendGif));
  if (ctx.state.stickers) setTimeout(() => gifFetch('stickers', '', 0).catch(() => {}), 1200);
  setTimeout(() => ctx.soc.prefetchList?.().catch(() => {}), 2000); // My List for "Share a product", ready before it's asked for
  $('#compose').onsubmit = async (e) => {
    e.preventDefault();
    const text = ta.value.trim();
    if (!text) return;
    const btn = $('#compose .send');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      if (editing) {
        const r = await api(`/api/chat-messages/${enc(editing.id)}`, { method: 'PUT', body: { text } });
        Object.assign(msgs.get(editing.id), { text: r.text, editedAt: r.editedAt }); editing = null; showCtx(); draw(true);
      } else await send({ text });
      ta.value = ''; grow(); $('#mention').hidden = true;
    } catch (err) { toast(err.message); } finally { btn.disabled = false; ta.focus(); }
  };
  // @mentions: typing "@" in a group offers the members.
  const mentionPicker = () => {
    const el = $('#mention');
    const upto = ta.value.slice(0, ta.selectionStart);
    const m = upto.match(/(?:^|\s)@([^\s@]{0,20})$/);
    if (!m) { el.hidden = true; return; }
    const part = m[1].toLowerCase();
    const opts = conv.group.members.filter((u) => u.status !== 'self' && u.name.toLowerCase().startsWith(part)).slice(0, 6);
    if (!opts.length) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = opts.map((u) => `<button type="button" data-name="${E(u.name)}"><span class="avatar" data-av="${E(u.id)}">${E(ctx.soc.initials(u.name))}</span>${E(u.name)}</button>`).join('');
    el.onclick = (e) => {
      const b = e.target.closest('[data-name]');
      if (!b) return;
      const at = upto.lastIndexOf('@');
      ta.value = ta.value.slice(0, at) + '@' + b.dataset.name + ' ' + ta.value.slice(ta.selectionStart);
      el.hidden = true; ta.focus(); grow();
    };
  };
  $('#pick').onclick = () => {
    ctx.soc.prefetchList?.();
    const friendLike = isGroup ? { id: '', name: 'the group' } : conv.friend;
    ctx.sheet(`<div class="card menu">
      <button data-act="prod"><span class="ic">🛒</span><span>Share a product<span class="sub">From My List</span></span></button>
      <button data-act="friend"><span class="ic">🤝</span><span>Recommend a friend<span class="sub">Send ${isGroup ? 'the group' : E(conv.title)} a friend's card</span></span></button></div>`);
    $('#sheet [data-act=prod]').onclick = () => ctx.soc.pickFromList(friendLike, async (ids, note) => {
      const r = await api(`/api/conv/${enc(key)}/products`, { method: 'POST', body: { product_ids: ids, text: note } });
      for (const m of r.messages) msgs.set(m.id, m);
      draw(); after();
    });
    $('#sheet [data-act=friend]').onclick = () => ctx.soc.pickFriend(friendLike, (cid, note) => send({ contact_id: cid, text: note }));
  };
  $('.chat-addp')?.addEventListener('click', () => ctx.soc.newGroupSheet(conv.friend));
  $('#older')?.addEventListener('click', async (e) => {
    const first = [...msgs.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    const r = await api(`/api/conv/${enc(key)}?before=${enc(first.createdAt)}`).catch((err) => { toast(err.message); return null; });
    if (!r) return;
    for (const m of r.messages) msgs.set(m.id, m);
    if (!r.more) e.target.remove();
    const h = document.body.scrollHeight;
    draw(true);
    window.scrollTo(0, document.body.scrollHeight - h);
  });

  // ----- taps, long-press, swipe-to-reply -----
  const log = $('#log');
  log.addEventListener('click', async (e) => {
    const rb = e.target.closest('[data-react]');
    if (rb) { e.preventDefault(); const m = msgs.get(rb.dataset.msg); react(m, m.reactions?.mine === rb.dataset.react ? null : rb.dataset.react); return; }
    const fq = e.target.closest('[data-fwd]');
    if (fq) { e.preventDefault(); const m = msgs.get(fq.dataset.fwd); if (m) forwardSheet(m, key); return; }
    const chip = e.target.closest('[data-who]');
    if (chip) { e.preventDefault(); whoReacted(msgs.get(chip.dataset.who)); return; }
    const q = e.target.closest('[data-quote]');
    if (q) { e.preventDefault(); flash(q.dataset.quote); return; }
    const who = e.target.closest('[data-person]');
    if (who && isGroup) { const p = conv.group.members.find((x) => x.id === who.dataset.person); if (p) ctx.soc.personSheet(conv.group, p, refreshFull); return; }
    const ab = e.target.closest('[data-addc]');
    if (ab) {
      e.preventDefault();
      if (ab.disabled) return;
      ab.disabled = true;
      const m = msgs.get(ab.dataset.addc);
      try {
        const r = await api(`/api/chat-messages/${enc(m.id)}/add-contact`, { method: 'POST' });
        m.contact.status = r.status; ctx.soc.invalidate(); draw(true);
        toast(r.status === 'friends' ? `You and ${m.contact.name} are now friends` : `Request sent to ${m.contact.name}`);
      } catch (err) { toast(err.message); ab.disabled = false; }
    }
  });
  const react = async (m, emoji) => {
    if (!m) return;
    try {
      await api(`/api/chat-messages/${enc(m.id)}/react`, { method: 'POST', body: { emoji } });
      const rx = m.reactions || { counts: {}, by: [] };
      if (rx.mine) { rx.counts[rx.mine] = Math.max(0, (rx.counts[rx.mine] || 1) - 1); if (!rx.counts[rx.mine]) delete rx.counts[rx.mine]; rx.by = (rx.by || []).filter((b) => b.name !== 'You'); }
      if (emoji) { rx.counts[emoji] = (rx.counts[emoji] || 0) + 1; rx.by = [...(rx.by || []), { name: 'You', emoji }]; }
      rx.mine = emoji; m.reactions = rx; draw(true);
    } catch (err) { toast(err.message); }
  };
  longPress(log, '.bubble[data-msg]', (el) => msgMenu(msgs.get(el.dataset.msg), el));
  swipeReply(log, (id) => { const m = msgs.get(id); if (m && !m.deleted) reply(m); });

  /** Long-press a message: WhatsApp-style — the message lifts over a blurred chat, emoji above, actions below. */
  const msgMenu = (m, el) => {
    if (!m || m.pending || m.kind === 'event' || m.kind === 'added') return;
    const canEdit = !m.deleted && m.mine && m.kind === 'text' && Date.now() - Date.parse(m.createdAt) < EDIT_MS;
    const copyable = !m.deleted && (m.text || (m.kind === 'product' && m.product?.name));
    const items = m.deleted ? [['hide', 'trash', 'Delete for me', true]] : [
      ['reply', 'reply', 'Reply'],
      ['fwd', 'forward', 'Forward'],
      ...(copyable ? [['copy', 'copy', 'Copy']] : []),
      ...(canEdit ? [['edit', 'edit', 'Edit']] : []),
      ...(m.mine ? [['info', 'info', 'Info']] : []),
      ...(!m.mine ? [['report', 'flag', 'Report']] : []),
      ['delete', 'trash', 'Delete', true],
    ];
    popMenu(el, m.mine, !m.deleted, m.reactions?.mine || null, items, (act, emoji) => {
      if (emoji !== undefined) { react(m, m.reactions?.mine === emoji ? null : emoji); return; }
      if (act === 'reply') reply(m);
      else if (act === 'fwd') forwardSheet(m, key);
      else if (act === 'copy') navigator.clipboard.writeText(m.text || m.product?.name || '').then(() => toast('Copied'), () => toast("Couldn't copy"));
      else if (act === 'edit') { editing = m; quote = null; ta.value = m.text || ''; grow(); showCtx(); ta.focus(); }
      else if (act === 'info') infoSheet(m, readers, isGroup);
      else if (act === 'report') ctx.soc.reportSheet({ id: m.from.id, name: m.from.name }, m.id);
      else if (act === 'hide') hide(m);
      else if (act === 'delete') {
        if (!m.mine) { hide(m); return; }
        ctx.sheet(`<div class="card menu">
          <button data-act="all" class="danger"><span class="ic">🗑️</span><span>Delete for everyone<span class="sub">Everyone sees “This message was deleted”</span></span></button>
          <button data-act="me"><span class="ic">🙈</span><span>Delete for me<span class="sub">Only you stop seeing it</span></span></button></div>`);
        $('#sheet [data-act=me]').onclick = () => hide(m);
        $('#sheet [data-act=all]').onclick = async () => {
          $('#sheet').hidden = true;
          try { await api(`/api/chat-messages/${enc(m.id)}`, { method: 'DELETE' }); m.deleted = true; m.text = null; draw(true); } catch (e) { toast(e.message); }
        };
      }
    });
  };
  const hide = async (m) => {
    $('#sheet').hidden = true;
    try { await api(`/api/chat-messages/${enc(m.id)}?for=me`, { method: 'DELETE' }); msgs.delete(m.id); draw(true); toast('Deleted for you'); } catch (e) { toast(e.message); }
  };
}

const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  reply: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v4"/>'),
  forward: svg('<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0-6 6v4"/>'),
  sticker: svg('<circle cx="12" cy="12" r="9.2"/><path d="M8.2 14.2c1 1.4 2.3 2.1 3.8 2.1s2.8-.7 3.8-2.1"/><circle class="dot" cx="9" cy="9.8" r="1.1"/><circle class="dot" cx="15" cy="9.8" r="1.1"/>'),
  copy: svg('<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h2"/>'),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>'),
  flag: svg('<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>'),
  trash: svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>'),
};

/**
 * WhatsApp-style long-press: the chat blurs, the pressed message stays where it was (moved up if needed), the emoji
 * bar sits above it and the actions below. Tap outside to close. onPick(action) or onPick(null, emoji).
 */
function popMenu(el, mine, withEmoji, myEmoji, items, onPick) {
  document.getElementById('lpop')?.remove();
  const r = el.getBoundingClientRect();
  const ov = document.createElement('div');
  ov.id = 'lpop';
  ov.className = `lpop ${mine ? 'mine' : 'theirs'}`; // (not .lp: that is the "Lowest" price tag)
  // The copy keeps its look: it sits in a .msg.me / .msg.them like the original.
  const clone = document.createElement('div');
  clone.className = `msg ${mine ? 'me' : 'them'} lp-msg`;
  const copy = el.cloneNode(true);
  copy.removeAttribute('data-msg');
  copy.style.maxWidth = 'none';
  copy.style.width = '100%';
  clone.appendChild(copy);
  ov.innerHTML = `${!withEmoji ? '' : `<div class="lp-emoji">${QUICK.map((e) => `<button type="button" data-e="${e}" class="${myEmoji === e ? 'on' : ''}" aria-label="React ${e}">${e}</button>`).join('')}</div>`}
    <div class="lp-menu" role="menu">${items.map(([act, ic, label, danger]) => `${danger ? '<hr>' : ''}<button type="button" role="menuitem" data-act="${act}" class="${danger ? 'danger' : ''}">${ICON[ic]}<span>${label}</span></button>`).join('')}</div>`;
  ov.insertBefore(clone, ov.querySelector('.lp-menu'));
  document.body.appendChild(ov);
  // Layout: emoji bar, the message (at most 40% of the screen), the menu; keep it all on screen.
  const emoji = ov.querySelector('.lp-emoji'), menu = ov.querySelector('.lp-menu');
  const maxMsg = Math.round(innerHeight * 0.4);
  const msgH = Math.min(r.height, maxMsg);
  clone.style.width = `${r.width}px`;
  if (r.height > maxMsg) clone.style.height = `${msgH}px`; // a very long message shows its top part
  const eh = emoji ? emoji.offsetHeight + 10 : 0, mh = menu.offsetHeight + 10;
  const topSafe = 54, bottomSafe = 24;
  let top = r.top - eh;
  top = Math.max(topSafe, Math.min(top, innerHeight - bottomSafe - eh - msgH - mh));
  const side = mine ? { right: `${Math.max(10, innerWidth - r.right)}px` } : { left: `${Math.max(10, r.left)}px` };
  const place = (node, t) => { Object.assign(node.style, { top: `${t}px`, ...side }); };
  if (emoji) place(emoji, top);
  place(clone, top + eh);
  place(menu, top + eh + msgH + 10);
  requestAnimationFrame(() => ov.classList.add('in'));
  const close = () => { ov.classList.remove('in'); setTimeout(() => ov.remove(), 150); removeEventListener('fw:navigate', close); };
  addEventListener('fw:navigate', close);
  ov.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b?.dataset.e) { close(); onPick(null, b.dataset.e); return; }
    if (b?.dataset.act) { close(); onPick(b.dataset.act); return; }
    if (!e.target.closest('.lp-menu, .lp-emoji')) close();
  });
}

function flash(id) {
  const el = document.querySelector(`.bubble[data-msg="${CSS.escape(id)}"]`);
  if (!el) { ctx.toast('That message is further up'); return; }
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1400);
}

/** Swipe a message to the right to reply (not from the screen's left edge, which goes back). */
function swipeReply(root, fn) {
  let g = null;
  root.addEventListener('touchstart', (e) => {
    const b = e.target.closest('.bubble[data-msg]');
    const t = e.touches[0];
    g = b && e.touches.length === 1 && t.clientX > 30 ? { b, x: t.clientX, y: t.clientY, dir: null } : null;
  }, { passive: true });
  root.addEventListener('touchmove', (e) => {
    if (!g) return;
    const t = e.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y;
    if (!g.dir) { if (Math.abs(dx) > 10 && dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.5) g.dir = 'x'; else if (Math.abs(dy) > 10 || dx < -10) { g = null; return; } else return; }
    const x = Math.min(70, dx);
    g.b.style.transition = 'none'; g.b.style.transform = `translateX(${x}px)`;
    g.b.classList.toggle('reply-ready', x >= 55);
  }, { passive: true });
  const end = () => {
    if (!g) return;
    const ready = g.b.classList.contains('reply-ready');
    g.b.style.transition = 'transform .18s ease-out'; g.b.style.transform = ''; g.b.classList.remove('reply-ready');
    if (g.dir === 'x' && ready) { navigator.vibrate?.(8); fn(g.b.dataset.msg); }
    g = null;
  };
  root.addEventListener('touchend', end, { passive: true });
  root.addEventListener('touchcancel', end, { passive: true });
}

const quoteText = (m) => (m.kind === 'product' ? `🛒 ${m.product?.name || 'A product'}` : m.kind === 'contact' ? '🤝 A friend’s card' : m.kind === 'gif' ? (m.gif?.sticker === false ? '🎞️ GIF' : '✨ Sticker') : (m.text || '').slice(0, 120));

function mentionHtml(text, m, conv) {
  let h = E(text || '');
  if (m.mentions?.length && conv.kind === 'group') {
    for (const u of conv.group.members) if (m.mentions.includes(u.id)) h = h.split(E('@' + u.name)).join(`<span class="at">@${E(u.name)}</span>`);
  }
  return h.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
}

function renderMsg(m, { isGroup, showName, ticks, conv }) {
  const { RET, money, thumb } = ctx;
  const side = m.mine ? 'me' : 'them';
  if (m.kind === 'event') return `<div class="chat-note">${E(m.text || '')}</div>`;
  if (m.kind === 'added') {
    const name = m.product?.name || 'a find';
    return `<div class="chat-note">💜 ${m.mine ? `You added ${E(name)} to your list` : `${E(m.from.name)} added ${E(name)} to their list`}</div>`;
  }
  const name = showName ? `<button type="button" class="who small" data-person="${E(m.from.id)}">${E(m.from.name)}</button>` : '';
  const meta = `<span class="meta">${m.editedAt ? '<span class="ed">edited</span>' : ''}${hhmm(m.createdAt)}${ticks}</span>`;
  if (m.deleted) return `<div class="msg ${side}">${name}<div class="bubble gone" data-msg="${E(m.id)}">${m.mine ? 'You deleted this message' : 'This message was deleted'}${meta}</div></div>`;
  const fwd = m.forwarded ? '<span class="fwd">↪ Forwarded</span>' : '';
  const q = m.quote ? quoteHtml(m.quote) : '';
  const rx = m.reactions || {};
  const counts = Object.entries(rx.counts || {}).filter(([k, n]) => n && QUICK.includes(k));
  const chips = counts.length ? `<button type="button" class="rx-chips" data-who="${E(m.id)}">${counts.map(([k, n]) => `${k}${n > 1 ? `<span>${n}</span>` : ''}`).join('')}</button>` : '';
  if (m.kind === 'contact' && m.contact) {
    const c = m.contact;
    const act = m.mine ? '' : {
      none: `<button type="button" class="chat-add" data-addc="${E(m.id)}">＋ Add friend</button>`,
      they_requested: `<button type="button" class="chat-add" data-addc="${E(m.id)}">Accept friend request</button>`,
      requested: '<div class="contact-st">Request sent · waiting for them to accept</div>',
      friends: `<a class="chat-add on" href="#/chat/${enc(c.id)}">✓ Friends · Chat</a>`,
      self: '<div class="contact-st">This is you</div>',
      you_blocked: '<div class="contact-st">You blocked this person</div>',
    }[c.status] || '';
    return `<div class="msg ${side}">${name}<div class="bubble prod" data-msg="${E(m.id)}">${fwd}<span class="lbl small">${m.mine ? 'You recommended a friend' : 'Recommended a friend'}</span>${q}
      <div class="contact-card"><span class="avatar big" data-av="${E(c.id)}">${E(ctx.soc.initials(c.name))}</span><span class="n"><b>${E(c.name)}</b><span class="small muted">User ID: ${E(c.handle || '')}</span></span></div>
      ${m.text ? `<div class="note">${mentionHtml(m.text, m, conv)}</div>` : ''}${act}${meta}</div>${chips}</div>`;
  }
  if (m.kind === 'product' && m.best) {
    const b = m.best, save = ctx.soc.saveOf(b);
    const card = `<a class="chat-prod" href="#/p/${enc(b.id)}">${thumb(b)}<span class="n"><b>${E(m.product.name)}</b>
        <span class="small"><span class="ret ${b.retailer}">${RET[b.retailer] || b.retailer}</span> <b class="num">${money(b.effective)}</b>${b.was && save ? ` <s class="muted num">${money(b.was)}</s>` : ''}</span>
        ${save ? `<span class="save-line num">Save ${money(save)}</span>` : ''}${m.stores > 1 ? `<span class="small muted">Cheapest of ${m.stores} stores today</span>` : ''}</span></a>`;
    const add = m.mine ? '' : `<button type="button" class="chat-add" data-heart="${E(b.id)}"><span class="off">＋ Add to My List</span><span class="on">✓ On your list</span></button>`;
    const pc = rx.counts || {};
    const REACT = ctx.soc.REACT;
    const reacts = m.mine
      ? (REACT.some(([k]) => pc[k]) ? `<div class="their-react">${REACT.filter(([k]) => pc[k]).map(([k, e, label]) => `${e} ${isGroup ? pc[k] + ' ' : ''}${label.toLowerCase()}`).join(' · ')}</div>` : '')
      : `<div class="reacts">${REACT.map(([k, e, label]) => `<button type="button" class="react ${rx.mine === k ? 'on' : ''}" data-react="${k}" data-msg="${E(m.id)}" aria-pressed="${rx.mine === k}">${e} ${label}${isGroup && pc[k] ? ` · ${pc[k]}` : ''}</button>`).join('')}</div>`;
    ctx.state.products?.set(b.id, b);
    const bub = `<div class="bubble prod" data-msg="${E(m.id)}">${fwd}<span class="lbl small">${m.mine ? 'You shared' : isGroup ? 'Shared with the group' : 'Shared with you'}</span>${q}${card}${m.text ? `<div class="note">${mentionHtml(m.text, m, conv)}</div>` : ''}${add}${meta}</div>`;
    // Others' deals: a forward button beside the card, to pass it on to another friend or group in one tap.
    const row = m.mine ? bub : `<div class="bwrap">${bub}<button type="button" class="fwd-quick" data-fwd="${E(m.id)}" aria-label="Forward this deal">${ICON.forward}</button></div>`;
    return `<div class="msg ${side}">${name}${row}${chips}${reacts}</div>`;
  }
  if (m.kind === 'gif' && m.gif) {
    const g = m.gif, w = g.sticker ? 150 : 220, h = Math.round((w * g.h) / g.w);
    // When the small panel picture is known (just sent), it shows underneath until the full one has loaded.
    const under = g.preview && g.preview !== g.url ? ` style="background:url('${E(g.preview)}') center/contain no-repeat" onload="this.style.background='none'"` : '';
    const img = `<img class="gif-img" src="${E(g.url)}" width="${w}" height="${h}" alt="${E(g.title || (g.sticker ? 'Sticker' : 'GIF'))}" loading="lazy" draggable="false"${under}>`;
    return `<div class="msg ${side}">${name}<div class="bubble gifm ${g.sticker ? 'stk' : ''} ${q ? 'hasq' : ''} ${m.pending ? 'pending' : ''}" data-msg="${E(m.id)}">${fwd}${q}${img}${meta}</div>${chips}</div>`;
  }
  return `<div class="msg ${side}">${name}<div class="bubble" data-msg="${E(m.id)}">${fwd}${q}<span class="txt">${mentionHtml(m.text, m, conv)}</span>${meta}</div>${chips}</div>`;
}

/** The quoted message inside a reply. A shared product shows as its whole card; tap jumps to it. */
function quoteHtml(qt) {
  const { RET, money, thumb } = ctx;
  if (qt.card) {
    const b = qt.card.best, save = ctx.soc.saveOf(b);
    return `<button type="button" class="quote qcard ${qt.mine ? 'mine' : ''}" data-quote="${E(qt.id)}"><b>${E(qt.from)}</b>
      <span class="qprod">${thumb(b)}<span class="n"><span class="nm">${E(qt.card.product.name)}</span>
        <span class="small"><span class="ret ${b.retailer}">${RET[b.retailer] || b.retailer}</span> <b class="num">${money(b.effective)}</b>${b.was && save ? ` <s class="muted num">${money(b.was)}</s>` : ''}</span>
        ${save ? `<span class="save-line num">Save ${money(save)}</span>` : ''}</span></span>
      ${qt.note ? `<span class="qnote">${E(qt.note)}</span>` : ''}</button>`;
  }
  if (qt.gif) return `<button type="button" class="quote qgif ${qt.mine ? 'mine' : ''}" data-quote="${E(qt.id)}"><span class="qt"><b>${E(qt.from)}</b><span>${E(qt.text)}</span></span><img src="${E(qt.gif.url)}" alt=""></button>`;
  return `<button type="button" class="quote ${qt.mine ? 'mine' : ''}" data-quote="${E(qt.id)}"><b>${E(qt.from)}</b><span>${E(qt.text)}</span></button>`;
}

function whoReacted(m) {
  if (!m) return;
  const by = (m.reactions?.by || []).filter((b) => QUICK.includes(b.emoji));
  ctx.sheet(`<h3>Reactions</h3><div class="card list-rows">${by.map((b) => `<div class="r"><span class="n"><b>${E(b.name)}</b></span><span style="font-size:22px">${b.emoji}</span></div>`).join('') || '<p class="muted">No reactions</p>'}</div>`);
}

function infoSheet(m, readers, isGroup) {
  const read = readers.filter((r) => r.readAt && r.readAt >= m.createdAt);
  const delivered = readers.filter((r) => !read.includes(r) && r.seenAt && r.seenAt >= m.createdAt);
  const waiting = readers.filter((r) => !read.includes(r) && !delivered.includes(r));
  const sec = (t, list, f) => (list.length ? `<h4 class="pick-h">${t}</h4><div class="card list-rows">${list.map((r) => `<div class="r"><span class="n"><b>${E(r.name)}</b></span><span class="small muted">${f(r)}</span></div>`).join('')}</div>` : '');
  ctx.sheet(`<h3>Message info</h3><p class="small muted">Sent ${dayLabel(m.createdAt)} ${hhmm(m.createdAt)}${m.editedAt ? ` · edited ${hhmm(m.editedAt)}` : ''}</p>
    ${sec(`<span class="ticks read">✓✓</span> Read${isGroup ? ' by' : ''}`, read, (r) => `${dayLabel(r.readAt)} ${hhmm(r.readAt)}`)}
    ${sec('<span class="ticks">✓✓</span> Delivered', delivered, () => '')}
    ${sec('<span class="ticks">✓</span> Sent, not delivered yet', waiting, () => '')}`);
}

/** Forward a message to up to 5 chats. */
async function forwardSheet(m, fromKey) {
  const { api, toast } = ctx;
  const d = listCache || await api('/api/conv').catch(() => ({ chats: [] }));
  const chats = d.chats.filter((c) => !c.gone);
  ctx.sheet(`<h3>Forward to…</h3><form id="fw-f"><div class="card list-rows friends-pick">${chats.map((c) => `<label class="r friend">${c.kind === 'group' ? groupAv(c.group?.id) : `<span class="avatar" data-av="${E(c.key)}">${E(ctx.soc.initials(c.title))}</span>`}<span class="n"><b>${E(c.title)}</b>${c.key === fromKey ? '<span class="small muted">This chat</span>' : ''}</span><input type="checkbox" name="to" value="${E(c.key)}"></label>`).join('')}</div>
    <button class="btn" style="width:100%;margin-top:8px" disabled>Choose up to 5 chats</button></form>`);
  const f = $('#fw-f');
  const btn = f.querySelector('button');
  f.addEventListener('change', () => {
    const n = f.querySelectorAll('input[name=to]:checked').length;
    btn.disabled = !n || n > 5;
    btn.textContent = !n ? 'Choose up to 5 chats' : n > 5 ? 'Up to 5 chats at a time' : `Forward to ${n} chat${n === 1 ? '' : 's'}`;
  });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const to = [...f.querySelectorAll('input[name=to]:checked')].map((x) => x.value).slice(0, 5);
    btn.disabled = true;
    const payload = m.kind === 'product' ? { product_id: m.product.id, text: m.text || '' } : m.kind === 'contact' ? { contact_id: m.contact.id, text: m.text || '' } : m.kind === 'gif' ? { gif: m.gif } : { text: m.text };
    let ok = 0;
    for (const k of to) { try { await api(`/api/conv/${enc(k)}`, { method: 'POST', body: { ...payload, forwarded: true } }); ok++; convCache.delete(k); } catch (err) { toast(err.message); } }
    $('#sheet').hidden = true; listCache = null;
    if (ok) toast(ok === 1 ? 'Forwarded' : `Forwarded to ${ok} chats`);
  };
}

function approvalsSheet(conv, after) {
  const g = conv.group;
  ctx.sheet(`<h3>Waiting for your approval</h3><div class="card list-rows">${(g.approvals || []).map((a) => `<div class="r" data-inv="${E(a.id)}"><span class="avatar" data-av="${E(a.userId || '')}">${E(ctx.soc.initials(a.name))}</span><span class="n"><b>${E(a.name)}</b><span class="small muted">Added by ${E(a.by || 'a member')}</span></span>
      <button class="btn small" data-ok="1">Approve</button><button class="btn small light" data-ok="0">Decline</button></div>`).join('')}</div>
    <p class="small muted">If someone asked to be asked first, they get an invitation after you approve.</p>`);
  $('#sheet .list-rows').onclick = async (e) => {
    const b = e.target.closest('[data-ok]');
    if (!b) return;
    const row = b.closest('[data-inv]');
    try {
      const r = await ctx.api(`/api/groups/${enc(g.id)}/invites/${enc(row.dataset.inv)}`, { method: 'POST', body: { approve: b.dataset.ok === '1' } });
      ctx.toast(r.status === 'added' ? 'Approved · they’re in' : r.status === 'invited' ? 'Approved · they’ll join once they accept' : 'Declined');
      g.approvals = g.approvals.filter((a) => a.id !== row.dataset.inv);
      row.remove();
      if (!g.approvals.length) $('#sheet').hidden = true;
      after?.();
    } catch (err) { ctx.toast(err.message); }
  };
}

function gonePage(key, gone) {
  const { app } = ctx;
  document.body.classList.remove('on-chat');
  app.innerHTML = `<div class="chat-head"><span class="avatar grp gone" aria-hidden="true">👥</span><div class="t"><b>${E(gone.title)}</b></div></div>
    <div class="empty gone-box"><b>${gone.reason === 'dissolved' ? 'This group was dissolved' : 'You were removed from this group'}</b>
      ${gone.reason === 'dissolved' ? `${E(gone.by || 'The owner')} dissolved the group. Its messages are no longer available.` : `${E(gone.by || 'The owner')} removed you. You can't see the group's messages any more.`}
      <p><button class="btn danger-solid" id="gone-del">Delete chat</button></p></div>`;
  $('#gone-del').onclick = () => deleteChat({ key, kind: 'group', gone: gone.reason, name: gone.title });
}

// ---------- chat info ----------
export async function infoPage(key) {
  const { app, api, toast } = ctx;
  app.innerHTML = '<p class="muted">Loading…</p>';
  let d;
  try { d = await api(`/api/conv/${enc(key)}?after=${enc(new Date().toISOString())}&full=1`); } catch (e) { app.innerHTML = `<div class="empty"><b>Can't open</b>${E(e.message)}</div>`; return; }
  if (d.gone) { gonePage(key, d.gone); return; }
  const conv = d.conv, isGroup = conv.kind === 'group', g = conv.group;
  const reload = () => { convCache.delete(key); listCache = null; infoPage(key); };
  const muteLabel = conv.muted ? (conv.mutedUntil?.startsWith('9999') ? 'Muted · always' : `Muted until ${dayLabel(conv.mutedUntil)} ${hhmm(conv.mutedUntil)}`) : 'Notifications on';
  const row = (p) => `<div class="r friend" data-pid="${E(p.id)}"><span class="avatar" data-av="${E(p.id)}">${E(ctx.soc.initials(p.name))}</span><span class="n"><b>${E(p.name)}${p.owner ? ' <span class="owner-tag">Owner</span>' : ''}</b><span class="small muted">User ID: ${E(p.handle || '')}</span></span>${ctx.soc.groupMemberAction(p, g.id)}${g.isOwner && p.status !== 'self' ? `<button type="button" class="linkbtn small" data-manage="${E(p.id)}" aria-label="Manage ${E(p.name)}">•••</button>` : ''}</div>`;
  app.innerHTML = `<div class="info-head">${isGroup ? (g.isOwner ? `<button type="button" class="g-photo" id="i-photo" aria-label="Group photo">${groupAv(g.id, 'huge')}<span class="ph-cam">${CAM}</span></button>` : groupAv(g.id, 'huge')) : `<span class="avatar huge" data-av="${E(key)}">${E(ctx.soc.initials(conv.title))}</span>`}
      <h1>${E(conv.title)}</h1><p class="small muted">${isGroup ? `Group · ${g.members.length} people` : `User ID: ${E(conv.friend.handle || '')}`}</p>
      <div class="info-actions">
        <a class="ia" href="${hashOf(key)}"><span>💬</span>Chat</a>
        <button class="ia" id="i-mute"><span>${conv.muted ? '🔕' : '🔔'}</span>${conv.muted ? 'Unmute' : 'Mute'}</button>
        <button class="ia" id="i-pin"><span>📌</span>${conv.pinned ? 'Unpin' : 'Pin'}</button>
        ${isGroup ? '<button class="ia" id="i-add"><span>➕</span>Add</button>' : '<button class="ia" id="i-group"><span>👥</span>Group</button>'}
      </div><p class="small muted">${muteLabel}</p>${isGroup ? '' : '<div id="i-badges"></div>'}</div>
    <div class="sec-head"><h2>Shared deals</h2></div><div id="deals"><p class="small muted">Loading…</p></div>
    ${isGroup ? `
      ${g.isOwner && g.approvals?.length ? `<button class="g-approve" id="i-approve">👋 ${g.approvals.length} waiting for your approval</button>` : ''}
      <div class="sec-head"><h2>${g.members.length} people</h2></div><div class="card list-rows grp-members">${g.members.map(row).join('')}</div>
      <div class="card menu" style="margin-top:12px">
        ${g.notice || g.isOwner ? `<button data-act="notice"><span class="ic">📌</span><span>Group notice<span class="sub">${g.notice ? E(g.notice.text) : 'Pinned at the top for everyone'}</span></span></button>` : ''}
        ${g.isOwner ? '<button data-act="rename"><span class="ic">✏️</span><span>Rename group<span class="sub">Everyone in the group sees the new name</span></span></button>' : ''}
        ${g.isOwner ? `<button data-act="photo"><span class="ic">🖼️</span><span>Group photo<span class="sub">${g.avatar ? 'Change or remove it' : 'Add a photo everyone sees'}</span></span></button>` : ''}
        ${g.isOwner ? `<label class="menu-toggle"><span class="ic">✅</span><span>I approve new members<span class="sub">People that members add join only after you say yes</span></span><input type="checkbox" id="i-approve-tg" ${g.approveInvites ? 'checked' : ''}></label>` : ''}
        <button data-act="clear"><span class="ic">🧹</span><span>Clear chat<span class="sub">Delete its messages for you. You stay in the group</span></span></button>
        <button data-act="leave"><span class="ic">🚪</span><span>Leave group<span class="sub">You stop getting its messages</span></span></button>
        ${g.isOwner ? '<button data-act="dissolve" class="danger"><span class="ic">💥</span><span>Dissolve group<span class="sub">Everyone is taken out and the messages are deleted</span></span></button>' : ''}
      </div>` : `
      <div class="card menu" style="margin-top:12px">
        <button data-act="recommend"><span class="ic">🤝</span><span>Recommend ${E(conv.title)} to a friend</span></button>
        <button data-act="clear"><span class="ic">🧹</span><span>Clear chat<span class="sub">Delete the messages for you</span></span></button>
        <button data-act="report"><span class="ic">🚩</span><span>Report ${E(conv.title)}</span></button>
        <button data-act="block" class="danger"><span class="ic">⛔</span><span>Block ${E(conv.title)}<span class="sub">Ends the chat. They can't message or add you</span></span></button>
      </div>`}`;
  if (!isGroup && conv.friend?.id) ctx.badges?.().then((m) => m.friendShowcase(document.getElementById('i-badges'), conv.friend.id)).catch(() => {});
  const soc = ctx.soc;
  $('#i-mute').onclick = () => (conv.muted ? setPrefs(key, { mute: null }, 'Unmuted', reload) : muteSheet(key, reload));
  $('#i-pin').onclick = () => setPrefs(key, { pin: !conv.pinned }, conv.pinned ? 'Unpinned' : 'Pinned', reload);
  $('#i-add')?.addEventListener('click', () => soc.addPeopleSheet(g, reload));
  $('#i-group')?.addEventListener('click', () => soc.newGroupSheet(conv.friend));
  $('#i-approve')?.addEventListener('click', () => approvalsSheet(conv, reload));
  $('#i-approve-tg')?.addEventListener('change', async (e) => {
    try { await api(`/api/groups/${enc(g.id)}/settings`, { method: 'PUT', body: { approveInvites: e.target.checked } }); toast(e.target.checked ? 'You approve new members' : 'Members can add people directly'); convCache.delete(key); }
    catch (err) { toast(err.message); e.target.checked = !e.target.checked; }
  });
  $('.grp-members')?.addEventListener('click', (e) => {
    const mg = e.target.closest('[data-manage]');
    if (mg) { soc.personSheet(g, g.members.find((x) => x.id === mg.dataset.manage), reload); return; }
    const b = e.target.closest('[data-befriend]');
    if (b && !b.disabled) { b.disabled = true; soc.befriendMember(g.id, g.members.find((x) => x.id === b.dataset.befriend), reload); }
  });
  const act = (a, f) => $(`[data-act=${a}]`)?.addEventListener('click', f);
  act('notice', () => (g.isOwner ? soc.noticeSheet(g, reload) : ctx.sheet(`<h3>📌 Group notice</h3><p>${E(g.notice.text)}</p>`)));
  act('rename', () => soc.renameSheet(g, reload));
  // Group photo (owner): pick, crop and upload as for a profile photo.
  const pickGroupPhoto = () => {
    const f = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
    f.onchange = () => { const file = f.files?.[0]; if (file) ctx.cropPhoto(file, { url: `/api/groups/${enc(g.id)}/avatar`, title: 'Group photo', done: (v) => { ctx.setAvatar(`g:${g.id}`, v); ctx.toast('Group photo saved'); reload(); } }).catch((e) => ctx.toast(e.message)); };
    f.click();
  };
  const groupPhoto = () => {
    if (!g.avatar) { pickGroupPhoto(); return; }
    const close = ctx.sheet(`<h3>Group photo</h3><div class="card menu"><button data-gp="pick"><span class="ic">🖼️</span><span>Choose a new photo</span></button><button data-gp="del" class="danger"><span class="ic">🗑️</span><span>Remove photo<span class="sub">The group goes back to 👥</span></span></button></div>`);
    $('#sheet [data-gp=pick]').onclick = () => { close(); pickGroupPhoto(); };
    $('#sheet [data-gp=del]').onclick = async () => {
      try { await api(`/api/groups/${enc(g.id)}/avatar`, { method: 'DELETE' }); ctx.setAvatar(`g:${g.id}`, ''); close(); ctx.toast('Group photo removed'); reload(); } catch (e) { ctx.toast(e.message); }
    };
  };
  act('photo', groupPhoto);
  $('#i-photo')?.addEventListener('click', groupPhoto);
  act('recommend', () => soc.recommendSheet(conv.friend));
  act('report', () => soc.reportSheet(conv.friend));
  act('clear', () => deleteChat({ key, kind: conv.kind, gone: '', name: conv.title, count: isGroup ? g.members.length : '' }));
  act('block', async () => {
    if (!confirm(`Block ${conv.title}? The chat ends and they can't send you messages or requests.`)) return;
    try { await api(`/api/friends/${enc(conv.friend.id)}/block`, { method: 'POST' }); soc.invalidate(); forget(key); listCache = null; toast('Blocked'); window.fwGo('#/chats', { replace: true }); } catch (e) { toast(e.message); }
  });
  act('leave', async () => {
    const heir = g.isOwner && g.members.some((m) => m.status !== 'self');
    const alone = g.members.length <= 1;
    if (!confirm(alone ? `Leave “${g.title}”? You're the only one left, so leaving dissolves the group and deletes all its messages.` : `Leave “${g.title}”? You can be added back by a member.${heir ? ' Ownership passes to the person who has been in the group longest — or make someone owner first.' : ''}`)) return;
    try { const r = await api(`/api/groups/${enc(g.id)}/leave`, { method: 'POST' }); soc.invalidate(); forget(key); listCache = null; toast(r.dissolved ? 'Group dissolved' : 'You left the group'); window.fwGo('#/chats', { replace: true }); } catch (e) { toast(e.message); }
  });
  act('dissolve', async () => {
    if (!confirm(`Dissolve “${g.title}”? Everyone is taken out of the group and all its messages are deleted. This can't be undone.`)) return;
    try { await api(`/api/groups/${enc(g.id)}`, { method: 'DELETE' }); soc.invalidate(); forget(key); listCache = null; toast('Group dissolved'); window.fwGo('#/chats', { replace: true }); } catch (e) { toast(e.message); }
  });
  // Shared deals: every product shared here, newest first, with today's best price. In a group, the owner can swipe
  // a deal left to remove it for everyone (it leaves the chat; replies quoting it say it was removed).
  const deals = await api(`/api/conv/${enc(key)}/products`).catch(() => ({ items: [] }));
  const el = $('#deals');
  if (!el) return;
  const owner = isGroup && g.isOwner;
  const { RET, money, thumb, ago } = ctx;
  // Same row as My List: photo, name, store (+ special badge), who shared it and when; price, was price and saving
  // on the right; the heart adds it to My List.
  const dealRow = (it) => {
    const b = it.best, save = ctx.soc.saveOf(b);
    ctx.state.products?.set(b.id, b);
    ctx.state.products?.set(it.product.id, it.product);
    const badge = b.special ? (b.promoType === 'half_price' ? '<span class="badge b-half">½ PRICE</span>' : '<span class="badge b-promo">Special</span>') : '';
    const row = `<div class="r item">
      <a href="#/p/${enc(b.id)}" class="li-thumb" tabindex="-1" aria-hidden="true">${thumb(it.product.image ? it.product : b)}</a>
      <a href="#/p/${enc(b.id)}" class="n" style="text-decoration:none"><div>${E(it.product.name)}</div>
        <div class="small"><span class="ret ${b.retailer}">${RET[b.retailer] || b.retailer}</span> ${badge}</div>
        <div class="vline">Shared by ${E(it.by)} · ${ago(it.at)}</div></a>
      <div style="text-align:right"><div class="num" style="font-weight:800">${money(b.effective)}</div>${b.was && save ? `<div class="small muted num" style="text-decoration:line-through">${money(b.was)}</div>` : ''}${save ? `<div class="save-line num">Save ${money(save)}</div>` : ''}</div>
      ${ctx.heart(b)}
    </div>`;
    return owner ? `<div class="swipe" data-pid="${E(it.product.id)}" data-name="${E(it.product.name)}"><button type="button" class="swipe-del" tabindex="-1" aria-label="Remove ${E(it.product.name)}">${ctx.TRASH}</button>${row}</div>` : row;
  };
  el.innerHTML = deals.items.length ? `<div class="card"><div class="list-rows" id="deals-rows">${deals.items.map(dealRow).join('')}</div></div>
      <p class="small muted" style="margin:6px 2px 0">${deals.items.length} product${deals.items.length === 1 ? '' : 's'} shared here · today's best price${owner ? ' · swipe left to remove one' : ''}</p>`
    : '<p class="small muted">Nothing shared here yet. Tap ＋ in the chat to share a product from My List.</p>';
  if (owner && deals.items.length) ctx.bindSwipe($('#deals-rows'), (w, close) => {
    let done = false;
    ctx.sheet(`<div class="confirm"><b>Remove this deal from the group?</b><span class="small muted">${E(w.dataset.name)} · It is deleted from the chat for everyone. Replies that quoted it will say it was removed by the group owner.</span>
      <div class="row"><button class="btn light" id="no" style="flex:1">Keep it</button><button class="btn danger-solid" id="yes" style="flex:1">Remove</button></div><div class="err" id="e"></div></div>`, (sh, closeSheet) => {
      $('#no', sh).onclick = closeSheet;
      $('#yes', sh).onclick = async () => {
        try {
          await api(`/api/groups/${enc(g.id)}/deals/${enc(w.dataset.pid)}`, { method: 'DELETE' });
          done = true; closeSheet(); toast('Deal removed'); convCache.delete(key); listCache = null; reload();
        } catch (x) { $('#e', sh).textContent = x.message; }
      };
    }, () => { if (!done) close(w); });
  });
}

// ---------- Settings → Privacy ----------
export async function privacyPage() {
  const { app, api, toast } = ctx;
  app.innerHTML = '<h1>Privacy</h1><p class="muted">Loading…</p>';
  const p = await api('/api/privacy').catch(() => ({ groupConsent: false }));
  app.innerHTML = `<h1>Privacy</h1><div class="card menu">
    <label class="menu-toggle"><span class="ic">👥</span><span>Ask me before I'm added to a group<span class="sub">When a friend adds you to a group, you get an invitation and join only if you accept. Off: you're added straight away.</span></span><input type="checkbox" id="pv-gc" ${p.groupConsent ? 'checked' : ''}></label></div>
    <p class="small muted" style="margin-top:10px">Only friends can message you. You can block or report anyone from their chat.</p>`;
  $('#pv-gc').onchange = async (e) => {
    try { await api('/api/privacy', { method: 'PUT', body: { groupConsent: e.target.checked } }); toast('Saved'); } catch (err) { toast(err.message); e.target.checked = !e.target.checked; }
  };
}

// ---------- stickers and GIFs (GIPHY, through /api/giphy) ----------
const RECENT_KEY = 'fw-gif-recent';
const recentGifs = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; } };
const rememberGif = (g) => { try { localStorage.setItem(RECENT_KEY, JSON.stringify([g, ...recentGifs().filter((x) => x.id !== g.id)].slice(0, 24))); } catch { /* private mode */ } };
let gifTab = 'stickers';
// Panel answers kept for 5 minutes in memory: reopening the panel or switching tabs is instant. Trending stickers
// are fetched quietly when a chat opens, so the panel is usually ready before it is tapped.
const gifMem = new Map();
async function gifFetch(type, q, offset) {
  const k = `${type}|${q}|${offset}`, hit = gifMem.get(k);
  if (hit && Date.now() - hit.at < 5 * 60e3) return hit.r;
  const r = await ctx.api(`/api/giphy?type=${type}&q=${enc(q)}&offset=${offset}`);
  gifMem.set(k, { r, at: Date.now() });
  return r;
}

/** The sticker panel: Stickers / GIFs, search, recently sent; tap one to send it. */
function gifSheet(onPick) {
  const close = ctx.sheet(`<div class="gif-top"><div class="gif-tabs" role="tablist">
      <button type="button" role="tab" data-t="stickers">Stickers</button><button type="button" role="tab" data-t="gifs">GIFs</button></div>
      <input type="search" class="gif-q" placeholder="Search GIPHY" enterkeyhint="search" autocomplete="off" aria-label="Search stickers and GIFs"></div>
    <div id="gif-body"></div>
    <div class="gif-attr">Powered by <b>GIPHY</b></div>`, null);
  const panel = $('#sheet .panel');
  panel.classList.add('gif-panel');
  const body = $('#gif-body'), q = $('.gif-q');
  let seq = 0, offset = 0, items = [], timer;
  const cell = (g) => `<button type="button" class="gif-cell" data-id="${E(g.id)}" aria-label="${E(g.title || 'Send')}"><img src="${E(g.preview || g.url)}" alt="" loading="lazy" decoding="async" style="aspect-ratio:${g.w}/${g.h}"></button>`;
  const grid = (list) => `<div class="gif-grid ${gifTab}">${list.map(cell).join('')}</div>`;
  const load = async (more) => {
    const my = ++seq;
    if (!more) { offset = 0; items = []; body.innerHTML = '<p class="muted small gif-msg">Loading…</p>'; }
    try {
      const r = await gifFetch(gifTab, q.value.trim(), offset);
      if (my !== seq) return;
      items = [...items, ...r.items.map((g) => ({ ...g, sticker: gifTab === 'stickers' }))];
      offset += r.items.length;
      const rec = !q.value.trim() ? recentGifs().filter((g) => !!g.sticker === (gifTab === 'stickers')) : [];
      body.innerHTML = (rec.length ? `<h4 class="pick-h">Recently sent</h4>${grid(rec)}<h4 class="pick-h">Trending</h4>` : '')
        + (items.length ? grid(items) : `<p class="muted small gif-msg">Nothing found for “${E(q.value.trim())}”</p>`)
        + (r.more ? '<button type="button" class="linkbtn gif-more">More</button>' : '');
    } catch (err) { if (my === seq) body.innerHTML = `<p class="muted small gif-msg">${E(err.message)}</p>`; }
  };
  const tabs = () => panel.querySelectorAll('[data-t]').forEach((b) => { b.classList.toggle('on', b.dataset.t === gifTab); b.setAttribute('aria-selected', b.dataset.t === gifTab); });
  panel.querySelector('.gif-tabs').onclick = (e) => { const b = e.target.closest('[data-t]'); if (!b || b.dataset.t === gifTab) return; gifTab = b.dataset.t; tabs(); load(); };
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => load(), 450); });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); q.blur(); load(); } });
  body.onclick = (e) => {
    if (e.target.closest('.gif-more')) { e.target.closest('.gif-more').remove(); load(true); return; }
    const c = e.target.closest('.gif-cell');
    if (!c) return;
    const g = [...items, ...recentGifs()].find((x) => x.id === c.dataset.id);
    if (!g) return;
    new Image().src = g.url; // start loading the full-size picture while the message is sent
    rememberGif(g); close(); onPick(g);
  };
  tabs(); load();
}

// ---------- group photos (5 Dec) ----------
// A group shows 👥 until its owner adds a group photo ("g:<id>" in the photo store).
const CAM = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
const groupAv = (id, cls = '') => `<span class="avatar grp ${cls}" ${id ? `data-av="g:${E(id)}"` : ''} aria-hidden="true"><i class="em">👥</i></span>`;
