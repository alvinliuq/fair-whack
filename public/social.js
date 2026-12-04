// Fair Whack — friends and sharing (stage 7).
// Me → Friends: your User ID and QR code, scan a friend's code, add by User ID, requests, friends.
// Me → My account: name to be seen and User ID. Shared with you: products friends sent.
// Friends are added only when the other person accepts. Friends can't see each other's lists or profile.
let ctx;
export function init(c) { ctx = c; }

const $ = (s, el = document) => el.querySelector(s);
const ORIGIN = location.origin;
const addLink = (code) => `${ORIGIN}/#/add/${encodeURIComponent(code)}`;

// QR codes: small libraries copied in at deploy time (public/vendor), loaded only when needed.
const libs = {};
function loadScript(src, global) {
  if (window[global]) return Promise.resolve(window[global]);
  if (!libs[src]) libs[src] = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.async = true;
    s.onload = () => (window[global] ? res(window[global]) : rej(new Error('not loaded')));
    s.onerror = () => rej(new Error('not loaded'));
    document.head.append(s);
  });
  return libs[src];
}
async function qrSvg(text) {
  const qrcode = await loadScript('/vendor/qrcode.js', 'qrcode');
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
}

// ---------- the Me menu (top right, every page) ----------
export async function meSheet() {
  const { state, esc, sheet } = ctx;
  const s = await socialData().catch(() => null);
  const badge = (n) => (n ? `<span class="pill">${n}</span>` : '');
  sheet(`<div class="me-head"><span class="avatar big">${esc(initials(state.me.name))}</span><div><b>${esc(state.me.name)}</b>${s ? `<div class="small muted">User ID: ${esc(s.me.handle)}</div>` : ''}</div></div>
    <div id="me-badges"></div>
    <div class="card menu">
      <a href="#/account"><span class="ic">👤</span><span>My account<span class="sub">Name and User ID</span></span></a>
      <a href="#/profile"><span class="ic">📋</span><span>My profile<span class="sub">You and your family, fuel, bills</span></span></a>
      <a href="#/chats"><span class="ic">💬</span><span>Chats ${badge(s?.unreadChats)}<span class="sub">Messages and products from friends</span></span></a>
      <a href="#/friends"><span class="ic">🧑‍🤝‍🧑</span><span>My friends ${badge(s?.incoming.length)}<span class="sub">Your QR code · add friends · requests</span></span></a>
      <a href="#/shared"><span class="ic">🎁</span><span>Shared with you<span class="sub">Products your friends sent</span></span></a>
      <a href="#/following"><span class="ic">🏷️</span><span>Brands you follow<span class="sub">Their current deals · unfollow</span></span></a>
      ${state.me.isAdmin ? '<a href="#/admin"><span class="ic">🛠️</span><span>Admin<span class="sub">Spend, data runs, match review, testers</span></span></a>' : ''}
      <button id="me-out"><span class="ic">↩︎</span><span>Sign out</span></button>
    </div>`, null, () => ctx.markMe(false));
  ctx.markMe(true);
  $('#me-out').onclick = ctx.logout;
  ctx.badges?.().then((m) => m.meCard(document.getElementById('me-badges'))).catch(() => {});
  document.getElementById('me-badges')?.addEventListener('click', () => { $('#sheet').hidden = true; });
  document.querySelectorAll('#sheet .menu a').forEach((a) => a.addEventListener('click', () => { $('#sheet').hidden = true; }));
}

export const initials = (n) => String(n || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

/** Unread chat messages (shared products included) badge the Chats button; friend requests badge the Me button. */
export async function refreshBadge() {
  const s = await socialData(true).catch(() => null);
  const set = (id, n, label) => { const b = $(id); if (b) { b.dataset.count = n ? String(n) : ''; b.setAttribute('aria-label', n ? `${label}, ${n} new` : label); } };
  set('#chat-btn', s ? (s.unreadChats ?? s.unseenShares ?? 0) : 0, 'Chats');
  set('#me-btn', s ? s.incoming.length : 0, 'Me');
  // The same count on the Home Screen icon (unread chats + friend requests); cleared when there is nothing new.
  if (s && navigator.setAppBadge) {
    const n = (s.unreadChats ?? s.unseenShares ?? 0) + s.incoming.length;
    (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
  }
  return s;
}

let cache = null, cacheAt = 0;
export async function socialData(fresh) {
  if (!fresh && cache && Date.now() - cacheAt < 15000) return cache;
  cache = await ctx.api('/api/social'); cacheAt = Date.now();
  return cache;
}
export const invalidate = () => { cache = null; };

// ---------- Friends ----------
export async function friendsPage() {
  const { app, esc, api, toast } = ctx;
  app.innerHTML = '<h1>My friends</h1><p class="muted">Loading…</p>';
  const s = await socialData(true);
  const person = (p, actions) => `<div class="r friend"><span class="avatar">${esc(initials(p.name))}</span><span class="n"><b>${esc(p.name)}</b><span class="small muted">User ID: ${esc(p.handle || '')}</span></span>${actions}</div>`;
  app.innerHTML = `<h1>My friends</h1>
    <p class="lead">Share good finds with friends. Friends see only what you share with them, never your lists or profile.</p>
    <div class="card qr-card">
      <div id="qr" class="qr" aria-label="Your friend QR code"></div>
      <div class="qr-t"><b>User ID: ${esc(s.me.handle)}</b><span class="small muted">Friends scan this code, or add you by your User ID. You'll be asked before anyone is added.</span>
        <div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap"><button class="btn small" id="scan">Scan a friend's code</button><button class="btn small light" id="byname">Add by User ID</button><button class="btn small light" id="sharecode">Send my link</button></div></div>
    </div>
    <div id="pymk"></div>
    ${s.incoming.length ? `<h2>Requests</h2><div class="card list-rows">${s.incoming.map((p) => person(p, `<button class="btn small" data-accept="${esc(p.id)}">Accept</button><button class="btn small light" data-decline="${esc(p.id)}">Decline</button>`)).join('')}</div>` : ''}
    <h2>Your friends ${s.friends.length ? `<span class="small muted">${s.friends.length}</span>` : ''}</h2>
    ${s.friends.length ? `<div class="card list-rows">${s.friends.map((p) => person(p, `<a class="btn small light" href="#/chat/${encodeURIComponent(p.id)}">Chat</a><button class="linkbtn small" data-manage="${esc(p.id)}" data-name="${esc(p.name)}">Manage</button>`)).join('')}</div>`
      : '<div class="empty"><b>No friends yet</b>Show your QR code to someone, or add them by User ID.</div>'}
    ${s.outgoing.length ? `<h2>Waiting for them to accept</h2><div class="card list-rows">${s.outgoing.map((p) => person(p, `<button class="linkbtn small" data-decline="${esc(p.id)}">Cancel</button>`)).join('')}</div>` : ''}
    ${s.blocked.length ? `<h2>Blocked</h2><div class="card list-rows">${s.blocked.map((p) => person(p, `<button class="linkbtn small" data-decline="${esc(p.id)}">Unblock</button>`)).join('')}</div>` : ''}
    <p class="small muted center" style="margin-top:16px"><button class="linkbtn small" id="newcode">Make a new QR code</button> · the old code and link stop working.</p>`;
  suggestions($('#pymk'), () => { invalidate(); friendsPage(); refreshBadge(); });
  qrSvg(addLink(s.me.code)).then((svg) => { $('#qr').innerHTML = svg; }).catch(() => { $('#qr').innerHTML = `<div class="small muted center">QR code unavailable here.<br>User ID: <b>${esc(s.me.handle)}</b></div>`; });
  const done = (msg) => { invalidate(); toast(msg); friendsPage(); refreshBadge(); };
  app.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.dataset.accept) { await api(`/api/friends/${encodeURIComponent(b.dataset.accept)}/accept`, { method: 'POST' }); done('Friend added'); }
      else if (b.dataset.decline) { await api(`/api/friends/${encodeURIComponent(b.dataset.decline)}`, { method: 'DELETE' }); done('Done'); }
      else if (b.dataset.manage) manageSheet(b.dataset.manage, b.dataset.name, done);
      else if (b.id === 'scan') scanFriend();
      else if (b.id === 'byname') byNameSheet();
      else if (b.id === 'sharecode') shareMyLink(s.me);
      else if (b.id === 'newcode' && confirm('Make a new QR code? Your current code and link will stop working.')) { await api('/api/social/code/new', { method: 'POST' }); done('New QR code ready'); }
    } catch (err) { toast(err.message); }
  };
}

function manageSheet(id, name, done) {
  const { sheet, esc, api, toast } = ctx;
  sheet(`<h3>${esc(name)}</h3><div class="card menu">
      <a href="#/chat/${encodeURIComponent(id)}"><span class="ic">💬</span><span>Chat<span class="sub">Messages and shared products</span></span></a>
      <button data-act="recommend"><span class="ic">🤝</span><span>Recommend to a friend<span class="sub">Send ${esc(name)}'s card to other friends</span></span></button>
      <button data-act="remove"><span class="ic">➖</span><span>Remove friend<span class="sub">You can add each other again later</span></span></button>
      <button data-act="block"><span class="ic">⛔</span><span>Block<span class="sub">They can't send you requests or products</span></span></button></div>`);
  document.querySelectorAll('#sheet [data-act]').forEach((b) => (b.onclick = async () => {
    if (b.dataset.act === 'recommend') { recommendSheet({ id, name }); return; }
    try {
      if (b.dataset.act === 'remove') await api(`/api/friends/${encodeURIComponent(id)}`, { method: 'DELETE' });
      else await api(`/api/friends/${encodeURIComponent(id)}/block`, { method: 'POST' });
      $('#sheet').hidden = true; done(b.dataset.act === 'remove' ? 'Removed' : 'Blocked');
    } catch (e) { toast(e.message); }
  }));
}

async function shareMyLink(me) {
  const url = addLink(me.code);
  const text = `Add me on Fair Whack (User ID: ${me.handle})`;
  try {
    if (navigator.share) await navigator.share({ title: 'Fair Whack', text, url });
    else { await navigator.clipboard.writeText(`${text}: ${url}`); ctx.toast('Link copied'); }
  } catch { /* closed */ }
}

function byNameSheet() {
  const { sheet } = ctx;
  sheet(`<h3>Add by User ID</h3><form id="byname-f" class="row" style="gap:8px"><input name="h" placeholder="Their User ID" autocapitalize="none" autocomplete="off" required style="flex:1"><button class="btn">Find</button></form><div id="byname-r"></div>`);
  $('#byname-f').onsubmit = (e) => { e.preventDefault(); confirmPerson({ handle: e.target.h.value.trim() }, $('#byname-r')); };
  setTimeout(() => $('#byname-f input')?.focus(), 50);
}

