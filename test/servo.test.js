// Servo Saver: parsing, saving to D1, map-box reads, one refresh at a time, and merging with Google prices.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeD1, migrate } from '../dev/d1shim.js';
import { handle } from '../shared/api.js';
import { parse } from '../shared/servo.js';
import { merge, fromServo, boxAround } from '../public/servo-merge.js';

const PRICES = { fuelPriceDetails: [
  { fuelStation: { id: '101', name: 'Bentleigh East Servo', brandId: 'b1', address: '1 Centre Rd', location: { latitude: -37.92, longitude: 145.07 } },
    fuelPrices: [
      { fuelType: 'U91', price: 189.9, isAvailable: true, updatedAt: '2026-11-30T01:00:00Z' },
      { fuelType: 'PDSL', price: 215.9, isAvailable: true, updatedAt: '2026-11-30T01:00:00Z' },
      { fuelType: 'DSL', price: 205.9, isAvailable: true, updatedAt: '2026-11-30T01:00:00Z' },
      { fuelType: 'P98', price: null, isAvailable: true },
      { fuelType: 'E10', price: 185.0, isAvailable: false },
    ], updatedAt: '2026-11-30T01:00:00Z' },
  { fuelStation: { id: '102', name: 'Far Away', brandId: 'b2', location: { latitude: -36.0, longitude: 146.0 } },
    fuelPrices: [{ fuelType: 'LPG', price: 99.9, isAvailable: true }] },
  { fuelStation: { id: '103', name: 'No location' }, fuelPrices: [] },
] };
const BRANDS = { brands: [{ id: 'b1', name: 'Ampol', type: 'major' }, { id: 'b2', name: 'Liberty', type: 'independent' }] };

test('parse: fuel codes, plain diesel beats premium, skips unavailable/null prices and stations without a location', () => {
  const rows = parse(PRICES, BRANDS);
  assert.equal(rows.length, 2);
  const a = rows[0];
  assert.equal(a.id, 'sv:101');
  assert.equal(a.brand, 'Ampol');
  assert.deepEqual(Object.keys(a.prices).sort(), ['diesel', 'u91']);
  assert.equal(a.prices.diesel.c, 205.9);
  assert.equal(a.prices.u91.c, 189.9);
});

test('API: downloads once, saves to D1, answers by map box; no key = not configured', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-servo-')), 't.db');
  migrate(file);
  const env = { DB: makeD1(file), INVITE_CODE: 'beta', ADMIN_CODE: 'admin', SESSION_SECRET: 's' };
  const login = await handle(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ name: 'Ann', code: 'beta' }) }), env);
  const cookie = login.headers.get('Set-Cookie').split(';')[0];
  const call = async (q) => { const r = await handle(new Request(`http://x/api/fuel/servo?${q}`, { headers: { Cookie: cookie } }), env, { waitUntil: (p) => bg.push(p) }); return { status: r.status, ...(await r.json()) }; };
  const bg = [];
  const box = 's=-38&w=145&n=-37.8&e=145.2';

  assert.equal((await call(box)).configured, false);

  env.SERVO_SAVER_CONSUMER_ID = 'test-key';
  const seen = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), h: init.headers });
    const body = String(url).endsWith('/brands') ? BRANDS : PRICES;
    return new Response(JSON.stringify(body), { status: 200 });
  };
  try {
    const r = await call(box);
    assert.equal(r.status, 200);
    assert.equal(r.stations.length, 1, 'only the station inside the box');
    assert.equal(r.stations[0].brand, 'Ampol');
    assert.match(r.attribution, /State of Victoria/);
    assert.equal(seen.length, 2, 'two API requests: prices + brands');
    assert.equal(seen[0].h['x-consumer-id'], 'test-key');
    assert.match(seen[0].h['x-transactionid'], /^[0-9a-f-]{36}$/);
    assert.ok(seen[0].url.startsWith('https://api.fuel.service.vic.gov.au/open-data/v1/fuel/'));
    await call(box); await call('s=-37&w=145&n=-35&e=147');
    assert.equal(seen.length, 2, 'fresh copy: no more API requests');
    assert.equal(bg.length, 0);
    assert.equal((await call('s=1&w=2&n=0&e=3')).status, 400);
  } finally { globalThis.fetch = realFetch; }
});

test('API: a failed download is recorded and not retried for 15 minutes', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-servo-')), 't.db');
  migrate(file);
  const env = { DB: makeD1(file), INVITE_CODE: 'beta', ADMIN_CODE: 'admin', SESSION_SECRET: 's', SERVO_SAVER_CONSUMER_ID: 'bad' };
  const login = await handle(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ name: 'Boss', code: 'admin' }) }), env);
  const cookie = login.headers.get('Set-Cookie').split(';')[0];
  let n = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { n++; return new Response('{}', { status: 403 }); };
  try {
    const get = (p) => handle(new Request(`http://x${p}`, { headers: { Cookie: cookie } }), env).then((r) => r.json());
    assert.deepEqual((await get('/api/fuel/servo?s=-38&w=145&n=-37&e=146')).stations, []);
    const tries = n;
    await get('/api/fuel/servo?s=-38&w=145&n=-37&e=146');
    assert.equal(n, tries, 'no retry straight away');
    const st = await get('/api/fuel/servo/status');
    assert.match(st.error, /403/);
    assert.equal(st.count, 0);
  } finally { globalThis.fetch = realFetch; }
});

test('merge: Servo Saver fills missing fuels and stations, newer price wins, Google kept otherwise', () => {
  const brandOf = (t) => (/ampol/i.test(t) ? ['Ampol', null, '#E30613'] : ['Independent', null, '#6E6880']);
  const now = Date.parse('2026-12-01T01:00:00Z');
  const g = [{ id: 'g1', name: 'Ampol Foodary', loc: { lat: -37.92, lng: 145.0701 }, brand: 'Ampol', color: '#E30613',
    prices: { u91: { c: 195.9, hours: 2 }, diesel: { c: 210.9, hours: 50 } } }];
  const sv = [
    fromServo({ id: 'sv:1', name: 'Servo', brand: 'Ampol', lat: -37.92, lng: 145.07, prices: { u91: { c: 189.9, at: '2026-11-30T01:00:00Z' }, diesel: { c: 205.9, at: '2026-11-30T01:00:00Z' }, lpg: { c: 99.9, at: '2026-11-30T01:00:00Z' } } }, brandOf, now),
    fromServo({ id: 'sv:2', name: 'Other', brand: null, lat: -37.95, lng: 145.1, prices: { u91: { c: 179.9, at: null } } }, brandOf, now),
  ];
  const out = merge(g, sv);
  assert.equal(out.length, 2, 'same station merged, other added');
  const a = out.find((s) => s.id === 'g1');
  assert.equal(a.prices.u91.c, 195.9); assert.equal(a.prices.u91.src, 'google', 'Google is newer for U91');
  assert.equal(a.prices.diesel.c, 205.9); assert.equal(a.prices.diesel.src, 'servo', 'Servo newer for diesel');
  assert.equal(a.prices.lpg.src, 'servo', 'missing fuel filled');
  assert.equal(out.find((s) => s.id === 'sv:2').src, 'servo');
  const b = boxAround([{ lat: -37.9, lng: 145 }], 10);
  assert.ok(b.s < -37.98 && b.n > -37.82 && b.w < 144.89 && b.e > 145.11);
});
