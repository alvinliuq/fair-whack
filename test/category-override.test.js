// 2 Dec: admins can fix a product's category by hand; the fix shows in Top 20 at once and survives pipeline runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeD1, migrate } from '../dev/d1shim.js';
import { handle } from '../shared/api.js';

function setup() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-co-')), 't.db');
  migrate(file);
  const env = { DB: makeD1(file), INVITE_CODE: 'beta', ADMIN_CODE: 'admin', SESSION_SECRET: 's' };
  const now = new Date().toISOString();
  env.DB.raw.prepare("INSERT INTO retailer_product (id, retailer, retailer_product_id, name, category, cur_price_cents, cur_captured_at) VALUES ('costco:1', 'costco', '1', 'Mystery Gadget', 'Drinks', 54999, ?)").run(now);
  const person = async (name, code = 'beta') => {
    const res = await handle(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ name, code }) }), env);
    const cookie = res.headers.get('Set-Cookie')?.split(';')[0];
    return async (p, body, method) => {
      const r = await handle(new Request(`http://x${p}`, { method: method || (body ? 'POST' : 'GET'), headers: { Cookie: cookie }, body: body ? JSON.stringify(body) : undefined }), env);
      return { status: r.status, ...(await r.json()) };
    };
  };
  return { env, person };
}

test('admin fixes a category; testers cannot; back to automatic', async () => {
  const { env, person } = setup();
  const ann = await person('Ann');
  assert.equal((await ann('/api/admin/product/costco:1/category', { category: 'Electronics' }, 'PUT')).status, 403);
  const admin = await person('Boss', 'admin');
  assert.equal((await admin('/api/admin/product/costco:1/category')).fixed, null);
  const r = await admin('/api/admin/product/costco:1/category', { category: 'Electronics' }, 'PUT');
  assert.equal(r.category, 'Electronics');
  assert.equal(env.DB.raw.prepare("SELECT category FROM retailer_product WHERE id = 'costco:1'").get().category, 'Electronics');
  assert.equal((await admin('/api/admin/product/costco:1/category')).fixed, 'Electronics');
  assert.equal((await admin('/api/admin/product/costco:1/category', { category: 'Nope' }, 'PUT')).status, 400);
  const back = await admin('/api/admin/product/costco:1/category', { category: null }, 'PUT');
  assert.equal(back.fixed, null);
  assert.equal(back.category, 'Other'); // the automatic rules for "Mystery Gadget" at Costco
});
