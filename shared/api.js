// Fair Whack API — Cloudflare Pages Function (single router).
// Bindings: env.DB (D1), env.AI (Workers AI, photo search). Secrets: INVITE_CODE, ADMIN_CODE, SESSION_SECRET, VAPID_PUBLIC_KEY, DESIGN_CODE (optional), SERPAPI_KEY (Google Shopping comparison, optional),
// SERVO_SAVER_CONSUMER_ID (Servo Saver fuel prices, optional; set in the Cloudflare dashboard).
import { TOP, TOP_GROUPS, groupOf, profileVector, similarity, rankTop, LIST_CATS, listCatOf } from './home.js';
import { matchHint } from './match-hint.js';
import {
  parseSize, unitPriceCents, unitBasisFor, parseUses, familyKey, comparableGroup, mapCategory,
  toCents, CATEGORY_LIST, normText, ACTIVE_RETAILERS, RETAILER_CATEGORY_ORDER,
} from './normalize.js';
import { searchTokens, pickIds, INDEX_VERSION, INDEX_META_KEY } from './search-index.js';
import { cleanSection, sectionById, RETAILER_ALIASES, ELEC_NETWORKS, GAS_NETWORKS, SECTIONS, progress } from '../public/household.js';
import { compare } from './energy.js';
import { BUDGET, SERPAPI, monthSpend, budgetLevel, monthStartIso } from './budget.js';
import { webQuery, webQueryLoose, sameOnline, storeKey, ourRetailer, WEB_MIN } from './webmatch.js';
import { RETAILER_INFO } from './retailers.js';
import { notify } from './push.js';
import { registerBrandRoutes } from './brands-api.js';
import { registerShareRoutes } from './share-api.js';
import { registerChatRoutes } from './chat-api.js';
import { registerGroupRoutes } from './group-api.js';
import { registerConvoRoutes } from './convo-api.js';
import { registerGiphyRoutes } from './giphy-api.js';
import { registerAvatarRoutes } from './avatar-api.js';
import { registerBadgeRoutes, badgeCleanup } from './badges.js';
import * as servo from './servo.js';
import { VERIFY_TTL_MS, checkProduct, applyLive, plausible } from './live-price.js';
import { ZYTE_MONTHLY_STOP_USD } from './budget.js';

const FRESH_DAYS = 8;
const ACTIVE_STAMP_MS = 3600000; // "last active" is refreshed at most once an hour per tester
const PAGE = 40;
const RETAILERS = ACTIVE_RETAILERS;

// ---------- helpers ----------
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', ...headers },
  });
const err = (status, message) => json({ error: message }, status);
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const nowIso = () => new Date().toISOString();
const freshCut = () => new Date(Date.now() - FRESH_DAYS * 86400000).toISOString();
const uid = () => crypto.randomUUID();

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg)));
}
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function makeSession(env, userId) {
  const exp = Math.floor(Date.now() / 1000) + 90 * 86400;
  const payload = `${encodeURIComponent(userId)}.${exp}`;
  return `${payload}.${await hmac(env.SESSION_SECRET, payload)}`;
}
async function readSession(env, request) {
  const cookie = request.headers.get('Cookie') || '';
  const m = cookie.match(/(?:^|;\s*)fw_session=([^;]+)/);
  if (!m) return null;
  const parts = m[1].split('.');
  if (parts.length !== 3) return null;
  const [u, exp, sig] = parts;
  if (Number(exp) < Date.now() / 1000) return null;
  if (!safeEqual(sig, await hmac(env.SESSION_SECRET, `${u}.${exp}`))) return null;
  return decodeURIComponent(u);
}
function cookieHeader(value, maxAge, request) {
  const secure = new URL(request.url).protocol === 'https:' ? ' Secure;' : '';
  return `fw_session=${value}; Path=/; HttpOnly;${secure} SameSite=Lax; Max-Age=${maxAge}`;
}
async function body(request) {
  try { return await request.json(); } catch { throw new HttpError(400, 'Invalid JSON'); }
}

// ---------- saved answers ----------
// Store totals, category counts and deal/browse pages only change when the pipeline runs, but
// working them out reads thousands of rows. Keep each answer for a few hours (one row read).
// The pipeline and the admin actions that change products empty the table.
const CACHE_TTL_MS = 6 * 3600000;
async function cached(env, key, compute) {
  const row = await env.DB.prepare('SELECT value, created_at FROM api_cache WHERE key = ?').bind(key).first().catch(() => null);
  if (row && Date.now() - Date.parse(row.created_at) < CACHE_TTL_MS) {
    try { return JSON.parse(row.value); } catch { /* fall through and recompute */ }
  }
  const data = await compute();
  await env.DB.prepare('INSERT INTO api_cache (key, value, created_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, created_at = excluded.created_at')
    .bind(key, JSON.stringify(data), nowIso()).run().catch(() => {});
  return data;
}
const clearCache = (env) => env.DB.prepare('DELETE FROM api_cache').run().catch(() => {});
const cacheKey = (name, ...parts) => `${name}:${parts.map((x) => (x == null ? '' : String(x))).join('|')}`.slice(0, 600);
const pageOf = (q) => Math.min(500, Math.max(0, parseInt(q.get('page') || '0', 10) || 0));
/** SELECT ... WHERE <col> IN (ids), in chunks that stay under D1's bound-parameter limit. One round trip. */
async function selectIn(env, sqlBefore, ids, sqlAfter = '') {
  if (!ids.length) return [];
  const stmts = [];
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    stmts.push(env.DB.prepare(`${sqlBefore} (${chunk.map(() => '?').join(',')}) ${sqlAfter}`).bind(...chunk));
  }
  return (await env.DB.batch(stmts)).flatMap((r) => r.results);
}

// ---------- product serialisation ----------
const COLS = `id, retailer, name, brand, size_text, size_value, size_unit, uses_per_pack, category, image_url, product_url,
  canonical_product_id, family_id, comparable_group_id, cur_price_cents, cur_was_cents, cur_unit_cents, cur_unit_basis,
  cur_retailer_unit_text, cur_is_special, cur_promo_type, cur_promo_text, cur_multibuy_qty, cur_multibuy_cents,
  cur_in_stock, cur_source, cur_captured_at, special_since, low12_cents, median12_cents, history_weeks, discount_flag, price_flag, cat1, cat2, first_seen_at,
  verified_at, verify_status, removed_at`;

function pub(p) {
  if (!p) return null;
  const fresh = p.cur_captured_at && p.cur_captured_at >= freshCut();
  const special = !!p.cur_is_special && fresh;
  const mbEach = p.cur_multibuy_qty && p.cur_multibuy_cents ? Math.round(p.cur_multibuy_cents / p.cur_multibuy_qty) : null;
  const effective = mbEach && special ? Math.min(mbEach, p.cur_price_cents) : p.cur_price_cents;
  const unitEff = special && mbEach && p.size_value ? unitPriceCents(mbEach, p.size_value / 1, p.size_unit) : p.cur_unit_cents;
  return {
    id: p.id,
    retailer: p.retailer,
    name: p.name,
    brand: p.brand,
    size: p.size_text,
    category: p.category,
    cat1: p.cat1,
    firstSeen: p.first_seen_at,
    image: p.image_url,
    url: p.product_url,
    canonical: p.canonical_product_id,
    price: p.cur_price_cents,
    was: special ? p.cur_was_cents : null,
    effective,
    unit: unitEff,
    unitBasis: p.cur_unit_basis,
    retailerUnit: p.cur_retailer_unit_text,
    perUse: p.uses_per_pack && effective ? Math.round(effective / p.uses_per_pack) : null,
    uses: p.uses_per_pack,
    special,
    promoType: special ? p.cur_promo_type : null,
    promoText: special ? p.cur_promo_text : null,
    multibuy: special && mbEach ? { qty: p.cur_multibuy_qty, cents: p.cur_multibuy_cents } : null,
    saving: special && p.cur_was_cents && p.cur_was_cents > effective ? p.cur_was_cents - effective : null,
    discountFlag: special ? p.discount_flag : null,
    low12: p.low12_cents,
    historyWeeks: p.history_weeks,
    inStock: p.cur_in_stock !== 0,
    source: p.cur_source,
    checkedAt: p.cur_captured_at,
    stale: !fresh,
    anomaly: p.price_flag === 'anomaly',
    verifiedAt: p.verified_at || null,
    verifyStatus: p.verify_status || null,
    removed: !!p.removed_at,
    // Read in the last 24 hours (weekly run or live check) and still on the store's website.
    trusted: p.verify_status !== 'gone' && !!p.cur_captured_at && Date.now() - Date.parse(p.cur_captured_at) < 24 * 3600000,
  };
}

const sortOffers = (a, b) => (a.effective ?? 1e12) - (b.effective ?? 1e12);
// My List (2 Dec): a price is trusted when it was read in the last 24 hours (by the weekly run or a live check) and the
// product is still on the store's website. Trusted offers come first, so an old unconfirmed price from another store
// never shows as the item's price over a confirmed one.
const TRUST_MS = 24 * 3600000;
const trustedOffer = (o) => !!o.trusted;
const sortListOffers = (a, b) => (trustedOffer(b) - trustedOffer(a)) || sortOffers(a, b);

// ---------- routes ----------
const routes = [];
const route = (method, pattern, handler, opts = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler, ...opts });
};

route('POST', '/api/login', async ({ env, request }) => {
  const { code, name, ref } = await body(request);
  const cleanName = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!cleanName) throw new HttpError(400, 'Please enter your name');
  const typed = String(code || '').trim();
  const isAdmin = env.ADMIN_CODE && safeEqual(typed, env.ADMIN_CODE);
  // Design review code (optional secret): its own "d:" accounts, never admin, never a tester's account.
  const isDesign = !isAdmin && !!env.DESIGN_CODE && safeEqual(typed, env.DESIGN_CODE);
  const isUser = isAdmin || isDesign || (env.INVITE_CODE && safeEqual(typed, env.INVITE_CODE));
  if (!isUser) throw new HttpError(401, 'That invite code is not right');
  const id = (isDesign ? 'd:' : 'u:') + normText(cleanName).replace(/\s+/g, '-');
  const existing = await env.DB.prepare('SELECT id, is_admin FROM users WHERE id = ?').bind(id).first();
  if (!existing && !isAdmin) {
    const removed = await env.DB.prepare('SELECT id FROM removed_users WHERE id = ?').bind(id).first().catch(() => null);
    if (removed) throw new HttpError(403, 'This name has been removed from the beta. Please contact the organiser.');
  }
  if (!existing) {
    await env.DB.prepare('INSERT INTO users (id, name, is_admin, is_design, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, cleanName, isAdmin ? 1 : 0, isDesign ? 1 : 0, nowIso()).run();
    await env.DB.prepare('INSERT INTO lists (id, user_id, name, retailer, created_at, sort_order) VALUES (?, ?, ?, NULL, ?, 1)').bind(uid(), id, 'My list', nowIso()).run();
    // Joined from a shared deal link (/deal?…&r=<friend code>): remember who invited them.
    const inviter = ref ? await env.DB.prepare('SELECT id FROM users WHERE friend_code = ?').bind(String(ref).slice(0, 40)).first().catch(() => null) : null;
    if (inviter) await env.DB.prepare('UPDATE users SET referred_by = ? WHERE id = ?').bind(inviter.id, id).run().catch(() => {});
  } else if (isAdmin && !existing.is_admin) {
    await env.DB.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').bind(id).run();
  }
  // Signed in or joined from a friend's shared product or deal (3 Dec): the friend request to them goes out by itself.
  if (ref) {
    const them = await env.DB.prepare('SELECT id, name, handle FROM users WHERE friend_code = ?').bind(String(ref).slice(0, 40)).first().catch(() => null);
    const meRow = them && them.id !== id ? await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first() : null;
    if (meRow) await requestFriend(env, meRow, them).catch(() => {});
  }
  const token = await makeSession(env, id);
  return json({ ok: true, user: { id, name: cleanName, isAdmin: !!(isAdmin || existing?.is_admin) } }, 200, { 'Set-Cookie': cookieHeader(token, 90 * 86400, request) });
}, { public: true });

route('POST', '/api/logout', async ({ request }) => json({ ok: true }, 200, { 'Set-Cookie': cookieHeader('', 0, request) }), { public: true });

// Active store and not removed by an admin (4 Dec). Always used on a single, unaliased retailer_product.
const ACT = `retailer IN (${ACTIVE_RETAILERS.map((r) => `'${r}'`).join(',')}) AND removed_at IS NULL`;
const isActive = (r) => ACTIVE_RETAILERS.includes(r);
const AGE_RANGES = ['18-24', '25-34', '35-44', '45-54', '55-64', '65+'];
const GENDERS = ['male', 'female', 'other'];
const HOUSEHOLD = ['1', '2', '3', '4', '5+'];
const SHOP_CATEGORIES = CATEGORY_LIST.filter((c) => c !== 'Liquor');
const parseFavs = (u) => { try { const a = JSON.parse(u.fav_categories || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
const profileOf = (u) => ({ ageRange: u.age_range, gender: u.gender, household: u.household_size, favCategories: parseFavs(u), done: !!u.profile_done_at });

/** "New" = first seen after the starting range was collected, within the last 7 days (30 days once live for a month). */
async function newWindow(env) {
  const row = await env.DB.prepare("SELECT value FROM app_meta WHERE key = 'new_baseline_at'").first().catch(() => null);
  const baseline = row?.value || null;
  const monthly = baseline && Date.now() - Date.parse(baseline) > 30 * 86400000;
  const days = monthly ? 30 : 7;
  const since = new Date(Date.now() - days * 86400000).toISOString();
  return { baseline, days, label: monthly ? 'New this month' : 'New this week', since: baseline && baseline > since ? baseline : since };
}

const SAVING_ORDER = 'CASE WHEN cur_is_special = 1 AND cur_was_cents > 0 THEN (cur_was_cents - cur_price_cents) * 1.0 / cur_was_cents ELSE 0 END DESC';
function catOrder(retailer, names) {
  const order = RETAILER_CATEGORY_ORDER[retailer] || SHOP_CATEGORIES;
  const pos = (n) => { const i = order.indexOf(n); return i < 0 ? 999 : i; };
  return names.sort((a, b) => pos(a.name) - pos(b.name) || (b.count - a.count));
}

route('GET', '/api/me', async ({ user, env }) => {
  // Products taken off My List because they're no longer sold, not yet shown to the person (5 Dec).
  const listRemovals = (await env.DB.prepare(`SELECT id, product_name AS name, retailer, created_at AS at FROM list_removals
      WHERE user_id = ? AND seen_at IS NULL ORDER BY created_at DESC LIMIT 20`).bind(user.id).all().catch(() => ({ results: [] }))).results;
  return json({
  user: { id: user.id, name: user.name, isAdmin: !!user.is_admin, brandAlerts: user.brand_alerts !== 0, avatar: user.avatar_v || null },
  profile: profileOf(user),
  needsProfile: !user.profile_done_at,
  vapidPublicKey: env.VAPID_PUBLIC_KEY || null,
  stickers: !!env.GIPHY_API_KEY,
  listRemovals,
});
});

route('GET', '/api/profile/options', async () => json({ ageRanges: AGE_RANGES, genders: GENDERS, household: HOUSEHOLD, categories: SHOP_CATEGORIES }));

route('POST', '/api/profile', async ({ env, user, request }) => {
  const b = await body(request);
  if (!AGE_RANGES.includes(b.ageRange)) throw new HttpError(400, 'Please choose your age range');
  if (!GENDERS.includes(b.gender)) throw new HttpError(400, 'Please choose your gender');
  if (!HOUSEHOLD.includes(String(b.household))) throw new HttpError(400, 'Please choose how many people live in your home');
  const favs = (Array.isArray(b.favCategories) ? b.favCategories : []).filter((c) => SHOP_CATEGORIES.includes(c));
  if (!favs.length) throw new HttpError(400, 'Pick at least one category');
  await env.DB.prepare('UPDATE users SET age_range = ?, gender = ?, household_size = ?, fav_categories = ?, profile_done_at = COALESCE(profile_done_at, ?) WHERE id = ?')
    .bind(b.ageRange, b.gender, String(b.household), JSON.stringify(favs), nowIso(), user.id).run();
  return json({ ok: true });
});

// ----- household profile (FW2.0): questions and validation live in public/household.js -----
async function readHousehold(env, userId) {
  const row = await env.DB.prepare('SELECT data FROM household WHERE user_id = ?').bind(userId).first();
  try { const d = JSON.parse(row?.data || '{}'); return d && typeof d === 'object' ? d : {}; } catch { return {}; }
}
/** All answers, flattened. Member 1's age and gender and the favourite categories come from sign-up (users table). */
function householdAnswers(user, data) {
  const about = { ...(data.about || {}) };
  const members = Array.isArray(about.members) && about.members.length ? about.members.map((m) => ({ ...m })) : [{ gender: '', age: '' }];
  if (user.age_range) members[0].age = user.age_range;
  if (user.gender && members[0].gender !== 'na') members[0].gender = user.gender;
  about.members = members;
  const favs = parseFavs(user);
  if (favs.length) about.favs = favs;
  const bills = { ...(data.bills || {}) };
  for (const k of ['elec_retailer', 'gas_retailer']) if (RETAILER_ALIASES[bills[k]]) bills[k] = RETAILER_ALIASES[bills[k]];
  return { ...about, ...(data.fuel || {}), ...bills };
}

route('GET', '/api/household', async ({ env, user }) => json({
  answers: householdAnswers(user, await readHousehold(env, user.id)),
  categories: SHOP_CATEGORIES,
  household: user.household_size || null,
}));

route('PUT', '/api/household/:section', async ({ env, user, request, params }) => {
  if (!sectionById(params.section)) throw new HttpError(404, 'Unknown section');
  const b = await body(request);
  const clean = cleanSection(params.section, b.answers, SHOP_CATEGORIES);
  const data = await readHousehold(env, user.id);
  const stmts = [];
  if (params.section === 'about') {
    // Keep sign-up answers in step: member 1 is the signed-in person; household size follows the member list.
    const m1 = clean.members?.[0];
    const sets = [], vals = [];
    if (m1?.age && AGE_RANGES.includes(m1.age)) { sets.push('age_range = ?'); vals.push(m1.age); }
    if (m1?.gender && GENDERS.includes(m1.gender)) { sets.push('gender = ?'); vals.push(m1.gender); }
    if (clean.members?.length > 1 || (clean.members?.length === 1 && user.household_size === '1')) {
      sets.push('household_size = ?'); vals.push(clean.members.length >= 5 ? '5+' : String(clean.members.length));
    }
    if (clean.favs?.length) { sets.push('fav_categories = ?'); vals.push(JSON.stringify(clean.favs)); }
    if (sets.length) stmts.push(env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, user.id));
    delete clean.favs;
  }
  data[params.section] = clean;
  stmts.push(env.DB.prepare(`INSERT INTO household (user_id, data, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`).bind(user.id, JSON.stringify(data), nowIso()));
  await env.DB.batch(stmts);
  const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
  return json({ ok: true, answers: householdAnswers(fresh, data), household: fresh.household_size || null });
});

route('DELETE', '/api/household/:section', async ({ env, user, params }) => {
  if (!sectionById(params.section)) throw new HttpError(404, 'Unknown section');
  const data = await readHousehold(env, user.id);
  delete data[params.section];
  await env.DB.prepare(`INSERT INTO household (user_id, data, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`).bind(user.id, JSON.stringify(data), nowIso()).run();
  return json({ ok: true, answers: householdAnswers(user, data) });
});

// ----- Servo Saver fuel prices (shared/servo.js) -----
// Stations in a map box: ?s=&w=&n=&e= (degrees). Free to call (our own copy), so no allowance is counted.
route('GET', '/api/fuel/servo', async ({ env, url, waitUntil }) => {
  const q = (k) => Number(url.searchParams.get(k));
  const b = { s: q('s'), w: q('w'), n: q('n'), e: q('e') };
  if (![b.s, b.w, b.n, b.e].every(Number.isFinite) || b.s > b.n || b.w > b.e || b.n - b.s > 8 || b.e - b.w > 12) throw new HttpError(400, 'Bad map area');
  const f = await servo.ensureFresh(env, waitUntil);
  if (!f.configured) return json({ configured: false, stations: [] });
  const st = await servo.status(env);
  return json({ configured: true, updatedAt: st.okAt, attribution: servo.SERVO_ATTRIBUTION, stations: await servo.inBox(env, b) });
});
route('GET', '/api/fuel/servo/status', async ({ env }) => json(await servo.status(env)), { admin: true });
route('POST', '/api/fuel/servo/refresh', async ({ env }) => {
  const r = await servo.ensureFresh(env, null, { force: true });
  return json({ ...r, ...(await servo.status(env)) });
}, { admin: true });

// ----- Google fuel search allowance (FW2.0c) -----
// Fuel prices come from Google Places "Enterprise + Atmosphere" searches: 1,000 free a month, then about US$40 per 1,000.
// The app asks here before every such search. The monthly cap stays under the free allowance; a daily cap per person
// stops one tester using it all. Change with FUEL_MONTHLY_LIMIT / FUEL_DAILY_LIMIT.
const fuelLimits = (env) => ({ month: Number(env.FUEL_MONTHLY_LIMIT) || 900, day: Number(env.FUEL_DAILY_LIMIT) || 15 });
const melDay = () => new Date(Date.now() + 11 * 3600000).toISOString().slice(0, 10);
const gMonth = () => new Date(Date.now() - 8 * 3600000).toISOString().slice(0, 7); // Google resets at midnight US Pacific
async function fuelUsage(env, user) {
  const mk = `gfuel:m:${gMonth()}`, dk = `gfuel:d:${user.id}:${melDay()}`;
  const rows = (await env.DB.prepare('SELECT key, n FROM api_quota WHERE key IN (?, ?)').bind(mk, dk).all()).results;
  const get = (k) => rows.find((r) => r.key === k)?.n || 0;
  return { mk, dk, month: get(mk), day: get(dk) };
}
route('GET', '/api/fuel/quota', async ({ env, user }) => {
  const u = await fuelUsage(env, user);
  return json({ usedMonth: u.month, usedToday: u.day, limits: fuelLimits(env) });
});
route('POST', '/api/fuel/quota', async ({ env, user, request }) => {
  const b = await body(request);
  const n = Math.min(5, Math.max(1, Number(b.calls) || 1));
  const u = await fuelUsage(env, user);
  const lim = fuelLimits(env);
  if (u.month + n > lim.month) throw new HttpError(429, 'Fuel searches for this month’s beta allowance are used up. They reset on the 1st.');
  if (!user.is_admin && u.day + n > lim.day) throw new HttpError(429, `You’ve used today’s ${lim.day} fuel searches. More tomorrow!`);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO api_quota (key, n) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET n = n + excluded.n').bind(u.mk, n),
    env.DB.prepare('INSERT INTO api_quota (key, n) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET n = n + excluded.n').bind(u.dk, n),
  ]);
  return json({ ok: true, usedMonth: u.month + n, usedToday: u.day + n, limits: lim });
});

