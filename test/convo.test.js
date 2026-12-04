// Chats v2 (3 Dec evening): one API for 1:1 and group chats, WhatsApp-style features, group rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeD1, migrate } from '../dev/d1shim.js';
import { handle } from '../shared/api.js';

function setup() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-convo-')), 't.db');
  migrate(file);
  const env = { DB: makeD1(file), INVITE_CODE: 'beta', ADMIN_CODE: 'admin', SESSION_SECRET: 's' };
  const now = new Date().toISOString();
  env.DB.raw.prepare("INSERT INTO retailer_product (id, retailer, retailer_product_id, name, cur_price_cents, cur_captured_at, canonical_product_id) VALUES ('jbhifi:1', 'jbhifi', '1', 'Dyson V8', 49900, ?, 'c1')").run(now);
  const person = async (name) => {
    const res = await handle(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ name, code: 'beta' }) }), env);
    const cookie = res.headers.get('Set-Cookie').split(';')[0];
    const call = async (p, body, method) => {
      const r = await handle(new Request(`http://x${p}`, { method: method || (body ? 'POST' : 'GET'), headers: { Cookie: cookie }, body: body ? JSON.stringify(body) : undefined }), env);
      return { status: r.status, ...(await r.json()) };
    };
    const raw = (p) => handle(new Request(`http://x${p}`, { headers: { Cookie: cookie } }), env);
    const id = (await res.json()).user.id;
    await call('/api/social');
    return { call, raw, id };
  };
  const befriend = async (x, y) => {
    const h = (await y.call('/api/social')).me.handle;
    await x.call('/api/friends/request', { handle: h });
    await y.call(`/api/friends/${x.id}/accept`, {});
  };
  return { env, person, befriend };
}

const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const k = (s) => encodeURIComponent(s);

