// Social loop P1 (3 Dec): chats between friends, shared products as messages, reactions, "added to their list"
// feedback, reports, and People you may know.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeD1, migrate } from '../dev/d1shim.js';
import { handle } from '../shared/api.js';

function setup() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-chat-')), 't.db');
  migrate(file);
  const env = { DB: makeD1(file), INVITE_CODE: 'beta', ADMIN_CODE: 'admin', SESSION_SECRET: 's' };
  const now = new Date().toISOString();
  env.DB.raw.prepare("INSERT INTO retailer_product (id, retailer, retailer_product_id, name, cur_price_cents, cur_captured_at, canonical_product_id) VALUES ('jbhifi:1', 'jbhifi', '1', 'Dyson V8', 49900, ?, 'c1')").run(now);
  env.DB.raw.prepare("INSERT INTO retailer_product (id, retailer, retailer_product_id, name, cur_price_cents, cur_captured_at, canonical_product_id) VALUES ('bigw:1', 'bigw', '1', 'Dyson V8 vacuum', 45900, ?, 'c1')").run(now);
  const person = async (name, code = 'beta') => {
    const res = await handle(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ name, code }) }), env);
    const cookie = res.headers.get('Set-Cookie').split(';')[0];
    const call = async (p, body, method) => {
      const r = await handle(new Request(`http://x${p}`, { method: method || (body ? 'POST' : 'GET'), headers: { Cookie: cookie }, body: body ? JSON.stringify(body) : undefined }), env);
      return { status: r.status, ...(await r.json()) };
    };
    return { call, id: (await res.json()).user.id };
  };
  const befriend = async (x, y) => {
    const h = (await y.call('/api/social')).me.handle;
    await x.call('/api/friends/request', { handle: h });
    await y.call(`/api/friends/${x.id}/accept`, {});
  };
  return { env, person, befriend };
}

test('chat: only friends; texts, shared products, unread counts and read', async () => {
  const { person, befriend } = setup();
  const a = await person('Ann'), b = await person('Ben'), c = await person('Cat');
  await befriend(a, b);
  await c.call('/api/social');
  assert.equal((await c.call(`/api/chats/${a.id}`, { text: 'hi' })).status, 404);
  assert.equal((await a.call(`/api/chats/${b.id}`, { text: '  ' })).status, 400);

  const t = await a.call(`/api/chats/${b.id}`, { text: 'Look at this' });
  assert.equal(t.message.kind, 'text');
  assert.equal(t.message.mine, true);
  // Sharing through the share sheet lands in the chat too, with the best offer across matched stores.
  assert.equal((await a.call('/api/shares', { product_id: 'jbhifi:1', to: [b.id], note: 'half price soon?' })).sent, 1);
  // A double tap doesn't add a second message.
  await a.call('/api/shares', { product_id: 'jbhifi:1', to: [b.id] });

  assert.equal((await b.call('/api/social')).unreadChats, 2);
  const list = await b.call('/api/chats');
  assert.equal(list.chats[0].friend.id, a.id);
  assert.equal(list.chats[0].unread, 2);
  assert.match(list.chats[0].last.text, /^Shared: Dyson V8/);

  const chat = await b.call(`/api/chats/${a.id}?read=1`);
  assert.equal(chat.messages.length, 2);
  const prod = chat.messages[1];
  assert.equal(prod.kind, 'product');
  assert.equal(prod.text, 'half price soon?');
  assert.equal(prod.best.id, 'bigw:1');
  assert.equal(prod.stores, 2);
  assert.equal((await b.call('/api/social')).unreadChats, 0);
  assert.equal((await b.call('/api/social')).unseenShares, 0); // read in the chat = seen

  // Polling: only what's newer.
  const r = await b.call(`/api/chats/${a.id}`, { text: 'Nice!' });
  const poll = await a.call(`/api/chats/${b.id}?after=${encodeURIComponent(chat.now)}`);
  assert.deepEqual(poll.messages.map((m) => m.text), ['Nice!']);
  assert.equal(poll.messages[0].mine, false);

  // Delete own message only.
  assert.equal((await a.call(`/api/chat-messages/${r.message.id}`, null, 'DELETE')).status, 404);
  assert.equal((await b.call(`/api/chat-messages/${r.message.id}`, null, 'DELETE')).ok, true);
  const after = await a.call(`/api/chats/${b.id}`);
  assert.equal(after.messages.at(-1).deleted, true);
  assert.equal(after.messages.at(-1).text, null);

  // Removing the friend closes the chat.
  await a.call(`/api/friends/${b.id}`, null, 'DELETE');
  assert.equal((await b.call(`/api/chats/${a.id}`)).status, 404);
});