// ----- Bills (FW2.0b): compare Victorian electricity and gas plans for the household -----
route('GET', '/api/bills/estimate', async ({ env, user, url }) => {
  const fuel = url.searchParams.get('fuel') === 'gas' ? 'G' : 'E';
  const a = householdAnswers(user, await readHousehold(env, user.id));
  const bills = SECTIONS.find((s) => s.id === 'bills');
  const missing = bills.questions.filter((q) => q.star && (!q.show || q.show(a)) && q.group !== (fuel === 'E' ? 'gas' : 'elec')
    && progress({ questions: [q] }, a).starsLeft > 0).map((q) => q.label);
  const pc = a.address?.postcode;
  if (!/^3\d{3}$/.test(pc || '')) return json({ ready: false, needAddress: true, missing });
  if (fuel === 'G' && a.has_gas !== 'yes') return json({ ready: false, noGas: a.has_gas === 'no', missing });
  const updated = (await env.DB.prepare("SELECT value FROM app_meta WHERE key = 'energy_updated_at'").first().catch(() => null))?.value || null;
  const rows = (await env.DB.prepare('SELECT networks, model FROM energy_plan WHERE fuel = ? AND postcodes LIKE ?').bind(fuel, `%,${pc},%`).all()).results;
  if (!rows.length) return json({ ready: false, noPlans: true, updated, missing });
  const valid = fuel === 'E' ? ELEC_NETWORKS : GAS_NETWORKS;
  const counts = {};
  for (const r of rows) for (const n of r.networks.split('|').filter((x) => valid.includes(x))) counts[n] = (counts[n] || 0) + 1;
  const networks = Object.keys(counts).sort((x, y) => counts[y] - counts[x]);
  const key = fuel === 'E' ? 'elec_network' : 'gas_network';
  const network = networks.includes(a[key]) ? a[key] : networks[0];
  const plans = rows.filter((r) => !network || r.networks.includes(`|${network}|`)).map((r) => JSON.parse(r.model));
  const result = compare(fuel, plans, a, user.household_size);
  return json({ ready: missing.length === 0, missing, networks, network, chosen: networks.includes(a[key]), updated, ...result });
});

route('POST', '/api/bills/network', async ({ env, user, request }) => {
  const b = await body(request);
  const fuel = b.fuel === 'gas' ? 'gas' : 'elec';
  const valid = fuel === 'elec' ? ELEC_NETWORKS : GAS_NETWORKS;
  if (!valid.includes(b.network)) throw new HttpError(400, 'Unknown network');
  const data = await readHousehold(env, user.id);
  data.bills = { ...(data.bills || {}), [`${fuel}_network`]: b.network };
  await env.DB.prepare(`INSERT INTO household (user_id, data, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`).bind(user.id, JSON.stringify(data), nowIso()).run();
  return json({ ok: true });
});

route('GET', '/api/meta', async ({ env }) => json(await cached(env, cacheKey('meta', ACTIVE_RETAILERS.join(',')), async () => { // key changes when a store is shown or hidden
  const rows = (await env.DB.prepare(`SELECT retailer, COUNT(*) AS products, MAX(cur_captured_at) AS updated,
      SUM(CASE WHEN cur_is_special = 1 AND cur_captured_at >= ? THEN 1 ELSE 0 END) AS specials
      FROM retailer_product WHERE ${ACT} GROUP BY retailer`).bind(freshCut()).all()).results;
  const nw = await newWindow(env);
  // Stores shown in the app: those with products, in the order of shared/retailers.js.
  const has = new Set(rows.filter((r) => r.products > 0).map((r) => r.retailer));
  const stores = ACTIVE_RETAILERS.filter((r) => has.has(r)).map((id) => ({ id, name: RETAILER_INFO[id].name, kind: RETAILER_INFO[id].kind }));
  return { categories: SHOP_CATEGORIES, retailers: rows, stores, newSince: nw.since, newLabel: nw.label, newReady: !!nw.baseline };
})));

/** Category options. scope=deals counts current specials only; scope=all counts every product (Browse). */
// scope: '' (everything), deals/special, half, new, mine (a store's filters; mine is personal and never cached).
route('GET', '/api/categories', async ({ env, url, user }) => {
  const retailer = url.searchParams.get('retailer');
  let scope = url.searchParams.get('scope') || '';
  if (scope === 'deals') scope = 'special';
  if (!['', 'special', 'half', 'new', 'mine'].includes(scope)) scope = '';
  const store = retailer && isActive(retailer) ? retailer : null;
  if (!store && !['', 'special'].includes(scope)) scope = '';
  if (scope === 'mine') return json(await categoryCounts(env, store, scope, user));
  return json(await cached(env, cacheKey('categories', scope === 'special' ? 'deals' : scope || 'all', store), () => categoryCounts(env, store, scope, user)));
});
/** WHERE for a store filter (Browse → a store): which products the filter shows. */
const HALF = "(cur_promo_type = 'half_price' OR (cur_was_cents > 0 AND cur_price_cents * 2 <= cur_was_cents + 2))";
async function filterWhere(env, scope, user) {
  const where = ['cur_price_cents IS NOT NULL', 'removed_at IS NULL'], binds = [];
  let nw = null;
  if (scope === 'special' || scope === 'half') { where.push('cur_is_special = 1', 'cur_captured_at >= ?'); binds.push(freshCut()); }
  if (scope === 'half') where.push(HALF);
  if (scope === 'new') {
    nw = await newWindow(env);
    where.push('first_seen_at > ?'); binds.push(nw.since);
    if (!nw.baseline) where.push('0'); // nothing counts as new until the starting range is in
  }
  if (scope === 'mine') {
    // This store's products on the tester's lists, and this store's version of anything matched to them.
    where.push(`(id IN (SELECT li.product_id FROM list_items li JOIN lists l ON l.id = li.list_id WHERE l.user_id = ?)
      OR canonical_product_id IN (SELECT p2.canonical_product_id FROM list_items li JOIN lists l ON l.id = li.list_id JOIN retailer_product p2 ON p2.id = li.product_id WHERE l.user_id = ? AND p2.canonical_product_id IS NOT NULL))`);
    binds.push(user.id, user.id);
  }
  return { where, binds, nw };
}
async function categoryCounts(env, retailer, scope, user) {
  const fw = await filterWhere(env, retailer ? scope : (scope === 'special' ? 'special' : ''), user);
  const where = `${fw.where.join(' AND ')} AND ${ACT}`;
  const binds = fw.binds;
  if (retailer) {
    const rows = (await env.DB.prepare(`SELECT cat1, cat2, COUNT(*) AS n FROM retailer_product WHERE ${where} AND retailer = ? GROUP BY cat1, cat2`).bind(...binds, retailer).all()).results;
    const top = new Map();
    for (const r of rows) {
      const k = r.cat1 || 'Other';
      if (!top.has(k)) top.set(k, { name: k, count: 0, children: [] });
      const t = top.get(k); t.count += r.n;
      if (r.cat2) t.children.push({ name: r.cat2, count: r.n });
    }
    for (const t of top.values()) t.children.sort((a, b) => b.count - a.count);
    return { retailer, categories: catOrder(retailer, [...top.values()]) };
  }
  const rows = (await env.DB.prepare(`SELECT category AS name, COUNT(*) AS count FROM retailer_product WHERE ${where} GROUP BY category`).bind(...binds).all()).results;
  const counts = new Map(rows.map((r) => [r.name || 'Other', r.count]));
  const list = SHOP_CATEGORIES.map((c) => ({ name: c, count: counts.get(c) || 0 })).filter((c) => c.count > 0);
  return { retailer: null, categories: list };
}

const BROWSE_SORTS = ['all', 'special', 'half', 'popular', 'new', 'mine', 'saving', 'price_asc', 'price_desc'];
/**
 * "Most popular", in strict order: people with it on a list, then times opened from search results (last 30 days).
 * Callers add the discount (SAVING_ORDER) as the third key; ties and no data yet fall through to it.
 */
function popularOrder() {
  const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  return {
    sql: `(SELECT COUNT(DISTINCT l.user_id) FROM list_items li JOIN lists l ON l.id = li.list_id WHERE li.product_id = retailer_product.id) DESC,
      (SELECT COALESCE(SUM(v.search_opens), 0) FROM product_views v WHERE v.product_id = retailer_product.id AND v.day >= ?) DESC`,
    binds: [since],
  };
}

/** Home "Best Deals". No store + no category = personalised ("For you"). */
async function deals({ env, url, user }) {
  const q = url.searchParams;
  const where = ['cur_is_special = 1', 'cur_captured_at >= ?', ACT];
  const binds = [freshCut()];
  const retailer = q.get('retailer');
  const category = q.get('category');
  if (retailer && isActive(retailer)) {
    where.push('retailer = ?'); binds.push(retailer);
    if (category) { where.push('cat1 = ?'); binds.push(category); }
  } else if (category) { where.push('category = ?'); binds.push(category); }
  if (q.get('half') === '1') where.push("cur_promo_type = 'half_price'");
  const sort = ['price', 'popular'].includes(q.get('sort')) ? q.get('sort') : 'saving';
  let order = sort === 'price' ? 'cur_price_cents ASC, name' : `${SAVING_ORDER}, name`;
  if (sort === 'popular') { const pop = popularOrder(); order = `${pop.sql}, ${order}`; binds.push(...pop.binds); }
  let forYou = false;
  let prefer = [];
  if (!retailer && !category && user) {
    // Favourite categories and categories already on the tester's lists come first.
    const favs = parseFavs(user);
    const listCats = (await env.DB.prepare(`SELECT DISTINCT p.category FROM list_items li JOIN lists l ON l.id = li.list_id JOIN retailer_product p ON p.id = li.product_id WHERE l.user_id = ?`).bind(user.id).all()).results.map((r) => r.category).filter(Boolean);
    prefer = [...new Set([...favs, ...listCats])].slice(0, 12);
    if (prefer.length) {
      forYou = true;
      order = `CASE WHEN category IN (${prefer.map(() => '?').join(',')}) THEN 0 ELSE 1 END, ${order}`;
      binds.push(...prefer);
    }
  }
  const page = pageOf(q);
  // Same filters, sort, page and preferred categories give the same answer for every tester.
  const key = cacheKey('deals', isActive(retailer) ? retailer : '', category, q.get('half') === '1' ? 1 : 0, sort, page, [...prefer].sort().join(','));
  return json(await cached(env, key, async () => {
    const rows = (await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${PAGE + 1} OFFSET ${page * PAGE}`).bind(...binds).all()).results;
    let popularReady;
    if (sort === 'popular' && page === 0 && rows.length) {
      const ids = rows.slice(0, PAGE).map((r) => r.id);
      const since = new Date(Date.now() - 30 * 86400000).toISOString();
      const v = await env.DB.prepare(`SELECT COUNT(*) AS n FROM product_views WHERE day >= ? AND product_id IN (${ids.map(() => '?').join(',')})`).bind(since.slice(0, 10), ...ids).first();
      popularReady = (v?.n || 0) >= 5;
    }
    return { items: rows.slice(0, PAGE).map(pub), more: rows.length > PAGE, page, forYou, popularReady };
  }));
}
route('GET', '/api/deals', deals);

/** Home "Bargains you're missing": one tile per store with specials. */
route('GET', '/api/bargains/stores', async ({ env }) => json(await cached(env, cacheKey('bargain-stores', ACTIVE_RETAILERS.join(',')), async () => {
  const rows = (await env.DB.prepare(`SELECT retailer, COUNT(*) AS n,
      MAX(CASE WHEN cur_was_cents > 0 AND COALESCE(discount_flag,'') != 'inflated' THEN (cur_was_cents - cur_price_cents) * 1.0 / cur_was_cents ELSE 0 END) AS best
      FROM retailer_product WHERE cur_is_special = 1 AND cur_captured_at >= ? AND ${ACT} GROUP BY retailer`).bind(freshCut()).all()).results;
  // "New deals": this store's specials were refreshed by the Wednesday or Saturday run in the last 2 days.
  const recent = new Date(Date.now() - 48 * 3600000).toISOString();
  const fresh = new Set((await env.DB.prepare(`SELECT DISTINCT retailer FROM pipeline_runs WHERE mode = 'specials' AND status = 'ok' AND COALESCE(items, 0) > 0 AND started_at >= ?`).bind(recent).all()).results.map((r) => r.retailer));
  const order = new Map(ACTIVE_RETAILERS.map((r, i) => [r, i]));
  const stores = rows.filter((r) => isActive(r.retailer) && r.n > 0).map((r) => ({
    id: r.retailer, name: RETAILER_INFO[r.retailer]?.name || r.retailer, specials: r.n,
    upTo: Math.min(90, Math.round((r.best || 0) * 100)), newDeals: fresh.has(r.retailer),
  })).sort((a, b) => (b.newDeals - a.newDeals) || (order.get(a.id) - order.get(b.id)));
  return { stores };
})));

/** "Top 20 Choices By Aussie Families": most added to lists in the last week by people like you. */
const TOP_VERSION = 4; // bump to drop cached Top 20 answers
route('GET', '/api/top20', async ({ env, user }) => {
  const since = new Date(Date.now() - TOP.days * 86400000).toISOString();
  return json(await cached(env, cacheKey('top20', TOP_VERSION, user.id, new Date().toISOString().slice(0, 13)), async () => {
    // Any product added to a list counts, on special or not. The same product added at different stores counts as one.
    const rows = (await env.DB.prepare(`SELECT DISTINCT l.user_id, li.product_id, p.canonical_product_id AS canon FROM list_items li JOIN lists l ON l.id = li.list_id
        JOIN retailer_product p ON p.id = li.product_id WHERE li.created_at >= ?`).bind(since).all()).results;
    const adds = rows.map((r) => ({ user_id: r.user_id, product_id: r.canon || r.product_id }));
    // Shown as the store version most people added.
    const shownAs = new Map();
    for (const r of rows) {
      const k = r.canon || r.product_id;
      if (!shownAs.has(k)) shownAs.set(k, new Map());
      shownAs.get(k).set(r.product_id, (shownAs.get(k).get(r.product_id) || 0) + 1);
    }
    const pickId = (k) => [...(shownAs.get(k) || new Map([[k, 1]]))].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0];
    const people = [...new Set(adds.map((a) => a.user_id))];
    let similarUsers = [];
    if (people.length) {
      const us = await selectIn(env, 'SELECT id, age_range, gender, household_size, fav_categories FROM users WHERE id IN', [...new Set([user.id, ...people])]);
      const hh = new Map((await selectIn(env, 'SELECT user_id, data FROM household WHERE user_id IN', [...new Set([user.id, ...people])]))
        .map((r) => { try { return [r.user_id, JSON.parse(r.data || '{}')]; } catch { return [r.user_id, {}]; } }));
      const vec = new Map(us.map((u) => [u.id, profileVector(u, hh.get(u.id) || {})]));
      const me = vec.get(user.id) || profileVector(user, {});
      similarUsers = people.filter((id) => id !== user.id && vec.has(id) && similarity(me, vec.get(id)) >= TOP.similarity);
    }
    const forFamilies = similarUsers.length >= TOP.minSimilarUsers;
    const ranked = rankTop(adds, forFamilies ? [...similarUsers, user.id] : null);
    for (const r of ranked) r.id = pickId(r.id);
    const ids = ranked.map((r) => r.id);
    const prods = new Map((await selectIn(env, `SELECT ${COLS} FROM retailer_product WHERE id IN`, ids)).filter((p) => isActive(p.retailer) && !p.removed_at && p.cur_price_cents != null).map((p) => [p.id, p]));
    const items = [];
    const perGroup = new Map();
    for (const r of ranked) {
      const p = prods.get(r.id);
      if (!p) continue;
      const group = groupOf(p.category);
      // Top 20 overall, plus up to 20 in each group so every filter has its own list.
      const overall = items.filter((x) => x.top).length < TOP.size;
      const inGroup = group && (perGroup.get(group) || 0) < TOP.size;
      if (!overall && !inGroup) continue;
      if (group) perGroup.set(group, (perGroup.get(group) || 0) + 1);
      items.push({ ...pub(p), people: r.people, group, top: overall });
    }
    return { forFamilies, title: forFamilies ? 'Top 20 Choices By Aussie Families' : 'Most popular - Top 20 this week',
      groups: TOP_GROUPS.map(([g]) => g).filter((g) => perGroup.get(g)), items };
  }));
});
route('GET', '/api/specials', deals);

/** Browse a store's range: every product, filtered by the store's own categories. */
route('GET', '/api/browse', async ({ env, url, user }) => {
  const q = url.searchParams;
  const retailer = q.get('retailer');
  if (!isActive(retailer)) throw new HttpError(400, 'Choose a store');
  const sort = BROWSE_SORTS.includes(q.get('sort')) ? q.get('sort') : 'all';
  const fw = await filterWhere(env, ['special', 'half', 'new', 'mine'].includes(sort) ? sort : '', user);
  const where = ['retailer = ?', ...fw.where];
  const binds = [retailer, ...fw.binds];
  if (q.get('cat1')) { where.push('cat1 = ?'); binds.push(q.get('cat1')); }
  if (q.get('cat2')) { where.push('cat2 = ?'); binds.push(q.get('cat2')); }
  const nw = fw.nw || await newWindow(env);
  let order = {
    new: 'first_seen_at DESC, name',
    special: `${SAVING_ORDER}, name`,
    half: `${SAVING_ORDER}, name`,
    saving: `${SAVING_ORDER}, name`,
    mine: 'name',
    price_asc: 'COALESCE(cur_price_cents, 1e12) ASC, name',
    price_desc: 'cur_price_cents DESC, name',
  }[sort];
  const ob = [];
  if (sort === 'popular' || sort === 'all') {
    const pop = popularOrder();
    order = `${pop.sql}, ${SAVING_ORDER}, name`;
    ob.push(...pop.binds);
    if (sort === 'all' && !q.get('cat1')) {
      // All products: by aisle, in the same order as the aisle chips; most popular first within each aisle.
      // D1 allows at most 100 bound values per query: 2 per aisle, so only the first 40 aisles are ordered by name,
      // the rest follow by popularity (Bunnings once had 370 aisles and this query failed).
      const aisles = (await cached(env, cacheKey('categories', 'all', retailer), () => categoryCounts(env, retailer, '', user))).categories.map((c) => c.name).slice(0, 40);
      if (aisles.length) {
        order = `CASE COALESCE(cat1, 'Other') ${aisles.map(() => 'WHEN ? THEN ?').join(' ')} ELSE 999 END, ${order}`;
        ob.unshift(...aisles.flatMap((n, i) => [n, i]));
      }
    }
  }
  binds.push(...ob);
  const page = pageOf(q);
  const run = async () => {
    const rows = (await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${PAGE + 1} OFFSET ${page * PAGE}`).bind(...binds).all()).results;
    return { items: rows.slice(0, PAGE).map(pub), more: rows.length > PAGE, page, newLabel: nw.label, newSince: nw.since };
  };
  // "On my list" is personal, so it is never cached.
  return json(sort === 'mine' ? await run() : await cached(env, cacheKey('browse', retailer, q.get('cat1'), q.get('cat2'), sort, page), run));
});

// ----- search -----
const SEARCH_SORTS = ['relevance', 'unit', 'saving', 'price_asc', 'price_desc'];
const HOT_PRESET = ['milk', 'eggs', 'bread', 'coffee', 'toilet paper', 'chicken breast', 'laundry liquid', 'chocolate', 'olive oil', 'nappies'];
const cleanQuery = (s) => normText(s).slice(0, 60).trim();
/** Every typed word must start a word in the name or brand ("tim ta" finds Tim Tam, not inTIMate TAblets). */
function wordMatch(tokens) {
  const where = tokens.map(() => "((' ' || LOWER(name)) LIKE ? OR (' ' || LOWER(COALESCE(brand,''))) LIKE ?)");
  const binds = tokens.flatMap((t) => [`% ${t}%`, `% ${t}%`]);
  return { where, binds };
}

/**
 * Product ids matching every token, read from the word index (see shared/search-index.js).
 * Returns null when the index has not been built yet, so the caller can fall back to scanning.
 */
