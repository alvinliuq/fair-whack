// Combines Google Places fuel prices with Servo Saver (Service Victoria) prices. No browser APIs, so tests can import it.
// Google is used live; Servo Saver fills in stations and fuels Google doesn't have, and replaces a Google price
// only when its own price is newer. Each price keeps where it came from (src: 'google' | 'servo').

export const SERVO_ATTRIBUTION = '© State of Victoria accessed via the Victorian Government Service Victoria Platform';
const SAME_M = 120; // two listings this close (metres) are the same station

export const kmBetween = (a, b) => { const R = 6371, r = Math.PI / 180; const dl = (b.lat - a.lat) * r, dg = (b.lng - a.lng) * r;
  const x = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dg / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };

/** A Servo Saver row from /api/fuel/servo → the station shape fuel.js uses. brandOf(text) → [brand, re, colour]. */
export function fromServo(r, brandOf, now = Date.now()) {
  const prices = {};
  for (const [k, p] of Object.entries(r.prices || {})) {
    const at = p.at ? Date.parse(p.at) : NaN;
    prices[k] = { c: p.c, hours: Number.isFinite(at) ? Math.max(0, (now - at) / 3600000) : null, src: 'servo' };
  }
  const [brand, , color] = brandOf(`${r.brand || ''} ${r.name}`);
  return { id: r.id, name: r.name, addr: r.addr || '', loc: { lat: r.lat, lng: r.lng }, prices, brand, color, src: 'servo' };
}

/** google, servo: arrays of stations (fuel.js shape). Returns one list with each station once. */
export function merge(google, servo) {
  const out = google.map((g) => ({ ...g, prices: Object.fromEntries(Object.entries(g.prices).map(([k, p]) => [k, { src: 'google', ...p }])) }));
  for (const s of servo) {
    let best = null, bestM = SAME_M;
    for (const g of out) {
      if (!g.loc || g.src === 'servo') continue;
      const m = kmBetween(g.loc, s.loc) * 1000;
      if (m < bestM) { bestM = m; best = g; }
    }
    if (!best) { out.push({ ...s, prices: { ...s.prices } }); continue; }
    best.servoId = s.id;
    if (best.brand === 'Independent' && s.brand !== 'Independent') { best.brand = s.brand; best.color = s.color; }
    for (const [k, p] of Object.entries(s.prices)) {
      const cur = best.prices[k];
      const newer = cur && p.hours != null && (cur.hours == null || p.hours < cur.hours);
      if (!cur || newer) best.prices[k] = { ...p };
    }
  }
  return out;
}

/** Box around points, padded by km. */
export function boxAround(points, padKm) {
  let s = 90, n = -90, w = 180, e = -180;
  for (const p of points) { s = Math.min(s, p.lat); n = Math.max(n, p.lat); w = Math.min(w, p.lng); e = Math.max(e, p.lng); }
  const dLat = padKm / 111, dLng = padKm / (111 * Math.cos(((s + n) / 2) * Math.PI / 180));
  return { s: s - dLat, n: n + dLat, w: w - dLng, e: e + dLng };
}