test('chat: sharing a product in the chat shows in Shared with you; reactions', async () => {
  const { person, befriend } = setup();
  const a = await person('Ann'), b = await person('Ben');
  await befriend(a, b);
  const m = (await a.call(`/api/chats/${b.id}`, { product_id: 'jbhifi:1', text: 'for you' })).message;
  assert.equal(m.kind, 'product');
  assert.equal((await b.call('/api/shares')).shares[0].product.id, 'jbhifi:1');
  assert.equal((await b.call(`/api/chat-messages/${m.id}/react`, { emoji: 'nope' })).status, 400);
  assert.equal((await b.call(`/api/chat-messages/${m.id}/react`, { emoji: 'want' })).emoji, 'want');
  const seen = (await a.call(`/api/chats/${b.id}`)).messages[0];
  assert.deepEqual(seen.reactions, { mine: null, theirs: 'want' });
  const poll = await a.call(`/api/chats/${b.id}?after=${encodeURIComponent(new Date().toISOString())}`);
  assert.deepEqual(poll.reactions[m.id], { mine: null, theirs: 'want' });
  await b.call(`/api/chat-messages/${m.id}/react`, { emoji: null });
  assert.deepEqual((await a.call(`/api/chats/${b.id}`)).messages[0].reactions, { mine: null, theirs: null });
});

test('feedback: adding a shared product (or its twin at another store) tells the sharer once', async () => {
  const { person, befriend, env } = setup();
  const a = await person('Ann'), b = await person('Ben');
  await befriend(a, b);
  await a.call('/api/shares', { product_id: 'jbhifi:1', to: [b.id] });
  env.DB.raw.prepare('DELETE FROM notifications').run();
  // Ben adds the same product at BIG W (matched twin).
  assert.equal((await b.call('/api/my-list/items', { product_id: 'bigw:1' })).ok, true);
  const msgs = (await a.call(`/api/chats/${b.id}`)).messages;
  assert.equal(msgs.at(-1).kind, 'added');
  assert.equal(msgs.at(-1).mine, false);
  const n = env.DB.raw.prepare("SELECT user_id, title FROM notifications WHERE kind = 'chat'").all();
  assert.equal(n.length, 1);
  assert.equal(n[0].user_id, a.id);
  assert.match(n[0].title, /Ben added your find/);
  assert.match((await a.call('/api/chats')).chats[0].last.text, /Ben added your find/);
  // Adding it again (or the other store) doesn't repeat it.
  await b.call('/api/my-list/items', { product_id: 'bigw:1', alert_mode: 'off' });
  await b.call('/api/my-list/items', { product_id: 'jbhifi:1' });
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE kind = 'added'").get().n, 1);
  // Adding a product nobody shared: nothing.
  await a.call('/api/my-list/items', { product_id: 'jbhifi:1' });
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE kind = 'added'").get().n, 1);
});

test('chat pushes are spaced out while unread', async () => {
  const { person, befriend, env } = setup();
  const a = await person('Ann'), b = await person('Ben');
  await befriend(a, b);
  env.DB.raw.prepare('DELETE FROM notifications').run();
  await a.call(`/api/chats/${b.id}`, { text: 'one' });
  await a.call(`/api/chats/${b.id}`, { text: 'two' });
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'chat'").get().n, 1);
  // Once Ben has read it, the next message is pushed again.
  await new Promise((r) => setTimeout(r, 5));
  await b.call(`/api/chats/${a.id}?read=1`);
  await new Promise((r) => setTimeout(r, 5));
  await a.call(`/api/chats/${b.id}`, { text: 'three' });
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'chat'").get().n, 2);
});