async function indexedIds(env, tokens, cap) {
  try {
    // '{' sorts just after 'z', so [token, token + '{') covers every word starting with the token.
    const res = await env.DB.batch(tokens.map((t) => env.DB.prepare('SELECT word, ids FROM word_index WHERE word >= ? AND word < ? ORDER BY word, part').bind(t, `${t}{`)));
    const perToken = res.map((r) => r.results);
    if (perToken.some((rows) => !rows.length)) {
      // No word starts with one of the tokens: either nothing matches, or there is no index yet.
      const meta = await env.DB.prepare('SELECT value FROM app_meta WHERE key = ?').bind(INDEX_META_KEY).first();
      return meta?.value?.startsWith(`${INDEX_VERSION}:`) ? [] : null;
    }
    return pickIds(tokens, perToken, cap);
  } catch {
    return null;
  }
}

/** Products matching every token: `cols` of up to `cap` rows. */
async function findProducts(env, tokens, cols, cap, extraWhere = '') {
  const ids = await indexedIds(env, tokens, cap);
  if (ids) return selectIn(env, `SELECT ${cols} FROM retailer_product WHERE id IN`, ids, `AND ${ACT}${extraWhere}`);
  // Fallback until the index exists: scans every product.
  const { where, binds } = wordMatch(tokens);
  return (await env.DB.prepare(`SELECT ${cols} FROM retailer_product WHERE ${where.join(' AND ')} AND ${ACT}${extraWhere} LIMIT ${cap}`).bind(...binds).all()).results;
}

/** Search one store's range (Browse → a store → search box). */
route('GET', '/api/browse/search', async ({ env, url }) => {
  const retailer = url.searchParams.get('retailer');
  if (!isActive(retailer)) throw new HttpError(400, 'Choose a store');
  const raw = (url.searchParams.get('q') || '').trim();
  const tokens = searchTokens(raw, 6);
  if (!tokens.length) return json({ items: [] });
  const only = ` AND retailer = '${retailer}' AND cur_price_cents IS NOT NULL`; // retailer is checked by isActive above
  const ids = await indexedIds(env, tokens, 5000);
  let rows;
  if (ids) rows = await selectIn(env, `SELECT ${COLS} FROM retailer_product WHERE id IN`, ids, `AND ${ACT}${only}`);
  else {
    const { where, binds } = wordMatch(tokens);
    rows = (await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE ${where.join(' AND ')} AND ${ACT}${only} LIMIT 300`).bind(...binds).all()).results;
  }
  const phrase = tokens.join(' ');
  const score = (r) => { const n = normText(r.name); return (n.includes(phrase) ? 0 : 2) + (n.startsWith(tokens[0]) || normText(r.brand).startsWith(tokens[0]) ? 0 : 1) + n.length / 1000; };
  rows.sort((a, b) => score(a) - score(b));
  return json({ items: rows.slice(0, 120).map(pub), total: rows.length });
});

route('GET', '/api/search', async ({ env, url, user }) => {
  const raw = (url.searchParams.get('q') || '').trim();
  const sort = SEARCH_SORTS.includes(url.searchParams.get('sort')) ? url.searchParams.get('sort') : 'relevance';
  const tokens = searchTokens(raw, 6);
  if (!tokens.length) return json({ groups: [] });
  const rows = await findProducts(env, tokens, COLS, 400, ' AND cur_price_cents IS NOT NULL');
  const groups = new Map();
  for (const r of rows) {
    const k = r.canonical_product_id || `c:${r.id}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(pub(r));
  }
  let out = [...groups.entries()].map(([id, offers]) => {
    offers.sort(sortOffers);
    const best = offers[0];
    return { id, name: best.name, brand: best.brand, size: best.size, image: offers.find((o) => o.image)?.image || null, best, offers, unitBasis: best.unitBasis };
  });
  // Relevance: whole phrase in the name > all words at the start of the name > brand match; shorter names first.
  const phrase = tokens.join(' ');
  const wordRes = tokens.map((t) => new RegExp(`(^| )${t.replace(/[^a-z0-9]/g, '')}( |$)`));
  const rel = (g) => {
    const n = normText(g.name);
    return (wordRes.every((re) => re.test(n)) ? 0 : 4) + (n.includes(phrase) ? 0 : 2) + (n.startsWith(tokens[0]) || normText(g.brand).startsWith(tokens[0]) ? 0 : 1) + (g.offers.length > 1 ? 0 : 0.5);
  };
  const price = (g) => g.best.effective ?? 1e12;
  const saving = (g) => Math.max(...g.offers.map((o) => (o.saving && o.was ? o.saving / o.was : 0)));
  const cmp = {
    relevance: (a, b) => rel(a) - rel(b) || a.name.length - b.name.length || price(a) - price(b),
    unit: (a, b) => (a.best.unit ?? 1e12) - (b.best.unit ?? 1e12),
    saving: (a, b) => saving(b) - saving(a) || price(a) - price(b),
    price_asc: (a, b) => price(a) - price(b),
    price_desc: (a, b) => price(b) - price(a),
  }[sort];
  out.sort(cmp);
  out = out.slice(0, 80);
  // Log once per search (not on re-sorts).
  if (url.searchParams.get('log') !== '0') {
    const qn = cleanQuery(raw);
    if (qn) {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO search_log (user_id, query, created_at) VALUES (?, ?, ?)').bind(user.id, qn, nowIso()),
        env.DB.prepare('INSERT INTO search_history (user_id, query, last_at) VALUES (?, ?, ?) ON CONFLICT(user_id, query) DO UPDATE SET last_at = excluded.last_at').bind(user.id, qn, nowIso()),
      ]).catch(() => {});
    }
  }
  return json({ groups: out, count: rows.length });
});

// ----- search by photo or barcode (FW1.2) -----
/** First query (most specific first) that finds at least one product; null if none do. */
async function firstHit(env, queries) {
  const seen = new Set();
  for (const q of queries) {
    const tokens = searchTokens(q || '', 6);
    const key = tokens.join(' ');
    if (!tokens.length || seen.has(key)) continue;
    seen.add(key);
    const rows = await findProducts(env, tokens, 'id', 1, ' AND cur_price_cents IS NOT NULL');
    if (rows.length) return tokens.join(' ');
  }
  return null;
}
const SIZE_WORD = /^\d+(\.\d+)?(g|kg|ml|l|pk|pack|x\d+)?$/;
/** Search phrases from a product's brand, name and size, from most to least specific. */
function phrasesFor(brand, name, size) {
  const b = normText(brand || ''), n = normText(name || '').replace(new RegExp(`^${b.replace(/[^a-z0-9 ]/g, '')} `), '');
  const words = n.split(' ').filter((w) => w && !SIZE_WORD.test(w));
  const sz = normText(size || '').replace(/\s+/g, '');
  return [
    [b, n, sz].join(' '), [b, words.join(' ')].join(' '), [b, words.slice(0, 3).join(' ')].join(' '),
    [b, words.slice(0, 2).join(' ')].join(' '), words.slice(0, 3).join(' '), words.slice(0, 2).join(' '),
  ].map((x) => x.trim()).filter(Boolean);
}

const VISION_PROMPT = 'This photo shows a product sold in an Australian supermarket. Identify it from the packaging. '
  + 'Reply with JSON only, no other words: {"brand": "...", "product": "...", "size": "..."}. '
  + 'Use the words printed on the pack, e.g. {"brand": "Arnott\'s", "product": "Tim Tam Original", "size": "200g"}. '
  + 'Leave a field empty if you cannot read it. If it is not a grocery product, reply {"brand": "", "product": "", "size": ""}.';

async function readPhoto(env, bytes) {
  if (!env.AI) throw new HttpError(503, "Photo search isn't switched on yet");
  const image = [...bytes];
  const llama = '@cf/meta/llama-3.2-11b-vision-instruct';
  const tryLlama = () => env.AI.run(llama, { messages: [{ role: 'user', content: VISION_PROMPT }], image, max_tokens: 120, temperature: 0.1 });
  let out;
  try {
    out = await tryLlama();
  } catch (e) {
    // Meta's licence has to be accepted once per Cloudflare account before the model answers.
    if (/agree|licen[cs]e/i.test(String(e?.message || e))) {
      await env.AI.run(llama, { prompt: 'agree' }).catch(() => {});
      out = await tryLlama().catch(() => null);
    }
    if (!out) out = await env.AI.run('@cf/llava-hf/llava-1.5-7b-hf', { prompt: VISION_PROMPT, image, max_tokens: 120 }).catch(() => null);
  }
  const text = String(out?.response ?? out?.description ?? '').trim();
  const m = text.match(/\{[\s\S]*\}/);
  let r = {};
  try { r = m ? JSON.parse(m[0]) : {}; } catch { r = {}; }
  const clip = (v) => String(v || '').replace(/["{}]/g, '').trim().slice(0, 60);
  if (!m && text) r = { product: text.split('\n')[0] };
  return { brand: clip(r.brand), product: clip(r.product), size: clip(r.size) };
}

route('POST', '/api/search/photo', async ({ env, request }) => {
  const { image } = await body(request);
  const b64 = String(image || '').replace(/^data:image\/\w+;base64,/, '');
  if (!b64 || b64.length > 2_000_000) throw new HttpError(400, 'Please choose a smaller photo');
  let bytes;
  try { bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); } catch { throw new HttpError(400, 'That photo could not be read'); }
  const seen = await readPhoto(env, bytes);
  const label = [seen.brand, seen.product, seen.size].filter(Boolean).join(' ');
  if (!seen.product && !seen.brand) return json({ found: false, label: '' });
  const query = await firstHit(env, phrasesFor(seen.brand, seen.product, seen.size));
  return json({ found: !!query, query, label });
});

/** Same barcode written as EAN-13, UPC-A, GTIN-14 or without leading zeros. */
export function barcodeForms(code) {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length < 8 || c.length > 14) return [];
  const bare = c.replace(/^0+/, '');
  return [...new Set([c, bare, bare.padStart(12, '0'), bare.padStart(13, '0'), bare.padStart(14, '0')])].filter((x) => x.length >= 8);
}

// ----- Google Shopping comparison (stage 6, SerpApi) -----
// Each keyword is looked up at most once every SERPAPI.cacheHours, for everyone. Lookups stop at the month's cap,
// a per-tester daily cap, and the budget's hard stop; then the last saved results (if any) are shown instead.
const serpKey = (q) => normText(q).slice(0, 80);
export function serpResults(data) {
  const rows = [...(data.shopping_results || []), ...(data.inline_shopping_results || [])];
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const price = typeof r.extracted_price === 'number' ? Math.round(r.extracted_price * 100) : toCents(r.price);
    if (!r.title || price == null) continue;
    const k = `${r.source}|${r.title}|${price}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      title: String(r.title).slice(0, 160),
      store: r.source ? String(r.source).slice(0, 60) : null,
      priceCents: price,
      wasCents: typeof r.extracted_old_price === 'number' ? Math.round(r.extracted_old_price * 100) : null,
      link: [r.link, r.product_link].find((u) => typeof u === 'string' && /^https:\/\//.test(u)) || null,
      thumb: typeof r.thumbnail === 'string' && /^https:\/\//.test(r.thumbnail) ? r.thumbnail : null,
      delivery: r.delivery ? String(r.delivery).slice(0, 60) : null,
      used: !!(r.second_hand_condition || /\b(used|pre-?owned|refurbished|second[- ]hand)\b/i.test(`${r.title} ${(r.extensions || []).join(' ')}`)),
    });
    if (out.length >= 30) break;
  }
  return out;
}
route('GET', '/api/search/web', async ({ env, url, user }) => json(await serpLookup(env, user, url.searchParams.get('q') || '')));
/** One Google Shopping lookup (cached, capped). Returns { q, fetchedAt, results, cached, stale?, unavailable? }. */
async function serpLookup(env, user, raw, kind = 'search') {
  const q = serpKey(raw);
  if (q.length < 2) return { q, results: [] };
  return serpCall(env, user, { key: q, kind, params: { engine: 'google_shopping', q, location: 'Melbourne,Victoria,Australia', gl: 'au', hl: 'en', google_domain: 'google.com.au' }, parse: serpResults });
}
/** Shared by Google Shopping and Google Lens: the saved answer for `key` if fresh, else one SerpApi call within
 *  the budget, the month's cap and the tester's daily cap for this kind. */
async function serpCall(env, user, { key, kind, params, parse }) {
  const q = key;
  const row = await env.DB.prepare('SELECT fetched_at, data FROM serp_cache WHERE q = ?').bind(q).first().catch(() => null);
  const saved = row ? { q, fetchedAt: row.fetched_at, ...JSON.parse(row.data) } : null;
  if (saved && Date.now() - Date.parse(row.fetched_at) < SERPAPI.cacheHours * 3600000) return { ...saved, cached: true };
  const stale = (why) => (saved ? { ...saved, cached: true, stale: why } : { q, results: [], unavailable: why });
  if (!env.SERPAPI_KEY) return stale('not set up');
  const spend = await monthSpend(async (sql, p) => (await env.DB.prepare(sql).bind(...p).all()).results);
  if (budgetLevel(spend.total) === 'hard') return stale('budget');
  const short = { product: 'p', lens: 'l' }[kind] || 'd';
  const cap = { product: SERPAPI.productsPerUserPerDay, lens: SERPAPI.lensPerUserPerDay }[kind] || SERPAPI.perUserPerDay;
  const mk = `serp:m:${spend.month}`, dk = `serp:${short}:${user.id}:${melDay()}`;
  const used = (await env.DB.prepare('SELECT key, n FROM api_quota WHERE key IN (?, ?)').bind(mk, dk).all()).results;
  const n = (k) => used.find((r) => r.key === k)?.n || 0;
  if (n(mk) >= SERPAPI.stopAtSearches) return stale('month');
  if (!user.is_admin && n(dk) >= cap) return stale('today');
  // Count the lookup before making it, so two quick requests can't both slip past the cap.
  await env.DB.batch([
    env.DB.prepare('INSERT INTO api_quota (key, n) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET n = n + 1').bind(mk),
    env.DB.prepare('INSERT INTO api_quota (key, n) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET n = n + 1').bind(dk),
  ]);
  const p = new URLSearchParams({ ...params, api_key: env.SERPAPI_KEY });
  let data;
  try {
    const res = await fetch(`https://serpapi.com/search.json?${p}`);
    data = await res.json();
    if (!res.ok || data.error) {
      // "no results" is an answer worth saving; anything else is not.
      if (!/hasn't returned any results/i.test(data.error || '')) { console.error(`SerpApi ${params.engine} error:`, res.status, data.error); return stale('error'); }
      data = {};
    }
  } catch { return stale('error'); }
  const out = { q, fetchedAt: nowIso(), results: parse(data) };
  await env.DB.prepare('INSERT INTO serp_cache (q, fetched_at, data) VALUES (?, ?, ?) ON CONFLICT(q) DO UPDATE SET fetched_at = excluded.fetched_at, data = excluded.data')
    .bind(q, out.fetchedAt, JSON.stringify({ results: out.results })).run();
  return { ...out, cached: false };
}
/** Google Lens "products" rows: shops selling what looks like the photo. Only rows with an Australian-dollar
 *  price are kept; no name or price filter (the tester judges them), Google's order (most similar first). */
