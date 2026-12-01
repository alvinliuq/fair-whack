// Admin → Possible matches in batches: suggestions, batch Same/Different, conflicts skipped, undo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeD1, migrate } from '../dev/d1shim.js';
import { handle } from '../shared/api.js';
import { matchHint, variantConflict } from '../shared/match-hint.js';

const N = (name, brand) => ({ name, brand });

test('suggestion: flavour or version words differ -> different; alike names -> same', () => {
  assert.equal(matchHint(N('Pauls Plus Protein Yoghurt Pouch Strawberry', 'Pauls'), N('Pauls Plus Protein Yoghurt Pouch Blueberry 150g', 'Pauls')).hint, 'different');
  assert.equal(matchHint(N('Panadol Paracetamol Pain Relief 16 Tablets', 'Panadol'), N('Panadol Extra Paracetamol Pain Relief 16 pack', 'Panadol')).hint, 'different');
  assert.equal(matchHint(N('Red Bull Energy Drink 4x250ml', 'Red Bull'), N('Red Bull Energy Drink Zero Sugar 4x250ml', 'Red Bull')).hint, 'different');
  assert.equal(matchHint(N('Lemnos Smooth Fetta', 'Lemnos'), N('Lemnos Smooth Fetta Cheese 200g', 'Lemnos')).hint, 'same');
  assert.equal(variantConflict(N('Curash Fragrance Free Baby Wipes', 'Curash'), N('Curash Baby Wipes Fragrance Free', 'Curash')), null);
  // Near-identical photos lift a weaker name match to "same"; very different photos make it unsure.
  assert.equal(matchHint(N('Yumis Traditional Hommus', 'Yumis'), N("Yumi's Traditional Middle Eastern Hommus 500g", 'Yumis'), { shape: 0.95, colour: 0.97 }).hint, 'same');
  assert.equal(matchHint(N('Monster Energy Green Can', 'Monster'), N('Monster Energy Drink Can Green', 'Monster'), { shape: 0.4, colour: 0.6 }).hint, 'unsure');
});

test('batch: approve and reject many, skip conflicts and reports, undo the last batch', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-batch-')), 't.db');
  migrate(file);
  const env = { DB: makeD1(file), INVITE_CODE: 'beta', ADMIN_CODE: 'admin', SESSION_SECRET: 's' };
  const now = new Date().toISOString();
  const prod = (id, r, name, canon = null) => env.DB.raw.prepare("INSERT INTO retailer_product (id, retailer, retailer_product_id, name, brand, cur_price_cents, cur_captured_at, canonical_product_id, match_method) VALUES (?, ?, ?, ?, 'B', 100, ?, ?, 'self')").run(id, r, id, name, now, canon || `c:${id}`);
  prod('woolworths:1', 'woolworths', 'Smooth Fetta'); prod('coles:1', 'coles', 'Smooth Fetta Cheese');
  prod('woolworths:2', 'woolworths', 'Pauls Yoghurt Strawberry'); prod('coles:2', 'coles', 'Pauls Yoghurt Blueberry');
  prod('woolworths:3', 'woolworths', 'Milo Cereal'); prod('coles:3', 'coles', 'Milo Breakfast Cereal'); prod('coles:4', 'coles', 'Milo Cereal Big');
  prod('woolworths:5', 'woolworths', 'Tea'); prod('coles:5', 'coles', 'Tea Bags');
  const cand = (a, b, status = 'pending') => Number(env.DB.raw.prepare("INSERT INTO match_candidate (product_a, product_b, score, status, created_at) VALUES (?, ?, 0.7, ?, ?)").run(a, b, status, now).lastInsertRowid);
  const c1 = cand('coles:1', 'woolworths:1'), c2 = cand('coles:2', 'woolworths:2'), c3 = cand('coles:3', 'woolworths:3'), c4 = cand('coles:4', 'woolworths:3'), c5 = cand('coles:5', 'woolworths:5', 'reported');
  const res = await handle(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ name: 'Boss', code: 'admin' }) }), env);
  const cookie = res.headers.get('Set-Cookie').split(';')[0];
  const admin = async (p, body) => { const r = await handle(new Request(`http://x${p}`, { method: body ? 'POST' : 'GET', headers: { Cookie: cookie }, body: body ? JSON.stringify(body) : undefined }), env); return { status: r.status, ...(await r.json()) }; };

  const list = await admin('/api/admin/matches');
  assert.equal(list.matches.length, 5);
  assert.equal(list.matches.find((m) => m.id === c2).hint, 'different');
  assert.equal(list.matches.find((m) => m.id === c1).hint, 'same');

  // c3 and c4 both use woolworths:3 -> only the first is linked. c5 was reported -> skipped.
  const r = await admin('/api/admin/matches/batch', { approve: [c1, c3, c4, c5], reject: [c2] });
  assert.equal(r.approved, 2); assert.equal(r.rejected, 1);
  assert.deepEqual(r.skipped.map((s) => s.id).sort(), [c4, c5].sort());
  const canon = (id) => env.DB.raw.prepare('SELECT canonical_product_id AS c FROM retailer_product WHERE id = ?').get(id).c;
  const status = (id) => env.DB.raw.prepare('SELECT status FROM match_candidate WHERE id = ?').get(id).status;
  assert.equal(canon('coles:1'), canon('woolworths:1'));
  assert.equal(canon('coles:3'), canon('woolworths:3'));
  assert.equal(status(c2), 'rejected'); assert.equal(status(c4), 'pending'); assert.equal(status(c5), 'reported');

  // woolworths:3 now has its Coles twin, so the other Coles candidate cannot be linked too.
  const again = await admin('/api/admin/matches/batch', { approve: [c4] });
  assert.equal(again.approved, 0); assert.match(again.skipped[0].why, /already linked/);

  assert.ok((await admin('/api/admin/matches')).lastBatch);
  const u = await admin('/api/admin/matches/undo', {});
  assert.equal(u.restored, 3);
  assert.equal(status(c1), 'pending'); assert.equal(status(c2), 'pending');
  assert.equal(canon('coles:1'), 'c:coles:1'); assert.equal(canon('woolworths:1'), 'c:woolworths:1');
  assert.equal(canon('woolworths:3'), 'c:woolworths:3');
  assert.equal((await admin('/api/admin/matches')).lastBatch, null);
  assert.equal((await admin('/api/admin/matches/undo', {})).status, 404);
});