test('reports go to Admin', async () => {
  const { person, befriend } = setup();
  const admin = await person('Boss', 'admin');
  const a = await person('Ann'), b = await person('Ben');
  await befriend(a, b);
  const m = (await a.call(`/api/chats/${b.id}`, { text: 'buy my stuff' })).message;
  assert.equal((await b.call(`/api/chats/${a.id}/report`, { reason: 'x' })).status, 400);
  assert.equal((await b.call(`/api/chats/${a.id}/report`, { reason: 'spam', message_id: m.id })).ok, true);
  assert.equal((await a.call('/api/admin/chat-reports')).status, 403);
  const r = await admin.call('/api/admin/chat-reports');
  assert.equal(r.reports.length, 1);
  assert.equal(r.reports[0].message, 'buy my stuff');
  assert.equal(r.reports[0].reported_name, 'Ann');
  await admin.call(`/api/admin/chat-reports/${r.reports[0].id}/done`, {});
  assert.equal((await admin.call('/api/admin/chat-reports')).reports[0].status, 'done');
});

test('people you may know: share-link viewers, then friends of friends; dismiss; add', async () => {
  const { person, befriend, env } = setup();
  const a = await person('Ann'), b = await person('Ben'), c = await person('Cat'), d = await person('Dan');
  await befriend(a, b);
  await befriend(b, c);
  await d.call('/api/social');
  // Dan opened a link Ann shared.
  env.DB.raw.prepare("INSERT INTO share_links (id, user_id, product_id, created_at) VALUES ('L1', ?, 'jbhifi:1', ?)").run(a.id, new Date().toISOString());
  env.DB.raw.prepare("INSERT INTO share_link_views (link_id, user_id, owner_id, created_at) VALUES ('L1', ?, ?, ?)").run(d.id, a.id, new Date().toISOString());
  const s = await a.call('/api/friends/suggestions');
  assert.deepEqual(s.people.map((p) => p.id), [d.id, c.id]);
  assert.equal(s.people[0].openedMine, true);
  assert.equal(s.people[1].mutual, 1);
  assert.deepEqual((await d.call('/api/friends/suggestions')).people.map((p) => p.id), [a.id]);
  assert.equal((await d.call('/api/friends/suggestions')).people[0].openedTheirs, true);
  await a.call(`/api/friends/suggestions/${d.id}/hide`, {});
  assert.deepEqual((await a.call('/api/friends/suggestions')).people.map((p) => p.id), [c.id]);
  assert.equal((await a.call(`/api/friends/suggestions/${c.id}/add`, {})).status, 'requested');
  assert.deepEqual((await a.call('/api/friends/suggestions')).people, []);
});

test('migration: existing shares become chat messages', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-chatmig-')), 't.db');
  const sql = fs.readFileSync(path.resolve('db/migrations/0029_chats.sql'), 'utf8');
  const { DatabaseSync } = await import('node:sqlite');
  migrate(file);
  const db = new DatabaseSync(file);
  db.exec('DELETE FROM chat_messages; DELETE FROM chat_reads;');
  db.prepare("INSERT INTO shares (id, from_user, to_user, product_id, note, created_at, seen_at) VALUES ('s1', 'u:b', 'u:a', 'p1', 'hey', '2026-12-01T00:00:00Z', '2026-12-01T01:00:00Z')").run();
  db.prepare("INSERT INTO shares (id, from_user, to_user, product_id, note, created_at) VALUES ('s2', 'u:b', 'u:a', 'p2', NULL, '2026-12-02T00:00:00Z')").run();
  db.exec(sql);
  const msgs = db.prepare('SELECT * FROM chat_messages ORDER BY created_at').all();
  assert.deepEqual(msgs.map((m) => [m.pair, m.from_user, m.to_user, m.kind, m.product_id]), [['u:a|u:b', 'u:b', 'u:a', 'product', 'p1'], ['u:a|u:b', 'u:b', 'u:a', 'product', 'p2']]);
  assert.equal(db.prepare('SELECT read_at FROM chat_reads WHERE user_id = ?').get('u:a').read_at, '2026-12-01T00:00:00Z');
});