export function lensResults(data) {
  const out = [];
  const seen = new Set();
  for (const r of data.visual_matches || []) {
    const pr = r.price || {};
    const cur = String(pr.currency || '').trim();
    if (cur && !/^(\$|A\$|AU\$|AUD)$/i.test(cur)) continue;
    const price = typeof pr.extracted_value === 'number' ? Math.round(pr.extracted_value * 100) : toCents(pr.value);
    if (!r.title || !price) continue;
    const link = typeof r.link === 'string' && /^https:\/\//.test(r.link) ? r.link : null;
    // Second-hand listings are left out altogether.
    if (r.condition && !/^new$/i.test(String(r.condition))) continue;
    if (/\b(used|pre-?owned|refurbished|refurb|second[- ]hand|ex[- ]demo)\b/i.test(`${r.title} ${r.source || ''}`)) continue;
    const k = `${r.source}|${r.title}|${price}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      title: String(r.title).slice(0, 160),
      store: r.source ? String(r.source).slice(0, 60) : null,
      priceCents: price,
      link,
      thumb: typeof r.thumbnail === 'string' && /^https:\/\//.test(r.thumbnail) ? r.thumbnail : null,
      inStock: r.in_stock === false ? false : undefined,
    });
    if (out.length >= 60) break;
  }
  return out;
}
const lensKey = (id) => `lens:${id}`;
/** Saved photo-search results for a product, without spending a lookup (null when there are none). */
async function lensSaved(env, id) {
  const row = await env.DB.prepare('SELECT fetched_at, data FROM serp_cache WHERE q = ?').bind(lensKey(id)).first().catch(() => null);
  return row ? { fetchedAt: row.fetched_at, ...JSON.parse(row.data), cached: true } : null;
}
/** The same product at other online shops. Looks up the product's name; when that gives fewer than WEB_MIN
 *  rows, also a shorter search (no colour, no pack size), and sameOnline adds close matches if still short. */
async function productWeb(env, user, r) {
  const p = pub(r);
  const canon = r.canonical_product_id || `c:${r.id}`;
  const have = (await env.DB.prepare(`SELECT DISTINCT retailer FROM retailer_product WHERE (id = ? OR canonical_product_id = ?) AND ${ACT}`).bind(r.id, canon).all()).results.map((x) => x.retailer);
  const d = await serpLookup(env, user, webQuery(p), 'product');
  let rows = d.results || [];
  let results = sameOnline(p, rows, have, { min: 0 });
  const loose = webQueryLoose(p);
  if (results.length < WEB_MIN && serpKey(loose) !== serpKey(webQuery(p)) && serpKey(loose).length >= 2) {
    const d2 = await serpLookup(env, user, loose, 'product');
    const seen = new Set(rows.map((x) => `${x.store}|${x.title}|${x.priceCents}`));
    rows = [...rows, ...(d2.results || []).filter((x) => !seen.has(`${x.store}|${x.title}|${x.priceCents}`))];
  }
  results = sameOnline(p, rows, have);
  const ignored = new Set((await env.DB.prepare('SELECT store_key FROM user_web_ignore WHERE user_id = ? AND product_id = ?').bind(user.id, p.id).all()).results.map((x) => x.store_key));
  return { ...d, p, have, results: results.map((x) => ({ ...x, ignored: ignored.has(x.storeKey) })) };
}
// Product page: the same product at other online shops (Google Shopping).
route('GET', '/api/product/:id/web', async ({ env, params, user }) => {
  const r = await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE id = ?`).bind(params.id).first();
  if (!r) throw new HttpError(404, 'Product not found');
  const { p, have, ...d } = await productWeb(env, user, r);
  const lens = await lensSaved(env, p.id);
  if (lens) lens.results = (lens.results || []).filter((x) => !x.used && !have.includes(ourRetailer(x.store)));
  return json({ ...d, canLens: /^https:\/\//.test(p.image || ''), lens });
});
// Product page: "Search by product photo" — Google Lens on the product's own photo, run only when a tester asks.
// Results are saved for everyone for SERPAPI.cacheHours; the stores we already read for this product are left out.
route('POST', '/api/product/:id/lens', async ({ env, params, user }) => {
  const r = await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE id = ?`).bind(params.id).first();
  if (!r) throw new HttpError(404, 'Product not found');
  const p = pub(r);
  if (!/^https:\/\//.test(p.image || '')) throw new HttpError(400, "This product has no photo to search with");
  const d = await serpCall(env, user, { key: lensKey(p.id), kind: 'lens', params: { engine: 'google_lens', url: p.image, type: 'visual_matches', country: 'au', hl: 'en' }, parse: lensResults });
  const canon = r.canonical_product_id || `c:${r.id}`;
  const have = (await env.DB.prepare(`SELECT DISTINCT retailer FROM retailer_product WHERE (id = ? OR canonical_product_id = ?) AND ${ACT}`).bind(r.id, canon).all()).results.map((x) => x.retailer);
  return json({ ...d, results: (d.results || []).filter((x) => !x.used && !have.includes(ourRetailer(x.store))) });
});
// Home "Deals on your list": which of these products is the lowest price anywhere: our stores plus the product's
// Google Shopping results (looked up now if not saved in the last 24 hours, the same as opening the product page),
// less what this tester ignored. The same comparison as the product page's "Lowest" pill.
route('GET', '/api/lowest', async ({ env, user, url }) => {
  const ids = [...new Set((url.searchParams.get('ids') || '').split(',').filter(Boolean))].slice(0, 40);
  if (!ids.length) return json({ lowest: {} });
  const qs = (n) => Array(n).fill('?').join(',');
  const mine = (await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE id IN (${qs(ids.length)})`).bind(...ids).all()).results;
  const canonOf = (r) => r.canonical_product_id || `c:${r.id}`;
  const canons = [...new Set(mine.map(canonOf))];
  const twins = (await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE canonical_product_id IN (${qs(canons.length)}) AND ${ACT} AND cur_price_cents IS NOT NULL`).bind(...canons).all()).results.map(pub);
  const out = {};
  // Google lookups 4 at a time.
  const queue = [...mine];
  const work = async () => {
    for (let r; (r = queue.shift());) {
      const p = pub(r);
      if (p.effective == null) continue;
      if (!p.trusted) { out[p.id] = false; continue; } // an unconfirmed price is never called the lowest
      const others = twins.filter((o) => o.canonical === canonOf(r) && o.id !== p.id && o.effective != null && o.trusted).map((o) => o.effective);
      const w = await productWeb(env, user, r).catch(() => ({ results: [] }));
      w.results.filter((x) => !x.ignored).forEach((x) => others.push(x.priceCents));
      out[p.id] = others.length > 0 && p.effective <= Math.min(...others);
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  return json({ lowest: out });
});
// Ignore (or bring back) one shop's Google Shopping result for one product, for this tester only.
route('PUT', '/api/product/:id/web/ignore', async ({ env, params, user, request }) => {
  const { store, on } = await body(request);
  const k = storeKey(String(store || '').slice(0, 80));
  if (!k) throw new HttpError(400, 'Which shop?');
  if (on) await env.DB.prepare('INSERT OR IGNORE INTO user_web_ignore (user_id, product_id, store_key, created_at) VALUES (?, ?, ?, ?)').bind(user.id, params.id, k, nowIso()).run();
  else await env.DB.prepare('DELETE FROM user_web_ignore WHERE user_id = ? AND product_id = ? AND store_key = ?').bind(user.id, params.id, k).run();
  return json({ ok: true, ignored: !!on });
});

route('GET', '/api/search/barcode', async ({ env, url }) => {
  const forms = barcodeForms(url.searchParams.get('code'));
  if (!forms.length) throw new HttpError(400, 'That barcode number does not look right');
  const rows = (await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE gtin IN (${forms.map(() => '?').join(',')}) AND ${ACT} AND cur_price_cents IS NOT NULL`)
    .bind(...forms).all()).results.map(pub).sort(sortOffers);
  if (rows.length) return json({ found: true, productId: rows[0].id, name: rows[0].name });
  // Not in our data under that barcode: look the name up in Open Food Facts, then search by name.
  let off = null;
  try {
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${forms[0]}.json?fields=product_name,product_name_en,brands,quantity`, {
      headers: { 'User-Agent': 'FairWhack/1.2 (internal beta)' }, cf: { cacheTtl: 86400 },
    });
    if (r.ok) { const d = await r.json(); if (d.status === 1) off = d.product; }
  } catch { off = null; }
  if (!off) return json({ found: false });
  const brand = String(off.brands || '').split(',')[0].trim();
  const name = off.product_name_en || off.product_name || '';
  const query = await firstHit(env, phrasesFor(brand, name, off.quantity));
  return json({ found: !!query, query, label: [brand, name, off.quantity].filter(Boolean).join(' ') });
});

route('GET', '/api/suggest', async ({ env, url }) => {
  // A single trailing letter ("tim t") is ignored until a second letter is typed.
  const tokens = searchTokens(url.searchParams.get('q') || '', 5);
  if (!tokens.length) return json({ suggestions: [] });
  // Optional ?retailer= (Browse → a store → search): suggestions from that store only.
  const retailer = url.searchParams.get('retailer');
  const only = retailer && isActive(retailer) ? ` AND retailer = '${retailer}'` : ''; // checked by isActive
  const rows = await findProducts(env, tokens, 'name, brand', only ? 1000 : 160, only);
  const first = tokens[0];
  const seen = new Set(), out = [];
  // Brands first (if typed text matches one), then product names; names starting with the text rank higher.
  const brands = [...new Set(rows.map((r) => r.brand).filter((b) => b && normText(b).includes(tokens.join(' '))))].slice(0, 2);
  for (const b of brands) { const k = normText(b); if (!seen.has(k)) { seen.add(k); out.push({ text: b, kind: 'brand' }); } }
  rows.sort((a, b) => (normText(a.name).startsWith(first) ? 0 : 1) - (normText(b.name).startsWith(first) ? 0 : 1) || a.name.length - b.name.length);
  for (const r of rows) {
    const k = normText(r.name);
    if (seen.has(k)) continue;
    seen.add(k); out.push({ text: r.name, kind: 'product' });
    if (out.length >= 8) break;
  }
  return json({ suggestions: out });
});

route('GET', '/api/search/hot', async ({ env }) => {
  const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM search_log').first();
  if ((total?.n || 0) < 30) return json({ keywords: HOT_PRESET, source: 'preset' });
  const since = new Date(Date.now() - 7 * 86400000).toISOString();
  const rows = (await env.DB.prepare('SELECT query, COUNT(DISTINCT user_id) AS people, COUNT(*) AS n FROM search_log WHERE created_at >= ? GROUP BY query ORDER BY people DESC, n DESC LIMIT 10').bind(since).all()).results;
  const words = rows.map((r) => r.query);
  for (const w of HOT_PRESET) { if (words.length >= 10) break; if (!words.includes(w)) words.push(w); }
  return json({ keywords: words, source: rows.length ? 'live' : 'preset' });
});

route('GET', '/api/search/history', async ({ env, user }) => {
  const rows = (await env.DB.prepare('SELECT query FROM search_history WHERE user_id = ? ORDER BY last_at DESC LIMIT 10').bind(user.id).all()).results;
  return json({ history: rows.map((r) => r.query) });
});
route('DELETE', '/api/search/history', async ({ env, user, url }) => {
  const q = url.searchParams.get('q');
  if (q) await env.DB.prepare('DELETE FROM search_history WHERE user_id = ? AND query = ?').bind(user.id, q).run();
  else await env.DB.prepare('DELETE FROM search_history WHERE user_id = ?').bind(user.id).run();
  return json({ ok: true });
});

/** Which products are on the tester's lists (for the heart buttons). */
route('GET', '/api/saved', async ({ env, user }) => {
  const rows = (await env.DB.prepare(`SELECT li.id, li.product_id, li.alert_mode, li.target_cents, li.category AS picked, p.category AS pcat, l.id AS list_id, l.name AS list_name
      FROM list_items li JOIN lists l ON l.id = li.list_id LEFT JOIN retailer_product p ON p.id = li.product_id WHERE l.user_id = ?`).bind(user.id).all()).results
    .map(({ picked, pcat, ...r }) => ({ ...r, category: listCatOf(picked, pcat) }));
  // The same product at other stores (matched) counts as on your list too, unless you said it isn't the same.
  const tw = (await env.DB.prepare(`SELECT li.id AS item_id, li.product_id, p2.id AS twin FROM list_items li JOIN lists l ON l.id = li.list_id
      JOIN retailer_product p ON p.id = li.product_id
      JOIN retailer_product p2 ON p2.canonical_product_id = p.canonical_product_id AND p2.id != p.id
      WHERE l.user_id = ? AND p.canonical_product_id IS NOT NULL`).bind(user.id).all()).results;
  const hidden = tw.length ? await hiddenPairs(env, user.id) : new Set();
  const twins = tw.filter((t) => !hidden.has(`${t.product_id}|${t.twin}`)).map((t) => ({ product_id: t.twin, item_id: t.item_id }));
  return json({ saved: rows, twins, categories: await listCategories(env, user.id), groups: TOP_GROUPS });
});

route('GET', '/api/product/:id', async ({ env, params, user, url }) => {
  const p = await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE id = ?`).bind(params.id).first();
  if (!p) throw new HttpError(404, 'Product not found');
  const fs = url.searchParams.get('from') === 'search' ? 1 : 0; // opened from search results ("Most popular")
  await env.DB.prepare(`INSERT INTO product_views (product_id, day, views, search_opens) VALUES (?, ?, 1, ?)
      ON CONFLICT(product_id, day) DO UPDATE SET views = views + 1, search_opens = search_opens + excluded.search_opens`).bind(p.id, nowIso().slice(0, 10), fs).run().catch(() => {});
  const canon = p.canonical_product_id || `c:${p.id}`;
  const offers = (await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE (id = ? OR canonical_product_id = ?) AND ${ACT}`).bind(p.id, canon).all()).results.map(pub).sort(sortListOffers);
  const sizes = p.family_id
    ? (await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE family_id = ? AND id != ? AND ${ACT} AND cur_price_cents IS NOT NULL ORDER BY cur_unit_cents IS NULL, cur_unit_cents LIMIT 12`).bind(p.family_id, p.id).all()).results.map(pub).filter((x) => !offers.some((o) => o.id === x.id))
    : [];
  const similar = p.comparable_group_id
    ? (await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE comparable_group_id = ? AND id != ? AND ${ACT} AND cur_price_cents IS NOT NULL AND cur_unit_basis = ? ORDER BY cur_unit_cents LIMIT 12`).bind(p.comparable_group_id, p.id, p.cur_unit_basis).all()).results.map(pub).filter((x) => !offers.some((o) => o.id === x.id))
    : [];
  const since = new Date(Date.now() - 84 * 86400000).toISOString();
  const history = (await env.DB.prepare(`SELECT product_id, price_cents, is_special, captured_at FROM price_snapshot WHERE product_id IN (SELECT id FROM retailer_product WHERE (id = ? OR canonical_product_id = ?) AND ${ACT}) AND captured_at >= ? ORDER BY captured_at`).bind(p.id, canon, since).all()).results;
  const saved = (await env.DB.prepare(`SELECT li.id, li.alert_mode, li.target_cents, li.category AS picked, l.id AS list_id, l.name AS list_name FROM list_items li JOIN lists l ON l.id = li.list_id WHERE l.user_id = ? AND li.product_id = ?`).bind(user.id, p.id).all()).results
    .map(({ picked, ...r }) => ({ ...r, category: listCatOf(picked, p.category) }));
  return json({ product: pub(p), offers, sizes, similar, history, saved });
});

/** Admin: fix a product's category by hand (kept through every pipeline run). category null = back to automatic. */
route('GET', '/api/admin/product/:id/category', async ({ env, params }) => {
  const o = await env.DB.prepare('SELECT category FROM category_override WHERE product_id = ?').bind(params.id).first();
  return json({ fixed: o?.category || null, categories: CATEGORY_LIST });
}, { admin: true });
route('PUT', '/api/admin/product/:id/category', async ({ env, params, request, user }) => {
  const body = await request.json().catch(() => ({}));
  const p = await env.DB.prepare('SELECT id, retailer, name, category_path FROM retailer_product WHERE id = ?').bind(params.id).first();
  if (!p) throw new HttpError(404, 'Product not found');
  let category;
  if (body.category == null) {
    await env.DB.prepare('DELETE FROM category_override WHERE product_id = ?').bind(p.id).run();
    category = mapCategory(p.category_path, p.name, p.retailer);
  } else {
    if (!CATEGORY_LIST.includes(body.category)) throw new HttpError(400, 'Unknown category');
    category = body.category;
    await env.DB.prepare(`INSERT INTO category_override (product_id, category, set_by, set_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(product_id) DO UPDATE SET category = excluded.category, set_by = excluded.set_by, set_at = excluded.set_at`)
      .bind(p.id, category, user.id, nowIso()).run();
  }
  await env.DB.prepare('UPDATE retailer_product SET category = ? WHERE id = ?').bind(category, p.id).run();
  await clearCache(env); // Top 20, store pages and category counts show the fix at once
  return json({ ok: true, category, fixed: body.category == null ? null : category });
}, { admin: true });

// ----- My List: one list per person, sorted into categories -----
const ALERT_MODES = ['any', 'half', 'target', 'off'];
async function ownList(env, user, listId) {
  const l = await env.DB.prepare('SELECT * FROM lists WHERE id = ? AND user_id = ?').bind(listId, user.id).first();
  if (!l) throw new HttpError(404, 'List not found');
  return l;
}
async function ownItem(env, user, itemId) {
  const it = await env.DB.prepare('SELECT li.* FROM list_items li JOIN lists l ON l.id = li.list_id WHERE li.id = ? AND l.user_id = ?').bind(itemId, user.id).first();
  if (!it) throw new HttpError(404, 'Item not found');
  return it;
}
/** The person's one list, made on first use. */
async function myListId(env, userId) {
  const l = await env.DB.prepare('SELECT id FROM lists WHERE user_id = ? ORDER BY COALESCE(sort_order, 1000000), created_at, id LIMIT 1').bind(userId).first();
  if (l) return l.id;
  const id = uid();
  await env.DB.prepare('INSERT INTO lists (id, user_id, name, retailer, created_at, sort_order) VALUES (?, ?, ?, NULL, ?, 1)').bind(id, userId, 'My List', nowIso()).run();
  return id;
}
/** Fixed categories, then the person's own (oldest first). */
async function listCategories(env, userId) {
  const own = (await env.DB.prepare('SELECT id, name FROM list_categories WHERE user_id = ? ORDER BY COALESCE(sort_order, 1000000), created_at').bind(userId).all()).results;
  const all = [...LIST_CATS.map((name) => ({ key: name, name, fixed: true })), ...own.map((c) => ({ key: `c:${c.id}`, id: c.id, name: c.name }))];
  // The person's own order; anything not in it yet (a category added since) goes at the end.
  const row = await env.DB.prepare('SELECT keys FROM list_cat_order WHERE user_id = ?').bind(userId).first();
  let keys = [];
  try { keys = row ? JSON.parse(row.keys) : []; } catch {}
  if (!keys.length) return all;
  const pos = new Map(keys.map((k, i) => [k, i]));
  return [...all.filter((c) => pos.has(c.key)).sort((x, y) => pos.get(x.key) - pos.get(y.key)), ...all.filter((c) => !pos.has(c.key))];
}
/** A category sent by the app: a fixed one or one of the person's own; anything else = worked out from the product. */
async function cleanCategory(env, userId, raw) {
  const name = String(raw || '').trim();
  if (!name) return null;
  if (LIST_CATS.includes(name)) return name;
  const own = await env.DB.prepare('SELECT name FROM list_categories WHERE user_id = ? AND name = ?').bind(userId, name).first();
  if (!own) throw new HttpError(400, 'Choose a category');
  return own.name;
}

route('GET', '/api/lists', async ({ env, user }) => {
  // Everything that doesn't depend on the items is read at the same time (5 Dec: the list loads faster).
  const [listId, itemRes, hidden, categories] = await Promise.all([
    myListId(env, user.id),
    env.DB.prepare(`SELECT li.id AS item_id, li.list_id, li.alert_mode, li.target_cents, li.category AS picked, ${COLS.split(',').map((c) => 'p.' + c.trim()).join(', ')}
      FROM list_items li JOIN lists l ON l.id = li.list_id JOIN retailer_product p ON p.id = li.product_id
      WHERE l.user_id = ? ORDER BY li.created_at DESC`).bind(user.id).all(),
    hiddenPairs(env, user.id),
    listCategories(env, user.id),
  ]);
  const items = itemRes.results;
  // Best current offer for each item across matched products (the chunks are read together).
  const canons = [...new Set(items.map((i) => i.canonical_product_id).filter(Boolean))];
  const twins = new Map();
  const chunks = [];
  for (let i = 0; i < canons.length; i += 80) chunks.push(canons.slice(i, i + 80));
  const found = await Promise.all(chunks.map((chunk) => env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE canonical_product_id IN (${chunk.map(() => '?').join(',')}) AND ${ACT}`).bind(...chunk).all()));
  for (const { results: rows } of found) for (const r of rows) {
    if (!twins.has(r.canonical_product_id)) twins.set(r.canonical_product_id, []);
    twins.get(r.canonical_product_id).push(pub(r));
  }
  const list = { id: listId, name: 'My List', retailer: null, items: [] };
  for (const it of items) {
    const product = pub(it);
    let offers = (twins.get(it.canonical_product_id) || [product]).filter((o) => !hidden.has(`${it.id}|${o.id}`));
    if (!offers.length) offers = [product];
    offers.sort(sortListOffers);
    list.items.push({ id: it.item_id, alertMode: it.alert_mode, target: it.target_cents, category: listCatOf(it.picked, it.category), product, best: offers[0], offers });
  }
  return json({ lists: [list], categories });
});

async function addItem(env, user, listId, b) {
  const { product_id, alert_mode = 'any', target_cents = null } = b;
  const p = await env.DB.prepare('SELECT id, removed_at FROM retailer_product WHERE id = ?').bind(product_id).first();
  if (!p) throw new HttpError(404, 'Product not found');
  if (p.removed_at) throw new HttpError(400, 'This product is no longer sold');
  const mode = ALERT_MODES.includes(alert_mode) ? alert_mode : 'any';
  const category = await cleanCategory(env, user.id, b.category);
  const existed = await env.DB.prepare('SELECT 1 FROM list_items WHERE list_id = ? AND product_id = ?').bind(listId, product_id).first();
  await env.DB.prepare(`INSERT INTO list_items (id, list_id, product_id, alert_mode, target_cents, created_at, category) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(list_id, product_id) DO UPDATE SET alert_mode = excluded.alert_mode, target_cents = excluded.target_cents, category = COALESCE(excluded.category, list_items.category)`)
    .bind(uid(), listId, product_id, mode, Number.isFinite(target_cents) ? Math.round(target_cents) : null, nowIso(), category).run();
  // A product a friend shared went onto the list: tell them (social loop, 3 Dec).
  if (!existed) await chat.onListAdd(env, user, product_id).catch((e) => console.error('onListAdd', e));
  return json({ ok: true });
}
route('POST', '/api/my-list/items', async ({ env, user, request }) => addItem(env, user, await myListId(env, user.id), await body(request)));

// ---------- live price check (2 Dec) ----------
// Products on My List (and the cheapest matching offers shown beside them) are checked against the retailer's own
// page: when an item is added, and whenever the app is opened. A product checked in the last hour — by anyone —
// is not checked again, so reopening the app costs nothing. Results are written to the product, so every list,
// Home rail and product page shows the corrected price.
const VERIFY = { perCall: 40, concurrency: 6, deadlineMs: 25000, dailyZyteUsd: 4 };

async function listProductIds(env, userId) {
  const own = (await env.DB.prepare(`SELECT p.id, p.canonical_product_id AS c FROM list_items li JOIN lists l ON l.id = li.list_id
      JOIN retailer_product p ON p.id = li.product_id WHERE l.user_id = ?`).bind(userId).all()).results;
  const ids = new Set(own.map((r) => r.id));
  const canons = [...new Set(own.map((r) => r.c).filter(Boolean))];
  for (let i = 0; i < canons.length; i += 80) {
    const chunk = canons.slice(i, i + 80);
    const rows = (await env.DB.prepare(`SELECT id, canonical_product_id AS c, cur_price_cents AS pr FROM retailer_product
        WHERE canonical_product_id IN (${chunk.map(() => '?').join(',')}) AND ${ACT} AND cur_price_cents IS NOT NULL`).bind(...chunk).all()).results;
    const by = new Map();
    for (const r of rows) { if (!by.has(r.c)) by.set(r.c, []); by.get(r.c).push(r); }
    for (const arr of by.values()) arr.sort((a, b) => a.pr - b.pr).slice(0, 2).forEach((r) => ids.add(r.id)); // the two cheapest offers
  }
  return { own: own.map((r) => r.id), all: [...ids] };
}

async function zyteAllowed(env) {
  const month = monthStartIso();
  const day = new Date(Date.now() - 24 * 3600000).toISOString();
  const r = await env.DB.prepare(`SELECT COALESCE(SUM(CASE WHEN started_at >= ? THEN cost_usd END), 0) AS m,
      COALESCE(SUM(CASE WHEN started_at >= ? AND mode = 'verify' THEN cost_usd END), 0) AS d
      FROM pipeline_runs WHERE provider = 'zyte' AND started_at >= ?`).bind(month, day, month < day ? month : day).first().catch(() => ({ m: 0, d: 0 }));
  return Number(r?.m || 0) < ZYTE_MONTHLY_STOP_USD && Number(r?.d || 0) < VERIFY.dailyZyteUsd;
}

function verifyStatements(env, p, r, at, { noReport = false } = {}) {
  const set = (status, extra = '', binds = []) => env.DB.prepare(`UPDATE retailer_product SET verified_at = ?, verify_status = ?${extra} WHERE id = ?`).bind(at, status, ...binds, p.id);
  if (r.status === 'unverifiable') return { status: 'unverifiable', stmts: [set('unverifiable')] };
  if (r.status === 'gone') {
    const stmts = [set('gone', ', cur_in_stock = 0')];
    // Found gone by Fair Whack's own check (5 Dec): an open report waits in Admin → Price reports for the admin to confirm and remove.
    if (!noReport && p.verify_status !== 'gone') stmts.push(systemGoneReport(env, p, at));
    return { status: 'gone', stmts };
  }
  if (r.status !== 'ok') return { status: 'failed', stmts: [set('failed')] };
  const live = Math.round(r.price * 100);
  if (!plausible(p.cur_price_cents, live)) return { status: 'failed', stmts: [set('failed')] };
  const stock = r.inStock == null ? null : (r.inStock ? 1 : 0);
  const a = applyLive(p, live, r.was ? Math.round(r.was * 100) : null);
  if (!a.changed) {
    return { status: 'ok', price: live, stmts: [set('ok', ', cur_captured_at = ?, cur_in_stock = COALESCE(?, cur_in_stock)', [at, stock])] };
  }
  const unit = unitPriceCents(live, p.size_value, p.size_unit);
  return {
    status: 'changed', price: live, was: a.cur_was_cents, before: p.cur_price_cents,
    stmts: [
      env.DB.prepare(`UPDATE retailer_product SET cur_price_cents = ?, cur_was_cents = ?, cur_is_special = ?, cur_promo_type = ?, cur_promo_text = ?,
          cur_multibuy_qty = NULL, cur_multibuy_cents = NULL, cur_unit_cents = ?, cur_retailer_unit_text = NULL, cur_source = 'live', cur_captured_at = ?,
          cur_in_stock = COALESCE(?, cur_in_stock), special_since = CASE WHEN ? = 1 THEN COALESCE(special_since, ?) ELSE NULL END,
          price_flag = NULL, verified_at = ?, verify_status = 'changed' WHERE id = ?`)
        .bind(live, a.cur_was_cents, a.cur_is_special, a.cur_promo_type, a.cur_promo_text, unit, at, stock, a.cur_is_special, at, at, p.id),
      env.DB.prepare(`INSERT INTO price_snapshot (product_id, price_cents, was_cents, unit_cents, unit_basis, is_special, promo_type, promo_text, in_stock, price_context, source, captured_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', ?)`)
        .bind(p.id, live, a.cur_was_cents, unit, p.cur_unit_basis, a.cur_is_special, a.cur_promo_type, a.cur_promo_text, stock ?? 1, p.retailer === 'costco' ? 'warehouse' : 'national', at),
    ],
  };
}

