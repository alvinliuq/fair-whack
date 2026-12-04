// 4 Dec: "Price not right?" — a tester's report live-checks the product; what that can't settle goes to Admin.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeD1, migrate } from '../dev/d1shim.js';
import { handle } from '../shared/api.js';

const ld = (price) => `<html><script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'X', offers: { '@type': 'Offer', price } })}</script></html>`;
let shopPrice = 4.5;
let shopStatus = 200;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  if (String(url).startsWith('https://shop.test/')) return new Response(shopStatus === 200 ? ld(shopPrice) : 'no', { status: shopStatus });
  return realFetch(url);
};

function setup() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-pr-')), 't.db');
  migrate(file);
  const env = { DB: makeD1(file), INVITE_CODE: 'beta', ADMIN_CODE: 'admin', SESSION_SECRET: 's' };
  const old = new Date(Date.now() - 3 * 3600000).toISOString();
  const ins = env.DB.raw.prepare(`INSERT INTO retailer_product (id, retailer, retailer_product_id, name, category, cur_price_cents, cur_was_cents, cur_is_special, cur_captured_at, product_url, verified_at)
      VALUES (?, 'coles', ?, ?, 'Pantry', ?, ?, ?, ?, ?, ?)`);
  ins.run('coles:1', '1', 'Muesli', 195, 450, 1, old, 'https://shop.test/p/1', old);
  ins.run('coles:2', '2', 'Rice', 300, null, 0, old, 'https://shop.test/p/2', old);
  const person = async (name, code = 'beta') => {
    const res = await handle(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ name, code }) }), env);
    const cookie = res.headers.get('Set-Cookie')?.split(';')[0];
    return async (p, body) => {
      const r = await handle(new Request(`http://x${p}`, { method: body ? 'POST' : 'GET', headers: { Cookie: cookie }, body: body ? JSON.stringify(body) : undefined }), env);
      return { status: r.status, ...(await r.json()) };
    };
  };
  return { env, person };
}

test('a report whose live check finds another price fixes it for everyone at once', async () => {
  const { env, person } = setup();
  const ann = await person('Ann');
  shopPrice = 4.5; shopStatus = 200;
  const r = await ann('/api/product/coles:1/price-report', { reason: 'special_ended', sitePrice: '4.50' });
  assert.equal(r.outcome, 'fixed');
  assert.equal(r.product.price, 450);
  assert.equal(r.product.special, false, 'the ended special is gone');
  const row = env.DB.raw.prepare('SELECT * FROM price_reports').get();
  assert.equal(row.status, 'fixed'); assert.equal(row.app_cents, 195); assert.equal(row.site_cents, 450);
});

test('a price the shop page confirms waits for an admin, who sets it by hand or dismisses', async () => {
  const { env, person } = setup();
  const ann = await person('Ann');
  shopPrice = 3; shopStatus = 200;
  assert.equal((await ann('/api/product/coles:2/price-report', {})).status, 400, 'a reason is needed');
  assert.equal((await ann('/api/product/coles:2/price-report', { reason: 'price', sitePrice: 'abc' })).status, 400);
  const r = await ann('/api/product/coles:2/price-report', { reason: 'price', sitePrice: '2.50', note: 'member price?' });
  assert.equal(r.outcome, 'confirmed');
  // A second report from the same person replaces the first.
  await ann('/api/product/coles:2/price-report', { reason: 'price', sitePrice: '2.40' });
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM price_reports').get().n, 1);

  assert.equal((await ann('/api/admin/price-reports')).status, 403, 'admins only');
  const admin = await person('Boss', 'admin');
  const list = await admin('/api/admin/price-reports');
  assert.equal(list.open.length, 1);
  assert.equal(list.open[0].site, 240); assert.equal(list.open[0].check, 'ok');
  assert.equal((await admin('/api/admin/overview')).pending.prices, 1);

  const fix = await admin(`/api/admin/price-reports/${list.open[0].id}`, { action: 'fix', price: '2.40', was: '3.00' });
  assert.equal(fix.product.price, 240); assert.equal(fix.product.was, 300); assert.equal(fix.product.special, true);
  const after = await admin('/api/admin/price-reports');
  assert.equal(after.open.length, 0); assert.equal(after.recent[0].resolution, 'manual');
  assert.equal(env.DB.raw.prepare("SELECT source FROM price_snapshot WHERE product_id = 'coles:2'").get().source, 'manual');
});

test('a shop page that cannot be read leaves the report for an admin; dismiss closes it', async () => {
  const { person } = setup();
  const ann = await person('Ann');
  shopStatus = 500;
  const r = await ann('/api/product/coles:2/price-report', { reason: 'other' });
  assert.equal(r.outcome, 'queued');
  const admin = await person('Boss', 'admin');
  const id = (await admin('/api/admin/price-reports')).open[0].id;
  assert.equal((await admin(`/api/admin/price-reports/${id}`, { action: 'dismiss' })).ok, true);
  assert.equal((await admin('/api/admin/price-reports')).open.length, 0);
});

test('admin removes a product that is no longer sold: gone from search and lists show it as removed; put back restores it', async () => {
  const { env, person } = setup();
  const ann = await person('Ann');
  await ann('/api/my-list/items', { product_id: 'coles:2' });
  shopStatus = 500;
  await ann('/api/product/coles:2/price-report', { reason: 'gone' });
  const admin = await person('Boss', 'admin');
  assert.equal((await ann('/api/admin/product/coles:2/remove', {})).status, 403, 'admins only');
  assert.equal((await admin('/api/admin/product/coles:2/remove', {})).removed, true);
  const rep = await admin('/api/admin/price-reports');
  assert.equal(rep.open.length, 0, 'its open reports are closed');
  assert.equal(rep.recent[0].resolution, 'removed');
  assert.deepEqual(rep.removed.map((p) => p.id), ['coles:2']);
  const prod = await ann('/api/product/coles:2');
  assert.equal(prod.product.removed, true);
  assert.equal(prod.offers.length, 0, 'not offered anywhere');
  const lists = await ann('/api/lists');
  const it = lists.lists[0].items.find((i) => i.product.id === 'coles:2');
  assert.equal(it.product.removed, true, 'still on My List, shown as no longer sold');
  // A data run (upsert) must not bring it back.
  env.DB.raw.prepare("UPDATE retailer_product SET cur_price_cents = 310 WHERE id = 'coles:2'").run();
  assert.ok(env.DB.raw.prepare("SELECT removed_at FROM retailer_product WHERE id = 'coles:2'").get().removed_at);
  await admin('/api/admin/product/coles:2/remove', { undo: true });
  assert.equal((await ann('/api/product/coles:2')).product.removed, false);
  assert.equal((await admin('/api/admin/price-reports')).removed.length, 0);
});

test('a removed product leaves the store page and cannot be added to a list or shared', async () => {
  const { env, person } = setup();
  const ann = await person('Ann');
  const admin = await person('Boss', 'admin');
  const ids = async () => (await ann('/api/browse?retailer=coles')).items.map((p) => p.id);
  assert.ok((await ids()).includes('coles:2'));
  await admin('/api/admin/product/coles:2/remove', {});
  assert.ok(!(await ids()).includes('coles:2'), 'gone from the store page');
  assert.equal((await ann('/api/my-list/items', { product_id: 'coles:2' })).status, 400);
  assert.equal((await ann('/api/shares', { product_id: 'coles:2', to: ['x'] })).status, 400);
  assert.equal((await ann('/api/my-list/items', { product_id: 'coles:1' })).ok, true, 'other products still fine');
  void env;
});