/** Show who it is, then send the request (also used for scanned codes and opened links). */
async function confirmPerson(who, el) {
  const { api, esc, toast } = ctx;
  el.innerHTML = '<p class="muted">Looking…</p>';
  try {
    const r = await api(`/api/social/lookup?${who.code ? `code=${encodeURIComponent(who.code)}` : `handle=${encodeURIComponent(who.handle)}`}`);
    const msg = { friends: 'You are already friends.', requested: 'Request sent. Waiting for them to accept.', they_requested: 'They asked to be your friend.', you_blocked: 'You blocked this person.' }[r.status];
    el.innerHTML = `<div class="card list-rows"><div class="r friend"><span class="avatar">${esc(initials(r.person.name))}</span><span class="n"><b>${esc(r.person.name)}</b><span class="small muted">User ID: ${esc(r.person.handle)}</span></span></div></div>
      ${msg ? `<p class="small muted">${msg}</p>` : ''}
      ${['none', 'they_requested'].includes(r.status) ? `<button class="btn" id="send-req" style="width:100%">${r.status === 'they_requested' ? 'Accept' : 'Send friend request'}</button>` : ''}`;
    const b = $('#send-req', el);
    if (b) b.onclick = async () => {
      try {
        const res = await api('/api/friends/request', { method: 'POST', body: who.code ? { code: who.code } : { handle: who.handle } });
        invalidate();
        toast(res.status === 'friends' ? `You and ${r.person.name} are now friends` : `Request sent to ${r.person.name}`);
        $('#sheet').hidden = true;
        if (location.hash.startsWith('#/friends')) friendsPage(); else window.fwGo('#/friends');
      } catch (e) { toast(e.message); }
    };
  } catch (e) { el.innerHTML = `<p class="small">${esc(e.message)}</p>`; }
}

/** Opened from a scanned link or a "Send my link" message: #/add/<code>. */
export async function addPage(code) {
  ctx.app.innerHTML = '<h1>Add a friend</h1><div id="addr"></div>';
  await confirmPerson({ code }, $('#addr'));
}

// Camera scanner for friend codes (works inside the installed app, where the phone's camera app would open the browser instead).
async function scanFriend() {
  const { toast } = ctx;
  let jsQR;
  try { jsQR = await loadScript('/vendor/jsQR.js', 'jsQR'); } catch { toast('The scanner is not available here. Add them by User ID instead.'); return; }
  if (!navigator.mediaDevices?.getUserMedia) { toast('This browser can\'t open the camera. Add them by User ID instead.'); return; }
  const ov = document.createElement('div');
  ov.className = 'scanner';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-label', 'Scan a friend code');
  ov.innerHTML = `<video playsinline muted autoplay></video><div class="shade"><div class="frame square"></div></div>
    <div class="top"><b>Scan a friend's code</b><button class="x scan-close" aria-label="Close">✕</button></div>
    <div class="bottom"><p class="hint">Point at your friend's Fair Whack QR code (Me → Friends on their phone)</p></div>`;
  document.body.append(ov);
  let stream, stop = false;
  const close = () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); ov.remove(); };
  $('.scan-close', ov).onclick = close;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } }); }
  catch { close(); toast('The camera could not start. Add them by User ID instead.'); return; }
  const v = $('video', ov);
  v.srcObject = stream; await v.play().catch(() => {});
  const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
  const tick = () => {
    if (stop) return;
    if (v.videoWidth) {
      const w = 480, h = Math.round(480 * v.videoHeight / v.videoWidth);
      c.width = w; c.height = h; g.drawImage(v, 0, 0, w, h);
      const r = jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
      const m = r?.data && r.data.match(/#\/add\/([A-Za-z0-9_-]+)/);
      if (m) { close(); window.fwGo(`#/add/${m[1]}`); return; }
    }
    requestAnimationFrame(tick);
  };
  tick();
}

// ---------- My account ----------
export async function accountPage() {
  const { app, esc, api, toast, state } = ctx;
  const s = await socialData(true);
  const signIn = state.me.id.replace(/^[ud]:/, '').replace(/-/g, ' ');
  app.innerHTML = `<h1>My account</h1>
    <form class="card acc-form" id="acc">
      <div class="field"><label for="acc-name">Name to be seen</label><input id="acc-name" name="name" value="${esc(state.me.name)}" maxlength="40" required>
        <span class="hint">What friends see. You still sign in with “${esc(signIn)}” and the invite code.</span></div>
      <div class="field"><label for="acc-id">User ID</label><input id="acc-id" name="handle" value="${esc(s.me.handle)}" maxlength="20" autocapitalize="none" autocomplete="off" spellcheck="false" required>
        <span class="hint">3–20 letters, numbers, dots or underscores. Friends type it to add you.</span></div>
      <div class="acc-actions"><button class="btn">Save</button></div>
    </form>`;
  $('#acc').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      if (f.name.value.trim() !== state.me.name) { const r = await api('/api/social/name', { method: 'PUT', body: { name: f.name.value } }); state.me.name = r.name; }
      if (f.handle.value.trim().replace(/^@/, '').toLowerCase() !== s.me.handle) await api('/api/social/handle', { method: 'PUT', body: { handle: f.handle.value } });
      invalidate(); toast('Saved');
    } catch (err) { toast(err.message); }
  };
}

// ---------- share a product ----------
export async function shareSheet(p) {
  const { sheet, esc, api, toast, RET, money } = ctx;
  const s = await socialData().catch(() => null);
  const link = `${ORIGIN}/#/p/${encodeURIComponent(p.id)}`;
  sheet(`<h3>Share</h3><p class="small muted" style="margin-top:-4px">${esc(p.name)} · ${RET[p.retailer]} ${money(p.effective ?? p.price)}</p>
    ${s?.friends.length ? `<form id="share-f">
      ${s.groups?.length ? `<h4 class="pick-h">Groups</h4><div class="card list-rows friends-pick">${s.groups.map((g) => `<label class="r friend"><span class="avatar grp" aria-hidden="true">👥</span><span class="n"><b>${esc(g.title)}</b><span class="small muted">${g.count} people</span></span><input type="checkbox" name="grp" value="${esc(g.id)}"></label>`).join('')}</div><h4 class="pick-h">Friends</h4>` : ''}
      <div class="card list-rows friends-pick">${s.friends.map((f) => `<label class="r friend"><span class="avatar">${esc(initials(f.name))}</span><span class="n"><b>${esc(f.name)}</b><span class="small muted">@${esc(f.handle)}</span></span><input type="checkbox" name="to" value="${esc(f.id)}"></label>`).join('')}</div>
      <input name="note" maxlength="200" placeholder="Add a note (optional)" style="width:100%;margin:8px 0">
      <button class="btn" style="width:100%">${s.groups?.length ? 'Send' : 'Send to friends'}</button></form>`
      : '<div class="empty" style="margin:0 0 8px"><b>No friends yet</b><a href="#/friends">Add friends</a> to share products with them.</div>'}
    <div id="share-outside" class="share-outside">
      <h4>Share outside Fair Whack</h4>
      <img id="share-prev" class="share-prev" alt="The card your friends will see" hidden>
      <p id="share-status" class="small muted">Making your card…</p>
      <div class="share-ways">
        <button class="btn light" id="share-link" disabled><b>Send a link</b><span>iMessage · WhatsApp · Messenger</span></button>
        <button class="btn light" id="share-poster" disabled><b>Make a poster</b><span>WeChat · RED</span></button>
      </div>
      <p class="small muted" style="margin:8px 0 0">Shows the deal at ${esc(RET[p.retailer])} with today’s date. Friends who join from it, scan the poster or tap Add on its page send you a friend request.</p>
    </div>`);
  const f = $('#share-f');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    const to = [...f.querySelectorAll('input[name=to]:checked')].map((x) => x.value);
    const grps = [...f.querySelectorAll('input[name=grp]:checked')].map((x) => x.value);
    if (!to.length && !grps.length) { toast(s.groups?.length ? 'Choose a group or a friend' : 'Choose at least one friend'); return; }
    // Sending can take a few seconds (push to each friend): ignore further taps until it's done.
    const btn = f.querySelector('button');
    if (btn.disabled) return;
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const r = to.length ? await api('/api/shares', { method: 'POST', body: { product_id: p.id, to, note: f.note.value } }) : { sent: 0 };
      for (const g of grps) await api(`/api/groups/${encodeURIComponent(g)}`, { method: 'POST', body: { product_id: p.id, text: f.note.value } });
      // Show the result on the button for a moment so the tap visibly did something, then close.
      const n = r.sent + grps.length;
      btn.textContent = n === 1 ? 'Sent ✓' : !grps.length ? `Sent to ${r.sent} friends ✓` : !r.sent ? `Sent to ${grps.length} groups ✓` : `Sent to ${n} chats ✓`;
      setTimeout(() => { $('#sheet').hidden = true; }, 900);
    } catch (err) { toast(err.message); btn.disabled = false; btn.textContent = 'Send'; }
  };
  prepareOutside(p);
}

// ---------- share outside the app (3 Dec): link card or poster ----------
// The link and both pictures are made when the sheet opens, so the tap on a button can open the phone's share
// panel straight away (iPhone only allows that right after a tap). The card is uploaded before anything is sent:
// iMessage, WhatsApp and Messenger read it from the link's page when the message is written.
async function prepareOutside(p) {
  const { api, toast } = ctx;
  const box = $('#share-outside');
  const bLink = $('#share-link'), bPoster = $('#share-poster');
  let ready = null, posterUrl = null;
  const job = (async () => {
    const link = await api('/api/share-links', { method: 'POST', body: { product_id: p.id } });
    const { makePictures, toBlob } = await import('/share-card.js?v=2');
    const pics = await makePictures(link, { loadQr: () => loadScript('/vendor/qrcode.js', 'qrcode') });
    if (!link.hasCard) await api(`/api/share-links/${encodeURIComponent(link.id)}/card`, { method: 'PUT', body: { dataUrl: pics.card.toDataURL('image/jpeg', 0.86) } });
    const poster = await toBlob(pics.poster);
    return { link, card: pics.card, poster };
  })();
  job.then((r) => {
    ready = r;
    if (!box?.isConnected) return;
    $('#share-prev').src = r.card.toDataURL('image/jpeg', 0.8);
    $('#share-prev').hidden = false;
    $('#share-status').textContent = r.link.snapshot.price == null ? 'We couldn’t confirm today’s price, so the card shows no price.' : '';
    bLink.disabled = false; bPoster.disabled = false;
  }).catch((e) => { if (box?.isConnected) $('#share-status').textContent = e.message || 'Could not make the card'; });

  bLink.onclick = async () => {
    const r = ready || await job.catch(() => null);
    if (!r) return;
    const s = r.link.snapshot;
    const text = `${s.name} at ${s.store}`;
    try {
      if (navigator.share) await navigator.share({ title: s.name, text, url: r.link.url });
      else { await navigator.clipboard.writeText(r.link.url); toast('Link copied'); }
    } catch { /* closed */ }
  };
  bPoster.onclick = async () => {
    const r = ready || await job.catch(() => null);
    if (!r?.poster) return;
    const file = new File([r.poster], 'fair-whack-deal.jpg', { type: 'image/jpeg' });
    try {
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return; }
    } catch (e) { if (e?.name === 'AbortError') return; }
    // No sharing of pictures here (most computers): show it to save.
    posterUrl = posterUrl || URL.createObjectURL(r.poster);
    ctx.sheet(`<h3>Your poster</h3><p class="small muted" style="margin-top:-4px">Press and hold the poster to save it, then send it in WeChat or post it on RED.</p>
      <img src="${posterUrl}" alt="Poster for ${ctx.esc(r.link.snapshot.name)}" style="width:100%;border-radius:12px;display:block">
      <a class="btn light" style="width:100%;margin-top:10px" href="${posterUrl}" download="fair-whack-deal.jpg">Save the poster</a>`);
  };
}