/** Live-check one product now (shared links, 3 Dec): skipped when it was checked within VERIFY_TTL_MS. */
async function verifyOne(env, row) {
  if (row.verified_at && Date.now() - Date.parse(row.verified_at) < VERIFY_TTL_MS) return null;
  const at = nowIso();
  const r = await checkProduct(env, row, { allowZyte: await zyteAllowed(env) });
  const v = verifyStatements(env, row, r, nowIso());
  await env.DB.batch(v.stmts);
  if (r.costUsd > 0) {
    await env.DB.prepare(`INSERT INTO pipeline_runs (mode, retailer, started_at, finished_at, status, items, cost_usd, message, provider)
        VALUES ('verify', NULL, ?, ?, 'ok', 1, ?, 'live check for a shared product', 'zyte')`).bind(at, nowIso(), Math.round(r.costUsd * 10000) / 10000).run().catch(() => {});
  }
  if (v.status === 'changed' || v.status === 'gone') await clearCache(env);
  return v.status;
}

route('POST', '/api/my-list/verify', async ({ env, user, request }) => {
  const b = await body(request).catch(() => ({}));
  const mine = await listProductIds(env, user.id);
  let ids = mine.all;
  // Just added: check that product (and its cheapest matches) first.
  if (Array.isArray(b.productIds) && b.productIds.length) {
    const want = new Set(b.productIds.map(String));
    ids = mine.all.filter((id) => want.has(id));
    // Product page: the product on screen and the store prices shown with it, on a list or not.
    if (b.context === 'product') ids = [...want].slice(0, 4);
  }
  if (!ids.length) return json({ checked: [], due: 0 });
  const cut = new Date(Date.now() - VERIFY_TTL_MS).toISOString();
  const rows = [];
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    rows.push(...(await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE id IN (${chunk.map(() => '?').join(',')}) AND ${ACT}
        AND (verified_at IS NULL OR verified_at < ?)`).bind(...chunk, cut).all()).results);
  }
  // Own list items before matches; never-checked before checked longest ago.
  const ownSet = new Set(mine.own);
  rows.sort((x, y) => (ownSet.has(y.id) - ownSet.has(x.id)) || String(x.verified_at || '').localeCompare(String(y.verified_at || '')));
  const todo = rows.slice(0, VERIFY.perCall);
  const allowZyte = todo.length ? await zyteAllowed(env) : false;
  // A shop whose pages keep failing (5+ failures and no success in a day) stops using paid Zyte calls for a day.
  const dayAgo = new Date(Date.now() - 24 * 3600000).toISOString();
  const blocked = new Set((await env.DB.prepare(`SELECT retailer FROM retailer_product WHERE verified_at >= ? GROUP BY retailer
      HAVING SUM(CASE WHEN verify_status = 'failed' THEN 1 ELSE 0 END) >= 5 AND SUM(CASE WHEN verify_status IN ('ok', 'changed') THEN 1 ELSE 0 END) = 0`)
    .bind(dayAgo).all().catch(() => ({ results: [] }))).results.map((r) => r.retailer));
  const started = Date.now(), at = nowIso();
  const out = [];
  let cost = 0, zyteUsed = 0, next = 0;
  const worker = async () => {
    while (next < todo.length && Date.now() - started < VERIFY.deadlineMs) {
      const p = todo[next++];
      const r = await checkProduct(env, p, { allowZyte: allowZyte && !blocked.has(p.retailer) });
      cost += r.costUsd || 0; if (r.how?.startsWith('zyte')) zyteUsed++;
      const v = verifyStatements(env, p, r, nowIso());
      await env.DB.batch(v.stmts);
      out.push({ id: p.id, retailer: p.retailer, status: v.status, price: v.price ?? null, before: v.before ?? null, how: r.how, ...(r.trail && user.is_admin ? { why: r.trail } : {}) });
    }
  };
  await Promise.all(Array.from({ length: Math.min(VERIFY.concurrency, todo.length) }, worker));
  if (cost > 0) {
    await env.DB.prepare(`INSERT INTO pipeline_runs (mode, retailer, started_at, finished_at, status, items, cost_usd, message, provider)
        VALUES ('verify', NULL, ?, ?, 'ok', ?, ?, ?, 'zyte')`).bind(at, nowIso(), zyteUsed, Math.round(cost * 10000) / 10000,
      `live check for ${user.id}: ${out.length} products, ${out.filter((x) => x.status === 'changed').length} corrected`).run().catch(() => {});
  }
  if (out.some((x) => x.status === 'changed' || x.status === 'gone')) await clearCache(env);
  return json({ checked: out, due: rows.length - out.length, at });
});
// ---------- "Price not right?" reports (4 Dec) ----------
// A tester saw another price on the retailer's website. The product is live-checked straight away (even if it was
// checked in the last hour, but not more than once every 5 minutes): a changed price is fixed for everyone at once;
// anything the check can't settle waits in Admin → Price reports, where an admin sets the price or dismisses it.
const PRICE_REPORT = { recheckMs: 5 * 60000, perUserDay: 30, reasons: ['price', 'special_ended', 'special_missing', 'gone', 'other'] };
const reportCents = (v) => {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 && n < 100000 ? Math.round(n * 100) : null;
};

/** One open "no longer on the website" report from Fair Whack's own check, unless one is already open or the product is removed. */
function systemGoneReport(env, p, at) {
  return env.DB.prepare(`INSERT INTO price_reports (product_id, user_id, reason, app_cents, app_was_cents, check_status, status, created_at)
      SELECT ?, 'system', 'gone', ?, ?, 'gone', 'open', ?
      WHERE NOT EXISTS (SELECT 1 FROM price_reports WHERE product_id = ? AND status = 'open')
        AND EXISTS (SELECT 1 FROM retailer_product WHERE id = ? AND removed_at IS NULL)`)
    .bind(p.id, p.cur_price_cents ?? null, p.cur_was_cents ?? null, at, p.id, p.id);
}

/** Live-check one product for a report: { status, price } and the product row afterwards. */
async function reportCheck(env, p) {
  if (p.verified_at && Date.now() - Date.parse(p.verified_at) < PRICE_REPORT.recheckMs) {
    // Checked minutes ago (e.g. a second report): reuse that result. A price just read or corrected is current.
    const st = p.verify_status === 'gone' ? 'gone' : ['ok', 'changed'].includes(p.verify_status) ? 'ok' : (p.verify_status || 'skipped');
    return { status: st, price: p.cur_price_cents };
  }
  const at = nowIso();
  const r = await checkProduct(env, p, { allowZyte: await zyteAllowed(env) }).catch(() => ({ status: 'failed', costUsd: 0 }));
  const v = verifyStatements(env, p, r, nowIso(), { noReport: true }); // the report itself waits for the admin
  await env.DB.batch(v.stmts);
  if (r.costUsd > 0) {
    await env.DB.prepare(`INSERT INTO pipeline_runs (mode, retailer, started_at, finished_at, status, items, cost_usd, message, provider)
        VALUES ('verify', NULL, ?, ?, 'ok', 1, ?, 'live check for a price report', 'zyte')`).bind(at, nowIso(), Math.round(r.costUsd * 10000) / 10000).run().catch(() => {});
  }
  if (v.status === 'changed' || v.status === 'gone') await clearCache(env);
  return { status: v.status, price: v.price ?? null };
}

route('POST', '/api/product/:id/price-report', async ({ env, user, params, request }) => {
  const p = await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE id = ?`).bind(params.id).first();
  if (!p) throw new HttpError(404, 'Product not found');
  const b = await body(request).catch(() => ({}));
  const reason = PRICE_REPORT.reasons.includes(b.reason) ? b.reason : null;
  if (!reason) throw new HttpError(400, 'Please choose what is wrong');
  const site = reportCents(b.sitePrice);
  if (b.sitePrice != null && String(b.sitePrice).trim() !== '' && site == null) throw new HttpError(400, 'Please type the price like 4.50');
  const note = String(b.note || '').trim().slice(0, 300) || null;
  const day = new Date(Date.now() - 86400000).toISOString();
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM price_reports WHERE user_id = ? AND created_at >= ?').bind(user.id, day).first();
  if (n.n >= PRICE_REPORT.perUserDay) throw new HttpError(429, 'Thanks — that is a lot of reports today. Please try again tomorrow.');

  const shown = pub(p);
  const check = await reportCheck(env, p);
  // The check fixed the price: the report is closed at once. A product found gone waits for the admin to confirm and remove it.
  const autoFixed = check.status === 'changed';
  const status = autoFixed ? 'fixed' : 'open';
  const at = nowIso();
  // One open report per person per product: a second one replaces the first.
  const mine = await env.DB.prepare("SELECT id FROM price_reports WHERE user_id = ? AND product_id = ? AND status = 'open'").bind(user.id, p.id).first();
  if (mine) {
    await env.DB.prepare(`UPDATE price_reports SET reason = ?, site_cents = ?, note = ?, app_cents = ?, app_was_cents = ?, check_status = ?, check_cents = ?,
        status = ?, resolution = ?, created_at = ?, resolved_at = ? WHERE id = ?`)
      .bind(reason, site, note, shown.effective, shown.was, check.status, check.price, status, autoFixed ? 'live' : null, at, autoFixed ? at : null, mine.id).run();
  } else {
    await env.DB.prepare(`INSERT INTO price_reports (product_id, user_id, reason, site_cents, note, app_cents, app_was_cents, check_status, check_cents, status, resolution, created_at, resolved_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(p.id, user.id, reason, site, note, shown.effective, shown.was, check.status, check.price, status, autoFixed ? 'live' : null, at, autoFixed ? at : null).run();
  }
  // A fix from the live check also closes other people's open reports on this product.
  if (autoFixed) await env.DB.prepare("UPDATE price_reports SET status = 'fixed', resolution = 'live', resolved_at = ? WHERE product_id = ? AND status = 'open'").bind(at, p.id).run();
  const after = await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE id = ?`).bind(p.id).first();
  const outcome = check.status === 'changed' ? 'fixed' : check.status === 'gone' ? 'gone' : check.status === 'ok' ? 'confirmed' : 'queued';
  return json({ ok: true, outcome, product: pub(after) });
});

/** Set a product's price by hand (admin, from a price report). Kept until the next pipeline run or live check reads the shop again. */
function manualPriceStatements(env, p, cents, wasCents, at) {
  const was = wasCents && wasCents > cents * 1.01 ? wasCents : null;
  const special = was != null;
  const half = special && cents * 2 <= was + 2;
  const promoType = special ? (half ? 'half_price' : 'other') : null;
  const promoText = special ? (half ? '1/2 PRICE' : `Save $${((was - cents) / 100).toFixed(2)}`) : null;
  const unit = unitPriceCents(cents, p.size_value, p.size_unit);
  return [
    env.DB.prepare(`UPDATE retailer_product SET cur_price_cents = ?, cur_was_cents = ?, cur_is_special = ?, cur_promo_type = ?, cur_promo_text = ?,
        cur_multibuy_qty = NULL, cur_multibuy_cents = NULL, cur_unit_cents = ?, cur_retailer_unit_text = NULL, cur_source = 'manual', cur_captured_at = ?,
        cur_in_stock = 1, special_since = CASE WHEN ? = 1 THEN COALESCE(special_since, ?) ELSE NULL END,
        price_flag = NULL, verified_at = ?, verify_status = 'changed' WHERE id = ?`)
      .bind(cents, was, special ? 1 : 0, promoType, promoText, unit, at, special ? 1 : 0, at, at, p.id),
    env.DB.prepare(`INSERT INTO price_snapshot (product_id, price_cents, was_cents, unit_cents, unit_basis, is_special, promo_type, promo_text, in_stock, price_context, source, captured_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'manual', ?)`)
      .bind(p.id, cents, was, unit, p.cur_unit_basis, special ? 1 : 0, promoType, promoText, p.retailer === 'costco' ? 'warehouse' : 'national', at),
  ];
}

route('GET', '/api/admin/price-reports', async ({ env }) => {
  const rows = (await env.DB.prepare(`SELECT r.*, u.name AS reporter FROM price_reports r LEFT JOIN users u ON u.id = r.user_id
      WHERE r.status = 'open' OR r.created_at >= ? ORDER BY r.status = 'open' DESC, r.created_at DESC LIMIT 200`)
    .bind(new Date(Date.now() - 14 * 86400000).toISOString()).all()).results;
  const ids = [...new Set(rows.map((r) => r.product_id))];
  const prods = new Map();
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    for (const p of (await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all()).results) prods.set(p.id, pub(p));
  }
  const out = rows.map((r) => ({ id: r.id, productId: r.product_id, product: prods.get(r.product_id) || null, reporter: r.user_id === 'system' ? 'Fair Whack check' : r.reporter || '(removed)', auto: r.user_id === 'system', reason: r.reason,
    site: r.site_cents, note: r.note, app: r.app_cents, appWas: r.app_was_cents, check: r.check_status, checkPrice: r.check_cents,
    status: r.status, resolution: r.resolution, createdAt: r.created_at, resolvedAt: r.resolved_at }));
  const removed = (await env.DB.prepare(`SELECT ${COLS}, removed_by FROM retailer_product WHERE removed_at IS NOT NULL ORDER BY removed_at DESC LIMIT 50`).all().catch(() => ({ results: [] }))).results
    .map((p) => ({ ...pub(p), removedAt: p.removed_at }));
  return json({ open: out.filter((r) => r.status === 'open'), recent: out.filter((r) => r.status !== 'open').slice(0, 40), removed });
}, { admin: true });

/** action = fix (price, was?): set the price by hand · recheck: live-check again · dismiss: the price was right. */
route('POST', '/api/admin/price-reports/:id', async ({ env, user, params, request }) => {
  const rep = await env.DB.prepare('SELECT * FROM price_reports WHERE id = ?').bind(Number(params.id)).first();
  if (!rep) throw new HttpError(404, 'Report not found');
  const b = await body(request).catch(() => ({}));
  const p = await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE id = ?`).bind(rep.product_id).first();
  const at = nowIso();
  const close = (resolution, st = 'fixed') => env.DB.prepare("UPDATE price_reports SET status = ?, resolution = ?, resolved_at = ?, resolved_by = ? WHERE product_id = ? AND status = 'open'")
    .bind(st, resolution, at, user.id, rep.product_id);
  if (b.action === 'dismiss') {
    await env.DB.prepare("UPDATE price_reports SET status = 'dismissed', resolution = 'dismissed', resolved_at = ?, resolved_by = ? WHERE id = ?").bind(at, user.id, rep.id).run();
    return json({ ok: true });
  }
  if (!p) throw new HttpError(404, 'Product not found');
  if (b.action === 'fix') {
    const cents = reportCents(b.price);
    if (cents == null) throw new HttpError(400, 'Type the right price, like 4.50');
    const was = reportCents(b.was);
    await env.DB.batch([...manualPriceStatements(env, p, cents, was, at), close('manual')]);
    await clearCache(env);
    return json({ ok: true, product: pub(await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE id = ?`).bind(p.id).first()) });
  }
  if (b.action === 'recheck') {
    const c = await reportCheck(env, { ...p, verified_at: null });
    await env.DB.prepare('UPDATE price_reports SET check_status = ?, check_cents = ? WHERE id = ?').bind(c.status, c.price, rep.id).run();
    if (c.status === 'changed') await close('recheck').run(); // gone: stays open for the admin to remove
    return json({ ok: true, check: c.status, price: c.price });
  }
  throw new HttpError(400, 'Unknown action');
}, { admin: true });

/** Admin: remove a product that is no longer sold (undo = put it back). Closes its open price reports. */
route('POST', '/api/admin/product/:id/remove', async ({ env, user, params, request }) => {
  const p = await env.DB.prepare('SELECT id, removed_at FROM retailer_product WHERE id = ?').bind(params.id).first();
  if (!p) throw new HttpError(404, 'Product not found');
  const b = await body(request).catch(() => ({}));
  const at = nowIso();
  let lists = { removed: 0, kept: 0, restored: 0 };
  if (b.undo) {
    // verify_status cleared so the next list open or report reads the shop again.
    await env.DB.prepare('UPDATE retailer_product SET removed_at = NULL, removed_by = NULL, verify_status = NULL, verified_at = NULL WHERE id = ?').bind(p.id).run();
    lists.restored = await restoreListItems(env, p.id);
  } else {
    await env.DB.batch([
      env.DB.prepare(`UPDATE retailer_product SET removed_at = ?, removed_by = ?, verify_status = 'gone', verified_at = ?, cur_in_stock = 0,
          cur_is_special = 0, special_since = NULL WHERE id = ?`).bind(at, user.id, at, p.id),
      env.DB.prepare("UPDATE price_reports SET status = 'fixed', resolution = 'removed', resolved_at = ?, resolved_by = ? WHERE product_id = ? AND status = 'open'").bind(at, user.id, p.id),
    ]);
    lists = await removeFromLists(env, p.id, at);
  }
  await clearCache(env);
  return json({ ok: true, removed: !b.undo, lists });
}, { admin: true });

/**
 * After a product is removed (5 Dec): every list item that pointed at it — or at an earlier-removed product matched
 * to it — leaves the person's list, unless the same product is still sold at another store (one the person hasn't
 * marked "not the same"); then only this store's listing goes and the item stays on their list.
 * Each removal is kept in list_removals: the person is told on their next app open, and Put back returns it.
 */
