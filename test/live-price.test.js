// 2 Dec: live price check of My List items against the retailer's own page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeD1, migrate } from '../dev/d1shim.js';
import { handle } from '../shared/api.js';
import { readLivePrice, applyLive, plausible, wasPrice, checkProduct } from '../shared/live-price.js';

const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;

test('Petbarn: the public price is used, never the member-only price', () => {
  const html = ld({ '@context': 'https://schema.org', '@type': 'Product', name: 'Cat Scratch', sku: '147552',
    offers: { '@type': 'Offer', price: 99, availability: 'https://schema.org/InStock',
      priceSpecification: [{ '@type': 'UnitPriceSpecification', price: 99 }, { '@type': 'UnitPriceSpecification', price: 79, validForMemberTier: { '@id': 'x' } }] } });
  assert.deepEqual(readLivePrice(html, { id: 'petbarn:x', product_url: 'https://www.petbarn.com.au/p/x' }), { price: 99, inStock: true });
});

test('product groups: the variant that is ours, or nothing when unclear', () => {
  const html = ld({ '@type': 'ProductGroup', name: 'Labrador Dog Food', hasVariant: [
    { '@type': 'Product', sku: '29328', size: '3kg', url: 'https://www.petbarn.com.au/p/lab/29328', offers: { '@type': 'Offer', price: '62.99' } },
    { '@type': 'Product', sku: '30327', size: '12kg', url: 'https://www.petbarn.com.au/p/lab/30327', offers: { '@type': 'Offer', price: '124.00', availability: 'https://schema.org/OutOfStock' } }] });
  assert.deepEqual(readLivePrice(html, { id: 'petbarn:30327', product_url: 'https://www.petbarn.com.au/p/lab/30327' }), { price: 124, inStock: false });
  assert.equal(readLivePrice(html, { id: 'petbarn:lab', product_url: 'https://www.petbarn.com.au/p/lab' })?.price, undefined);
  assert.equal(readLivePrice(html, { id: 'petbarn:lab', product_url: 'https://www.petbarn.com.au/p/lab', size_text: '3kg' }).price, 62.99);
});

test('pages without JSON-LD offers: itemprop price (EB Games, PetO); a price range is not one price', () => {
  assert.equal(readLivePrice('<meta itemprop="price" content="178.00">', { id: 'ebgames:1' }).price, 178);
  assert.equal(readLivePrice(ld({ '@type': 'Product', offers: { '@type': 'AggregateOffer', lowPrice: 10, highPrice: 20 } }), { id: 'x:1' }), null);
  assert.equal(wasPrice('<span>Was</span> <span>$9.99</span>'), 9.99);
});

test('applying a live price: the Muscle Nation case (shown ½ price $1.95, shop says $4.50)', () => {
  const p = { cur_price_cents: 195, cur_was_cents: 450, cur_promo_type: 'half_price' };
  const a = applyLive(p, 450, null);
  assert.equal(a.changed, true); assert.equal(a.cur_price_cents, 450); assert.equal(a.cur_is_special, 0); assert.equal(a.cur_was_cents, null);
  assert.equal(applyLive({ cur_price_cents: 450 }, 450, null).changed, false);
  const still = applyLive({ cur_price_cents: 4900, cur_was_cents: 9900 }, 7900, null);
  assert.equal(still.cur_is_special, 1); assert.equal(still.cur_was_cents, 9900);
  const half = applyLive({ cur_price_cents: 900, cur_was_cents: null }, 200, 400);
  assert.equal(half.cur_promo_type, 'half_price');
  assert.equal(plausible(36700, 3000), false); assert.equal(plausible(195, 450), true);
});

test('Kmart (search-page links) is never fetched', async () => {
  const r = await checkProduct({}, { retailer: 'kmart', product_url: 'https://www.kmart.com.au/search/?searchTerm=x' });
  assert.equal(r.status, 'unverifiable'); assert.equal(r.costUsd, 0);
});