// ---------- Shared with you ----------
export async function sharedPage() {
  const { app, esc, api, toast, RET, money, thumb, heart, ago } = ctx;
  app.innerHTML = '<h1>Shared with you</h1><p class="muted">Loading…</p>';
  const d = await api('/api/shares');
  app.innerHTML = `<h1>Shared with you</h1>
    ${d.shares.length ? `<div class="card list-rows shared-list">${d.shares.map((s) => `<div class="r share ${s.seen ? '' : 'new'}">
        <a class="share-main" href="#/p/${encodeURIComponent(s.best.id)}">${thumb(s.best)}<span class="n"><b>${esc(s.product.name)}</b>
          <span class="small"><span class="ret ${s.best.retailer}">${RET[s.best.retailer]}</span> <b class="num">${money(s.best.effective)}</b>${s.stores > 1 ? ` <span class="muted">· cheapest of ${s.stores} stores</span>` : ''}</span>
          <span class="small muted">From <span class="from-chat" data-chat="${esc(s.from.id)}">${esc(s.from.name)}</span> · ${ago(s.sharedAt)}${s.note ? ` · “${esc(s.note)}”` : ''}</span></span></a>
        ${heart(s.best)}<button class="linkbtn small" data-del="${esc(s.id)}" aria-label="Remove">✕</button></div>`).join('')}</div>`
      : '<div class="empty"><b>Nothing shared yet</b>When friends share a product with you, it shows up here.</div>'}`;
  app.onclick = async (e) => {
    const c = e.target.closest('[data-chat]');
    if (c) { e.preventDefault(); window.fwGo(`#/chat/${encodeURIComponent(c.dataset.chat)}`); return; }
    const b = e.target.closest('[data-del]');
    if (!b) return;
    e.preventDefault();
    try { await api(`/api/shares/${encodeURIComponent(b.dataset.del)}`, { method: 'DELETE' }); b.closest('.r').remove(); } catch (err) { toast(err.message); }
  };
  if (d.shares.some((s) => !s.seen)) api('/api/shares/seen', { method: 'POST' }).then(() => { invalidate(); refreshBadge(); }).catch(() => {});
}