async function itemsHitBy(env, productId) {
  const p = await env.DB.prepare('SELECT id, canonical_product_id FROM retailer_product WHERE id = ?').bind(productId).first();
  if (!p) return { p: null, items: [], twins: [] };
  const items = (await env.DB.prepare(`SELECT li.id, li.list_id, li.product_id, li.alert_mode, li.target_cents, li.category, li.created_at, l.user_id,
        rp.name, rp.retailer
      FROM list_items li JOIN lists l ON l.id = li.list_id JOIN retailer_product rp ON rp.id = li.product_id
      WHERE li.product_id = ? OR (? IS NOT NULL AND rp.canonical_product_id = ? AND rp.removed_at IS NOT NULL)`)
    .bind(p.id, p.canonical_product_id, p.canonical_product_id).all()).results;
  const twins = p.canonical_product_id
    ? (await env.DB.prepare(`SELECT id, retailer FROM retailer_product WHERE canonical_product_id = ? AND id != ? AND ${ACT} AND cur_price_cents IS NOT NULL`)
      .bind(p.canonical_product_id, p.id).all()).results
    : [];
  return { p, items, twins };
}
async function stillSoldFor(env, item, twins, hiddenCache) {
  if (!twins.length) return false;
  if (!hiddenCache.has(item.user_id)) hiddenCache.set(item.user_id, await hiddenPairs(env, item.user_id));
  const hidden = hiddenCache.get(item.user_id);
  return twins.some((t) => t.id !== item.product_id && !hidden.has(`${item.product_id}|${t.id}`));
}
async function removeFromLists(env, productId, at) {
  const { items, twins } = await itemsHitBy(env, productId);
  const hiddenCache = new Map();
  const stmts = [];
  let removed = 0, kept = 0;
  for (const it of items) {
    if (await stillSoldFor(env, it, twins, hiddenCache)) { kept++; continue; }
    removed++;
    stmts.push(
      env.DB.prepare(`INSERT INTO list_removals (user_id, list_id, product_id, removed_product_id, product_name, retailer, alert_mode, target_cents, category, item_created_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(it.user_id, it.list_id, it.product_id, productId, it.name, it.retailer, it.alert_mode, it.target_cents, it.category, it.created_at, at),
      env.DB.prepare('DELETE FROM list_items WHERE id = ?').bind(it.id),
    );
  }
  for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
  return { removed, kept };
}
/** Put back: list items that this product's removal took off lists return (unseen notices are dropped). */
async function restoreListItems(env, productId) {
  const rows = (await env.DB.prepare('SELECT * FROM list_removals WHERE removed_product_id = ?').bind(productId).all()).results;
  const stmts = [];
  for (const r of rows) {
    stmts.push(
      env.DB.prepare(`INSERT INTO list_items (id, list_id, product_id, alert_mode, target_cents, created_at, category)
          SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM lists WHERE id = ?) ON CONFLICT(list_id, product_id) DO NOTHING`)
        .bind(uid(), r.list_id, r.product_id, r.alert_mode || 'any', r.target_cents, r.item_created_at || nowIso(), r.category, r.list_id),
      env.DB.prepare('DELETE FROM list_removals WHERE id = ?').bind(r.id),
    );
  }
  for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
  return rows.length;
}

/** Before removing: who has it on their list, and whether it's still sold elsewhere (then lists keep it). */
route('GET', '/api/admin/product/:id/remove-preview', async ({ env, params }) => {
  const { p, items, twins } = await itemsHitBy(env, params.id);
  if (!p) throw new HttpError(404, 'Product not found');
  const hiddenCache = new Map();
  let leave = 0, stay = 0;
  for (const it of items) (await stillSoldFor(env, it, twins, hiddenCache)) ? stay++ : leave++;
  return json({ otherStores: [...new Set(twins.map((t) => t.retailer))], leave, stay });
}, { admin: true });

// Removed from My List because it's no longer sold: shown once, on the person's next app open.
route('POST', '/api/list-removals/seen', async ({ env, user }) => {
  await env.DB.prepare('UPDATE list_removals SET seen_at = ? WHERE user_id = ? AND seen_at IS NULL').bind(nowIso(), user.id).run();
  return json({ ok: true });
});

// Older app versions still send the list id; it is always the person's one list now.
route('POST', '/api/lists/:id/items', async ({ env, user, request, params }) => {
  await ownList(env, user, params.id);
  return addItem(env, user, params.id, await body(request));
});

route('PATCH', '/api/items/:id', async ({ env, user, request, params }) => {
  await ownItem(env, user, params.id);
  const b = await body(request);
  const { alert_mode, target_cents } = b;
  if (alert_mode !== undefined && ALERT_MODES.includes(alert_mode)) await env.DB.prepare('UPDATE list_items SET alert_mode = ? WHERE id = ?').bind(alert_mode, params.id).run();
  if (target_cents !== undefined) await env.DB.prepare('UPDATE list_items SET target_cents = ? WHERE id = ?').bind(Number.isFinite(target_cents) ? Math.round(target_cents) : null, params.id).run();
  if (b.category !== undefined) await env.DB.prepare('UPDATE list_items SET category = ? WHERE id = ?').bind(await cleanCategory(env, user.id, b.category), params.id).run();
  return json({ ok: true });
});

route('DELETE', '/api/items/:id', async ({ env, user, params }) => {
  await ownItem(env, user, params.id);
  await env.DB.prepare('DELETE FROM list_items WHERE id = ?').bind(params.id).run();
  return json({ ok: true });
});

// ----- the person's own categories -----
const catName = (raw) => {
  const n = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 30);
  if (!n) throw new HttpError(400, 'Enter a name');
  if (LIST_CATS.some((c) => c.toLowerCase() === n.toLowerCase()) || n.toLowerCase() === 'all products') throw new HttpError(400, `“${n}” is already a category`);
  return n;
};
async function ownCategory(env, user, id) {
  const c = await env.DB.prepare('SELECT * FROM list_categories WHERE id = ? AND user_id = ?').bind(id, user.id).first();
  if (!c) throw new HttpError(404, 'Category not found');
  return c;
}
async function nameTaken(env, userId, name, exceptId = '') {
  return !!(await env.DB.prepare('SELECT 1 FROM list_categories WHERE user_id = ? AND lower(name) = lower(?) AND id != ?').bind(userId, name, exceptId).first());
}
route('POST', '/api/list-categories', async ({ env, user, request }) => {
  const name = catName((await body(request)).name);
  if (await nameTaken(env, user.id, name)) throw new HttpError(400, `“${name}” is already a category`);
  const n = await env.DB.prepare('SELECT COUNT(*) AS c FROM list_categories WHERE user_id = ?').bind(user.id).first();
  if (n.c >= 20) throw new HttpError(400, 'You can have up to 20 of your own categories');
  const id = uid();
  await env.DB.prepare('INSERT INTO list_categories (id, user_id, name, sort_order, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, user.id, name, n.c + 1, nowIso()).run();
  return json({ id, name });
});
/** Put categories in order: keys as listCategories gives them. */
route('PUT', '/api/list-categories/order', async ({ env, user, request }) => {
  const keys = (await body(request)).keys;
  if (!Array.isArray(keys)) throw new HttpError(400, 'keys required');
  const known = new Set((await listCategories(env, user.id)).map((c) => c.key));
  const clean = [...new Set(keys.map(String))].filter((k) => known.has(k));
  await env.DB.prepare(`INSERT INTO list_cat_order (user_id, keys, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET keys = excluded.keys, updated_at = excluded.updated_at`).bind(user.id, JSON.stringify(clean), nowIso()).run();
  return json({ ok: true });
});
// Renaming moves its items with it.
route('PATCH', '/api/list-categories/:id', async ({ env, user, request, params }) => {
  const c = await ownCategory(env, user, params.id);
  const name = catName((await body(request)).name);
  if (await nameTaken(env, user.id, name, c.id)) throw new HttpError(400, `“${name}” is already a category`);
  await env.DB.batch([
    env.DB.prepare('UPDATE list_categories SET name = ? WHERE id = ?').bind(name, c.id),
    env.DB.prepare('UPDATE list_items SET category = ? WHERE category = ? AND list_id IN (SELECT id FROM lists WHERE user_id = ?)').bind(name, c.name, user.id),
  ]);
  return json({ ok: true });
});
// Removing one keeps its items; they go back to the category of their product.
route('DELETE', '/api/list-categories/:id', async ({ env, user, params }) => {
  const c = await ownCategory(env, user, params.id);
  await env.DB.batch([
    env.DB.prepare('UPDATE list_items SET category = NULL WHERE category = ? AND list_id IN (SELECT id FROM lists WHERE user_id = ?)').bind(c.name, user.id),
    env.DB.prepare('DELETE FROM list_categories WHERE id = ?').bind(c.id),
  ]);
  return json({ ok: true });
});

route('GET', '/api/digest', async ({ env, user }) => {
  // List items first, then only the products they point at (and their matched twins).
  // Joining straight onto "every current special" re-read all specials for every list item.
  const items = (await env.DB.prepare(`
    SELECT li.id AS item_id, li.list_id, li.alert_mode, li.target_cents, li.product_id, li.category AS picked, p.category AS pcat, l.retailer AS list_retailer, p.canonical_product_id AS canon
      FROM list_items li JOIN lists l ON l.id = li.list_id
      JOIN retailer_product p ON p.id = li.product_id
     WHERE l.user_id = ?`).bind(user.id).all()).results;
  const own = [...new Set(items.map((i) => i.product_id))];
  const canons = [...new Set(items.map((i) => i.canon).filter(Boolean))];
  const offers = new Map();
  for (const r of [
    ...await selectIn(env, `SELECT ${COLS} FROM retailer_product WHERE id IN`, own),
    ...await selectIn(env, `SELECT ${COLS} FROM retailer_product WHERE canonical_product_id IN`, canons),
  ]) offers.set(r.id, r);
  const cut = freshCut();
  // Specials that a live check could not confirm, or whose product was taken down, are not shown as deals.
  const dayAgo = new Date(Date.now() - TRUST_MS).toISOString();
  const onSpecial = [...offers.values()].filter((o) => o.cur_is_special === 1 && o.cur_captured_at >= cut && isActive(o.retailer) && !o.removed_at
    && o.verify_status !== 'gone' && !(o.verify_status === 'failed' && o.cur_captured_at < dayAgo));
  const best = new Map();
  const byStore = new Map(); // one entry per list item and store, so Home can show one store or both
  for (const it of items) {
    for (const r of onSpecial) {
      if (r.id !== it.product_id && !(it.canon && r.canonical_product_id === it.canon)) continue;
      if (it.list_retailer && it.list_retailer !== r.retailer) continue;
      const o = { ...pub(r), alertMode: it.alert_mode, target: it.target_cents, itemId: it.item_id, listId: it.list_id, listCat: listCatOf(it.picked, it.pcat) };
      const prev = best.get(it.item_id);
      if (!prev || o.effective < prev.effective) best.set(it.item_id, o);
      const k = `${it.item_id}|${r.retailer}`;
      const ps = byStore.get(k);
      if (!ps || o.effective < ps.effective) byStore.set(k, o);
    }
  }
  const top = await cached(env, 'digest-top', async () => (await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE cur_is_special = 1 AND cur_captured_at >= ? AND cur_promo_type = 'half_price' AND ${ACT}
      AND COALESCE(discount_flag,'') != 'inflated' AND cur_was_cents > 0 ORDER BY (cur_was_cents - cur_price_cents) DESC LIMIT 12`).bind(cut).all()).results.map(pub));
  const bySaving = (a, b) => (b.saving || 0) - (a.saving || 0);
  const lists = (await env.DB.prepare('SELECT id, name FROM lists WHERE user_id = ? ORDER BY COALESCE(sort_order, 1000000), created_at').bind(user.id).all()).results;
  return json({ lists, categories: await listCategories(env, user.id), fromYourList: [...best.values()].sort(bySaving), byStore: [...byStore.values()].sort(bySaving), topHalfPrice: top });
});

// ----- push -----
route('GET', '/api/push/key', async ({ env }) => json({ key: env.VAPID_PUBLIC_KEY || null }));
route('POST', '/api/push/subscribe', async ({ env, user, request }) => {
  const { endpoint, keys } = await body(request);
  if (!endpoint || !keys?.p256dh || !keys?.auth || !/^https:\/\//.test(endpoint)) throw new HttpError(400, 'Bad subscription');
  await env.DB.prepare(`INSERT INTO push_subs (id, user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`)
    .bind(uid(), user.id, endpoint, keys.p256dh, keys.auth, nowIso()).run();
  return json({ ok: true });
});
route('POST', '/api/push/unsubscribe', async ({ env, user, request }) => {
  const { endpoint } = await body(request);
  await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(endpoint || '', user.id).run();
  return json({ ok: true });
});
route('GET', '/api/push/status', async ({ env, user }) => {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?').bind(user.id).first();
  return json({ devices: r.n });
});


// ----- same product in other stores (stage 7) -----
/** Pairs a user said are not the same product, both ways round: "a|b". */
async function hiddenPairs(env, userId) {
  const rows = (await env.DB.prepare('SELECT product_id, other_id FROM match_hidden WHERE user_id = ?').bind(userId).all().catch(() => ({ results: [] }))).results;
  const set = new Set();
  for (const r of rows) { set.add(`${r.product_id}|${r.other_id}`); set.add(`${r.other_id}|${r.product_id}`); }
  return set;
}
async function ownItemWithList(env, user, itemId) {
  const it = await env.DB.prepare(`SELECT li.id, li.alert_mode, li.target_cents, li.category AS picked, l.id AS list_id, l.name AS list_name, li.product_id
      FROM list_items li JOIN lists l ON l.id = li.list_id WHERE li.id = ? AND l.user_id = ?`).bind(itemId, user.id).first();
  if (!it) throw new HttpError(404, 'Not found');
  return it;
}
/** One list item and the same product at every store (minus pairs this user said are different). */
route('GET', '/api/items/:id/same', async ({ env, user, params }) => {
  const it = await ownItemWithList(env, user, params.id);
  const p = await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE id = ?`).bind(it.product_id).first();
  if (!p) throw new HttpError(404, 'Not found');
  const hidden = await hiddenPairs(env, user.id);
  const rows = p.canonical_product_id
    ? (await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE canonical_product_id = ? AND ${ACT}`).bind(p.canonical_product_id).all()).results : [p];
  const all = rows.map(pub);
  const offers = all.filter((o) => o.id === p.id || !hidden.has(`${p.id}|${o.id}`)).sort(sortOffers);
  // Products this tester said are different but are still matched (Admin hasn't split them): can be put back.
  const hiddenOffers = all.filter((o) => o.id !== p.id && hidden.has(`${p.id}|${o.id}`)).sort(sortOffers);
  return json({ item: { id: it.id, listId: it.list_id, listName: it.list_name, category: listCatOf(it.picked, p.category), alertMode: it.alert_mode, target: it.target_cents }, product: pub(p), offers, hidden: hiddenOffers });
});
/** Undo "Not the same": show it again, and withdraw the report if Admin hasn't decided yet. */
route('DELETE', '/api/items/:id/not-same/:other', async ({ env, user, params }) => {
  const it = await ownItemWithList(env, user, params.id);
  const other = params.other;
  const [a, b] = [it.product_id, other].sort();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM match_hidden WHERE user_id = ? AND ((product_id = ? AND other_id = ?) OR (product_id = ? AND other_id = ?))').bind(user.id, it.product_id, other, other, it.product_id),
    // A report made from this page created the row with score 0: remove it. An existing match goes back to approved.
    env.DB.prepare(`DELETE FROM match_candidate WHERE product_a = ? AND product_b = ? AND status = 'reported' AND reported_by = ? AND score = 0`).bind(a, b, user.id),
    env.DB.prepare(`UPDATE match_candidate SET status = 'approved', reported_by = NULL, reported_other = NULL WHERE product_a = ? AND product_b = ? AND status = 'reported' AND reported_by = ?`).bind(a, b, user.id),
  ]);
  return json({ ok: true });
});
/** "Not the same product": hidden for this user now; Admin decides for everyone. */
route('POST', '/api/items/:id/not-same', async ({ env, user, params, request }) => {
  const it = await ownItemWithList(env, user, params.id);
  const other = String((await body(request)).product_id || '');
  if (!other || other === it.product_id) throw new HttpError(400, 'Choose the other product');
  const [a, b] = [it.product_id, other].sort();
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO match_hidden (user_id, product_id, other_id, created_at) VALUES (?, ?, ?, ?)').bind(user.id, it.product_id, other, nowIso()),
    env.DB.prepare(`INSERT INTO match_candidate (product_a, product_b, score, status, created_at, reported_by, reported_other) VALUES (?, ?, 0, 'reported', ?, ?, ?)
        ON CONFLICT(product_a, product_b) DO UPDATE SET status = CASE WHEN match_candidate.status = 'rejected' THEN 'rejected' ELSE 'reported' END,
          reported_by = excluded.reported_by, reported_other = excluded.reported_other`)
      .bind(a, b, nowIso(), user.id, other),
  ]);
  return json({ ok: true });
});

// ----- friends and sharing (stage 7) -----
// Friends are added by User ID (handle) or by scanning a QR code; either way the other person must accept.
// Friends never see each other's lists or profile, only the products shared with them.
const HANDLE_RE = /^[a-z0-9_.]{3,20}$/;
const pairOf = (x, y) => (x < y ? { pair: `${x}|${y}`, a: x, b: y } : { pair: `${y}|${x}`, a: y, b: x });
const otherOf = (row, me) => (row.a === me ? row.b : row.a);
const randomCode = () => b64Url(crypto.getRandomValues(new Uint8Array(9)));
function b64Url(bytes) { return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

/** Make sure the user has a @handle and a QR code; the first handle comes from their name. */
async function ensureSocial(env, user) {
  if (user.handle && user.friend_code) return user;
  let handle = user.handle;
  if (!handle) {
    const base = (normText(user.name).replace(/[^a-z0-9]+/g, '') || 'friend').slice(0, 16).padEnd(3, '0');
    for (let n = 0; n < 50 && !handle; n++) {
      const h = n ? `${base}${n + 1}` : base;
      if (!(await env.DB.prepare('SELECT 1 FROM users WHERE handle = ?').bind(h).first())) handle = h;
    }
    handle = handle || `${base}${Math.floor(Math.random() * 1e6)}`;
  }
  const code = user.friend_code || randomCode();
  await env.DB.prepare('UPDATE users SET handle = ?, friend_code = ? WHERE id = ?').bind(handle, code, user.id).run();
  return { ...user, handle, friend_code: code };
}
const personOut = (u) => ({ id: u.id, name: u.name, handle: u.handle });

route('GET', '/api/social', async ({ env, user }) => {
  const me = await ensureSocial(env, user);
  const rows = (await env.DB.prepare(`SELECT f.*, u.id AS uid2, u.name, u.handle FROM friendships f
      JOIN users u ON u.id = CASE WHEN f.a = ? THEN f.b ELSE f.a END
      WHERE (f.a = ? OR f.b = ?) ORDER BY f.updated_at DESC`).bind(me.id, me.id, me.id).all()).results;
  const out = { friends: [], incoming: [], outgoing: [], blocked: [] };
  for (const r of rows) {
    const p = { id: r.uid2, name: r.name, handle: r.handle, since: r.updated_at };
    if (r.status === 'accepted') out.friends.push(p);
    else if (r.status === 'pending') (r.requested_by === me.id ? out.outgoing : out.incoming).push(p);
    else if (r.status === 'blocked' && r.blocked_by === me.id) out.blocked.push(p);
  }
  const unseen = await env.DB.prepare('SELECT COUNT(*) AS n FROM shares WHERE to_user = ? AND seen_at IS NULL').bind(me.id).first();
  const unreadChats = await chat.unreadChats(env, me.id).catch(() => 0);
  const groups = await chat.myGroups(env, me.id).catch(() => []);
  return json({ me: { id: me.id, name: me.name, handle: me.handle, code: me.friend_code }, ...out, groups, unseenShares: unseen.n, unreadChats });
});

route('PUT', '/api/social/handle', async ({ env, user, request }) => {
  const h = String((await body(request)).handle || '').trim().replace(/^@/, '').toLowerCase();
  if (!HANDLE_RE.test(h)) throw new HttpError(400, 'A User ID is 3–20 letters, numbers, dots or underscores');
  const taken = await env.DB.prepare('SELECT id FROM users WHERE handle = ? AND id != ?').bind(h, user.id).first();
  if (taken) throw new HttpError(409, 'That User ID is taken');
  await ensureSocial(env, user);
  await env.DB.prepare('UPDATE users SET handle = ? WHERE id = ?').bind(h, user.id).run();
  return json({ ok: true, handle: h });
});

route('PUT', '/api/social/name', async ({ env, user, request }) => {
  const n = String((await body(request)).name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!n) throw new HttpError(400, 'Please enter a name');
  await env.DB.prepare('UPDATE users SET name = ? WHERE id = ?').bind(n, user.id).run();
  return json({ ok: true, name: n });
});

route('POST', '/api/social/code/new', async ({ env, user }) => {
  const code = randomCode();
  await ensureSocial(env, user);
  await env.DB.prepare('UPDATE users SET friend_code = ? WHERE id = ?').bind(code, user.id).run();
  return json({ ok: true, code });
});

/** Who is behind a @handle or QR code (shown before sending a request). */
route('GET', '/api/social/lookup', async ({ env, url, user }) => {
  const code = url.searchParams.get('code'), handle = String(url.searchParams.get('handle') || '').replace(/^@/, '').toLowerCase();
  const u = code ? await env.DB.prepare('SELECT id, name, handle FROM users WHERE friend_code = ?').bind(code).first()
    : handle ? await env.DB.prepare('SELECT id, name, handle FROM users WHERE handle = ?').bind(handle).first() : null;
  if (!u) throw new HttpError(404, code ? 'This QR code is no longer valid' : 'No one has that User ID');
  if (u.id === user.id) throw new HttpError(400, 'That’s you!');
  const f = await env.DB.prepare('SELECT status, requested_by, blocked_by FROM friendships WHERE pair = ?').bind(pairOf(user.id, u.id).pair).first();
  const status = !f ? 'none' : f.status === 'accepted' ? 'friends' : f.status === 'blocked' ? (f.blocked_by === user.id ? 'you_blocked' : 'none')
    : f.requested_by === user.id ? 'requested' : 'they_requested';
  return json({ person: personOut(u), status });
});

route('POST', '/api/friends/request', async ({ env, user, request }) => {
  const b = await body(request);
  const handle = String(b.handle || '').replace(/^@/, '').toLowerCase();
  const u = b.code ? await env.DB.prepare('SELECT id, name, handle FROM users WHERE friend_code = ?').bind(String(b.code)).first()
    : handle ? await env.DB.prepare('SELECT id, name, handle FROM users WHERE handle = ?').bind(handle).first() : null;
  if (!u) throw new HttpError(404, b.code ? 'This QR code is no longer valid' : 'No one has that User ID');
  return json({ ok: true, status: await requestFriend(env, user, u) });
});

/** Ask u to be friends (or accept their request). Returns 'friends' or 'requested'. Also used by shared links (/s/<id>). */
async function requestFriend(env, user, u) {
  if (u.id === user.id) throw new HttpError(400, 'That’s you!');
  const me = await ensureSocial(env, user);
  const pr = pairOf(me.id, u.id);
  const f = await env.DB.prepare('SELECT * FROM friendships WHERE pair = ?').bind(pr.pair).first();
  if (f?.status === 'accepted') return 'friends';
  if (f?.status === 'blocked') {
    if (f.blocked_by === me.id) throw new HttpError(400, 'You blocked this person. Unblock them first.');
    return 'requested'; // don't reveal the block
  }
  if (f?.status === 'pending' && f.requested_by === u.id) {
    // They already asked: this is a yes.
    await env.DB.prepare("UPDATE friendships SET status = 'accepted', updated_at = ? WHERE pair = ?").bind(nowIso(), pr.pair).run();
    await notify(env, u.id, { kind: 'friend_accepted', title: `${me.name} accepted your friend request`, body: 'You can now share products with each other.', url: '/#/friends' });
    return 'friends';
  }
  if (!f) {
    await env.DB.prepare("INSERT INTO friendships (pair, a, b, status, requested_by, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?, ?)")
      .bind(pr.pair, pr.a, pr.b, me.id, nowIso(), nowIso()).run();
    await notify(env, u.id, { kind: 'friend_request', title: `${me.name} wants to be friends`, body: `@${me.handle} · Tap to accept or decline`, url: '/#/friends' });
  }
  return 'requested';
}

async function friendRow(env, me, otherId) {
  const f = await env.DB.prepare('SELECT * FROM friendships WHERE pair = ?').bind(pairOf(me, otherId).pair).first();
  if (!f) throw new HttpError(404, 'Not found');
  return f;
}
route('POST', '/api/friends/:id/accept', async ({ env, user, params }) => {
  const f = await friendRow(env, user.id, params.id);
  if (f.status !== 'pending' || f.requested_by === user.id) throw new HttpError(400, 'Nothing to accept');
  await env.DB.prepare("UPDATE friendships SET status = 'accepted', updated_at = ? WHERE pair = ?").bind(nowIso(), f.pair).run();
  await notify(env, params.id, { kind: 'friend_accepted', title: `${user.name} accepted your friend request`, body: 'You can now share products with each other.', url: '/#/friends' });
  return json({ ok: true });
});
// Decline a request, cancel your own, or remove a friend: the row goes, so either can ask again later.
route('DELETE', '/api/friends/:id', async ({ env, user, params }) => {
  const f = await friendRow(env, user.id, params.id);
  if (f.status === 'blocked' && f.blocked_by !== user.id) throw new HttpError(404, 'Not found');
  await env.DB.prepare('DELETE FROM friendships WHERE pair = ?').bind(f.pair).run();
  return json({ ok: true });
});
route('POST', '/api/friends/:id/block', async ({ env, user, params }) => {
  const u = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(params.id).first();
  if (!u || u.id === user.id) throw new HttpError(404, 'Not found');
  const pr = pairOf(user.id, u.id);
  await env.DB.prepare(`INSERT INTO friendships (pair, a, b, status, requested_by, blocked_by, created_at, updated_at) VALUES (?, ?, ?, 'blocked', ?, ?, ?, ?)
      ON CONFLICT(pair) DO UPDATE SET status = 'blocked', blocked_by = excluded.blocked_by, updated_at = excluded.updated_at`)
    .bind(pr.pair, pr.a, pr.b, user.id, user.id, nowIso(), nowIso()).run();
  await env.DB.prepare('DELETE FROM shares WHERE from_user = ? AND to_user = ?').bind(u.id, user.id).run();
  return json({ ok: true });
});

route('POST', '/api/shares', async ({ env, user, request }) => {
  const b = await body(request);
  const to = [...new Set((Array.isArray(b.to) ? b.to : []).map(String))].slice(0, 30);
  const note = String(b.note || '').trim().slice(0, 200) || null;
  const p = await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE id = ?`).bind(String(b.product_id || '')).first();
  if (!p) throw new HttpError(404, 'Product not found');
  if (p.removed_at) throw new HttpError(400, 'This product is no longer sold');
  if (!to.length) throw new HttpError(400, 'Choose at least one friend');
  const me = await ensureSocial(env, user);
  const ok = (await env.DB.prepare(`SELECT a, b FROM friendships WHERE status = 'accepted' AND (a = ? OR b = ?)`).bind(me.id, me.id).all()).results.map((r) => otherOf(r, me.id));
  const targets = to.filter((id) => ok.includes(id));
  if (!targets.length) throw new HttpError(400, 'You can only share with friends');
  const price = p.cur_price_cents != null ? ` · ${RETAILER_INFO[p.retailer]?.name || p.retailer} $${(p.cur_price_cents / 100).toFixed(2)}` : '';
  // One share per (sharer, friend, product): sharing the same product again (or a double tap on Send) moves the
  // existing share to the top instead of adding a copy. The friend is only notified again after 10 minutes.
  for (const t of targets) {
    const old = await env.DB.prepare('SELECT id, created_at FROM shares WHERE from_user = ? AND to_user = ? AND product_id = ? ORDER BY created_at DESC LIMIT 1').bind(me.id, t, p.id).first();
    const id = old?.id || uid();
    if (old) {
      await env.DB.prepare('UPDATE shares SET note = COALESCE(?, note), created_at = ?, seen_at = NULL WHERE id = ?').bind(note, nowIso(), id).run();
      await env.DB.prepare('DELETE FROM shares WHERE from_user = ? AND to_user = ? AND product_id = ? AND id <> ?').bind(me.id, t, p.id, id).run();
    } else {
      await env.DB.prepare('INSERT INTO shares (id, from_user, to_user, product_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, me.id, t, p.id, note, nowIso()).run();
    }
    // The share is also a message in the chat with that friend (not again for a double tap within 2 minutes).
    const pair = pairOf(me.id, t).pair;
    const dup = await env.DB.prepare("SELECT id FROM chat_messages WHERE pair = ? AND from_user = ? AND kind = 'product' AND product_id = ? AND deleted_at IS NULL AND created_at > ?")
      .bind(pair, me.id, p.id, new Date(Date.now() - 2 * 60e3).toISOString()).first();
    if (!dup) await env.DB.prepare("INSERT INTO chat_messages (id, pair, from_user, to_user, kind, body, product_id, created_at) VALUES (?, ?, ?, ?, 'product', ?, ?, ?)")
      .bind(uid(), pair, me.id, t, note, p.id, nowIso()).run();
    if (old && Date.now() - Date.parse(old.created_at) < 10 * 60e3) continue;
    await notify(env, t, { kind: 'share', title: `${me.name} shared ${p.name}`, body: (note ? `“${note}”` : 'Tap to see prices at every store') + price, url: `/#/chat/${encodeURIComponent(me.id)}` });
  }
  return json({ ok: true, sent: targets.length });
});