test('conv 1:1: send, quote-reply, edit, delete for me/everyone, ticks, typing, products, search, pin/mute', async () => {
  const { person, befriend, env } = setup();
  const a = await person('Ann'), b = await person('Ben');
  await befriend(a, b);
  const m1 = (await a.call(`/api/conv/${k(b.id)}`, { text: 'Coles has Dyson on sale' })).message;
  assert.equal(m1.kind, 'text');
  const p1 = (await a.call(`/api/conv/${k(b.id)}`, { product_id: 'jbhifi:1', text: 'this one' })).message;
  assert.equal(p1.best.id, 'jbhifi:1');
  // Ben opens: sees the unread line position (his previous read time) and replies quoting Ann.
  let g = await b.call(`/api/conv/${k(a.id)}?read=1`);
  assert.equal(g.myReadAt, null);
  assert.equal(g.messages.length, 2);
  assert.equal(g.conv.title, 'Ann');
  const r1 = (await b.call(`/api/conv/${k(a.id)}`, { text: 'Nice', quote_id: p1.id })).message;
  assert.equal(r1.quote.from, 'Ann');
  assert.match(r1.quote.text, /Dyson V8/);
  // Ann sees Ben has read (ticks) and his reply.
  g = await a.call(`/api/conv/${k(b.id)}`);
  assert.ok(g.readers[0].readAt >= p1.createdAt);
  assert.ok(g.readers[0].seenAt);
  // Edit within 15 minutes; others' messages can't be edited; the poll carries the edit.
  const since = g.now;
  await wait();
  assert.equal((await b.call(`/api/chat-messages/${m1.id}`, { text: 'x' }, 'PUT')).status, 404);
  assert.equal((await a.call(`/api/chat-messages/${m1.id}`, { text: 'Coles has the Dyson on sale' }, 'PUT')).ok, true);
  const poll = await b.call(`/api/conv/${k(a.id)}?after=${k(since)}`);
  assert.equal(poll.updates.find((m) => m.id === m1.id).text, 'Coles has the Dyson on sale');
  assert.ok(poll.updates.find((m) => m.id === m1.id).editedAt);
  env.DB.raw.prepare('UPDATE chat_messages SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 16 * 60e3).toISOString(), m1.id);
  assert.equal((await a.call(`/api/chat-messages/${m1.id}`, { text: 'late' }, 'PUT')).status, 400);
  // Typing.
  await a.call(`/api/conv/${k(b.id)}/typing`, {});
  assert.deepEqual((await b.call(`/api/conv/${k(a.id)}?after=${k(new Date().toISOString())}`)).typing, ['Ann']);
  // Delete for me: only Ben stops seeing it.
  await b.call(`/api/chat-messages/${p1.id}?for=me`, null, 'DELETE');
  assert.ok(!(await b.call(`/api/conv/${k(a.id)}`)).messages.some((m) => m.id === p1.id));
  assert.ok((await a.call(`/api/conv/${k(b.id)}`)).messages.some((m) => m.id === p1.id));
  // Shared deals.
  assert.equal((await a.call(`/api/conv/${k(b.id)}/products`)).items[0].product.id, 'jbhifi:1');
  assert.equal((await b.call(`/api/conv/${k(a.id)}/products`)).items.length, 0);
  // Search.
  const s = await a.call('/api/chat-search?q=dyson');
  assert.equal(s.messages.length, 2);
  assert.equal(s.messages[0].key, b.id);
  assert.equal(s.messages[0].title, 'Ben');
  // Pin / mute; muted chats don't push.
  await b.call(`/api/conv/${k(a.id)}/prefs`, { pin: true, mute: '8h' }, 'PUT');
  const list = await b.call('/api/conv');
  assert.equal(list.chats[0].pinned, true);
  assert.equal(list.chats[0].muted, true);
  env.DB.raw.prepare('DELETE FROM notifications').run();
  await a.call(`/api/conv/${k(b.id)}`, { text: 'hello?' });
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?").get(b.id).n, 0);
  // Swipe delete clears for me.
  await b.call(`/api/conv/${k(a.id)}`, null, 'DELETE');
  assert.equal((await b.call('/api/conv')).chats.filter((c) => c.kind === 'dm').length, 0);
});

test('conv groups: @mention pushes through mute; swipe delete keeps membership; owner dissolves; removed row', async () => {
  const { person, befriend, env } = setup();
  const a = await person('Ann'), b = await person('Ben'), c = await person('Cat');
  await befriend(a, b); await befriend(a, c);
  const gid = (await a.call('/api/groups', { members: [b.id, c.id] })).id;
  const key = k(`g:${gid}`);
  const first = await b.call(`/api/conv/${key}?read=1`);
  assert.equal(first.conv.group.isOwner, false);
  assert.match(first.messages[0].text, /started the group/);
  await b.call(`/api/conv/${key}/prefs`, { mute: 'always' }, 'PUT');
  env.DB.raw.prepare('DELETE FROM notifications').run();
  await a.call(`/api/conv/${key}`, { text: 'hi all' });
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?').get(b.id).n, 0);
  const m = (await a.call(`/api/conv/${key}`, { text: '@Ben can you check Coles?' })).message;
  assert.deepEqual(m.mentions, [b.id]);
  const n = env.DB.raw.prepare('SELECT title FROM notifications WHERE user_id = ?').all(b.id);
  assert.equal(n.length, 1);
  assert.match(n[0].title, /mentioned you/);
  // Ben deletes the group chat from his list: still a member, history gone for him, back with the next message.
  await wait();
  await b.call(`/api/conv/${key}`, null, 'DELETE');
  assert.equal((await b.call('/api/conv')).chats.filter((x) => x.kind === 'group').length, 0);
  await wait();
  await c.call(`/api/conv/${key}`, { text: 'new' });
  const after = await b.call(`/api/conv/${key}`);
  assert.deepEqual(after.messages.map((x) => x.text), ['new']);
  assert.equal((await b.call('/api/conv')).chats.filter((x) => x.kind === 'group').length, 1);
  // The owner removes Cat: Cat keeps a "removed" row; opening it says so.
  await a.call(`/api/groups/${gid}/members/${c.id}`, null, 'DELETE');
  const cl = (await c.call('/api/conv')).chats.find((x) => x.kind === 'group');
  assert.equal(cl.gone, 'removed');
  assert.equal((await c.call(`/api/conv/${key}`)).gone.reason, 'removed');
  assert.equal((await c.call(`/api/conv/${key}`, { text: 'x' })).status, 400);
  await c.call(`/api/conv/${key}`, null, 'DELETE');
  assert.equal((await c.call('/api/conv')).chats.filter((x) => x.kind === 'group').length, 0);
  // Only the owner dissolves; then everyone has a "dissolved" row and the messages are gone.
  assert.equal((await b.call(`/api/groups/${gid}`, null, 'DELETE')).status, 403);
  assert.equal((await a.call(`/api/groups/${gid}`, null, 'DELETE')).ok, true);
  assert.equal((await b.call('/api/conv')).chats.find((x) => x.kind === 'group').gone, 'dissolved');
  assert.equal((await b.call(`/api/conv/${key}`)).gone.reason, 'dissolved');
  assert.equal((await a.call(`/api/conv/${key}`)).gone.reason, 'dissolved');
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE pair = ?").get(`g:${gid}`).n, 0);
  // One member left alone is NOT dissolved automatically.
  const g2 = (await a.call('/api/groups', { members: [b.id, c.id] })).id;
  await b.call(`/api/groups/${g2}/leave`, {});
  await c.call(`/api/groups/${g2}/leave`, {});
  // …and keeps the history.
  const left = await a.call(`/api/conv/${k('g:' + g2)}`);
  assert.equal(left.conv.group.members.length, 1);
  assert.ok(left.messages.some((m) => /started the group/.test(m.text || '')));
  // Deleting it from Chats when you're the only one left dissolves it.
  assert.equal((await a.call(`/api/conv/${k('g:' + g2)}`, null, 'DELETE')).dissolved, true);
  assert.equal((await a.call(`/api/conv/${k('g:' + g2)}`)).status, 404);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE pair = ?').get('g:' + g2).n, 0);
  // The last one leaving dissolves it too, and clears rows others had for it.
  const g3 = (await a.call('/api/groups', { members: [b.id, c.id] })).id;
  await a.call(`/api/groups/${g3}/members/${b.id}`, null, 'DELETE');
  assert.equal((await b.call('/api/conv')).chats.find((x) => x.key === 'g:' + g3).gone, 'removed');
  await c.call(`/api/groups/${g3}/leave`, {});
  assert.ok((await a.call(`/api/conv/${k('g:' + g3)}`)).messages.length > 0);
  assert.equal((await a.call(`/api/groups/${g3}/leave`, {})).dissolved, true);
  assert.ok(!(await b.call('/api/conv')).chats.some((x) => x.key === 'g:' + g3));
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM chat_groups WHERE id = ?').get(g3).n, 0);
});

test('group invitations: owner approval and "ask me first"', async () => {
  const { person, befriend } = setup();
  const a = await person('Ann'), b = await person('Ben'), c = await person('Cat'), d = await person('Dan'), e = await person('Eve');
  await befriend(a, b); await befriend(a, c); await befriend(b, d); await befriend(b, e); await befriend(a, e);
  // Eve asks to be asked first.
  assert.equal((await e.call('/api/privacy', { groupConsent: true }, 'PUT')).groupConsent, true);
  const gid = (await a.call('/api/groups', { members: [b.id, c.id, e.id], approveInvites: true })).id;
  const key = k(`g:${gid}`);
  let g = (await a.call(`/api/conv/${key}`)).conv.group;
  assert.equal(g.members.length, 3);
  assert.equal(g.approveInvites, true);
  // Eve was invited and joins once she accepts.
  let inv = (await e.call('/api/conv')).invites;
  assert.equal(inv.length, 1);
  assert.equal(inv[0].by, 'Ann');
  assert.equal((await e.call(`/api/group-invites/${inv[0].id}`, { accept: true })).joined, true);
  assert.equal((await a.call(`/api/conv/${key}`)).conv.group.members.length, 4);
  // Ben (not the owner) adds Dan: waits for Ann.
  const r = await b.call(`/api/groups/${gid}/members`, { ids: [d.id] });
  assert.equal(r.added, 0);
  assert.equal(r.pending[0].stage, 'owner');
  g = (await a.call(`/api/conv/${key}`)).conv.group;
  assert.equal(g.approvals.length, 1);
  assert.equal(g.approvals[0].by, 'Ben');
  assert.equal((await b.call(`/api/groups/${gid}/invites/${g.approvals[0].id}`, { approve: true })).status, 403);
  assert.equal((await a.call(`/api/groups/${gid}/invites/${g.approvals[0].id}`, { approve: true })).status, 'added');
  assert.equal((await d.call(`/api/conv/${key}`)).conv.group.members.length, 5);
  // Owner turns approval off: members add directly.
  await a.call(`/api/groups/${gid}/settings`, { approveInvites: false }, 'PUT');
  await d.call(`/api/groups/${gid}/leave`, {});
  assert.equal((await b.call(`/api/groups/${gid}/members`, { ids: [d.id] })).added, 1);
});

test('group owner removes a shared deal: gone for everyone, quotes say so', async () => {
  const { person, befriend } = setup();
  const a = await person('Ann'), b = await person('Ben'), c = await person('Cat');
  await befriend(a, b); await befriend(a, c);
  const gid = (await a.call('/api/groups', { members: [b.id, c.id] })).id;
  const key = k(`g:${gid}`);
  const since = (await b.call(`/api/conv/${key}`)).now;
  await wait();
  const p = (await b.call(`/api/conv/${key}`, { product_id: 'jbhifi:1', text: 'look' })).message;
  await c.call(`/api/conv/${key}`, { text: 'nice', quote_id: p.id });
  assert.equal((await a.call(`/api/conv/${key}/products`)).items.length, 1);
  assert.equal((await b.call(`/api/groups/${gid}/deals/${k('jbhifi:1')}`, null, 'DELETE')).status, 403);
  assert.equal((await a.call(`/api/groups/${gid}/deals/${k('jbhifi:1')}`, null, 'DELETE')).removed, 1);
  const g = await c.call(`/api/conv/${key}`);
  assert.ok(!g.messages.some((m) => m.id === p.id));
  assert.equal(g.messages.find((m) => m.text === 'nice').quote.text, 'This deal was removed by the group owner');
  assert.equal((await c.call(`/api/conv/${key}/products`)).items.length, 0);
  // A chat that was open sees it go on the next poll.
  const poll = await b.call(`/api/conv/${key}?after=${k(since)}`);
  assert.ok(!poll.messages.some((m) => m.id === p.id));
});

test('app icon number: unread chat messages + friend requests', async () => {
  const { person, befriend } = setup();
  const a = await person('Ann'), b = await person('Ben'), c = await person('Cat');
  await befriend(a, b);
  assert.equal((await b.call('/api/badge')).badge, 0);
  await a.call(`/api/conv/${k(b.id)}`, { text: 'one' });
  await a.call(`/api/conv/${k(b.id)}`, { text: 'two' });
  await c.call('/api/friends/request', { handle: (await b.call('/api/social')).me.handle });
  assert.equal((await b.call('/api/badge')).badge, 3);
  // The service worker gets it with the pending notifications.
  assert.equal((await b.call('/api/notifications/pending')).badge, 3);
  await b.call(`/api/conv/${k(a.id)}?read=1`);
  assert.equal((await b.call('/api/badge')).badge, 1);
});

test('stickers and GIFs: GIPHY search through the server, send, list preview, quote, forward', async () => {
  const { person, befriend, env } = setup();
  const a = await person('Ann'), b = await person('Ben');
  await befriend(a, b);
  // No key: the app hides the button and the route says so.
  assert.equal((await a.call('/api/me')).stickers, false);
  assert.equal((await a.call('/api/giphy?type=stickers')).status, 404);
  env.GIPHY_API_KEY = 'k';
  const seen = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => {
    seen.push(String(u));
    return new Response(JSON.stringify({ data: [{ id: 'abc123', title: 'Happy Dance Sticker by Someone', images: { fixed_width: { url: 'https://media2.giphy.com/media/abc123/200w.gif', webp: 'https://media2.giphy.com/media/abc123/200w.webp', width: '200', height: '180' } } }], pagination: { total_count: 1 } }), { headers: { 'Content-Type': 'application/json' } });
  };
  try {
    assert.equal((await a.call('/api/me')).stickers, true);
    const t = await a.call('/api/giphy?type=stickers');
    assert.match(seen[0], /\/v1\/stickers\/trending\?.*api_key=k.*rating=pg/);
    assert.deepEqual(t.items[0], { id: 'abc123', title: 'Happy Dance', url: 'https://media2.giphy.com/media/abc123/200w.webp', preview: 'https://media2.giphy.com/media/abc123/200w.webp', w: 200, h: 180 });
    assert.equal(t.more, false);
    await a.call('/api/giphy?type=gifs&q=Yay%20');
    assert.match(seen[1], /\/v1\/gifs\/search\?.*q=yay/);
  } finally { globalThis.fetch = real; }
  // Only GIPHY images can be sent.
  assert.equal((await a.call(`/api/conv/${k(b.id)}`, { gif: { id: 'x1', url: 'https://evil.example/x.gif', w: 100, h: 100 } })).status, 400);
  const s = await a.call(`/api/conv/${k(b.id)}`, { gif: { id: 'abc123', url: 'https://media2.giphy.com/media/abc123/200w.webp', w: 200, h: 180, sticker: true, title: 'Happy Dance' } });
  assert.equal(s.message.kind, 'gif');
  assert.equal(s.message.text, null);
  assert.deepEqual(s.message.gif, { id: 'abc123', url: 'https://media2.giphy.com/media/abc123/200w.webp', w: 200, h: 180, sticker: true, title: 'Happy Dance' });
  const list = await b.call('/api/conv');
  assert.equal(list.chats.find((c) => c.key === a.id).last.text, '✨ Sticker');
  const r = await b.call(`/api/conv/${k(a.id)}`, { text: 'lol', quote_id: s.message.id });
  assert.equal(r.message.quote.text, '✨ Sticker');
  assert.equal(r.message.quote.gif.id, 'abc123');
  const g = await b.call(`/api/conv/${k(a.id)}`, { gif: { ...s.message.gif, sticker: false }, forwarded: true });
  assert.equal(g.message.forwarded, true);
  assert.equal(g.message.gif.sticker, false);
  // Edits are for text only.
  assert.equal((await a.call(`/api/chat-messages/${s.message.id}`, { text: 'x' }, 'PUT')).status, 400);
});

test('share several products from My List at once: order kept, note last, limit 10, one push', async () => {
  const { person, befriend, env } = setup();
  const a = await person('Ann'), b = await person('Ben'), c = await person('Cat');
  await befriend(a, b); await befriend(a, c);
  const now = new Date().toISOString();
  for (let i = 2; i <= 12; i++) env.DB.raw.prepare("INSERT INTO retailer_product (id, retailer, retailer_product_id, name, cur_price_cents, cur_captured_at, canonical_product_id) VALUES (?, 'jbhifi', ?, ?, 1000, ?, ?)").run(`jbhifi:${i}`, String(i), `Thing ${i}`, now, `c${i}`);
  const r = await a.call(`/api/conv/${k(b.id)}/products`, { product_ids: ['jbhifi:3', 'jbhifi:1', 'jbhifi:2'], text: 'All on special' });
  assert.deepEqual(r.messages.map((m) => m.kind), ['product', 'product', 'product', 'text']);
  assert.deepEqual(r.messages.slice(0, 3).map((m) => m.product.id), ['jbhifi:3', 'jbhifi:1', 'jbhifi:2']);
  assert.equal(r.messages[3].text, 'All on special');
  const seen = await b.call(`/api/conv/${k(a.id)}`);
  assert.deepEqual(seen.messages.slice(-4).map((m) => m.kind), ['product', 'product', 'product', 'text']);
  assert.equal((await b.call('/api/conv')).chats.find((x) => x.key === a.id).last.text, 'All on special');
  const pushes = env.DB.raw.prepare("SELECT body FROM notifications WHERE user_id = ? AND kind = 'chat'").all(b.id);
  assert.equal(pushes.length, 1);
  assert.match(pushes[0].body, /Shared 3 products/);
  // More than 10 is refused; no note means products only.
  const eleven = Array.from({ length: 11 }, (_, i) => `jbhifi:${i + 2}`);
  assert.equal((await a.call(`/api/conv/${k(b.id)}/products`, { product_ids: eleven })).status, 400);
  const g = await a.call('/api/groups', { members: [b.id, c.id], name: 'Fam' });
  const gr = await a.call(`/api/conv/${k('g:' + g.id)}/products`, { product_ids: eleven.slice(0, 10) });
  assert.equal(gr.messages.length, 10);
  assert.ok(gr.messages.every((m) => m.kind === 'product'));
});

test('profile photos: upload (checked and size-limited), versions in one batch, served, removed', async () => {
  const { person, befriend, env } = setup();
  const a = await person('Ann'), b = await person('Ben');
  await befriend(a, b);
  const webp = (n) => { const x = new Uint8Array(n); x.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]); return btoa(String.fromCharCode(...x)); };
  assert.equal((await a.call('/api/me')).user.avatar, null);
  // Only WebP/JPEG, only under 60 KB, and the bytes must match the type.
  assert.equal((await a.call('/api/me/avatar', { type: 'image/png', big: webp(100), small: webp(50) }, 'PUT')).status, 400);
  assert.equal((await a.call('/api/me/avatar', { type: 'image/jpeg', big: webp(100), small: webp(50) }, 'PUT')).status, 400);
  const huge = btoa(String.fromCharCode(...new Uint8Array(61 * 1024).fill(65)));
  assert.equal((await a.call('/api/me/avatar', { type: 'image/webp', big: huge, small: webp(50) }, 'PUT')).status, 400);
  const r = await a.call('/api/me/avatar', { type: 'image/webp', big: webp(300), small: webp(120) }, 'PUT');
  assert.ok(r.v);
  assert.equal((await a.call('/api/me')).user.avatar, r.v);
  const v = await b.call(`/api/avatars?ids=${encodeURIComponent(a.id)},${encodeURIComponent(b.id)}`);
  assert.deepEqual(v.avatars, { [a.id]: r.v });
  const pic = await b.raw(`/api/avatar/${encodeURIComponent(a.id)}/l?v=${r.v}`);
  assert.equal(pic.status, 200);
  assert.equal(pic.headers.get('Content-Type'), 'image/webp');
  assert.match(pic.headers.get('Cache-Control'), /immutable/);
  assert.equal((await pic.arrayBuffer()).byteLength, 300);
  assert.equal((await (await b.raw(`/api/avatar/${encodeURIComponent(a.id)}/s`)).arrayBuffer()).byteLength, 120);
  await a.call('/api/me/avatar', null, 'DELETE');
  assert.deepEqual((await b.call(`/api/avatars?ids=${encodeURIComponent(a.id)}`)).avatars, {});
  assert.equal((await b.raw(`/api/avatar/${encodeURIComponent(a.id)}/s`)).status, 404);
});