/** Home: "Shared with you" rail (only when something was shared). */
export async function homeRail(el) {
  const { api, esc, tile } = ctx;
  const d = await api('/api/shares').catch(() => ({ shares: [] }));
  const recent = d.shares.slice(0, 12);
  if (!recent.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="sec-head"><h2>Shared with you</h2><a href="#/shared">See all ›</a></div>
    <div class="rail" tabindex="0" aria-label="Products friends shared, swipe for more">${recent.map((s) => `<div class="shared-tile">${tile(s.best)}<div class="from small ${s.seen ? 'muted' : ''}">${s.seen ? '' : '<b class="dot"></b>'}From ${esc(s.from.name)}${s.note ? `: “${esc(s.note)}”` : ''}</div></div>`).join('')}</div>`;
}

// ---------- Chats (social loop P1, 3 Dec) ----------
// Me → Chats: one chat per friend. Shared products are messages: add to your list in one tap, react
// (👍 good deal · 🛒 want it · ✅ bought it). The sharer sees when their find goes onto your list.
export const REACT = [['like', '👍', 'Good deal'], ['want', '🛒', 'Want it'], ['bought', '✅', 'Bought it']];
const REACT_SAID = { like: 'thinks it’s a good deal', want: 'wants it too', bought: 'bought it' };
export const saveOf = (p) => (p?.was && p.effective != null && p.was > p.effective ? p.was - p.effective : 0);

/** People you may know (friends page and chats page). */
export async function suggestions(el, changed) {
  const { api, esc, toast } = ctx;
  if (!el) return;
  const d = await api('/api/friends/suggestions').catch(() => ({ people: [] }));
  if (!d.people.length || !el.isConnected) { el.innerHTML = ''; return; }
  const why = (p) => (p.introducedBy ? `Recommended by ${p.introducedBy}` : p.openedMine ? 'Opened a deal you shared' : p.openedTheirs ? 'Shared a deal you opened' : `${p.mutual} mutual friend${p.mutual === 1 ? '' : 's'}`);
  el.innerHTML = `<div class="sec-head"><h2>People you may know</h2></div>
    <div class="rail pymk" tabindex="0" aria-label="People you may know, swipe for more">${d.people.map((p) => `<div class="pymk-card" data-id="${esc(p.id)}">
      <button class="x" data-hide="${esc(p.id)}" aria-label="Not now">✕</button>
      <span class="avatar big">${esc(initials(p.name))}</span><b>${esc(p.name)}</b><span class="small muted">${esc(why(p))}</span>
      <button class="btn small" data-add="${esc(p.id)}">Add friend</button></div>`).join('')}</div>`;
  el.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    e.stopPropagation();
    try {
      if (b.dataset.hide) { await api(`/api/friends/suggestions/${encodeURIComponent(b.dataset.hide)}/hide`, { method: 'POST' }); b.closest('.pymk-card').remove(); if (!el.querySelector('.pymk-card')) el.innerHTML = ''; }
      else if (b.dataset.add) {
        const r = await api(`/api/friends/suggestions/${encodeURIComponent(b.dataset.add)}/add`, { method: 'POST' });
        toast(r.status === 'friends' ? 'You are now friends' : 'Request sent');
        changed?.();
      }
    } catch (err) { toast(err.message); }
  };
}

export async function chatsPage() {
  const { app, esc, api, ago } = ctx;
  app.innerHTML = '<h1>Chats</h1><p class="muted">Loading…</p>';
  const d = await api('/api/chats');
  // Count real friends (a deleted chat is hidden from the list but the friend is still there).
  const friendCount = (await socialData().catch(() => null))?.friends?.length ?? d.chats.filter((c) => c.friend).length;
  app.innerHTML = `<div class="row chats-head"><h1>Chats</h1><span class="spacer"></span>${friendCount >= 2 ? '<button class="btn small" id="newgroup">＋ New group</button>' : ''}</div>
    ${d.chats.length ? `<div class="card list-rows chats">${d.chats.map((c) => `<div class="swipe" ${c.group ? `data-group="${esc(c.group.id)}" data-name="${esc(c.group.title)}"` : `data-friend="${esc(c.friend.id)}" data-name="${esc(c.friend.name)}"`}><button type="button" class="swipe-del" tabindex="-1" aria-label="Delete chat with ${esc(c.group ? c.group.title : c.friend.name)}">${ctx.TRASH}</button><a class="r chat-row ${c.unread ? 'new' : ''}" href="${c.group ? `#/group/${encodeURIComponent(c.group.id)}` : `#/chat/${encodeURIComponent(c.friend.id)}`}">
        ${c.group ? '<span class="avatar grp" aria-hidden="true">👥</span>' : `<span class="avatar">${esc(initials(c.friend.name))}</span>`}
        <span class="n"><span class="top"><b>${esc(c.group ? c.group.title : c.friend.name)}</b>${c.last ? `<span class="small muted">${ago(c.last.at)}</span>` : ''}</span>
          <span class="small ${c.unread ? '' : 'muted'} last">${c.last ? esc(c.last.text) : 'Say hi, or share a find'}</span></span>
        ${c.unread ? `<span class="pill">${c.unread}</span>` : ''}</a></div>`).join('')}</div>`
      : '<div class="empty"><b>No chats yet</b>Add friends to chat and share good finds. <a href="#/friends">Add friends</a></div>'}
    <div id="pymk"></div>
    <p class="small muted center" style="margin-top:14px">Only friends can message you. <a href="#/friends">My friends</a></p>`;
  suggestions($('#pymk'), () => { invalidate(); chatsPage(); });
  $('#newgroup')?.addEventListener('click', () => newGroupSheet());
  // Swipe a chat left → delete. 1:1: gone from the list (and its history, for me) until either of us sends something
  // new. Group: you leave it (a group left with fewer than 2 people is dissolved).
  const list = $('.chats');
  if (list) ctx.bindSwipe(list, (w, close) => {
    const { sheet, toast } = ctx;
    const grp = w.dataset.group, name = w.dataset.name;
    let done = false;
    sheet(`<div class="confirm"><b>${grp ? `Delete “${esc(name)}” and leave the group?` : `Delete your chat with ${esc(name)}?`}</b>
      <span class="small muted">${grp ? 'The group and its messages leave your Chats. A member can add you back.' : `All messages and shared products in this chat are deleted for you. It shows again if you or ${esc(name)} send something new.`}</span>
      <div class="row"><button class="btn light" id="no" style="flex:1">Cancel</button><button class="btn danger-solid" id="yes" style="flex:1">Delete</button></div><div class="err" id="e"></div></div>`, (sh, closeSheet) => {
      $('#no', sh).onclick = closeSheet;
      $('#yes', sh).onclick = async () => {
        try {
          if (grp) await api(`/api/groups/${encodeURIComponent(grp)}/leave`, { method: 'POST' });
          else await api(`/api/chats/${encodeURIComponent(w.dataset.friend)}`, { method: 'DELETE' });
          done = true; closeSheet(); toast('Chat deleted'); invalidate(); refreshBadge(); chatsPage();
        } catch (x) { $('#e', sh).textContent = x.message; }
      };
    }, () => { if (!done) close(w); });
  });
}

let poll = null;
function stopPoll() { if (poll) { clearInterval(poll); poll = null; } }
addEventListener('fw:navigate', stopPoll);

export async function chatPage(friendId) {
  const { app, esc, api, toast, state } = ctx;
  stopPoll();
  app.innerHTML = '<p class="muted">Loading…</p>';
  let d;
  try { d = await api(`/api/chats/${encodeURIComponent(friendId)}?read=1`); }
  catch (e) { app.innerHTML = `<div class="empty"><b>Can't open this chat</b>${esc(e.message)}<p><a href="#/friends">My friends</a></p></div>`; return; }
  const hash = location.hash;
  const friend = d.friend;
  const msgs = new Map(d.messages.map((m) => [m.id, m]));
  let lastAt = d.now, theirReadAt = d.theirReadAt, more = d.more;
  app.innerHTML = `<div class="chat-head"><span class="avatar">${esc(initials(friend.name))}</span><div class="t"><b>${esc(friend.name)}</b><span class="small muted">User ID: ${esc(friend.handle || '')}</span></div>
      <button class="linkbtn chat-addp" aria-label="Add people to start a group chat"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6.5 7-6.5s7 2.5 7 6.5"/><path d="M19 8v6M16 11h6"/></svg></button>
      <button class="linkbtn chat-menu" aria-label="More options">•••</button></div>
    <div class="chat-log" id="log" aria-live="polite">${more ? '<button class="linkbtn small older" id="older">Show earlier messages</button>' : ''}<div id="msgs"></div></div>
    <form class="chat-compose" id="compose">
      <button type="button" class="plus" id="pick" aria-label="Share a product from My List">＋</button>
      <textarea name="t" rows="1" maxlength="500" placeholder="Message ${esc(friend.name)}" aria-label="Message"></textarea>
      <button class="send" aria-label="Send"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 20l18-8L3 4v6l12 2-12 2z"/></svg></button>
    </form>`;
  document.body.classList.add('on-chat');
  addEventListener('fw:navigate', () => document.body.classList.remove('on-chat'), { once: true });
  const box = $('#msgs');
  const nearBottom = () => window.innerHeight + window.scrollY >= document.body.scrollHeight - 120;
  const draw = (keepScroll) => {
    const atBottom = !keepScroll || nearBottom();
    const list = [...msgs.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const lastMine = [...list].reverse().find((m) => m.mine && !m.deleted && m.kind !== 'added');
    let prev = null;
    box.innerHTML = list.map((m) => {
      const gap = !prev || Date.parse(m.createdAt) - Date.parse(prev.createdAt) > 3600e3 ? `<div class="chat-time">${when(m.createdAt)}</div>` : '';
      prev = m;
      const seen = m === lastMine && theirReadAt && theirReadAt >= m.createdAt ? '<div class="seen">Seen</div>' : '';
      return gap + bubble(m, friend) + seen;
    }).join('');
    ctx.refreshHearts?.();
    if (atBottom) requestAnimationFrame(() => window.scrollTo(0, document.body.scrollHeight));
  };
  draw();
  const markRead = () => api(`/api/chats/${encodeURIComponent(friendId)}?after=${encodeURIComponent(new Date().toISOString())}&read=1`).then(() => { invalidate(); refreshBadge(); }).catch(() => {});
  markRead();
  // While the chat is open: new messages every 4 seconds (and when the app comes back to the front).
  const tick = async () => {
    if (location.hash !== hash || document.hidden) return;
    try {
      const r = await api(`/api/chats/${encodeURIComponent(friendId)}?after=${encodeURIComponent(lastAt)}&read=1`);
      if (location.hash !== hash) return;
      let changed = r.theirReadAt !== theirReadAt;
      lastAt = r.now; theirReadAt = r.theirReadAt;
      for (const m of r.messages) { if (!msgs.has(m.id)) changed = true; msgs.set(m.id, m); }
      for (const [id, rx] of Object.entries(r.reactions || {})) { const m = msgs.get(id); if (m && (m.reactions.mine !== rx.mine || m.reactions.theirs !== rx.theirs)) { m.reactions = rx; changed = true; } }
      for (const m of msgs.values()) if (m.reactions.theirs && !r.reactions?.[m.id] && Date.parse(m.createdAt) > Date.now() - 14 * 86400e3) { m.reactions.theirs = null; changed = true; }
      if (r.messages.length) { draw(true); if (r.messages.some((m) => !m.mine)) { invalidate(); refreshBadge(); } }
      else if (changed) draw(true);
    } catch { /* offline: try again next tick */ }
  };
  poll = setInterval(tick, 4000);
  const ta = $('#compose textarea');
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(120, ta.scrollHeight) + 'px'; };
  ta.addEventListener('input', grow);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover: hover)').matches) { e.preventDefault(); $('#compose').requestSubmit(); } });
  const send = async (payload) => {
    const r = await api(`/api/chats/${encodeURIComponent(friendId)}`, { method: 'POST', body: payload });
    msgs.set(r.message.id, r.message); draw();
  };
  $('#compose').onsubmit = async (e) => {
    e.preventDefault();
    const text = ta.value.trim();
    if (!text) return;
    const btn = $('#compose .send');
    if (btn.disabled) return;
    btn.disabled = true;
    try { await send({ text }); ta.value = ''; grow(); } catch (err) { toast(err.message); } finally { btn.disabled = false; ta.focus(); }
  };
  $('#pick').onclick = () => {
    ctx.sheet(`<div class="card menu">
      <button data-act="prod"><span class="ic">🛒</span><span>Share a product<span class="sub">From My List</span></span></button>
      <button data-act="friend"><span class="ic">🤝</span><span>Recommend a friend<span class="sub">Send ${esc(friend.name)} a friend's card</span></span></button></div>`);
    $('#sheet [data-act=prod]').onclick = () => pickFromList(friend, async (ids, note) => { for (const id of ids) await send({ product_id: id }); if (note.trim()) await send({ text: note }); });
    $('#sheet [data-act=friend]').onclick = () => pickFriend(friend, (c, note) => send({ contact_id: c, text: note }));
  };
  $('.chat-menu').onclick = () => chatMenu(friend);
  $('.chat-addp').onclick = () => newGroupSheet(friend);
  $('#older')?.addEventListener('click', async (e) => {
    const first = [...msgs.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    const r = await api(`/api/chats/${encodeURIComponent(friendId)}?before=${encodeURIComponent(first.createdAt)}`).catch((err) => { toast(err.message); return null; });
    if (!r) return;
    for (const m of r.messages) msgs.set(m.id, m);
    if (!r.more) e.target.remove();
    const h = document.body.scrollHeight;
    draw(true);
    window.scrollTo(0, document.body.scrollHeight - h);
  });
  $('#log').onclick = async (e) => {
    const rb = e.target.closest('[data-react]');
    if (rb) {
      e.preventDefault();
      const m = msgs.get(rb.dataset.msg);
      const emoji = m.reactions.mine === rb.dataset.react ? null : rb.dataset.react;
      try { await api(`/api/chat-messages/${encodeURIComponent(m.id)}/react`, { method: 'POST', body: { emoji } }); m.reactions.mine = emoji; draw(true); } catch (err) { toast(err.message); }
      return;
    }
    const ab = e.target.closest('[data-addc]');
    if (ab) {
      e.preventDefault();
      if (ab.disabled) return;
      ab.disabled = true;
      const m = msgs.get(ab.dataset.addc);
      try {
        const r = await api(`/api/chat-messages/${encodeURIComponent(m.id)}/add-contact`, { method: 'POST' });
        m.contact.status = r.status; invalidate(); draw(true);
        toast(r.status === 'friends' ? `You and ${m.contact.name} are now friends` : `Request sent to ${m.contact.name}`);
      } catch (err) { toast(err.message); ab.disabled = false; }
      return;
    }
    const bub = e.target.closest('.bubble[data-msg]');
    if (bub && !e.target.closest('a, button')) messageMenu(msgs.get(bub.dataset.msg), friend, () => draw(true));
  };
}

// ---------- Group chats (3 Dec) ----------
// Chats → New group: pick 2+ friends (and a name if you like). Anyone in the group can share products, rename it,
// add their own friends, and send other members a friend request. Leaving is from the ••• menu.
// The creator is the owner: sets the group notice (pinned at the top), removes people, and can hand ownership on.
/** "Added 2 · Eve will join once she accepts" */
export function addedText(r, started) {
  const inv = (r.pending || []).filter((p) => p.stage === 'user').map((p) => p.name);
  const own = (r.pending || []).filter((p) => p.stage === 'owner').map((p) => p.name);
  const parts = [];
  if (!started && r.added) parts.push(r.added === 1 ? 'Added' : `Added ${r.added} people`);
  if (started) parts.push('Group started');
  if (own.length) parts.push(`${own.join(', ')} ${own.length === 1 ? 'waits' : 'wait'} for the owner to approve`);
  if (inv.length) parts.push(`${inv.join(', ')} will join once they accept`);
  return parts.join(' · ') || 'Done';
}
export const groupMemberAction = (p, gid) => ({
  none: `<button type="button" class="btn small" data-befriend="${ctx.esc(p.id)}">Add friend</button>`,
  they_requested: `<button type="button" class="btn small" data-befriend="${ctx.esc(p.id)}">Accept</button>`,
  requested: '<span class="small muted">Request sent</span>',
  friends: `<a class="btn small light" href="#/chat/${encodeURIComponent(p.id)}">Chat</a>`,
  self: '<span class="small muted">You</span>',
  you_blocked: '<span class="small muted">Blocked</span>',
}[p.status] || '');

export async function befriendMember(gid, person, after) {
  const { api, toast } = ctx;
  try {
    const r = await api(`/api/groups/${encodeURIComponent(gid)}/members/${encodeURIComponent(person.id)}/friend`, { method: 'POST' });
    person.status = r.status === 'friends' ? 'friends' : 'requested';
    invalidate(); refreshBadge();
    toast(r.status === 'friends' ? `You and ${person.name} are now friends` : `Request sent to ${person.name}`);
    after?.();
  } catch (e) { toast(e.message); }
}

/**
 * Chats → ＋ New group, or (with `withFriend`) the add-people button in a 1:1 chat: that friend is already in,
 * pick at least one more. The 1:1 chat stays as it is; the group is a new chat. More people can be added later.
 */
export async function newGroupSheet(withFriend) {
  const { sheet, esc, api, toast } = ctx;
  const s = await socialData(true).catch(() => null);
  const friends = (s?.friends || []).filter((f) => !withFriend || f.id !== withFriend.id);
  const need = withFriend ? 1 : 2;
  const row = (f, fixed) => `<label class="r friend ${fixed ? 'fixed' : ''}"><span class="avatar">${esc(initials(f.name))}</span><span class="n"><b>${esc(f.name)}</b><span class="small muted">${fixed ? 'In this chat' : `User ID: ${esc(f.handle || '')}`}</span></span><input type="checkbox" ${fixed ? 'checked disabled' : `name="to" value="${esc(f.id)}"`}></label>`;
  sheet(`<h3>${withFriend ? `Add people to a group with ${esc(withFriend.name)}` : 'New group'}</h3>
    ${friends.length >= need ? `<form id="ng-f">
      <input name="name" maxlength="40" placeholder="Group name (optional)" style="width:100%;margin:0 0 8px">
      <label class="row small approve-opt"><input type="checkbox" name="approve"> <span><b>I approve new members</b><br><span class="muted">People that members add join only after you say yes. You can change this later.</span></span></label>
      <div class="card list-rows friends-pick">${withFriend ? row(withFriend, true) : ''}${friends.map((f) => row(f)).join('')}</div>
      <button class="btn" style="width:100%;margin-top:8px" disabled>${withFriend ? 'Choose at least 1 more friend' : 'Choose at least 2 friends'}</button>
      ${withFriend ? `<p class="small muted" style="margin:8px 0 0">This starts a new group chat. Your chat with ${esc(withFriend.name)} stays as it is. You can add more people to the group any time.</p>` : ''}
      <p class="small muted" style="margin:8px 0 0">Everyone in the group sees the messages and products shared there. Members who aren't friends yet can add each other from the group.</p></form>`
      : withFriend ? `<div class="empty" style="margin:0"><b>No other friends yet</b>Add another friend to start a group with ${esc(withFriend.name)}. <a href="#/friends">Add friends</a></div>`
      : '<div class="empty" style="margin:0"><b>Add a couple of friends first</b>A group needs at least 2 of your friends. <a href="#/friends">Add friends</a></div>'}`);
  const f = $('#ng-f');
  if (!f) return;
  const btn = f.querySelector('button');
  f.addEventListener('change', () => {
    const n = f.querySelectorAll('input[name=to]:checked').length + (withFriend ? 1 : 0);
    btn.disabled = n < 2;
    btn.textContent = n < 2 ? (withFriend ? 'Choose at least 1 more friend' : 'Choose at least 2 friends') : `Start group with ${n} friends`;
  });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const members = [...(withFriend ? [withFriend.id] : []), ...[...f.querySelectorAll('input[name=to]:checked')].map((x) => x.value)];
    if (members.length < 2 || btn.dataset.busy) return;
    btn.dataset.busy = '1'; btn.disabled = true;
    try {
      const r = await api('/api/groups', { method: 'POST', body: { members, name: f.name.value, approveInvites: f.approve.checked } });
      invalidate(); $('#sheet').hidden = true;
      if (r.pending?.length) toast(addedText({ added: r.added, pending: r.pending }, true));
      window.fwGo(`#/group/${encodeURIComponent(r.id)}`);
    } catch (err) { toast(err.message); delete btn.dataset.busy; btn.disabled = false; }
  };
}

