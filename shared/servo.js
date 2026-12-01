// Servo Saver Open Data API (Service Victoria): every registered Victorian fuel station and its prices.
// Prices are about 24 hours old (not real time). Limit: 10 requests a minute, so the app never calls it per user:
// a refresh (2 requests) runs at most every few hours and saves everything to D1; the app reads D1.
// Secret: SERVO_SAVER_CONSUMER_ID (sent as the x-consumer-id header). Optional: SERVO_REFRESH_HOURS (default 4).
// Terms (clause 11.7) require this notice wherever the data is shown:
export const SERVO_ATTRIBUTION = '© State of Victoria accessed via the Victorian Government Service Victoria Platform';
export const SERVO_BASE = 'https://api.fuel.service.vic.gov.au/open-data/v1';
const RETRY_MS = 15 * 60000; // after a failed refresh, wait this long before trying again
const refreshMs = (env) => (Number(env.SERVO_REFRESH_HOURS) || 4) * 3600000;

// Servo Saver fuel codes → the app's fuel keys (public/fuel.js FUELS). Premium diesel only fills in when there is no plain diesel.
const CODE = { U91: 'u91', E10: 'e10', P95: 'p95', P98: 'p98', DSL: 'diesel', PDSL: 'diesel', LPG: 'lpg' };

async function get(env, path) {
  const r = await fetch(`${SERVO_BASE}${path}`, {
    headers: {
      'User-Agent': 'FairWhack/2 (+https://fair-whack.pages.dev)',
      'x-consumer-id': env.SERVO_SAVER_CONSUMER_ID,
      'x-transactionid': crypto.randomUUID(),
      Accept: 'application/json',
    },
  });
  if (!r.ok) {
    const why = r.status === 403 ? 'key not accepted (403)' : r.status === 429 ? 'rate limited (429)' : `HTTP ${r.status}`;
    throw new Error(`Servo Saver ${path}: ${why}`);
  }
  return r.json();
}

/** Turn the API answers into rows for servo_station. Pure, so it can be tested. */
export function parse(pricesJson, brandsJson) {
  const brands = new Map((brandsJson?.brands || []).map((b) => [String(b.id), b.name]));
  const out = [];
  for (const d of pricesJson?.fuelPriceDetails || []) {
    const s = d.fuelStation || {};
    const lat = Number(s.location?.latitude), lng = Number(s.location?.longitude);
    if (!s.id || !Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;
    const prices = {};
    for (const p of d.fuelPrices || []) {
      const k = CODE[String(p.fuelType || '').toUpperCase()];
      const c = Number(p.price);
      if (!k || p.isAvailable === false || p.price == null || !Number.isFinite(c) || c < 50 || c > 600) continue;
      const premiumDiesel = String(p.fuelType).toUpperCase() === 'PDSL';
      if (prices[k] && (premiumDiesel || prices[k].pd === false)) continue;
      prices[k] = { c: Math.round(c * 10) / 10, at: p.updatedAt || d.updatedAt || null, ...(k === 'diesel' ? { pd: premiumDiesel } : {}) };
    }
    for (const v of Object.values(prices)) delete v.pd;
    out.push({ id: `sv:${s.id}`, name: String(s.name || '').trim() || 'Fuel station', brand: brands.get(String(s.brandId)) || null,
      address: String(s.address || '').trim(), lat, lng, prices, updated_at: d.updatedAt || s.updatedAt || null });
  }
  return out;
}

async function meta(env) {
  const rows = (await env.DB.prepare('SELECT key, value FROM servo_meta').all().catch(() => ({ results: [] }))).results;
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}
const setMeta = (env, key, value) => env.DB.prepare('INSERT INTO servo_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value == null ? null : String(value));

/** Download everything and replace the saved copy. Two API requests. */
export async function refresh(env) {
  try {
    const [prices, brands] = await Promise.all([get(env, '/fuel/prices'), get(env, '/fuel/reference-data/brands')]);
    const rows = parse(prices, brands);
    if (!rows.length) throw new Error('Servo Saver returned no stations');
    const stmts = [env.DB.prepare('DELETE FROM servo_station')];
    const PER = 12; // 8 values a row, D1 allows 100 bound values a statement
    for (let i = 0; i < rows.length; i += PER) {
      const chunk = rows.slice(i, i + PER);
      stmts.push(env.DB.prepare(`INSERT OR REPLACE INTO servo_station (id, name, brand, address, lat, lng, prices, updated_at) VALUES ${chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`)
        .bind(...chunk.flatMap((r) => [r.id, r.name, r.brand, r.address, r.lat, r.lng, JSON.stringify(r.prices), r.updated_at])));
    }
    stmts.push(setMeta(env, 'ok_at', new Date().toISOString()), setMeta(env, 'count', rows.length), setMeta(env, 'error', null));
    await env.DB.batch(stmts);
    return { ok: true, count: rows.length };
  } catch (e) {
    await setMeta(env, 'error', `${new Date().toISOString()} ${e.message}`.slice(0, 300)).run().catch(() => {});
    console.error(e);
    return { ok: false, error: e.message };
  }
}

/**
 * Refresh if the saved copy is old. Only one request wins the claim (conditional update), so testers opening
 * Fuel at the same moment never trigger several downloads. With no saved data yet, waits for the download;
 * otherwise it runs in the background (waitUntil) and this answer uses the copy we have.
 */
export async function ensureFresh(env, waitUntil, { force = false } = {}) {
  if (!env.SERVO_SAVER_CONSUMER_ID) return { configured: false };
  const m = await meta(env);
  const now = Date.now();
  const okAge = m.ok_at ? now - Date.parse(m.ok_at) : Infinity;
  const tryAge = m.attempt_at ? now - Date.parse(m.attempt_at) : Infinity;
  const due = force ? tryAge > 60000 : okAge > refreshMs(env) && tryAge > RETRY_MS;
  if (!due) return { configured: true, refreshing: false };
  const stamp = new Date(now).toISOString();
  const claim = await env.DB.prepare(`INSERT INTO servo_meta (key, value) VALUES ('attempt_at', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE servo_meta.value IS ?`).bind(stamp, m.attempt_at ?? null).run();
  if (!claim.meta?.changes) return { configured: true, refreshing: false };
  if (!m.ok_at || force || !waitUntil) { const r = await refresh(env); return { configured: true, refreshing: false, ...r }; }
  waitUntil(refresh(env));
  return { configured: true, refreshing: true };
}

/** Stations inside a box (south, west, north, east). */
export async function inBox(env, b) {
  const rows = (await env.DB.prepare(`SELECT id, name, brand, address, lat, lng, prices FROM servo_station
      WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ? LIMIT 2500`).bind(b.s, b.n, b.w, b.e).all()).results;
  return rows.map((r) => ({ id: r.id, name: r.name, brand: r.brand, addr: r.address, lat: r.lat, lng: r.lng, prices: JSON.parse(r.prices || '{}') }));
}

export async function status(env) {
  const m = await meta(env);
  return { configured: !!env.SERVO_SAVER_CONSUMER_ID, okAt: m.ok_at || null, count: Number(m.count) || 0, error: m.error || null, attemptAt: m.attempt_at || null };
}
