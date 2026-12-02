// Share outside the app (3 Dec): link card / poster links, the public page /s/<id> with link-preview tags,
// confirmed prices only, and the friend request that goes to the sharer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeD1, migrate } from '../dev/d1shim.js';
import { handle } from '../shared/api.js';
import { renderSharePage } from '../shared/share-api.js';
import { dealOf, previewText } from '../public/share-text.js';

function setup() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-share-')), 't.db');
  migrate(file);
  const env = { DB: makeD1(file), INVITE_CODE: 'beta', ADMIN_CODE: 'admin', SESSION_SECRET: 's' };
  const now = new Date().toISOString(), old = new Date(Date.now() - 3 * 86400000).toISOString();
  const ins = env.DB.raw.prepare(`INSERT INTO retailer_product (id, retailer, retailer_product_id, name, image_url, cur_price_cents, cur_was_cents,
      cur_is_special, cur_promo_type, cur_captured_at) VALUES (?, 'coles', ?, ?, NULL, ?, ?, ?, ?, ?)`);
  ins.run('coles:1', '1', 'Arabica Coffee Beans 1kg', 2100, 4200, 1, 'half_price', now);
  ins.run('coles:2', '2', 'Tea Bags 100 pack', 500, null, 0, null, old); // price older than a day, no page to check
  const call = (cookie) => async (p, body, method) => {
    const r = await handle(new Request(`http://x${p}`, { method: method || (body ? 'POST' : 'GET'), headers: cookie ? { Cookie: cookie } : {}, body: body ? JSON.stringify(body) : undefined }), env);
    const type = r.headers.get('Content-Type') || '';
    return type.includes('json') ? { status: r.status, ...(await r.json()) } : { status: r.status, type, bytes: (await r.arrayBuffer()).byteLength };
  };
  const person = async (name, ref) => {
    const res = await handle(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ name, code: 'beta', ref }) }), env);
    return { call: call(res.headers.get('Set-Cookie').split(';')[0]), id: (await res.json()).user.id };
  };
  return { env, person, anon: call(null) };
}

const JPEG = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');

test('deal words: half price, percent off (Chinese 折), plain price, no price', () => {
  assert.equal(dealOf({ price: 2100, was: 4200, promoType: 'half_price' }).en, 'HALF PRICE');
  assert.equal(dealOf({ price: 2100, was: 4200 }).zh, '半价');
  const d = dealOf({ price: 2520, was: 4200 });
  assert.equal(d.en, '40% OFF'); assert.equal(d.zh, '6折'); assert.equal(d.save, 1680);
  assert.equal(dealOf({ price: 2730, was: 4200 }).zh, '6.5折');
  assert.equal(dealOf({ price: 500, was: null }).special, false);
  assert.equal(dealOf({ price: null }), null);
  const t = previewText({ name: 'Beans', price: 2100, was: 4200, priceAt: '2026-12-03T01:00:00Z' }, 'Alvin Liu', 'Coles');
  assert.match(t.title, /^Alvin shared a deal: Half price Beans$/);
  assert.match(t.description, /Coles · \$21\.00 \(was \$42\.00, save \$21\.00\) · price as of 3 Dec 2026\. Join Fair Whack and save with Alvin!/);
  assert.doesNotMatch(t.description, /Woolworths|cheapest|lowest/i); // never a comparison
});

test('share link: snapshot of the confirmed deal, reused, card image and link-preview tags', async () => {
  const { env, person, anon } = setup();
  const ann = await person('Ann Lee');
  const a = await ann.call('/api/share-links', { product_id: 'coles:1' });
  assert.equal(a.status, 200);
  assert.match(a.url, /^http:\/\/x\/s\/[A-Za-z0-9]{8}$/);
  assert.deepEqual([a.snapshot.price, a.snapshot.was, a.snapshot.promoType, a.snapshot.store], [2100, 4200, 'half_price', 'Coles']);
  assert.equal(a.from.name, 'Ann Lee'); assert.ok(a.from.code);
  assert.equal(a.hasCard, false);
  // Card uploaded once; the same link comes back while the price is unchanged.
  assert.equal((await ann.call(`/api/share-links/${a.id}/card`, { dataUrl: JPEG }, 'PUT')).ok, true);
  const again = await ann.call('/api/share-links', { product_id: 'coles:1' });
  assert.equal(again.id, a.id); assert.equal(again.hasCard, true);
  const card = await anon(`/api/public/share/${a.id}/card`);
  assert.equal(card.status, 200); assert.equal(card.type, 'image/jpeg');
  // Someone else can't replace Ann's card.
  const ben = await person('Ben');
  assert.equal((await ben.call(`/api/share-links/${a.id}/card`, { dataUrl: JPEG }, 'PUT')).status, 404);

  const html = await renderSharePage(env, a.id, 'https://fw.test', '<html><head><title>x</title><!--OG--></head><body></body></html>');
  assert.match(html, /<meta property="og:title" content="Ann shared a deal: Half price Arabica Coffee Beans 1kg">/);
  assert.match(html, new RegExp(`<meta property="og:image" content="https://fw.test/api/public/share/${a.id}/card">`));
  assert.match(html, /summary_large_image/);
  assert.equal((html.match(/<title>/g) || []).length, 1);
  const bad = await renderSharePage(env, 'nope!', 'https://fw.test', '<title>x</title><!--OG-->');
  assert.match(bad, /<title>Fair Whack<\/title>/);
});

test('an unconfirmed price is never printed on a share', async () => {
  const { person } = setup();
  const ann = await person('Ann');
  const a = await ann.call('/api/share-links', { product_id: 'coles:2' });
  assert.equal(a.status, 200);
  assert.equal(a.snapshot.price, null);
  assert.equal(a.snapshot.was, null);
});

test('public page: today’s price, who is looking, friend request from the page and from joining', async () => {
  const { person, anon } = setup();
  const ann = await person('Ann');
  const a = await ann.call('/api/share-links', { product_id: 'coles:1' });
  const pub = await anon(`/api/public/share/${a.id}`);
  assert.equal(pub.from.name, 'Ann');
  assert.equal(pub.product.store, 'Coles');
  assert.equal(pub.now.price, 2100); assert.equal(pub.shared.was, 4200);
  assert.equal(pub.viewer, null);
  assert.equal(pub.inviteCode, 'beta'); // shown to visitors who aren't signed in
  assert.equal((await anon('/api/public/share/zzzzzzzz')).status, 404);

  // Ann looking at her own page.
  const own = await ann.call(`/api/public/share/${a.id}`);
  assert.equal(own.viewer.self, true); assert.equal(own.inviteCode, null);
  // Ben, signed in: adds Ann from the page (or the QR code's ?add=1).
  const ben = await person('Ben');
  assert.equal((await ben.call(`/api/public/share/${a.id}`)).viewer.friend, 'none');
  assert.equal((await ben.call(`/api/share-links/${a.id}/friend`, {})).status, 'requested');
  assert.equal((await ben.call(`/api/public/share/${a.id}`)).viewer.friend, 'requested');
  assert.equal((await ann.call('/api/social')).incoming[0].id, ben.id);
  assert.equal((await ann.call(`/api/share-links/${a.id}/friend`, {})).status, 'self');

  // Cat joins from the page (ref = Ann's code): a friend request to Ann goes out by itself.
  const cat = await person('Cat', a.from.code);
  const inc = (await ann.call('/api/social')).incoming.map((x) => x.id);
  assert.ok(inc.includes(cat.id));
  assert.equal((await cat.call('/api/social')).outgoing[0].id, ann.id);
});