export async function groupPage(gid) {
  const { app, esc, api, toast } = ctx;
  stopPoll();
  app.innerHTML = '<p class="muted">Loading…</p>';
  let d;
  try { d = await api(`/api/groups/${encodeURIComponent(gid)}?read=1`); }
  catch (e) { app.innerHTML = `<div class="empty"><b>Can't open this group</b>${esc(e.message)}<p><a href="#/chats">Chats</a></p></div>`; return; }
  const hash = location.hash;
  let group = d.group;
  const msgs = new Map(d.messages.map((m) => [m.id, m]));
  let lastAt = d.now;
  app.innerHTML = `<div class="chat-head"><span class="avatar grp" aria-hidden="true">👥</span>
      <button type="button" class="t grp-title" aria-label="Group name and members"><b id="gtitle"></b><span class="small muted" id="gcount"></span></button>
      <button class="linkbtn chat-menu" aria-label="Group options">•••</button></div>
    <button type="button" class="grp-notice" id="gnotice" hidden></button>
    <div class="chat-log" id="log" aria-live="polite">${d.more ? '<button class="linkbtn small older" id="older">Show earlier messages</button>' : ''}<div id="msgs"></div></div>
    <form class="chat-compose" id="compose">
      <button type="button" class="plus" id="pick" aria-label="Share a product or add people">＋</button>
      <textarea name="t" rows="1" maxlength="500" placeholder="Message the group" aria-label="Message"></textarea>
      <button class="send" aria-label="Send"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 20l18-8L3 4v6l12 2-12 2z"/></svg></button>
    </form>`;
  document.body.classList.add('on-chat');
  addEventListener('fw:navigate', () => document.body.classList.remove('on-chat'), { once: true });
  const head = () => {
    $('#gtitle').textContent = group.title; $('#gcount').textContent = `${group.members.length} people${group.isOwner ? ' · tap to rename' : ''}`;
    const n = $('#gnotice');
    n.hidden = !group.notice && !group.isOwner;
    n.classList.toggle('empty', !group.notice);
    n.innerHTML = group.notice ? `<span class="pin" aria-hidden="true">📌</span><span class="txt"><b>Group notice</b> ${esc(group.notice.text)}</span>`
      : '<span class="pin" aria-hidden="true">📌</span><span class="txt">Add a group notice</span>';
  };
  head();
  const box = $('#msgs');
  const nearBottom = () => window.innerHeight + window.scrollY >= document.body.scrollHeight - 120;
  const draw = (keepScroll) => {
    const atBottom = !keepScroll || nearBottom();
    const list = [...msgs.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    let prev = null;
    box.innerHTML = list.map((m) => {
      const gap = !prev || Date.parse(m.createdAt) - Date.parse(prev.createdAt) > 3600e3 ? `<div class="chat-time">${when(m.createdAt)}</div>` : '';
      // The sender's name shows on the first of a run of their messages.
      const showName = !m.mine && m.kind !== 'event' && (gap || !prev || prev.from?.id !== m.from.id || prev.kind === 'event');
      prev = m;
      return gap + groupBubble(m, showName);
    }).join('');
    ctx.refreshHearts?.();
    if (atBottom) requestAnimationFrame(() => window.scrollTo(0, document.body.scrollHeight));
  };
  draw();
  invalidate(); refreshBadge();
  const tick = async () => {
    if (location.hash !== hash || document.hidden) return;
    try {
      const r = await api(`/api/groups/${encodeURIComponent(gid)}?after=${encodeURIComponent(lastAt)}&read=1`);
      if (location.hash !== hash) return;
      lastAt = r.now;
      let changed = r.group.title !== group.title || r.group.members.length !== group.members.length || r.group.ownerId !== group.ownerId;
      group = r.group; head();
      for (const m of r.messages) { if (!msgs.has(m.id)) changed = true; msgs.set(m.id, m); }
      for (const m of msgs.values()) {
        if (Date.parse(m.createdAt) < Date.now() - 14 * 86400e3 || !m.reactions) continue;
        const rx = r.reactions?.[m.id] || { mine: null, counts: {} };
        if (JSON.stringify(rx) !== JSON.stringify(m.reactions)) { m.reactions = rx; changed = true; }
      }
      if (changed) draw(true);
      if (r.messages.some((m) => !m.mine)) { invalidate(); refreshBadge(); }
    } catch (e) { if (e.message && /not in this group/.test(e.message)) { stopPoll(); window.fwGo('#/chats', { replace: true }); } }
  };
  poll = setInterval(tick, 4000);
  const ta = $('#compose textarea');
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(120, ta.scrollHeight) + 'px'; };
  ta.addEventListener('input', grow);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover: hover)').matches) { e.preventDefault(); $('#compose').requestSubmit(); } });
  const send = async (payload) => {
    const r = await api(`/api/groups/${encodeURIComponent(gid)}`, { method: 'POST', body: payload });
    msgs.set(r.message.id, r.message); draw();
  };
  $('#compose').onsubmit = async (e) => {
    e.preventDefault();
    const text = ta.value.trim();
    if (!text) return;
    const btn = $('#compose .send');
    if (btn.disabled) return;
    btn.disabled = true;
    try { await send({ text }); ta.value = ''; grow(); } catch (err) { toast(err.message); } finally { btn.disabled = false; ta.focus(); }
  };
  const reload = () => tick();
  $('#pick').onclick = () => {
    ctx.sheet(`<div class="card menu">
      <button data-act="prod"><span class="ic">🛒</span><span>Share a product<span class="sub">From My List</span></span></button>
      <button data-act="add"><span class="ic">➕</span><span>Add people<span class="sub">Bring more of your friends in</span></span></button></div>`);
    $('#sheet [data-act=prod]').onclick = () => pickFromList(group, async (ids, note) => { for (const id of ids) await send({ product_id: id }); if (note.trim()) await send({ text: note }); });
    $('#sheet [data-act=add]').onclick = () => addPeopleSheet(group, reload);
  };
  $('.grp-title').onclick = () => (group.isOwner ? renameSheet(group, reload) : groupMenu(group, reload));
  $('#gnotice').onclick = () => (group.isOwner ? noticeSheet(group, reload) : ctx.sheet(`<h3>📌 Group notice</h3><p style="white-space:pre-wrap">${esc(group.notice?.text || '')}</p>
    <p class="small muted">${group.notice?.by ? `From ${esc(group.notice.by)} · ` : ''}${group.notice?.at ? when(group.notice.at) : ''}</p>`));
  $('.chat-menu').onclick = () => groupMenu(group, reload);
  $('#older')?.addEventListener('click', async (e) => {
    const first = [...msgs.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    const r = await api(`/api/groups/${encodeURIComponent(gid)}?before=${encodeURIComponent(first.createdAt)}`).catch((err) => { toast(err.message); return null; });
    if (!r) return;
    for (const m of r.messages) msgs.set(m.id, m);
    if (!r.more) e.target.remove();
    const h = document.body.scrollHeight;
    draw(true);
    window.scrollTo(0, document.body.scrollHeight - h);
  });
  $('#log').onclick = async (e) => {
    const rb = e.target.closest('[data-react]');
    if (rb) {
      e.preventDefault();
      const m = msgs.get(rb.dataset.msg);
      const old = m.reactions.mine;
      const emoji = old === rb.dataset.react ? null : rb.dataset.react;
      try {
        await api(`/api/chat-messages/${encodeURIComponent(m.id)}/react`, { method: 'POST', body: { emoji } });
        const c = m.reactions.counts;
        if (old) c[old] = Math.max(0, (c[old] || 1) - 1);
        if (emoji) c[emoji] = (c[emoji] || 0) + 1;
        m.reactions.mine = emoji; draw(true);
      } catch (err) { toast(err.message); }
      return;
    }
    const who = e.target.closest('[data-person]');
    if (who) {
      e.preventDefault();
      const p = group.members.find((x) => x.id === who.dataset.person);
      if (p) personSheet(group, p, reload);
      return;
    }
    const bub = e.target.closest('.bubble[data-msg]');
    if (bub && !e.target.closest('a, button')) {
      const m = msgs.get(bub.dataset.msg);
      if (!m || m.deleted) return;
      if (m.mine) messageMenu(m, { name: 'Everyone in the group' }, () => draw(true));
      else reportSheet(m.from, m.id);
    }
  };
}

