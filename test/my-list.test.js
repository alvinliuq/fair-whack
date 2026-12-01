// One list per person ("My List"), sorted into fixed + own categories.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { makeD1, migrate } from '../dev/d1shim.js';
import { handle } from '../shared/api.js';

const MIG = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../db/migrations');

function setup() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-ml-')), 't.db');
  migrate(file);
  const env = { DB: makeD1(file), INVITE_CODE: 'beta', ADMIN_CODE: 'admin', SESSION_SECRET: 's' };
  const now = new Date().toISOString();
  const ins = env.DB.raw.prepare("INSERT INTO retailer_product (id, retailer, retailer_product_id, name, category, cur_price_cents, cur_captured_at) VALUES (?, 'coles', ?, ?, ?, 100, ?)");
  ins.run('coles:1', '1', 'Bananas', 'Fruit & Veg', now);
  ins.run('coles:2', '2', 'Dog food', 'Pet', now);
  ins.run('coles:3', '3', 'Running shoes', 'Clothing & Shoes', now);
  const person = async (name) => {
    const res = await handle(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ name, code: 'beta' }) }), env);
    const cookie = res.headers.get('Set-Cookie')?.split(';')[0];
    return async (p, body, method) => {
      const r = await handle(new Request(`http://x${p}`, { method: method || (body ? 'POST' : 'GET'), headers: { Cookie: cookie }, body: body ? JSON.stringify(body) : undefined }), env);
      return { status: r.status, ...(await r.json()) };
    };
  };
  return { env, person };
}

test('one list: items get their product category unless one is picked; own categories can be added, renamed and removed', async () => {
  const { person } = setup();
  const me = await person('Ann');
  assert.equal((await me('/api/my-list/items', { product_id: 'coles:1' })).ok, true);
  await me('/api/my-list/items', { product_id: 'coles:3' });
  let d = await me('/api/lists');
  assert.equal(d.lists.length, 1);
  assert.equal(d.lists[0].name, 'My List');
  const cat = (pid) => d.lists[0].items.find((i) => i.product.id === pid).category;
  assert.equal(cat('coles:1'), 'Fresh Food');
  assert.equal(cat('coles:3'), 'Other', 'not in a Top 20 group');
  assert.deepEqual(d.categories.filter((c) => c.fixed).map((c) => c.name),
    ['Fresh Food', 'Food & Drinks', 'Cleaning & Household', 'Health & Beauty', 'Baby & Kids', 'Pets', 'Electronics', 'Home & Hardware', 'Other']);

  assert.equal((await me('/api/list-categories', { name: 'fresh food' })).status, 400, 'a fixed name cannot be reused');
  assert.equal((await me('/api/my-list/items', { product_id: 'coles:2', category: 'Nope' })).status, 400, 'unknown category');
  const own = await me('/api/list-categories', { name: 'Weekly shop' });
  assert.equal((await me('/api/list-categories', { name: 'weekly SHOP' })).status, 400, 'no duplicates');
  await me('/api/my-list/items', { product_id: 'coles:2', category: 'Weekly shop' });
  d = await me('/api/lists');
  assert.equal(cat('coles:2'), 'Weekly shop');
  const saved = await me('/api/saved');
  assert.equal(saved.saved.find((s) => s.product_id === 'coles:2').category, 'Weekly shop');
  assert.ok(saved.categories.some((c) => c.name === 'Weekly shop' && c.id === own.id));

  // Change an item's category.
  const item = d.lists[0].items.find((i) => i.product.id === 'coles:1');
  await me(`/api/items/${item.id}`, { category: 'Weekly shop' }, 'PATCH');
  d = await me('/api/lists');
  assert.equal(cat('coles:1'), 'Weekly shop');

  // Rename moves items; remove sends them back to their product's category.
  await me(`/api/list-categories/${own.id}`, { name: 'Big shop' }, 'PATCH');
  d = await me('/api/lists');
  assert.equal(cat('coles:2'), 'Big shop');
  await me(`/api/list-categories/${own.id}`, null, 'DELETE');
  d = await me('/api/lists');
  assert.equal(cat('coles:2'), 'Pets');
  assert.equal(cat('coles:1'), 'Fresh Food');
  assert.ok(!d.categories.some((c) => c.name === 'Big shop'));

  // Another person can't touch my categories.
  const mine = await me('/api/list-categories', { name: 'Mine' });
  const bob = await person('Bob');
  assert.equal((await bob(`/api/list-categories/${mine.id}`, null, 'DELETE')).status, 404);
  assert.equal((await bob('/api/my-list/items', { product_id: 'coles:1', category: 'Mine' })).status, 400);
});