test('recommend a friend: card in the chat, add from the card, suggestion, rules', async () => {
  const { person, befriend, env } = setup();
  const a = await person('Ann'), b = await person('Ben'), c = await person('Cat'), x = await person('Xia');
  await befriend(a, b);
  await befriend(a, c);
  await x.call('/api/social');
  // Only friends can be recommended, and not to themselves.
  assert.equal((await a.call(`/api/chats/${b.id}`, { contact_id: x.id })).status, 400);
  assert.equal((await a.call(`/api/chats/${b.id}`, { contact_id: b.id })).status, 400);
  const m = (await a.call(`/api/chats/${b.id}`, { contact_id: c.id, text: 'She finds the best deals' })).message;
  assert.equal(m.kind, 'contact');
  assert.equal(m.contact.name, 'Cat');
  assert.match((await b.call('/api/chats')).chats[0].last.text, /^Recommended: Cat/);
  const seen = (await b.call(`/api/chats/${a.id}`)).messages[0];
  assert.equal(seen.contact.status, 'none');
  assert.equal(seen.text, 'She finds the best deals');
  // Ben sees Cat in People you may know, recommended by Ann.
  const pymk = (await b.call('/api/friends/suggestions')).people;
  assert.equal(pymk[0].id, c.id);
  assert.equal(pymk[0].introducedBy, 'Ann');
  // Only the person it was sent to can use the card.
  assert.equal((await a.call(`/api/chat-messages/${m.id}/add-contact`, {})).status, 404);
  env.DB.raw.prepare('DELETE FROM notifications').run();
  assert.equal((await b.call(`/api/chat-messages/${m.id}/add-contact`, {})).status, 'requested');
  const n = env.DB.raw.prepare("SELECT user_id, title, body FROM notifications WHERE kind = 'friend_request'").all();
  assert.equal(n.length, 1);
  assert.equal(n[0].user_id, c.id);
  assert.match(n[0].body, /Ann recommended you/);
  assert.equal((await b.call(`/api/chats/${a.id}`)).messages[0].contact.status, 'requested');
  // Recommend to several at once from the friends page.
  await befriend(a, x);
  const r = await a.call(`/api/friends/${x.id}/recommend`, { to: [b.id, c.id, x.id] });
  assert.equal(r.sent, 2);
});

test('delete a chat: gone from my list and history until something new; both deleted = removed for good', async () => {
  const { person, befriend, env } = setup();
  const a = await person('Ann'), b = await person('Ben');
  await befriend(a, b);
  await a.call(`/api/chats/${b.id}`, { text: 'old one' });
  await a.call('/api/shares', { product_id: 'jbhifi:1', to: [b.id] });
  assert.equal((await b.call('/api/chats')).chats.length, 1);
  assert.equal((await b.call(`/api/chats/${a.id}`, null, 'DELETE')).ok, true);
  assert.equal((await b.call('/api/chats')).chats.length, 0);
  assert.equal((await b.call('/api/shares')).shares.length, 0);
  assert.equal((await b.call('/api/social')).unreadChats, 0);
  assert.equal((await b.call(`/api/chats/${a.id}`)).messages.length, 0);
  // Ann still has hers.
  assert.equal((await a.call(`/api/chats/${b.id}`)).messages.length, 2);
  // Adding the product Ann shared before the delete doesn't bring the chat back.
  await b.call('/api/my-list/items', { product_id: 'jbhifi:1' });
  assert.equal((await b.call('/api/chats')).chats.length, 0);
  await new Promise((r) => setTimeout(r, 5));
  await a.call(`/api/chats/${b.id}`, { text: 'new one' });
  const c = (await b.call('/api/chats')).chats;
  assert.equal(c.length, 1);
  assert.equal(c[0].unread, 1);
  assert.deepEqual((await b.call(`/api/chats/${a.id}`)).messages.map((m) => m.text), ['new one']);
  // Once Ann deletes too, what both deleted is gone from the database.
  await a.call(`/api/chats/${b.id}`, null, 'DELETE');
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE body = 'old one'").get().n, 0);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE body = 'new one'").get().n, 1);
});