function groupBubble(m, showName) {
  const { esc, RET, money, thumb } = ctx;
  if (m.kind === 'event') return `<div class="chat-note">${esc(m.text || '')}</div>`;
  const side = m.mine ? 'me' : 'them';
  const name = showName ? `<button type="button" class="who small" data-person="${esc(m.from.id)}">${esc(m.from.name)}</button>` : '';
  if (m.deleted) return `<div class="msg ${side}">${name}<div class="bubble gone">Message deleted</div></div>`;
  if (m.kind === 'product' && m.best) {
    const b = m.best, save = saveOf(b);
    const card = `<a class="chat-prod" href="#/p/${encodeURIComponent(b.id)}">${thumb(b)}<span class="n"><b>${esc(m.product.name)}</b>
        <span class="small"><span class="ret ${b.retailer}">${RET[b.retailer] || b.retailer}</span> <b class="num">${money(b.effective)}</b>${b.was && save ? ` <s class="muted num">${money(b.was)}</s>` : ''}</span>
        ${save ? `<span class="save-line num">Save ${money(save)}</span>` : ''}${m.stores > 1 ? `<span class="small muted">Cheapest of ${m.stores} stores today</span>` : ''}</span></a>`;
    const add = m.mine ? '' : `<button type="button" class="chat-add" data-heart="${esc(b.id)}"><span class="off">＋ Add to My List</span><span class="on">✓ On your list</span></button>`;
    const counts = m.reactions?.counts || {};
    const reacts = m.mine
      ? (Object.values(counts).some((n) => n) ? `<div class="their-react">${REACT.filter(([k]) => counts[k]).map(([k, e, label]) => `${e} ${counts[k]} ${label.toLowerCase()}`).join(' · ')}</div>` : '')
      : `<div class="reacts">${REACT.map(([k, e, label]) => `<button type="button" class="react ${m.reactions.mine === k ? 'on' : ''}" data-react="${k}" data-msg="${esc(m.id)}" aria-pressed="${m.reactions.mine === k}">${e} ${label}${counts[k] ? ` · ${counts[k]}` : ''}</button>`).join('')}</div>`;
    ctx.state.products?.set(b.id, b);
    return `<div class="msg ${side}">${name}<div class="bubble prod" data-msg="${esc(m.id)}"><span class="lbl small">${m.mine ? 'You shared' : 'Shared with the group'}</span>${card}${m.text ? `<div class="note">${esc(m.text)}</div>` : ''}${add}</div>${reacts}</div>`;
  }
  return `<div class="msg ${side}">${name}<div class="bubble" data-msg="${esc(m.id)}">${esc(m.text || '')}</div></div>`;
}

/** A member: their name, User ID and a way to become friends. */
export function personSheet(group, p, after) {
  const { sheet, esc, api, toast } = ctx;
  const manage = group.isOwner && p.status !== 'self';
  sheet(`<div class="me-head"><span class="avatar big">${esc(initials(p.name))}</span><div><b>${esc(p.name)}</b>${p.owner ? ' <span class="owner-tag">Owner</span>' : ''}<div class="small muted">User ID: ${esc(p.handle || '')}</div></div><span class="spacer"></span>${groupMemberAction(p, group.id)}</div>
    ${p.status === 'none' ? `<p class="small muted">You're both in “${esc(group.title)}”. ${esc(p.name)} still decides whether to accept.</p>` : ''}
    ${manage ? `<div class="card menu">
      <button data-act="owner"><span class="ic">👑</span><span>Make group owner<span class="sub">${esc(p.name)} becomes the owner. You become a normal member</span></span></button>
      <button data-act="remove"><span class="ic">➖</span><span>Remove from group<span class="sub">${esc(p.name)} stops getting its messages</span></span></button></div>` : ''}`);
  $('#sheet [data-befriend]')?.addEventListener('click', () => befriendMember(group.id, p, () => { personSheet(group, p, after); after?.(); }));
  if (!manage) return;
  $('#sheet [data-act=owner]').onclick = async () => {
    if (!confirm(`Make ${p.name} the group owner? You'll no longer be able to set the notice or remove people.`)) return;
    try { await api(`/api/groups/${encodeURIComponent(group.id)}/owner`, { method: 'POST', body: { user_id: p.id } }); $('#sheet').hidden = true; toast(`${p.name} is now the group owner`); after?.(); }
    catch (e) { toast(e.message); }
  };
  $('#sheet [data-act=remove]').onclick = async () => {
    if (!confirm(`Remove ${p.name} from “${group.title}”? They'll see that they were removed and can't read the group any more.`)) return;
    try {
      await api(`/api/groups/${encodeURIComponent(group.id)}/members/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
      $('#sheet').hidden = true;
      toast(`${p.name} removed`); after?.();
    }
    catch (e) { toast(e.message); }
  };
}

/** Owner: the one-line group notice, pinned at the top of the chat. */
export function noticeSheet(group, after) {
  const { sheet, esc, api, toast } = ctx;
  sheet(`<h3>📌 Group notice</h3><form id="nt-f">
    <textarea name="t" rows="3" maxlength="200" placeholder="e.g. Costco run this Saturday — post what you need" style="width:100%">${esc(group.notice?.text || '')}</textarea>
    <button class="btn" style="width:100%;margin-top:8px">Post notice</button></form>
    <p class="small muted">Pinned at the top of the chat and sent to everyone. Only the owner can change it. Leave it empty to remove it.</p>`);
  const f = $('#nt-f');
  setTimeout(() => f.t.focus(), 50);
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api(`/api/groups/${encodeURIComponent(group.id)}/notice`, { method: 'PUT', body: { text: f.t.value } });
      $('#sheet').hidden = true; toast(r.notice ? 'Notice posted' : 'Notice removed'); after?.();
    } catch (err) { toast(err.message); }
  };
}

/** ••• in a group: members (add each other as friends), rename, add people, leave. */
function groupMenu(group, after) {
  const { sheet, esc, api, toast } = ctx;
  const row = (p) => `<div class="r friend"><span class="avatar">${esc(initials(p.name))}</span><span class="n"><b>${esc(p.name)}${p.owner ? ' <span class="owner-tag">Owner</span>' : ''}</b><span class="small muted">User ID: ${esc(p.handle || '')}</span></span>${groupMemberAction(p, group.id)}${group.isOwner && p.status !== 'self' ? `<button type="button" class="linkbtn small" data-manage="${esc(p.id)}" aria-label="Manage ${esc(p.name)}">•••</button>` : ''}</div>`;
  sheet(`<h3>${esc(group.title)}</h3>
    <h4 class="pick-h">${group.members.length} people</h4>
    <div class="card list-rows grp-members">${group.members.map(row).join('')}</div>
    <div class="card menu" style="margin-top:10px">
      ${group.isOwner ? '<button data-act="notice"><span class="ic">📌</span><span>Group notice<span class="sub">Pinned at the top for everyone</span></span></button>' : ''}
      ${group.isOwner ? '<button data-act="rename"><span class="ic">✏️</span><span>Rename group<span class="sub">Everyone in the group sees the new name</span></span></button>' : ''}
      <button data-act="add"><span class="ic">➕</span><span>Add people<span class="sub">Bring more of your friends in${group.isOwner ? '' : '. Only the owner can rename the group or remove people'}</span></span></button>
      <button data-act="leave"><span class="ic">🚪</span><span>Leave group<span class="sub">You stop getting its messages</span></span></button></div>`);
  $('#sheet .grp-members').onclick = (e) => {
    const mg = e.target.closest('[data-manage]');
    if (mg) { personSheet(group, group.members.find((x) => x.id === mg.dataset.manage), after); return; }
    const b = e.target.closest('[data-befriend]');
    if (!b || b.disabled) return;
    b.disabled = true;
    const p = group.members.find((x) => x.id === b.dataset.befriend);
    befriendMember(group.id, p, () => { groupMenu(group, after); after?.(); });
  };
  $('#sheet [data-act=rename]')?.addEventListener('click', () => renameSheet(group, after));
  $('#sheet [data-act=notice]')?.addEventListener('click', () => noticeSheet(group, after));
  $('#sheet [data-act=add]').onclick = () => addPeopleSheet(group, after);
  $('#sheet [data-act=leave]').onclick = async () => {
    const heir = group.isOwner && group.members.find((m) => m.status !== 'self');
    if (!confirm(`Leave “${group.title}”? You can be added back by a member.${heir ? ' Ownership passes to the person who has been in the group longest — or make someone owner first.' : ''}`)) return;
    try { await api(`/api/groups/${encodeURIComponent(group.id)}/leave`, { method: 'POST' }); invalidate(); $('#sheet').hidden = true; toast('You left the group'); window.fwGo('#/chats', { replace: true }); }
    catch (e) { toast(e.message); }
  };
}

export function renameSheet(group, after) {
  const { sheet, esc, api, toast } = ctx;
  sheet(`<h3>Group name</h3><form id="rn-f" class="row" style="gap:8px"><input name="n" maxlength="40" value="${esc(group.name || '')}" placeholder="${esc(group.members.filter((m) => m.status !== 'self').map((m) => m.name).slice(0, 3).join(', '))}" style="flex:1"><button class="btn">Save</button></form>
    <p class="small muted">Everyone in the group sees the new name. Leave it empty to show the members' names.</p>`);
  const f = $('#rn-f');
  setTimeout(() => f.n.focus(), 50);
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api(`/api/groups/${encodeURIComponent(group.id)}`, { method: 'PUT', body: { name: f.n.value } });
      group.name = r.name; $('#sheet').hidden = true; invalidate(); toast('Group renamed'); after?.();
    } catch (err) { toast(err.message); }
  };
}

export async function addPeopleSheet(group, after) {
  const { sheet, esc, api, toast } = ctx;
  const s = await socialData(true).catch(() => null);
  const inGroup = new Set(group.members.map((m) => m.id));
  const friends = (s?.friends || []).filter((f) => !inGroup.has(f.id));
  sheet(`<h3>Add people</h3>
    ${friends.length ? `<form id="ap-f"><div class="card list-rows friends-pick">${friends.map((f) => `<label class="r friend"><span class="avatar">${esc(initials(f.name))}</span><span class="n"><b>${esc(f.name)}</b><span class="small muted">User ID: ${esc(f.handle || '')}</span></span><input type="checkbox" name="to" value="${esc(f.id)}"></label>`).join('')}</div>
      <button class="btn" style="width:100%;margin-top:8px">Add to group</button>
      <p class="small muted" style="margin:8px 0 0">They'll see messages from when they join.${group.approveInvites && !group.isOwner ? ' The owner approves new members first.' : ''} People who asked to be asked first get an invitation.</p></form>`
      : '<div class="empty" style="margin:0"><b>All your friends are already here</b>You can add your own friends. Others in the group can add theirs.</div>'}`);
  const f = $('#ap-f');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    const ids = [...f.querySelectorAll('input[name=to]:checked')].map((x) => x.value);
    if (!ids.length) { toast('Choose at least one friend'); return; }
    const btn = f.querySelector('button');
    if (btn.disabled) return;
    btn.disabled = true;
    try { const r = await api(`/api/groups/${encodeURIComponent(group.id)}/members`, { method: 'POST', body: { ids } }); $('#sheet').hidden = true; invalidate(); toast(addedText(r)); after?.(); }
    catch (err) { toast(err.message); btn.disabled = false; }
  };
}

const when = (iso) => {
  const d = new Date(iso), now = new Date();
  const t = d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return t;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday ${t}`;
  return `${d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })} ${t}`;
};

function bubble(m, friend) {
  const { esc, RET, money, thumb } = ctx;
  if (m.deleted) return `<div class="msg ${m.mine ? 'me' : 'them'}"><div class="bubble gone">Message deleted</div></div>`;
  if (m.kind === 'added') {
    const name = m.product?.name || 'your find';
    return `<div class="chat-note">💜 ${m.mine ? `You added ${esc(name)} to your list` : `${esc(friend.name)} added ${esc(name)} to their list`}</div>`;
  }
  if (m.kind === 'contact' && m.contact) {
    const c = m.contact;
    const act = m.mine ? '' : {
      none: `<button type="button" class="chat-add" data-addc="${esc(m.id)}">＋ Add friend</button>`,
      they_requested: `<button type="button" class="chat-add" data-addc="${esc(m.id)}">Accept friend request</button>`,
      requested: '<div class="contact-st">Request sent · waiting for them to accept</div>',
      friends: `<a class="chat-add on" href="#/chat/${encodeURIComponent(c.id)}">✓ Friends · Chat</a>`,
      self: '<div class="contact-st">This is you</div>',
      you_blocked: '<div class="contact-st">You blocked this person</div>',
    }[c.status] || '';
    return `<div class="msg ${m.mine ? 'me' : 'them'}"><div class="bubble prod" data-msg="${esc(m.id)}"><span class="lbl small">${m.mine ? 'You recommended a friend' : 'Recommended a friend'}</span>
      <div class="contact-card"><span class="avatar big">${esc(initials(c.name))}</span><span class="n"><b>${esc(c.name)}</b><span class="small muted">User ID: ${esc(c.handle || '')}</span></span></div>
      ${m.text ? `<div class="note">${esc(m.text)}</div>` : ''}${act}</div></div>`;
  }
  if (m.kind === 'product' && m.best) {
    const b = m.best, save = saveOf(b);
    const card = `<a class="chat-prod" href="#/p/${encodeURIComponent(b.id)}">${thumb(b)}<span class="n"><b>${esc(m.product.name)}</b>
        <span class="small"><span class="ret ${b.retailer}">${RET[b.retailer] || b.retailer}</span> <b class="num">${money(b.effective)}</b>${b.was && save ? ` <s class="muted num">${money(b.was)}</s>` : ''}</span>
        ${save ? `<span class="save-line num">Save ${money(save)}</span>` : ''}${m.stores > 1 ? `<span class="small muted">Cheapest of ${m.stores} stores today</span>` : ''}</span></a>`;
    const add = m.mine ? '' : `<button type="button" class="chat-add" data-heart="${esc(b.id)}"><span class="off">＋ Add to My List</span><span class="on">✓ On your list</span></button>`;
    const reacts = m.mine
      ? (m.reactions.theirs ? `<div class="their-react">${REACT.find((r) => r[0] === m.reactions.theirs)?.[1] || ''} ${esc(friend.name)} ${REACT_SAID[m.reactions.theirs] || ''}</div>` : '')
      : `<div class="reacts">${REACT.map(([k, e, label]) => `<button type="button" class="react ${m.reactions.mine === k ? 'on' : ''}" data-react="${k}" data-msg="${esc(m.id)}" aria-pressed="${m.reactions.mine === k}">${e} ${label}</button>`).join('')}</div>`;
    ctx.state.products?.set(b.id, b);
    return `<div class="msg ${m.mine ? 'me' : 'them'}"><div class="bubble prod" data-msg="${esc(m.id)}">${m.mine ? '<span class="lbl small">You shared</span>' : '<span class="lbl small">Shared with you</span>'}${card}${m.text ? `<div class="note">${esc(m.text)}</div>` : ''}${add}</div>${reacts}</div>`;
  }
  return `<div class="msg ${m.mine ? 'me' : 'them'}"><div class="bubble" data-msg="${esc(m.id)}">${esc(m.text || '')}</div></div>`;
}

function messageMenu(m, friend, redraw) {
  const { sheet, api, toast } = ctx;
  if (!m || m.deleted) return;
  if (m.mine) {
    sheet(`<div class="card menu"><button data-act="del"><span class="ic">🗑️</span><span>Delete message<span class="sub">${ctx.esc(friend.name)} will see “Message deleted”</span></span></button></div>`);
    $('#sheet [data-act=del]').onclick = async () => {
      if (!confirm('Delete this message?')) return;
      try { await api(`/api/chat-messages/${encodeURIComponent(m.id)}`, { method: 'DELETE' }); m.deleted = true; m.text = null; $('#sheet').hidden = true; redraw(); } catch (e) { toast(e.message); }
    };
  } else reportSheet(friend, m.id);
}

function chatMenu(friend) {
  const { sheet, api, toast, esc } = ctx;
  sheet(`<h3>${esc(friend.name)}</h3><div class="card menu">
    <button data-act="group"><span class="ic">➕</span><span>Add people<span class="sub">Start a group chat with ${esc(friend.name)} and other friends</span></span></button>
    <button data-act="report"><span class="ic">🚩</span><span>Report<span class="sub">Tell us about spam or anything not OK</span></span></button>
    <button data-act="block"><span class="ic">⛔</span><span>Block<span class="sub">Ends the chat. They can't message or add you</span></span></button></div>`);
  $('#sheet [data-act=report]').onclick = () => reportSheet(friend);
  $('#sheet [data-act=group]').onclick = () => newGroupSheet(friend);
  $('#sheet [data-act=block]').onclick = async () => {
    if (!confirm(`Block ${friend.name}? The chat ends and they can't send you messages or requests.`)) return;
    try { await api(`/api/friends/${encodeURIComponent(friend.id)}/block`, { method: 'POST' }); invalidate(); $('#sheet').hidden = true; toast('Blocked'); window.fwGo('#/chats', { replace: true }); } catch (e) { toast(e.message); }
  };
}

export function reportSheet(friend, messageId) {
  const { sheet, api, toast, esc } = ctx;
  sheet(`<h3>Report ${messageId ? 'this message' : esc(friend.name)}</h3><p class="small muted" style="margin-top:-4px">The Fair Whack team will look at it. ${esc(friend.name)} isn't told who reported.</p>
    <form id="rep" class="stack">
      ${[['spam', 'Spam or selling'], ['harassment', 'Harassment or bullying'], ['inappropriate', 'Inappropriate content'], ['other', 'Something else']].map(([v, l]) => `<label class="pill"><input type="radio" name="reason" value="${v}" required><span>${l}</span></label>`).join('')}
      <input name="note" maxlength="300" placeholder="Anything else (optional)" style="width:100%">
      <button class="btn" style="width:100%">Send report</button>
      <label class="small row" style="gap:8px"><input type="checkbox" name="block"> Also block ${esc(friend.name)}</label>
    </form>`);
  $('#rep').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api(`/api/chats/${encodeURIComponent(friend.id)}/report`, { method: 'POST', body: { reason: f.reason.value, note: f.note.value, message_id: messageId || null } });
      if (f.block.checked) { await api(`/api/friends/${encodeURIComponent(friend.id)}/block`, { method: 'POST' }); invalidate(); }
      $('#sheet').hidden = true; toast('Thanks — report sent');
      if (f.block.checked) window.fwGo('#/chats', { replace: true });
    } catch (err) { toast(err.message); }
  };
}