test('batch: one product can gain twins at two stores at once (ALDI ↔ Coles and ALDI ↔ Woolworths)', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-batch2-')), 't.db');
  migrate(file);
  const env = { DB: makeD1(file), INVITE_CODE: 'beta', ADMIN_CODE: 'admin', SESSION_SECRET: 's' };
  const now = new Date().toISOString();
  const prod = (id, r, canon) => env.DB.raw.prepare("INSERT INTO retailer_product (id, retailer, retailer_product_id, name, brand, cur_price_cents, cur_captured_at, canonical_product_id, match_method) VALUES (?, ?, ?, 'Red Bull Energy Drink 4x250ml', 'Red Bull', 100, ?, ?, 'rule')").run(id, r, id, now, canon);
  // Coles and Woolworths already linked to each other; ALDI on its own.
  prod('aldi:1', 'aldi', 'c:aldi:1'); prod('coles:1', 'coles', 'c:coles:1'); prod('woolworths:1', 'woolworths', 'c:coles:1');
  const cand = (a, b) => Number(env.DB.raw.prepare("INSERT INTO match_candidate (product_a, product_b, score, status, created_at) VALUES (?, ?, 0.8, 'pending', ?)").run(a, b, now).lastInsertRowid);
  const c1 = cand('aldi:1', 'coles:1'), c2 = cand('aldi:1', 'woolworths:1');
  const res = await handle(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ name: 'Boss', code: 'admin' }) }), env);
  const cookie = res.headers.get('Set-Cookie').split(';')[0];
  const admin = async (p, body) => { const r = await handle(new Request(`http://x${p}`, { method: body ? 'POST' : 'GET', headers: { Cookie: cookie }, body: body ? JSON.stringify(body) : undefined }), env); return { status: r.status, ...(await r.json()) }; };
  const r = await admin('/api/admin/matches/batch', { approve: [c1, c2] });
  assert.equal(r.approved, 2); assert.equal(r.skipped.length, 0);
  const canon = (id) => env.DB.raw.prepare('SELECT canonical_product_id AS c FROM retailer_product WHERE id = ?').get(id).c;
  assert.equal(canon('aldi:1'), canon('coles:1'));
  assert.equal(canon('woolworths:1'), canon('coles:1'), 'Coles ↔ Woolworths link kept');
  await admin('/api/admin/matches/undo', {});
  assert.equal(canon('aldi:1'), 'c:aldi:1'); assert.equal(canon('coles:1'), 'c:coles:1'); assert.equal(canon('woolworths:1'), 'c:coles:1');
});

test('batch: "All same" can link two listings at one store, only when asked', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-batch3-')), 't.db');
  migrate(file);
  const env = { DB: makeD1(file), INVITE_CODE: 'beta', ADMIN_CODE: 'admin', SESSION_SECRET: 's' };
  const now = new Date().toISOString();
  for (const [id, r] of [['coles:1', 'coles'], ['chemistwarehouse:1', 'chemistwarehouse'], ['chemistwarehouse:2', 'chemistwarehouse']]) {
    env.DB.raw.prepare("INSERT INTO retailer_product (id, retailer, retailer_product_id, name, brand, cur_price_cents, cur_captured_at, canonical_product_id, match_method) VALUES (?, ?, ?, 'BioGaia Drops', 'BioGaia', 100, ?, ?, 'self')").run(id, r, id, now, `c:${id}`);
  }
  const cand = (a, b) => Number(env.DB.raw.prepare("INSERT INTO match_candidate (product_a, product_b, score, status, created_at) VALUES (?, ?, 0.8, 'pending', ?)").run(a, b, now).lastInsertRowid);
  const c1 = cand('chemistwarehouse:1', 'coles:1'), c2 = cand('chemistwarehouse:2', 'coles:1');
  const res = await handle(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ name: 'Boss', code: 'admin' }) }), env);
  const cookie = res.headers.get('Set-Cookie').split(';')[0];
  const admin = async (p, body) => { const r = await handle(new Request(`http://x${p}`, { method: body ? 'POST' : 'GET', headers: { Cookie: cookie }, body: body ? JSON.stringify(body) : undefined }), env); return { status: r.status, ...(await r.json()) }; };
  const plain = await admin('/api/admin/matches/batch', { approve: [c1, c2] });
  assert.equal(plain.approved, 1); assert.equal(plain.skipped.length, 1);
  await admin('/api/admin/matches/undo', {});
  const all = await admin('/api/admin/matches/batch', { approve: [c1, c2], sameStore: true });
  assert.equal(all.approved, 2);
  const canon = (id) => env.DB.raw.prepare('SELECT canonical_product_id AS c FROM retailer_product WHERE id = ?').get(id).c;
  assert.equal(canon('chemistwarehouse:1'), canon('coles:1'));
  assert.equal(canon('chemistwarehouse:2'), canon('coles:1'));
});