test('verify endpoint: corrects list prices, skips anything checked in the last 15 minutes, marks taken-down products', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-lv-')), 't.db');
  migrate(file);
  const env = { DB: makeD1(file), INVITE_CODE: 'beta', ADMIN_CODE: 'admin', SESSION_SECRET: 's' };
  const now = new Date().toISOString();
  const ins = env.DB.raw.prepare(`INSERT INTO retailer_product (id, retailer, retailer_product_id, name, category, product_url, cur_price_cents, cur_was_cents,
    cur_is_special, cur_promo_type, cur_captured_at, size_value, size_unit) VALUES (?, ?, ?, ?, 'Pantry', ?, ?, ?, ?, ?, ?, 50, 'g')`);
  ins.run('woolworths:1', 'woolworths', '1', 'Muscle Nation Bar', 'https://www.woolworths.com.au/shop/productdetails/1/bar', 195, 450, 1, 'half_price', now);
  ins.run('jbhifi:2', 'jbhifi', '2', 'Laptop', 'https://www.jbhifi.com.au/products/gone-laptop', 198800, 419900, 1, 'other', now);
  ins.run('kmart:3', 'kmart', '3', 'Towel', 'https://www.kmart.com.au/search/?searchTerm=Towel', 250, null, 0, null, now);
  const pages = {
    'https://www.woolworths.com.au/shop/productdetails/1/bar': { status: 200, html: ld({ '@type': 'Product', offers: { '@type': 'Offer', price: 4.5, availability: 'http://schema.org/InStock' } }) },
    'https://www.jbhifi.com.au/products/gone-laptop': { status: 200, html: '<html>home</html>', url: 'https://www.jbhifi.com.au/' },
  };
  let fetches = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u) => {
    fetches++;
    const pg = pages[String(u)];
    if (!pg) return new Response('nope', { status: 404 });
    const r = new Response(pg.html, { status: pg.status });
    Object.defineProperty(r, 'url', { value: pg.url || String(u) });
    return r;
  };
  try {
    const login = await handle(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ name: 'Ann', code: 'beta' }) }), env);
    const cookie = login.headers.get('Set-Cookie').split(';')[0];
    const call = async (p, body) => (await handle(new Request(`http://x${p}`, { method: body ? 'POST' : 'GET', headers: { Cookie: cookie }, body: body ? JSON.stringify(body) : undefined }), env)).json();
    for (const id of ['woolworths:1', 'jbhifi:2', 'kmart:3']) await call('/api/my-list/items', { product_id: id });

    // Just added: only that product is checked.
    let r = await call('/api/my-list/verify', { productIds: ['woolworths:1'] });
    assert.deepEqual(r.checked.map((x) => [x.id, x.status, x.price]), [['woolworths:1', 'changed', 450]]);
    let item = (await call('/api/lists')).lists[0].items.find((i) => i.product.id === 'woolworths:1');
    assert.equal(item.product.price, 450); assert.equal(item.product.special, false); assert.equal(item.product.was, null);
    assert.equal(item.product.verifyStatus, 'changed'); assert.ok(item.product.verifiedAt);

    // Opening the app: the rest are checked; the bar (checked moments ago) is not.
    r = await call('/api/my-list/verify', {});
    const st = Object.fromEntries(r.checked.map((x) => [x.id, x.status]));
    assert.deepEqual(st, { 'jbhifi:2': 'gone', 'kmart:3': 'unverifiable' });
    const lists = (await call('/api/lists')).lists[0].items;
    assert.equal(lists.find((i) => i.product.id === 'jbhifi:2').product.inStock, false);

    // Reopened within 15 minutes: nothing fetched.
    const before = fetches;
    r = await call('/api/my-list/verify', {});
    assert.equal(r.checked.length, 0); assert.equal(fetches, before);
    const snap = env.DB.raw.prepare("SELECT price_cents, source FROM price_snapshot WHERE product_id = 'woolworths:1'").all();
    assert.deepEqual(snap.map((s) => [s.price_cents, s.source]), [[450, 'live']]);
  } finally { globalThis.fetch = realFetch; }
});

test('My List: a confirmed price beats an older unconfirmed cheaper one from another store', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-lv2-')), 't.db');
  migrate(file);
  const env = { DB: makeD1(file), INVITE_CODE: 'beta', ADMIN_CODE: 'admin', SESSION_SECRET: 's' };
  const now = new Date().toISOString(), old = new Date(Date.now() - 7 * 86400000).toISOString();
  const ins = env.DB.raw.prepare(`INSERT INTO retailer_product (id, retailer, retailer_product_id, name, category, canonical_product_id, cur_price_cents, cur_was_cents, cur_is_special, cur_captured_at, verify_status, verified_at)
    VALUES (?, ?, ?, 'Bar', 'Pantry', 'c:bar', ?, ?, ?, ?, ?, ?)`);
  ins.run('woolworths:1', 'woolworths', '1', 450, null, 0, now, 'changed', now);
  ins.run('chemistwarehouse:2', 'chemistwarehouse', '2', 269, 450, 1, old, 'failed', now);
  const login = await handle(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ name: 'Ann', code: 'beta' }) }), env);
  const cookie = login.headers.get('Set-Cookie').split(';')[0];
  const call = async (p, body) => (await handle(new Request(`http://x${p}`, { method: body ? 'POST' : 'GET', headers: { Cookie: cookie }, body: body ? JSON.stringify(body) : undefined }), env)).json();
  await call('/api/my-list/items', { product_id: 'woolworths:1' });
  const it = (await call('/api/lists')).lists[0].items[0];
  assert.equal(it.best.id, 'woolworths:1');
  assert.deepEqual(it.offers.map((o) => o.id), ['woolworths:1', 'chemistwarehouse:2']);
  const d = await call('/api/digest');
  assert.equal(d.fromYourList.length, 0, 'the unconfirmed week-old special is not shown as a deal');
  const pp = await call('/api/product/chemistwarehouse:2');
  assert.deepEqual(pp.offers.map((o) => [o.id, o.trusted]), [['woolworths:1', true], ['chemistwarehouse:2', false]]);
  const lo = await call('/api/lowest?ids=chemistwarehouse:2,woolworths:1');
  assert.equal(lo.lowest['chemistwarehouse:2'], false, 'an unconfirmed $2.69 is not "Lowest"');
  assert.equal(lo.lowest['woolworths:1'], false, 'nothing confirmed left to compare with');
});