/** ＋ in the chat → Recommend a friend: pick one of my other friends. */
export async function pickFriend(friend, onPick) {
  const { sheet, esc, toast } = ctx;
  const s = await socialData(true).catch(() => null);
  const others = (s?.friends || []).filter((f) => f.id !== friend.id);
  sheet(`<h3>Recommend a friend to ${esc(friend.name)}</h3>
    ${others.length ? `<input id="pf-note" maxlength="200" placeholder="Add a note (optional)" style="width:100%;margin:0 0 8px">
      <div class="card list-rows pick-list">${others.map((f) => `<button type="button" class="r pick" data-cid="${esc(f.id)}"><span class="avatar">${esc(initials(f.name))}</span><span class="n"><b>${esc(f.name)}</b><span class="small muted">User ID: ${esc(f.handle || '')}</span></span><span class="go">Send</span></button>`).join('')}</div>
      <p class="small muted" style="margin:8px 0 0">${esc(friend.name)} can send them a friend request; they still decide. They'll see you recommended them.</p>`
      : '<div class="empty" style="margin:0"><b>No other friends yet</b>Add more friends to recommend them.</div>'}`);
  $('#sheet .pick-list')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cid]');
    if (!b || b.disabled) return;
    b.disabled = true;
    try { await onPick(b.dataset.cid, $('#pf-note')?.value || ''); $('#sheet').hidden = true; } catch (err) { toast(err.message); b.disabled = false; }
  });
}

/** Friends → Manage → Recommend to a friend: send this friend's card to several friends. */
export async function recommendSheet(person) {
  const { sheet, esc, api, toast } = ctx;
  const s = await socialData(true).catch(() => null);
  const others = (s?.friends || []).filter((f) => f.id !== person.id);
  sheet(`<h3>Recommend ${esc(person.name)}</h3>
    ${others.length ? `<form id="rec-f"><div class="card list-rows friends-pick">${others.map((f) => `<label class="r friend"><span class="avatar">${esc(initials(f.name))}</span><span class="n"><b>${esc(f.name)}</b><span class="small muted">User ID: ${esc(f.handle || '')}</span></span><input type="checkbox" name="to" value="${esc(f.id)}"></label>`).join('')}</div>
      <input name="note" maxlength="200" placeholder="Add a note (optional)" style="width:100%;margin:8px 0">
      <button class="btn" style="width:100%">Send ${esc(person.name)}'s card</button>
      <p class="small muted" style="margin:8px 0 0">It arrives in your chat with each friend. They can send ${esc(person.name)} a friend request; ${esc(person.name)} still decides.</p></form>`
      : '<div class="empty" style="margin:0"><b>No other friends yet</b>Add more friends to recommend them.</div>'}`);
  const f = $('#rec-f');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    const to = [...f.querySelectorAll('input[name=to]:checked')].map((x) => x.value);
    if (!to.length) { toast('Choose at least one friend'); return; }
    const btn = f.querySelector('button');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const r = await api(`/api/friends/${encodeURIComponent(person.id)}/recommend`, { method: 'POST', body: { to, text: f.note.value } });
      btn.textContent = r.sent === 1 ? 'Sent ✓' : `Sent to ${r.sent} friends ✓`;
      setTimeout(() => { $('#sheet').hidden = true; }, 900);
    } catch (err) { toast(err.message); btn.disabled = false; }
  };
}

/** ＋ in the chat: share something from My List. */
/**
 * Share from My List (5 Dec): choose up to 10 products, then send them together. onSend(productIds, note) does the
 * sending; the note goes once, after the products.
 */
const SHARE_MAX = 10;
const SHARE_FOLD = 'fw.shareFolded';
const shareFolded = () => { try { return new Set(JSON.parse(localStorage.getItem(SHARE_FOLD) || '[]')); } catch { return new Set(); } };
const setShareFolded = (set) => { try { localStorage.setItem(SHARE_FOLD, JSON.stringify([...set])); } catch { /* private mode */ } };

/**
 * Share from My List (5 Dec): choose up to 10 products, then send them together. onSend(productIds, note) does the
 * sending; the note goes once, after the products. The title and the Send area stay put; only the list scrolls
 * (and never drags the chat behind it). Products are grouped by category like My List, and a category can be folded.
 */
// My List for the share sheet, kept for 2 minutes and fetched ahead (when a chat opens, when ＋ is tapped), so the
// sheet usually opens at once.
let listMem = null;
export const forgetList = () => { listMem = null; };
export function prefetchList(force) {
  if (force || !listMem || Date.now() - listMem.at > 120e3) {
    const m = { at: Date.now(), p: ctx.api('/api/lists') };
    m.p.catch(() => { if (listMem === m) listMem = null; });
    listMem = m;
  }
  return listMem.p;
}
export async function pickFromList(friend, onSend) {
  const { sheet, esc, toast, thumb, RET, money } = ctx;
  const ready = listMem && Date.now() - listMem.at <= 120e3;
  if (!ready) sheet(`<h3>Share from My List</h3><p class="muted">Loading…</p>`);
  let items = [], cats = [];
  try { const d = await prefetchList(); items = d.lists[0]?.items || []; cats = (d.categories || []).map((c) => c.name); } catch (e) { toast(e.message); }
  const sh = $('#sheet');
  if (!ready && sh.hidden) return;
  if (!items.length) { sheet('<h3>Share from My List</h3><div class="empty" style="margin:0"><b>Your list is empty</b>Open any product and tap Share to send it to a friend.</div>'); return; }
  // Categories in My List's order; anything without one goes last.
  const order = [...cats, ...new Set(items.map((it) => it.category || 'Other').filter((c) => !cats.includes(c)))];
  const groups = order.map((c) => [c, items.filter((it) => (it.category || 'Other') === c)]).filter(([, l]) => l.length);
  const folded = shareFolded();
  // Rows as on My List: store with the ½ PRICE / Special tag; price with the old price and the saving under it.
  const tag = (b) => (b.special ? (b.promoType === 'half_price' ? '<span class="badge b-half">½ PRICE</span>' : '<span class="badge b-promo">Special</span>') : '');
  const row = (it) => { const b = it.best; return `<button type="button" class="pk-row" role="checkbox" aria-checked="false" data-pid="${esc(b.id)}">${thumb(it.product.image ? it.product : b)}<span class="pk-tx"><b class="pk-nm">${esc(it.product.name)}</b><span class="pk-st"><span class="ret ${b.retailer}">${RET[b.retailer] || ''}</span>${tag(b)}</span></span><span class="pk-pr"><b class="num">${money(b.effective)}</b>${b.was && b.special ? `<s class="num">${money(b.was)}</s>` : ''}${ctx.SAVE ? ctx.SAVE(b) : ''}</span><span class="pk-ck" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span></button>`; };
  // Categories as on My List: one white card each — icon tile, name, lime "N on special", item count, chevron.
  const chev = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const body = groups.length > 1
    ? groups.map(([c, l]) => { const sp = l.filter((it) => it.best.special).length, shut = folded.has(c);
      return `<section class="cat-sec mcat pk-sec ${shut ? 'shut' : ''}" data-cat="${esc(c)}"><div class="card"><button type="button" class="cat-h" aria-expanded="${!shut}"><span class="cic" aria-hidden="true">${ctx.catIcon ? ctx.catIcon(c) : ''}</span><span class="cn">${esc(c)}<span class="pk-on"></span></span><span class="cpc">${sp ? `<span class="csp">${sp} on special</span>` : ''}</span><span class="cc">${l.length} item${l.length === 1 ? '' : 's'}</span>${chev}</button><div class="pk-multi">${l.map(row).join('')}</div></div></section>`; }).join('')
    : `<div class="card pk-multi">${items.map(row).join('')}</div>`;
  sheet(`<div class="pk-head"><h3 class="pk-title">Share from My List</h3><div class="pk-bar mfold">${groups.length > 1 ? '<button type="button" class="fold-all pk-fold"></button>' : '<span></span>'}<p class="pk-lim">At most ${SHARE_MAX} products in 1 send</p></div></div>
    <div class="pk-scroll">${body}</div>
    <div class="pk-dock"><button type="button" class="btn pk-go" disabled>Choose products to send</button>
      <input id="pk-note" class="pk-note" maxlength="200" placeholder="Add a note (optional)" aria-label="Note, sent after the products"></div>`);
  const panel = $('#sheet .panel');
  panel.classList.add('pk-panel');
  const scroller = $('#sheet .pk-scroll'), go = $('#sheet .pk-go'), lim = $('#sheet .pk-lim');
  // iPhone: a swipe must never move the chat behind the sheet. Only the list scrolls, and not past its ends.
  let startY = 0;
  const onStart = (e) => { startY = e.touches[0].clientY; };
  const onMove = (e) => {
    const inList = e.target.closest?.('.pk-scroll');
    if (!inList) { if (!e.target.closest?.('input')) e.preventDefault(); return; }
    const dy = e.touches[0].clientY - startY;
    const atTop = scroller.scrollTop <= 0, atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
    if ((dy > 0 && atTop) || (dy < 0 && atEnd)) e.preventDefault();
  };
  sh.addEventListener('touchstart', onStart, { passive: true });
  sh.addEventListener('touchmove', onMove, { passive: false });
  const unbind = () => { sh.removeEventListener('touchstart', onStart); sh.removeEventListener('touchmove', onMove); };
  new MutationObserver((_, o) => { if (sh.hidden || !sh.contains(panel)) { unbind(); o.disconnect(); } }).observe(sh, { attributes: true, childList: true });
  // "Collapse all" / "Expand all", as on My List.
  const foldBtn = $('#sheet .pk-fold');
  const syncFold = () => { if (!foldBtn) return; const secs = [...scroller.querySelectorAll('.pk-sec')]; foldBtn.innerHTML = `${ctx.UPDOWN || ''}${secs.every((x) => x.classList.contains('shut')) ? 'Expand all' : 'Collapse all'}`; };
  foldBtn?.addEventListener('click', () => {
    const secs = [...scroller.querySelectorAll('.pk-sec')];
    const shut = !secs.every((x) => x.classList.contains('shut'));
    const f = shareFolded();
    for (const sec of secs) { sec.classList.toggle('shut', shut); sec.querySelector('.cat-h').setAttribute('aria-expanded', !shut); if (shut) f.add(sec.dataset.cat); else f.delete(sec.dataset.cat); }
    setShareFolded(f); syncFold();
  });
  syncFold();
  const rows = [...scroller.querySelectorAll('[data-pid]')];
  const picked = []; // in the order tapped
  const update = () => {
    const n = picked.length, full = n >= SHARE_MAX;
    for (const r of rows) {
      const on = picked.includes(r.dataset.pid);
      r.classList.toggle('on', on); r.setAttribute('aria-checked', on);
      r.classList.toggle('off', full && !on); r.setAttribute('aria-disabled', full && !on);
    }
    // A folded category still shows how many of its products are chosen.
    for (const sec of scroller.querySelectorAll('.pk-sec')) {
      const k = [...sec.querySelectorAll('[data-pid]')].filter((r) => picked.includes(r.dataset.pid)).length;
      sec.querySelector('.pk-on').textContent = k ? `${k} chosen` : '';
      sec.classList.toggle('has-on', k > 0);
    }
    go.disabled = !n;
    go.textContent = n ? `Send ${n} product${n > 1 ? 's' : ''}` : 'Choose products to send';
    lim.textContent = !n ? `At most ${SHARE_MAX} products in 1 send` : full ? `That’s ${SHARE_MAX} — the most in 1 send` : `You can choose ${SHARE_MAX - n} more`;
    lim.classList.toggle('on', n > 0);
  };
  scroller.addEventListener('click', (e) => {
    const h = e.target.closest('.cat-h');
    if (h) {
      const sec = h.closest('.pk-sec'), c = sec.dataset.cat, shut = !sec.classList.contains('shut');
      sec.classList.toggle('shut', shut); h.setAttribute('aria-expanded', !shut);
      const f = shareFolded(); if (shut) f.add(c); else f.delete(c); setShareFolded(f); syncFold();
      return;
    }
    const r = e.target.closest('[data-pid]');
    if (!r) return;
    const i = picked.indexOf(r.dataset.pid);
    if (i >= 0) picked.splice(i, 1);
    else if (picked.length >= SHARE_MAX) { toast(`You can send up to ${SHARE_MAX} at a time`); return; }
    else picked.push(r.dataset.pid);
    update();
  });
  go.onclick = async () => {
    if (!picked.length || go.disabled) return;
    go.disabled = true; go.textContent = 'Sending…';
    try { await onSend([...picked], $('#pk-note')?.value || ''); $('#sheet').hidden = true; } catch (err) { toast(err.message); update(); }
  };
  update();
}

// ---------- Admin → Chat reports ----------
export async function adminReportsPage() {
  const { app, esc, api, toast, ago, state } = ctx;
  if (!state.me?.isAdmin) { app.innerHTML = '<div class="empty">Admins only.</div>'; return; }
  app.innerHTML = '<h1>Chat reports</h1><p class="muted">Loading…</p>';
  const d = await api('/api/admin/chat-reports');
  const label = { spam: 'Spam or selling', harassment: 'Harassment', inappropriate: 'Inappropriate', other: 'Something else' };
  app.innerHTML = `<h1>Chat reports</h1>
    ${d.reports.length ? `<div class="card list-rows">${d.reports.map((r) => `<div class="r report ${r.status}"><span class="n">
        <b>${esc(r.reported_name || r.reported)}</b> <span class="small muted">reported by ${esc(r.reporter_name || r.reporter)} · ${ago(r.created_at)}</span>
        <span class="small">${label[r.reason] || esc(r.reason)}${r.note ? ` — “${esc(r.note)}”` : ''}</span>
        ${r.message_id ? `<span class="small muted">Message: ${r.message_kind === 'product' ? 'a shared product' : `“${esc(r.message || '(deleted)')}”`}</span>` : ''}</span>
        ${r.status === 'open' ? `<button class="btn small light" data-done="${esc(r.id)}">Done</button>` : '<span class="small muted">Done</span>'}</div>`).join('')}</div>`
      : '<div class="empty"><b>No reports</b>Reports from chats show here.</div>'}
    <p class="small muted">To stop someone using the beta: Admin → Testers → Manage → Remove.</p>`;
  app.onclick = async (e) => {
    const b = e.target.closest('[data-done]');
    if (!b) return;
    try { await api(`/api/admin/chat-reports/${encodeURIComponent(b.dataset.done)}/done`, { method: 'POST' }); adminReportsPage(); } catch (err) { toast(err.message); }
  };
}
