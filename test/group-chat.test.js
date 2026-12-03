// Group chats (3 Dec): start with friends, share products, rename, add people, members add each other, leave.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeD1, migrate } from '../dev/d1shim.js';
import { handle } from '../shared/api.js';

function setup() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-group-')), 't.db');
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
    const id = (await res.json()).user.id;
    await call('/api/social');
    return { call, id };
  };
  const befriend = async (x, y) => {
    const h = (await y.call('/api/social')).me.handle;
    await x.call('/api/friends/request', { handle: h });
    await y.call(`/api/friends/${x.id}/accept`, {});
  };
  return { env, person, befriend };
}

test('group chat: start, share, unread, rename, add, members befriend each other, leave', async () => {
  const { person, befriend } = setup();
  const a = await person('Ann'), b = await person('Ben'), c = await person('Cat'), d = await person('Dan'), e = await person('Eve');
  await befriend(a, b); await befriend(a, c); await befriend(a, d);

  // Needs at least 2 friends; strangers are dropped.
  assert.equal((await a.call('/api/groups', { members: [b.id] })).status, 400);
  assert.equal((await a.call('/api/groups', { members: [b.id, e.id] })).status, 400);
  const g = await a.call('/api/groups', { members: [b.id, c.id, e.id] });
  assert.equal(g.ok, true);
  const gid = g.id;

  // Ben sees it in his chats, titled by the other members, with the "started" note unread.
  let list = await b.call('/api/chats');
  const row = list.chats.find((x) => x.group);
  assert.equal(row.group.title, 'Ann, Cat');
  assert.equal(row.group.count, 3);
  assert.equal(row.unread, 1);
  assert.equal((await b.call('/api/social')).unreadChats, 1);
  assert.equal((await b.call('/api/social')).groups[0].id, gid);
  // Not a member: no access.
  assert.equal((await e.call(`/api/groups/${gid}`)).status, 404);
  assert.equal((await d.call(`/api/groups/${gid}`, { text: 'hi' })).status, 404);

  // Share a product and a text into the group.
  const p = await a.call(`/api/groups/${gid}`, { product_id: 'jbhifi:1', text: 'half price!' });
  assert.equal(p.message.kind, 'product');
  assert.equal(p.message.best.id, 'jbhifi:1');
  await c.call(`/api/groups/${gid}`, { text: 'Nice' });
  const bv = await b.call(`/api/groups/${gid}?read=1`);
  assert.deepEqual(bv.messages.map((m) => m.kind), ['event', 'product', 'text']);
  assert.equal(bv.messages[2].from.name, 'Cat');
  assert.equal((await b.call('/api/social')).unreadChats, 0);
  // Ben and Cat aren't friends: Cat shows as someone Ben can add.
  assert.equal(bv.group.members.find((m) => m.id === c.id).status, 'none');

  // Reactions in a group are counted.
  await b.call(`/api/chat-messages/${p.message.id}/react`, { emoji: 'want' });
  await c.call(`/api/chat-messages/${p.message.id}/react`, { emoji: 'want' });
  const av = await a.call(`/api/groups/${gid}`);
  assert.equal(av.messages[1].reactions.counts.want, 2);
  assert.equal((await e.call(`/api/chat-messages/${p.message.id}/react`, { emoji: 'like' })).status, 404);

  // Any member renames; empty name goes back to members' names.
  await b.call(`/api/groups/${gid}`, { name: '  Weekend   shop ' }, 'PUT');
  assert.equal((await c.call(`/api/groups/${gid}`)).group.title, 'Weekend shop');
  assert.match((await c.call('/api/chats')).chats.find((x) => x.group).last.text, /Ben named the group “Weekend shop”/);

  // Members add their own friends only.
  assert.equal((await b.call(`/api/groups/${gid}/members`, { ids: [d.id] })).status, 400); // not Ben's friend
  assert.equal((await a.call(`/api/groups/${gid}/members`, { ids: [d.id, b.id] })).added, 1);
  assert.equal((await d.call(`/api/groups/${gid}`)).group.members.length, 4);

  // Members add each other as friends from the group; the other still accepts.
  assert.equal((await b.call(`/api/groups/${gid}/members/${c.id}/friend`, {})).status, 'requested');
  assert.equal((await b.call(`/api/groups/${gid}/members/${e.id}/friend`, {})).status, 404);
  const cs = await c.call('/api/social');
  assert.equal(cs.incoming[0].id, b.id);
  assert.equal((await c.call(`/api/groups/${gid}/members/${b.id}/friend`, {})).status, 'friends');
  assert.equal((await b.call(`/api/groups/${gid}`)).group.members.find((m) => m.id === c.id).status, 'friends');

  // 1:1 chats are unaffected by group messages.
  assert.equal((await b.call('/api/chats')).chats.filter((x) => x.friend && x.unread).length, 0);

  // Blocked people's messages are hidden from the blocker.
  await b.call(`/api/friends/${d.id}/block`, {});
  await d.call(`/api/groups/${gid}`, { text: 'from Dan' });
  assert.ok(!(await b.call(`/api/groups/${gid}`)).messages.some((m) => m.text === 'from Dan'));
  assert.ok((await a.call(`/api/groups/${gid}`)).messages.some((m) => m.text === 'from Dan'));

  // Leaving; the last one out deletes the group.
  for (const x of [b, c, d]) assert.equal((await x.call(`/api/groups/${gid}/leave`, {})).ok, true);
  assert.equal((await b.call(`/api/groups/${gid}`)).status, 404);
  assert.match((await a.call(`/api/groups/${gid}`)).messages.at(-1).text, /Dan left the group/);
  await a.call(`/api/groups/${gid}/leave`, {});
  assert.equal((await a.call('/api/chats')).chats.filter((x) => x.group).length, 0);
});