test('group photo: only the owner sets or removes it; everyone sees a note; served as g:<id>', async () => {
  const { person, befriend } = setup();
  const a = await person('Ann'), b = await person('Ben'), c = await person('Cat');
  await befriend(a, b); await befriend(a, c);
  const g = await a.call('/api/groups', { members: [b.id, c.id], name: 'Fam' });
  const webp = (n) => { const x = new Uint8Array(n); x.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]); return btoa(String.fromCharCode(...x)); };
  const pic = { type: 'image/webp', big: webp(200), small: webp(90) };
  assert.equal((await b.call(`/api/groups/${g.id}/avatar`, pic, 'PUT')).status, 403);
  const r = await a.call(`/api/groups/${g.id}/avatar`, pic, 'PUT');
  assert.ok(r.v);
  const key = `g:${g.id}`;
  assert.deepEqual((await b.call(`/api/avatars?ids=${encodeURIComponent(key)}`)).avatars, { [key]: r.v });
  const img = await b.raw(`/api/avatar/${encodeURIComponent(key)}/s?v=${r.v}`);
  assert.equal(img.status, 200);
  assert.equal((await img.arrayBuffer()).byteLength, 90);
  const conv = await b.call(`/api/conv/${encodeURIComponent(key)}?full=1`);
  assert.equal(conv.conv.group.avatar, r.v);
  assert.ok(conv.messages.some((m) => m.kind === 'event' && /changed the group photo/.test(m.text)));
  assert.equal((await c.call(`/api/groups/${g.id}/avatar`, null, 'DELETE')).status, 403);
  await a.call(`/api/groups/${g.id}/avatar`, null, 'DELETE');
  assert.deepEqual((await b.call(`/api/avatars?ids=${encodeURIComponent(key)}`)).avatars, {});
});
