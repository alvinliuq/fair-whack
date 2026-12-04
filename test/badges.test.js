// 4 Dec: badges, points and check-ins (shared/badges.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeD1, migrate } from '../dev/d1shim.js';
import { handle } from '../shared/api.js';
import { streaks, levelOf, tierFor, BADGES, melDay } from '../shared/badges.js';

function setup() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fw-badge-')), 't.db');
  migrate(file);
  const env = { DB: makeD1(file), INVITE_CODE: 'beta', ADMIN_CODE: 'admin', SESSION_SECRET: 's' };
  const now = new Date().toISOString();
  const ins = env.DB.raw.prepare(`INSERT INTO retailer_product (id, retailer, retailer_product_id, name, category, cur_price_cents, cur_captured_at)
      VALUES (?, ?, ?, ?, ?, 500, ?)`);
  ins.run('coles:1', 'coles', '1', 'Beef Sausages 500g', 'Meat & Seafood', now);
  ins.run('bunnings:1', 'bunnings', '1', 'Hammer', 'Home & Hardware', now);
  ins.run('jbhifi:1', 'jbhifi', '1', 'Headphones', 'Electronics', now);
  ins.run('petbarn:1', 'petbarn', '1', 'Dog food', 'Pet', now);
  const person = async (name, code = 'beta') => {
    const res = await handle(new Request('http://x/api/login', { method: 'POST', body: JSON.stringify({ name, code }) }), env);
    const cookie = res.headers.get('Set-Cookie')?.split(';')[0];
    const call = async (p, body, method) => {
      const r = await handle(new Request(`http://x${p}`, { method: method || (body ? 'POST' : 'GET'), headers: { Cookie: cookie }, body: body ? JSON.stringify(body) : undefined }), env);
      return { status: r.status, ...(await r.json()) };
    };
    call.id = (await call('/api/me')).user.id;
    return call;
  };
  return { env, person };
}

test('streaks: days in a row, weeks counted Wednesday to Friday, bonus refs', () => {
  const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'];
  const s = streaks(days, '2026-12-07');
  assert.equal(s.dayStreak, 7);
  assert.ok(s.awards.some((a) => a.ref === 'd7:2026-12-07' && a.pts === 20));
  // Wednesdays 4 weeks running → 4-week bonus.
  const weds = ['2026-11-11', '2026-11-18', '2026-11-25', '2026-12-02'];
  const w = streaks(weds, '2026-12-03');
  assert.equal(w.bestWeeks, 4);
  assert.equal(w.weekStreak, 4);
  assert.ok(w.awards.some((a) => a.kind === 'week' && a.pts === 30));
  // A Monday doesn't count for the week.
  assert.equal(streaks(['2026-11-30'], '2026-11-30').bestWeeks, 0);
});

test('levels and tiers', () => {
  assert.equal(levelOf(0).name, 'Member');
  assert.equal(levelOf(1240).name, 'Silver');
  assert.equal(levelOf(1240).nextAt, 1500);
  const legend = BADGES.find((b) => b.id === 'list_legend');
  assert.equal(tierFor(legend, 9), 0);
  assert.equal(tierFor(legend, 30), 2);
  assert.equal(tierFor(legend, 100), 4);
  assert.equal(BADGES.length, 28);
});

test('a new tester gets the welcome and founding badges with their points, once', async () => {
  const { person } = setup();
  const ann = await person('Ann');
  const r = await ann('/api/badges/checkin', {});
  assert.equal(r.checkedIn, true);
  const lit = r.badges.filter((b) => b.lit).map((b) => b.id).sort();
  assert.deepEqual(lit, ['founding_member', 'gday_mate']);
  assert.equal(r.points, 2 + 20 + 100);
  assert.equal(r.fresh.length, 2);
  const again = await ann('/api/badges/checkin', {});
  assert.equal(again.checkedIn, false);
  assert.equal(again.points, 122);
  // Hidden badges stay secret until earned.
  assert.equal(again.badges.find((b) => b.id === 'night_owl').name, '???');
  await ann('/api/badges/seen', { all: true });
  assert.equal((await ann('/api/badges')).fresh.length, 0);
});

test('list badges come from My List, held for a day', async () => {
  const { env, person } = setup();
  const ann = await person('Ann');
  for (const id of ['coles:1', 'bunnings:1', 'jbhifi:1', 'petbarn:1']) await ann('/api/my-list/items', { product_id: id });
  let b = await ann('/api/badges');
  const lit = (id) => b.badges.find((x) => x.id === id).lit;
  assert.ok(lit('first_snag'));
  assert.ok(lit('alert_ready'));
  assert.ok(lit('sausage_sizzle'));
  assert.ok(lit('full_house'));
  assert.equal(b.badges.find((x) => x.id === 'category_collector').tier, 1);
  // Items count for List Legend only after a day on the list.
  assert.equal(b.badges.find((x) => x.id === 'list_legend').value, 0);
  env.DB.raw.prepare("UPDATE list_items SET created_at = '2026-01-01T00:00:00.000Z'").run();
  b = await ann('/api/badges');
  assert.equal(b.badges.find((x) => x.id === 'list_legend').value, 4);
});

test('app events unlock their badges; unknown events are refused', async () => {
  const { person } = setup();
  const ann = await person('Ann');
  assert.equal((await ann('/api/badges/event', { kind: 'nope' })).status, 400);
  await ann('/api/badges/event', { kind: 'pwa' });
  await ann('/api/badges/event', { kind: 'route' });
  const b = await ann('/api/badges');
  assert.ok(b.badges.find((x) => x.id === 'home_screen_hero').lit);
  assert.ok(b.badges.find((x) => x.id === 'road_tripper').lit);
  assert.equal(b.badges.find((x) => x.id === 'servo_sleuth').value, 0);
});

test('visibility and showcase: friends see friends-only badges, others only "everyone" ones', async () => {
  const { env, person } = setup();
  const ann = await person('Ann');
  const bob = await person('Bob');
  const cat = await person('Cat');
  await ann('/api/badges');
  const pair = ann.id < bob.id ? [ann.id, bob.id] : [bob.id, ann.id];
  const now = new Date().toISOString();
  env.DB.raw.prepare("INSERT INTO friendships (pair, a, b, status, requested_by, created_at, updated_at) VALUES (?, ?, ?, 'accepted', ?, ?, ?)")
    .run(pair.join('|'), pair[0], pair[1], ann.id, now, now);
  assert.equal((await bob(`/api/badges/user/${ann.id}`)).badges.length, 2);
  assert.equal((await cat(`/api/badges/user/${ann.id}`)).badges.length, 0);
  assert.equal((await ann('/api/badges/gday_mate/prefs', { vis: 'everyone' }, 'PUT')).vis, 'everyone');
  assert.deepEqual((await cat(`/api/badges/user/${ann.id}`)).badges.map((b) => b.id), ['gday_mate']);
  await ann('/api/badges/founding_member/prefs', { vis: 'me' }, 'PUT');
  assert.deepEqual((await bob(`/api/badges/user/${ann.id}`)).badges.map((b) => b.id), ['gday_mate']);
  // Pinning: only lit badges, 3 at most.
  assert.equal((await ann('/api/badges/night_owl/prefs', { pinned: true }, 'PUT')).status, 400);
  assert.equal((await ann('/api/badges/gday_mate/prefs', { pinned: true }, 'PUT')).pinned, true);
  assert.deepEqual((await ann('/api/badges')).showcase, ['gday_mate']);
});

test('melDay is a Melbourne date', () => {
  assert.equal(melDay('2026-12-04T14:30:00Z'), '2026-12-05');
});