test('migration: each person keeps one list holding everything from their old lists', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-mig-')), 't.db');
  const db = new DatabaseSync(file);
  const files = fs.readdirSync(MIG).filter((x) => x.endsWith('.sql')).sort();
  const at = files.indexOf('0022_one_list.sql');
  for (const f of files.slice(0, at)) db.exec(fs.readFileSync(path.join(MIG, f), 'utf8'));
  const L = db.prepare('INSERT INTO lists (id, user_id, name, created_at, sort_order) VALUES (?, ?, ?, ?, ?)');
  L.run('l1', 'u1', 'Party', '2026-11-02', 2); L.run('l2', 'u1', 'Weekly', '2026-11-03', 1); L.run('l3', 'u2', 'My list', '2026-11-01', 1);
  const I = db.prepare("INSERT INTO list_items (id, list_id, product_id, alert_mode, created_at) VALUES (?, ?, ?, ?, '2026-11-05')");
  I.run('i1', 'l2', 'p1', 'any'); I.run('i2', 'l1', 'p1', 'off'); I.run('i3', 'l1', 'p2', 'half'); I.run('i4', 'l3', 'p3', 'any');
  db.exec(fs.readFileSync(path.join(MIG, files[at]), 'utf8'));
  assert.deepEqual(db.prepare('SELECT id, user_id, name FROM lists ORDER BY id').all().map((r) => ({ ...r })),
    [{ id: 'l2', user_id: 'u1', name: 'My List' }, { id: 'l3', user_id: 'u2', name: 'My List' }]);
  const items = db.prepare('SELECT id, list_id, product_id, alert_mode, category FROM list_items ORDER BY id').all().map((r) => ({ ...r }));
  assert.deepEqual(items, [
    { id: 'i1', list_id: 'l2', product_id: 'p1', alert_mode: 'any', category: null },
    { id: 'i3', list_id: 'l2', product_id: 'p2', alert_mode: 'half', category: null },
    { id: 'i4', list_id: 'l3', product_id: 'p3', alert_mode: 'any', category: null },
  ]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'list_keep'").get().n, 0);
});

test('Home digest carries each special’s list category', async () => {
  const { env, person } = setup();
  env.DB.raw.prepare("UPDATE retailer_product SET cur_is_special = 1, cur_was_cents = 200 WHERE id = 'coles:2'").run();
  const me = await person('Cat');
  await me('/api/my-list/items', { product_id: 'coles:2' });
  const d = await me('/api/digest');
  assert.equal(d.byStore[0].listCat, 'Pets');
  assert.ok(d.categories.length >= 9);
});

test('category order: saved per person, new categories keep their usual place, used by the list', async () => {
  const { person } = setup();
  const me = await person('Ord');
  const own = await me('/api/list-categories', { name: 'Weekly' });
  const keys = (await me('/api/lists')).categories.map((c) => c.key);
  assert.equal(keys.at(-1), `c:${own.id}`);
  const wanted = [`c:${own.id}`, 'Pets', ...keys.filter((k) => k !== `c:${own.id}` && k !== 'Pets')];
  assert.equal((await me('/api/list-categories/order', { keys: [...wanted, 'nope'] }, 'PUT')).ok, true);
  assert.deepEqual((await me('/api/lists')).categories.map((c) => c.key), wanted);
  const two = await me('/api/list-categories', { name: 'Party' });
  const after = (await me('/api/saved')).categories.map((c) => c.key);
  assert.deepEqual(after, [...wanted, `c:${two.id}`], 'a new one goes at the end');
  await me(`/api/list-categories/${own.id}`, null, 'DELETE');
  assert.equal((await me('/api/digest')).categories[0].name, 'Pets');
  const other = await person('Other');
  assert.equal((await other('/api/lists')).categories[0].name, 'Fresh Food', 'nobody else is affected');
});