/** Products shared with me, newest first, with the best current offer across matched stores. */
route('GET', '/api/shares', async ({ env, user }) => {
  const rows = (await env.DB.prepare(`SELECT s.id AS share_id, s.note, s.created_at AS shared_at, s.seen_at, u.id AS from_id, u.name AS from_name, u.handle AS from_handle,
        ${COLS.split(',').map((c) => 'p.' + c.trim()).join(', ')}
      FROM shares s JOIN users u ON u.id = s.from_user JOIN retailer_product p ON p.id = s.product_id
      WHERE s.to_user = ? ORDER BY s.created_at DESC LIMIT 200`).bind(user.id).all()).results
    // The same product from the same friend shows once (the newest), even if older copies are still stored.
    .filter(function (r) { const k = r.from_id + '|' + r.id; if (this.has(k)) return false; this.add(k); return true; }, new Set())
    .slice(0, 60);
  const canons = [...new Set(rows.map((r) => r.canonical_product_id).filter(Boolean))];
  const twins = new Map();
  for (let i = 0; i < canons.length; i += 80) {
    const chunk = canons.slice(i, i + 80);
    for (const r of (await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE canonical_product_id IN (${chunk.map(() => '?').join(',')}) AND ${ACT}`).bind(...chunk).all()).results) {
      if (!twins.has(r.canonical_product_id)) twins.set(r.canonical_product_id, []);
      twins.get(r.canonical_product_id).push(pub(r));
    }
  }
  return json({ shares: rows.map((r) => {
    const product = pub(r);
    const offers = (twins.get(r.canonical_product_id) || [product]).sort(sortOffers);
    return { id: r.share_id, note: r.note, sharedAt: r.shared_at, seen: !!r.seen_at, from: { id: r.from_id, name: r.from_name, handle: r.from_handle }, product, best: offers[0], stores: offers.length };
  }) });
});
route('POST', '/api/shares/seen', async ({ env, user }) => {
  await env.DB.prepare('UPDATE shares SET seen_at = ? WHERE to_user = ? AND seen_at IS NULL').bind(nowIso(), user.id).run();
  return json({ ok: true });
});
route('DELETE', '/api/shares/:id', async ({ env, user, params }) => {
  await env.DB.prepare('DELETE FROM shares WHERE id = ? AND to_user = ?').bind(params.id, user.id).run();
  return json({ ok: true });
});

/** The service worker calls this after a wake-up push: what to show (marked shown, so each shows once). */
route('GET', '/api/notifications/pending', async ({ env, user }) => {
  const rows = (await env.DB.prepare('SELECT id, kind, title, body, url FROM notifications WHERE user_id = ? AND shown_at IS NULL ORDER BY created_at LIMIT 10').bind(user.id).all()).results;
  if (rows.length) await env.DB.prepare(`UPDATE notifications SET shown_at = ? WHERE id IN (${rows.map(() => '?').join(',')})`).bind(nowIso(), ...rows.map((r) => r.id)).run();
  // The number on the app icon (unread chat messages + friend requests), set by the service worker.
  return json({ notifications: rows, badge: await appBadge(env, user.id).catch(() => null) });
});
/** Home Screen icon number: unread chat messages (1:1 and groups) + friend requests waiting for me. */
async function appBadge(env, me) {
  const [chats, req] = await Promise.all([
    chat.unreadChats(env, me),
    env.DB.prepare("SELECT COUNT(*) AS n FROM friendships WHERE status = 'pending' AND requested_by <> ? AND (a = ? OR b = ?)").bind(me, me, me).first(),
  ]);
  return chats + (req?.n || 0);
}
route('GET', '/api/badge', async ({ env, user }) => json({ badge: await appBadge(env, user.id) }));

// ----- Costco reports -----
route('POST', '/api/reports', async ({ env, user, request }) => {
  const b = await body(request);
  const name = String(b.name || '').trim().slice(0, 120);
  const price = toCents(b.price);
  if (!name || !price || price <= 0 || price > 500000) throw new HttpError(400, 'Name and price are required');
  const observed = /^\d{4}-\d{2}-\d{2}$/.test(b.observed_on || '') ? b.observed_on : nowIso().slice(0, 10);
  await env.DB.prepare(`INSERT INTO user_reports (id, user_id, retailer, name, brand, size_text, price_cents, store, gtin, observed_on, note, status, created_at)
      VALUES (?, ?, 'costco', ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`)
    .bind(uid(), user.id, name, (b.brand || '').trim().slice(0, 60) || null, (b.size_text || '').trim().slice(0, 40) || null, price,
      (b.store || '').trim().slice(0, 60) || null, String(b.gtin || '').replace(/\D/g, '').slice(0, 14) || null, observed, (b.note || '').trim().slice(0, 300) || null, nowIso()).run();
  return json({ ok: true });
});
route('GET', '/api/reports/mine', async ({ env, user }) => {
  const rows = (await env.DB.prepare('SELECT id, name, brand, size_text, price_cents, store, observed_on, status, created_at FROM user_reports WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').bind(user.id).all()).results;
  return json({ reports: rows });
});

// ----- admin -----
const slug = (s) => normText(s).replace(/\s+/g, '-').slice(0, 80);

/** Upsert a manually sourced product (Aldi CSV, approved Costco report) and add a snapshot. */
function manualUpsert(env, { retailer, name, brand, size_text, price_cents, was_cents = null, is_special = 0, promo_text = null, url = null, gtin = null, category = null, source, reported_by = null, captured_at }) {
  const size = parseSize(size_text, name);
  const unit = unitPriceCents(price_cents, size.size_value, size.size_unit);
  const id = `${retailer}:${slug(`${brand || ''} ${name} ${size_text || ''}`)}`;
  const cat = category && CATEGORY_LIST.includes(category) ? category : mapCategory(category || '', name);
  const stmts = [
    env.DB.prepare(`INSERT INTO retailer_product (id, retailer, retailer_product_id, name, brand, size_text, size_value, size_unit, pack_count, uses_per_pack, gtin,
        category, product_url, family_id, comparable_group_id, cur_price_cents, cur_was_cents, cur_unit_cents, cur_unit_basis, cur_is_special, cur_promo_type,
        cur_promo_text, cur_in_stock, cur_source, cur_captured_at, special_since, first_seen_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, brand = excluded.brand, size_text = excluded.size_text, size_value = excluded.size_value,
        size_unit = excluded.size_unit, gtin = COALESCE(excluded.gtin, retailer_product.gtin),
        category = COALESCE((SELECT o.category FROM category_override o WHERE o.product_id = excluded.id), excluded.category),
        product_url = COALESCE(excluded.product_url, retailer_product.product_url),
        cur_price_cents = excluded.cur_price_cents, cur_was_cents = excluded.cur_was_cents, cur_unit_cents = excluded.cur_unit_cents,
        cur_unit_basis = excluded.cur_unit_basis, cur_is_special = excluded.cur_is_special, cur_promo_type = excluded.cur_promo_type,
        cur_promo_text = excluded.cur_promo_text, cur_source = excluded.cur_source, cur_captured_at = excluded.cur_captured_at,
        special_since = CASE WHEN excluded.cur_is_special = 1 THEN COALESCE(retailer_product.special_since, excluded.special_since) ELSE NULL END,
        last_seen_at = excluded.last_seen_at`)
      .bind(id, retailer, id.split(':')[1], name, brand || null, size_text || null, size.size_value, size.size_unit, size.pack_count, parseUses(name, size_text), gtin || null,
        cat, url, familyKey(brand, name), comparableGroup(name, brand, size.size_unit), price_cents, was_cents, unit, unitBasisFor(size.size_unit), is_special ? 1 : 0,
        is_special ? 'other' : null, promo_text, source, captured_at, is_special ? captured_at : null, captured_at, captured_at),
    env.DB.prepare(`INSERT INTO price_snapshot (product_id, price_cents, was_cents, unit_cents, unit_basis, is_special, promo_type, promo_text, in_stock, price_context, source, reported_by, captured_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`)
      .bind(id, price_cents, was_cents, unit, unitBasisFor(size.size_unit), is_special ? 1 : 0, is_special ? 'other' : null, promo_text, retailer === 'costco' ? 'warehouse' : 'national', source, reported_by, captured_at),
  ];
  return { id, stmts };
}

route('GET', '/api/admin/overview', async ({ env, user }) => {
  const spend = await monthSpend(async (sql, p) => (await env.DB.prepare(sql).bind(...p).all()).results);
  const serp = await env.DB.prepare('SELECT n FROM api_quota WHERE key = ?').bind(`serp:m:${spend.month}`).first().catch(() => null);
  const runs = (await env.DB.prepare('SELECT id, mode, retailer, provider, started_at, finished_at, status, items, cost_usd, message FROM pipeline_runs ORDER BY id DESC LIMIT 20').all()).results;
  const counts = (await env.DB.prepare(`SELECT retailer, COUNT(*) AS products,
      SUM(CASE WHEN cur_captured_at >= ? THEN 1 ELSE 0 END) AS fresh28,
      SUM(CASE WHEN cur_is_special = 1 AND cur_captured_at >= ? THEN 1 ELSE 0 END) AS specials,
      SUM(CASE WHEN match_method IN ('gtin','rule','manual') THEN 1 ELSE 0 END) AS matched,
      SUM(CASE WHEN price_flag = 'anomaly' THEN 1 ELSE 0 END) AS anomalies,
      MAX(cur_captured_at) AS updated
      FROM retailer_product GROUP BY retailer`).bind(new Date(Date.now() - 28 * 86400000).toISOString(), freshCut()).all()).results;
  const pending = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM user_reports WHERE status='pending') AS reports, (SELECT COUNT(*) FROM match_candidate WHERE status IN ('pending','reported')) AS matches, (SELECT COUNT(*) FROM match_candidate WHERE status='reported') AS reported").first();
  pending.prices = (await env.DB.prepare("SELECT COUNT(*) AS n FROM price_reports WHERE status = 'open'").first().catch(() => ({ n: 0 })))?.n || 0;
  const users = (await env.DB.prepare(`SELECT u.id, u.name, u.is_admin, u.is_design, u.created_at, u.last_active_at, u.age_range, u.gender, u.household_size, u.fav_categories,
      (SELECT COUNT(*) FROM list_items li JOIN lists l ON l.id = li.list_id WHERE l.user_id = u.id) AS items,
      (SELECT COUNT(*) FROM search_log q WHERE q.user_id = u.id) AS searches,
      (SELECT COUNT(*) FROM push_subs s WHERE s.user_id = u.id) AS devices FROM users u ORDER BY u.created_at`).all()).results;
  const removed = (await env.DB.prepare('SELECT id, name, removed_at FROM removed_users ORDER BY removed_at DESC').all().catch(() => ({ results: [] }))).results;
  // Stores whose specials did not update: the last specials run failed, or the last good one is too old
  // (supermarkets: 8 days, they change on Wednesdays; other stores: 5 days, they run Wednesday and Saturday).
  const lastRuns = (await env.DB.prepare(`SELECT retailer, status, started_at, message FROM pipeline_runs p WHERE mode = 'specials'
      AND id = (SELECT MAX(id) FROM pipeline_runs q WHERE q.mode = 'specials' AND q.retailer = p.retailer)`).all()).results;
  const lastOk = new Map((await env.DB.prepare("SELECT retailer, MAX(started_at) AS t FROM pipeline_runs WHERE mode = 'specials' AND status = 'ok' GROUP BY retailer").all()).results.map((x) => [x.retailer, x.t]));
  const storeWarnings = lastRuns.filter((r) => isActive(r.retailer)).map((r) => {
    const okAt = lastOk.get(r.retailer);
    const maxDays = ['woolworths', 'coles', 'aldi'].includes(r.retailer) ? 8 : 5;
    const old = !okAt || Date.now() - Date.parse(okAt) > maxDays * 86400000;
    if (r.status !== 'failed' && !old) return null;
    return { retailer: r.retailer, failedAt: r.status === 'failed' ? r.started_at : null, lastOk: okAt || null,
      why: r.status === 'failed' ? String(r.message || '').replace(/\s+/g, ' ').slice(0, 160) : null };
  }).filter(Boolean);
  return json({ storeWarnings,
    spendUsd: spend.total, spendBy: spend.by, month: spend.month, budgetUsd: BUDGET.monthlyUsd, softUsd: BUDGET.softUsd, hardUsd: BUDGET.hardUsd,
    level: budgetLevel(spend.total), serpUsed: serp?.n || 0, serpCap: SERPAPI.stopAtSearches, runs, counts, pending, users, removed, me: user.id });
}, { admin: true });

// ----- admin: testers -----
/**
 * action = remove:  delete the tester, their lists and alert devices; block the name from signing in again.
 * action = restore: let a removed name sign in again (they start with an empty account).
 * action = merge:   move everything from `id` into `into`, then delete `id` (for one person who used two names).
 */
route('POST', '/api/admin/users', async ({ env, user, request }) => {
  const { action, id, into } = await body(request);
  const db = env.DB;
  if (action === 'restore') {
    await db.prepare('DELETE FROM removed_users WHERE id = ?').bind(String(id || '')).run();
    return json({ ok: true });
  }
  if (action !== 'remove' && action !== 'merge') throw new HttpError(400, 'action must be remove, merge or restore');
  const src = await db.prepare('SELECT * FROM users WHERE id = ?').bind(String(id || '')).first();
  if (!src) throw new HttpError(404, 'Tester not found');
  if (src.id === user.id) throw new HttpError(400, 'You cannot remove or merge the account you are signed in with');

  if (action === 'remove') {
    await db.batch([
      db.prepare('DELETE FROM list_items WHERE list_id IN (SELECT id FROM lists WHERE user_id = ?)').bind(src.id),
      db.prepare('DELETE FROM lists WHERE user_id = ?').bind(src.id),
      db.prepare('DELETE FROM list_categories WHERE user_id = ?').bind(src.id),
      db.prepare('DELETE FROM list_cat_order WHERE user_id = ?').bind(src.id),
      db.prepare('DELETE FROM push_subs WHERE user_id = ?').bind(src.id),
      db.prepare('DELETE FROM push_log WHERE user_id = ?').bind(src.id),
      db.prepare('DELETE FROM search_history WHERE user_id = ?').bind(src.id),
      db.prepare('DELETE FROM household WHERE user_id = ?').bind(src.id),
      db.prepare('DELETE FROM friendships WHERE a = ? OR b = ?').bind(src.id, src.id),
      db.prepare('DELETE FROM shares WHERE from_user = ? OR to_user = ?').bind(src.id, src.id),
      ...chatCleanup(db, src.id),
      ...badgeCleanup(db, src.id),
      db.prepare('DELETE FROM notifications WHERE user_id = ?').bind(src.id),
      db.prepare('DELETE FROM match_hidden WHERE user_id = ?').bind(src.id),
      db.prepare('DELETE FROM user_avatars WHERE user_id = ?').bind(src.id),
      // Search counts stay (they feed the popular searches) but no longer point at a person.
      db.prepare('UPDATE search_log SET user_id = NULL WHERE user_id = ?').bind(src.id),
      db.prepare('INSERT INTO removed_users (id, name, removed_at, removed_by) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET removed_at = excluded.removed_at, removed_by = excluded.removed_by').bind(src.id, src.name, nowIso(), user.id),
      // Sessions are checked against this table on every request, so this signs them out at once.
      db.prepare('DELETE FROM users WHERE id = ?').bind(src.id),
    ]);
    return json({ ok: true });
  }

  const dst = await db.prepare('SELECT * FROM users WHERE id = ?').bind(String(into || '')).first();
  if (!dst) throw new HttpError(404, 'Choose the tester to merge into');
  if (dst.id === src.id) throw new HttpError(400, 'Choose two different testers');
  // One list each: everything on the merged-away name's list moves onto the target's list (an item on both keeps
  // the target's settings); their own categories come too (one with the same name is shared).
  const dstList = await myListId(env, dst.id);
  const stmts = [
    db.prepare('UPDATE OR IGNORE list_items SET list_id = ? WHERE list_id IN (SELECT id FROM lists WHERE user_id = ?)').bind(dstList, src.id),
    db.prepare('DELETE FROM list_items WHERE list_id IN (SELECT id FROM lists WHERE user_id = ?)').bind(src.id),
    db.prepare('DELETE FROM lists WHERE user_id = ?').bind(src.id),
    db.prepare(`UPDATE list_categories SET user_id = ?, sort_order = 1000 + COALESCE(sort_order, 0) WHERE user_id = ?
        AND lower(name) NOT IN (SELECT lower(name) FROM list_categories WHERE user_id = ?)`).bind(dst.id, src.id, dst.id),
    db.prepare('DELETE FROM list_categories WHERE user_id = ?').bind(src.id),
    db.prepare('DELETE FROM list_cat_order WHERE user_id = ?').bind(src.id),
  ];
  stmts.push(
    db.prepare('UPDATE push_subs SET user_id = ? WHERE user_id = ?').bind(dst.id, src.id),
    db.prepare('UPDATE OR IGNORE push_log SET user_id = ? WHERE user_id = ?').bind(dst.id, src.id),
    db.prepare('DELETE FROM push_log WHERE user_id = ?').bind(src.id),
    db.prepare(`INSERT INTO search_history (user_id, query, last_at) SELECT ?, query, last_at FROM search_history WHERE user_id = ?
        ON CONFLICT(user_id, query) DO UPDATE SET last_at = MAX(last_at, excluded.last_at)`).bind(dst.id, src.id),
    db.prepare('DELETE FROM search_history WHERE user_id = ?').bind(src.id),
    db.prepare('UPDATE search_log SET user_id = ? WHERE user_id = ?').bind(dst.id, src.id),
    // Household profile: the target keeps theirs if they have one.
    db.prepare('INSERT OR IGNORE INTO household (user_id, data, updated_at) SELECT ?, data, updated_at FROM household WHERE user_id = ?').bind(dst.id, src.id),
    db.prepare('DELETE FROM household WHERE user_id = ?').bind(src.id),
    // Sharing: shares and notifications move; the merged-away name's friendships end (friends can re-add).
    db.prepare('UPDATE shares SET to_user = ? WHERE to_user = ?').bind(dst.id, src.id),
    db.prepare('UPDATE shares SET from_user = ? WHERE from_user = ?').bind(dst.id, src.id),
    db.prepare('UPDATE notifications SET user_id = ? WHERE user_id = ?').bind(dst.id, src.id),
    db.prepare('UPDATE OR IGNORE match_hidden SET user_id = ? WHERE user_id = ?').bind(dst.id, src.id),
    db.prepare('DELETE FROM match_hidden WHERE user_id = ?').bind(src.id),
    db.prepare('DELETE FROM friendships WHERE a = ? OR b = ?').bind(src.id, src.id),
    ...chatCleanup(db, src.id),
    // Badges: days opened, app events and check-in points move; badges are worked out again for the merged person.
    ...['user_checkins', 'user_events'].map((t) => db.prepare(`UPDATE OR IGNORE ${t} SET user_id = ? WHERE user_id = ?`).bind(dst.id, src.id)),
    db.prepare("UPDATE OR IGNORE points_ledger SET user_id = ? WHERE user_id = ? AND kind = 'checkin'").bind(dst.id, src.id),
    ...badgeCleanup(db, src.id),
    db.prepare('UPDATE user_reports SET user_id = ? WHERE user_id = ?').bind(dst.id, src.id),
    // Keep the earlier join date and the later activity; fill in the profile if the target never did theirs.
    db.prepare(`UPDATE users SET created_at = MIN(created_at, ?), last_active_at = NULLIF(MAX(COALESCE(last_active_at, ''), COALESCE(?, '')), ''),
        age_range = COALESCE(age_range, ?), gender = COALESCE(gender, ?), household_size = COALESCE(household_size, ?),
        fav_categories = COALESCE(fav_categories, ?), profile_done_at = COALESCE(profile_done_at, ?) WHERE id = ?`)
      .bind(src.created_at, src.last_active_at, src.age_range, src.gender, src.household_size, src.fav_categories, src.profile_done_at, dst.id),
    // A photo moves across only if the target has none.
    db.prepare('UPDATE OR IGNORE user_avatars SET user_id = ? WHERE user_id = ?').bind(dst.id, src.id),
    db.prepare('UPDATE users SET avatar_v = COALESCE(avatar_v, ?) WHERE id = ?').bind(src.avatar_v || null, dst.id),
    db.prepare('DELETE FROM user_avatars WHERE user_id = ?').bind(src.id),
    db.prepare('DELETE FROM users WHERE id = ?').bind(src.id),
  );
  await db.batch(stmts);
  return json({ ok: true });
}, { admin: true });

route('GET', '/api/admin/reports', async ({ env }) => {
  const rows = (await env.DB.prepare(`SELECT r.*, u.name AS user_name FROM user_reports r LEFT JOIN users u ON u.id = r.user_id ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 100`).all()).results;
  return json({ reports: rows });
}, { admin: true });

route('POST', '/api/admin/reports/:id', async ({ env, user, request, params }) => {
  const { action } = await body(request);
  const r = await env.DB.prepare('SELECT * FROM user_reports WHERE id = ?').bind(params.id).first();
  if (!r) throw new HttpError(404, 'Report not found');
  if (action === 'reject') {
    await env.DB.prepare("UPDATE user_reports SET status = 'rejected', reviewed_by = ? WHERE id = ?").bind(user.id, r.id).run();
    return json({ ok: true });
  }
  if (action !== 'approve') throw new HttpError(400, 'action must be approve or reject');
  const { id, stmts } = manualUpsert(env, {
    retailer: 'costco', name: r.name, brand: r.brand, size_text: r.size_text, price_cents: r.price_cents, gtin: r.gtin,
    source: 'user_report', reported_by: r.user_id, captured_at: `${r.observed_on}T12:00:00.000Z`,
  });
  await env.DB.batch([...stmts, env.DB.prepare("UPDATE user_reports SET status = 'approved', reviewed_by = ?, product_id = ? WHERE id = ?").bind(user.id, id, r.id)]);
  await clearCache(env);
  return json({ ok: true, product_id: id });
}, { admin: true });

// Aldi CSV: name,brand,size,price[,was_price,special,url,category]
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

route('POST', '/api/admin/aldi', async ({ env, request }) => {
  const { csv } = await body(request);
  const rows = parseCsv(String(csv || ''));
  if (!rows.length) throw new HttpError(400, 'Empty CSV');
  const header = rows[0].map((h) => normText(h));
  const hasHeader = header.includes('name') && header.includes('price');
  const idx = (k, d) => (hasHeader ? header.indexOf(k) : d);
  const col = { name: idx('name', 0), brand: idx('brand', 1), size: idx('size', 2), price: idx('price', 3), was: idx('was price', 4) >= 0 ? idx('was price', 4) : idx('was', 4), special: idx('special', 5), url: idx('url', 6), category: idx('category', 7) };
  const captured = nowIso();
  const stmts = [], errors = [];
  for (const [n, r] of rows.slice(hasHeader ? 1 : 0).entries()) {
    const get = (k) => (col[k] >= 0 ? (r[col[k]] || '').trim() : '');
    const price = toCents(get('price'));
    if (!get('name') || !price) { errors.push(`row ${n + 1}: missing name or price`); continue; }
    const special = /^(1|y|yes|true|special)$/i.test(get('special'));
    stmts.push(...manualUpsert(env, {
      retailer: 'aldi', name: get('name'), brand: get('brand') || null, size_text: get('size') || null, price_cents: price,
      was_cents: toCents(get('was')), is_special: special ? 1 : 0, promo_text: special ? 'ALDI special' : null,
      url: get('url') || null, category: get('category') || null, source: 'manual', captured_at: captured,
    }).stmts);
  }
  for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
  await clearCache(env);
  return json({ ok: true, imported: stmts.length / 2, errors });
}, { admin: true });

route('GET', '/api/admin/matches', async ({ env, url }) => {
  // Every open pair (pending + reported), with a suggestion each, so Admin can filter and decide in batches.
  const limit = Math.min(3000, Number(url?.searchParams?.get('limit')) || 3000);
  const rows = (await env.DB.prepare(`SELECT m.id, m.score, m.status, m.reported_by, m.shape_sim, m.colour_sim,
        a.id AS a_id, a.retailer AS a_retailer, a.name AS a_name, a.brand AS a_brand, a.size_text AS a_size, a.cur_price_cents AS a_price, a.image_url AS a_image,
        b.id AS b_id, b.retailer AS b_retailer, b.name AS b_name, b.brand AS b_brand, b.size_text AS b_size, b.cur_price_cents AS b_price, b.image_url AS b_image
      FROM match_candidate m JOIN retailer_product a ON a.id = m.product_a JOIN retailer_product b ON b.id = m.product_b
      WHERE m.status IN ('pending', 'reported') ORDER BY m.status = 'reported' DESC, m.score DESC, m.id LIMIT ?`).bind(limit).all()).results;
  for (const r of rows) {
    const sim = r.shape_sim != null && r.colour_sim != null ? { shape: r.shape_sim, colour: r.colour_sim } : null;
    const h = matchHint({ name: r.a_name, brand: r.a_brand }, { name: r.b_name, brand: r.b_brand }, sim);
    r.hint = h.hint; r.why = h.why; r.name_sim = h.name;
  }
  const last = await env.DB.prepare('SELECT id, action, count, created_at FROM match_batch WHERE undone_at IS NULL ORDER BY created_at DESC LIMIT 1').first();
  return json({ matches: rows, lastBatch: last || null });
}, { admin: true });

/** Decide many pairs at once: { approve: [ids], reject: [ids], sameStore? }. Reported pairs are left for one-by-one review.
 *  Normally a product keeps at most one twin per store; sameStore: true lets two listings at one store join too. */
route('POST', '/api/admin/matches/batch', async ({ env, user, request }) => {
  const b = await body(request);
  const ids = (k) => [...new Set((Array.isArray(b[k]) ? b[k] : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  const approveIds = ids('approve'), rejectIds = ids('reject').filter((id) => !approveIds.includes(id));
  if (!approveIds.length && !rejectIds.length) throw new HttpError(400, 'Choose at least one pair');
  if (approveIds.length + rejectIds.length > 500) throw new HttpError(400, 'At most 500 pairs at a time');
  const cands = await selectIn(env, 'SELECT id, product_a, product_b, status, reported_other FROM match_candidate WHERE id IN', [...approveIds, ...rejectIds]);
  const byId = new Map(cands.map((c) => [c.id, c]));
  const skipped = [];
  const usable = (id) => {
    const c = byId.get(id);
    if (!c) { skipped.push({ id, why: 'already decided or gone' }); return null; }
    if (c.status === 'reported') { skipped.push({ id, why: 'reported by a tester: decide it on its own' }); return null; }
    if (c.status !== 'pending') { skipped.push({ id, why: 'already decided' }); return null; }
    return c;
  };
  const toApprove = approveIds.map(usable).filter(Boolean), toReject = rejectIds.map(usable).filter(Boolean);
  // Products involved and everything already linked to them.
  const pids = [...new Set([...toApprove, ...toReject].flatMap((c) => [c.product_a, c.product_b]))];
  const prods = await selectIn(env, 'SELECT id, retailer, name, canonical_product_id, match_method, match_confidence FROM retailer_product WHERE id IN', pids);
  const canons = [...new Set(prods.map((p) => p.canonical_product_id).filter(Boolean))];
  const linked = await selectIn(env, 'SELECT id, retailer, canonical_product_id, match_method, match_confidence FROM retailer_product WHERE canonical_product_id IN', canons);
  const L = new Map(linked.map((p) => [p.id, p]));
  const P = new Map(prods.map((p) => [p.id, p]));
  const canonOf = new Map(linked.map((p) => [p.id, p.canonical_product_id]));
  const retailerOf = new Map(linked.map((p) => [p.id, p.retailer]));
  for (const p of prods) { canonOf.set(p.id, p.canonical_product_id); retailerOf.set(p.id, p.retailer); }
  const members = (canon) => [...canonOf].filter(([, c]) => c === canon).map(([id]) => id);
  const before = new Map(); // product id -> its link before this batch
  const touch = (id) => { if (!before.has(id)) { const p = P.get(id) || L.get(id); before.set(id, { id, canonical_product_id: p.canonical_product_id, match_method: p.match_method, match_confidence: p.match_confidence }); } };
  const batchId = uid(), now = nowIso();
  const stmts = [], decided = [];
  for (const c of toApprove) {
    if (!P.has(c.product_a) || !P.has(c.product_b)) { skipped.push({ id: c.id, why: 'product gone' }); continue; }
    // Same product = the two products' groups become one. Allowed only when no store would then have
    // two products in it (each product keeps at most one twin per store). One product can therefore
    // gain twins at several stores in one batch (ALDI ↔ Coles and ALDI ↔ Woolworths).
    const canon = canonOf.get(c.product_a) || `c:${c.product_a}`;
    const groupA = canonOf.get(c.product_a) ? members(canon) : [c.product_a];
    const groupB = canonOf.get(c.product_b) ? members(canonOf.get(c.product_b)) : [c.product_b];
    if (groupA.includes(c.product_b)) { // already linked through another pair: just record the decision
      stmts.push(env.DB.prepare("UPDATE match_candidate SET status = 'approved', decided_by = ?, decided_at = ?, batch_id = ? WHERE id = ? AND status = 'pending'").bind(user.id, now, batchId, c.id));
      decided.push({ id: c.id, status: 'pending' });
      continue;
    }
    const storesA = new Set(groupA.map((id) => retailerOf.get(id)));
    const clash = groupB.map((id) => retailerOf.get(id)).find((r) => storesA.has(r));
    // sameStore: the admin says these are all one product, even two listings at one store ("All same").
    if (clash && !b.sameStore) { skipped.push({ id: c.id, why: `already linked to another ${clash} product` }); continue; }
    const moved = [...new Set([c.product_a, ...groupB])];
    for (const id of moved) { touch(id); canonOf.set(id, canon); }
    stmts.push(...moved.map((id) => env.DB.prepare("UPDATE retailer_product SET canonical_product_id = ?, match_method = 'manual', match_confidence = 1 WHERE id = ?").bind(canon, id)));
    stmts.push(env.DB.prepare("UPDATE match_candidate SET status = 'approved', decided_by = ?, decided_at = ?, batch_id = ? WHERE id = ? AND status = 'pending'").bind(user.id, now, batchId, c.id));
    decided.push({ id: c.id, status: 'pending' });
  }
  for (const c of toReject) {
    stmts.push(env.DB.prepare("UPDATE match_candidate SET status = 'rejected', decided_by = ?, decided_at = ?, batch_id = ? WHERE id = ? AND status = 'pending'").bind(user.id, now, batchId, c.id));
    decided.push({ id: c.id, status: 'pending' });
    // Linked meanwhile (e.g. earlier in this batch): split them.
    const ca = canonOf.get(c.product_a), cb = canonOf.get(c.product_b);
    if (ca && ca === cb && P.has(c.product_b)) {
      touch(c.product_b);
      canonOf.set(c.product_b, `x:${c.product_b}`);
      stmts.push(env.DB.prepare("UPDATE retailer_product SET canonical_product_id = ?, match_method = 'manual', match_confidence = 1 WHERE id = ?").bind(`x:${c.product_b}`, c.product_b));
    }
  }
  const approved = decided.length - toReject.length;
  if (decided.length) {
    stmts.unshift(env.DB.prepare('INSERT INTO match_batch (id, user_id, action, count, before_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(batchId, user.id, approved && toReject.length ? 'mixed' : approved ? 'approve' : 'reject', decided.length,
        JSON.stringify({ candidates: decided, products: [...before.values()], approved, rejected: toReject.length }), now));
    for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
    await clearCache(env);
  }
  return json({ ok: true, batch: decided.length ? batchId : null, approved, rejected: toReject.length, skipped });
}, { admin: true });

/** Undo the latest batch: pairs go back to the queue and products to how they were linked before. */
route('POST', '/api/admin/matches/undo', async ({ env }) => {
  const last = await env.DB.prepare('SELECT * FROM match_batch WHERE undone_at IS NULL ORDER BY created_at DESC LIMIT 1').first();
  if (!last) throw new HttpError(404, 'Nothing to undo');
  const before = JSON.parse(last.before_json);
  const stmts = [
    ...before.candidates.map((c) => env.DB.prepare('UPDATE match_candidate SET status = ?, decided_by = NULL, decided_at = NULL, batch_id = NULL WHERE id = ? AND batch_id = ?').bind(c.status, c.id, last.id)),
    ...before.products.map((p) => env.DB.prepare('UPDATE retailer_product SET canonical_product_id = ?, match_method = ?, match_confidence = ? WHERE id = ?').bind(p.canonical_product_id, p.match_method, p.match_confidence, p.id)),
    env.DB.prepare('UPDATE match_batch SET undone_at = ? WHERE id = ?').bind(nowIso(), last.id),
  ];
  for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
  await clearCache(env);
  return json({ ok: true, restored: before.candidates.length });
}, { admin: true });

route('POST', '/api/admin/matches/:id', async ({ env, user, request, params }) => {
  const { action } = await body(request);
  const m = await env.DB.prepare('SELECT * FROM match_candidate WHERE id = ?').bind(params.id).first();
  if (!m) throw new HttpError(404, 'Not found');
  if (action === 'approve') {
    const a = await env.DB.prepare('SELECT id, canonical_product_id FROM retailer_product WHERE id = ?').bind(m.product_a).first();
    const canon = a?.canonical_product_id || `c:${m.product_a}`;
    await env.DB.batch([
      env.DB.prepare("UPDATE retailer_product SET canonical_product_id = ?, match_method = 'manual', match_confidence = 1 WHERE id IN (?, ?)").bind(canon, m.product_a, m.product_b),
      env.DB.prepare("UPDATE match_candidate SET status = 'approved', decided_by = ? WHERE id = ?").bind(user.id, m.id),
    ]);
  } else if (action === 'reject') {
    // Already linked (a tester's report): split them now; matching never links a rejected pair again.
    const pa = await env.DB.prepare('SELECT canonical_product_id FROM retailer_product WHERE id = ?').bind(m.product_a).first();
    const pb = await env.DB.prepare('SELECT canonical_product_id FROM retailer_product WHERE id = ?').bind(m.product_b).first();
    const stmts = [env.DB.prepare("UPDATE match_candidate SET status = 'rejected', decided_by = ? WHERE id = ?").bind(user.id, m.id)];
    if (pa?.canonical_product_id && pa.canonical_product_id === pb?.canonical_product_id) {
      const off = m.reported_other || m.product_b; // the product the tester said is different
      stmts.push(env.DB.prepare("UPDATE retailer_product SET canonical_product_id = ?, match_method = 'manual', match_confidence = 1 WHERE id = ?").bind(`x:${off}`, off));
    }
    await env.DB.batch(stmts);
  } else throw new HttpError(400, 'action must be approve or reject');
  return json({ ok: true });
}, { admin: true });

// ---------- FW2.2 Your Brands, Your Deals (shared/brands-api.js) ----------
registerBrandRoutes({ route, json, HttpError, body, nowIso, uid, selectIn, COLS, pub, sortOffers, isActive, profileVector, similarity, TOP,
  ensureSocial, notify, readSession, CATEGORY_LIST });

// ---------- Share outside the app: link cards and posters (shared/share-api.js, 3 Dec) ----------
// Chats between friends (social loop P1, 3 Dec): shared/chat-api.js. Fills in chat.unreadChats and chat.onListAdd.
const chat = { route, json, HttpError, body, nowIso, uid, COLS, pub, ACT, sortOffers, ensureSocial, requestFriend, notify };
registerChatRoutes(chat);
// Group chats (3 Dec): shared/group-api.js, on top of the chat helpers.
registerGroupRoutes(chat);
registerConvoRoutes(chat);
registerGiphyRoutes(chat);
registerAvatarRoutes(chat);
/** A removed or merged-away tester's chats go (friendships end either way). */
function chatCleanup(db, id) {
  return [
    db.prepare('DELETE FROM chat_reactions WHERE user_id = ? OR message_id IN (SELECT id FROM chat_messages WHERE from_user = ? OR to_user = ?)').bind(id, id, id),
    db.prepare('DELETE FROM chat_messages WHERE from_user = ? OR to_user = ?').bind(id, id),
    db.prepare('DELETE FROM chat_reads WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM chat_group_members WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM chat_group_invites WHERE user_id = ? OR invited_by = ?').bind(id, id),
    // Groups nobody is left in are dissolved.
    ...['DELETE FROM chat_reactions WHERE message_id IN (SELECT id FROM chat_messages WHERE pair IN (SELECT \'g:\' || id FROM empty))',
      'DELETE FROM chat_messages WHERE pair IN (SELECT \'g:\' || id FROM empty)', 'DELETE FROM chat_reads WHERE pair IN (SELECT \'g:\' || id FROM empty)',
      'DELETE FROM chat_group_invites WHERE group_id IN (SELECT id FROM empty)', 'DELETE FROM chat_group_gone WHERE group_id IN (SELECT id FROM empty)',
      'DELETE FROM chat_groups WHERE id IN (SELECT id FROM empty)']
      .map((q) => db.prepare(`WITH empty AS (SELECT g.id FROM chat_groups g WHERE NOT EXISTS (SELECT 1 FROM chat_group_members m WHERE m.group_id = g.id)) ${q}`)),
    db.prepare('DELETE FROM chat_group_gone WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM chat_hidden WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM share_link_views WHERE user_id = ? OR owner_id = ?').bind(id, id),
    db.prepare('DELETE FROM friend_suggest_hidden WHERE user_id = ? OR other_id = ?').bind(id, id),
  ];
}
registerShareRoutes({ route, json, HttpError, body, nowIso, COLS, pub, ACT, ensureSocial, requestFriend, readSession, verifyOne });

// ---------- Badges, points and check-ins (shared/badges.js, 4 Dec) ----------
registerBadgeRoutes({ route, json, HttpError, body, nowIso });

// ---------- entry ----------
export async function handle(request, env, ctx) {
  const waitUntil = ctx?.waitUntil ? (p) => ctx.waitUntil(p) : null;
  const url = new URL(request.url);
  const r = routes.find((x) => x.method === request.method && x.re.test(url.pathname));
  if (!r) return err(404, 'Not found');
  if (!env.SESSION_SECRET) return err(500, 'Server not configured (SESSION_SECRET missing)');
  const m = url.pathname.match(r.re);
  const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
  try {
    let user = null;
    if (!r.public) {
      const id = await readSession(env, request);
      if (!id) return err(401, 'Please sign in');
      user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
      if (!user) return err(401, 'Please sign in');
      // Removing the DESIGN_CODE secret ends every design review session, not just new sign-ins.
      if (user.is_design && !env.DESIGN_CODE) return err(401, 'This design review has ended');
      if (r.admin && !user.is_admin) return err(403, 'Admins only');
      if (!user.last_active_at || Date.now() - Date.parse(user.last_active_at) > ACTIVE_STAMP_MS) {
        await env.DB.prepare('UPDATE users SET last_active_at = ? WHERE id = ?').bind(nowIso(), id).run().catch(() => {});
      }
    }
    return await r.handler({ request, env, url, params, user, waitUntil });
  } catch (e) {
    if (e instanceof HttpError) return err(e.status, e.message);
    console.error(e);
    return err(500, 'Something went wrong');
  }
}

