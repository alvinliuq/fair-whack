// FW2.0c Fuel: prices near you and along a route, on a Google map. Prices come from Google Places (fuelOptions),
// filled in with Servo Saver (Service Victoria, about a day old) for stations and fuels Google doesn't have.
// Places content is used live and kept only in memory for a few minutes (Google terms: no storing).
import { MAPS_KEY, loadPlaces, attachAutocomplete } from './maps.js?v=2';
import { merge, fromServo, boxAround, SERVO_ATTRIBUTION } from './servo-merge.js?v=1';

let ctx; // { api, esc, toast, app, state, sheet }
export function init(c) { ctx = c; }

export const FUELS = [
  { k: 'u91', label: 'ULP 91', g: ['SP91', 'REGULAR_UNLEADED'] },
  { k: 'e10', label: 'E10', g: ['SP91_E10', 'SP95_E10'] },
  { k: 'p95', label: 'Premium 95', g: ['SP95', 'PREMIUM', 'MIDGRADE'] },
  { k: 'p98', label: 'Premium 98', g: ['SP98', 'SP99', 'SP100'] },
  { k: 'diesel', label: 'Diesel', g: ['DIESEL', 'TRUCK_DIESEL'] },
  { k: 'lpg', label: 'LPG', g: ['LPG'] },
];
const BRANDS = [
  ['7-Eleven', /7[\s-]?eleven/i, '#F47B20'], ['Ampol', /ampol|caltex|foodary/i, '#E30613'], ['BP', /\bbp\b/i, '#009B3A'],
  ['Shell', /shell|reddy|coles express/i, '#F7C600'], ['United', /united/i, '#0057B8'], ['Mobil', /mobil/i, '#0050A0'],
  ['Liberty', /liberty/i, '#C8102E'], ['Metro', /metro/i, '#00A651'], ['Costco', /costco/i, '#005DAA'], ['Apco', /apco/i, '#D71920'],
  ['Puma', /puma/i, '#E2001A'], ['Viva', /viva energy/i, '#7A1F7A'],
];
const brandOf = (name) => (BRANDS.find(([, re]) => re.test(name)) || ['Independent', null, '#6E6880']);
const LS = { fuel: 'fw_fuel_type', brands: 'fw_fuel_brands' };
const NEAR_KM = 5; // first view: stations within 5 km of you
const GOOGLE_MAX_KM = 12; // zoomed out further than this, only Servo Saver (free) is asked for new stations
const MARKER_CAP = 60; // more stations than this in view: show the cheapest on the map, all in the list
const get = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const km = (a, b) => { const R = 6371, r = Math.PI / 180; const dl = (b.lat - a.lat) * r, dg = (b.lng - a.lng) * r;
  const x = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dg / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const cents = (v) => (v > 10 ? v : v * 100);
const ago = (h) => (h == null ? '' : h < 1 ? `${Math.max(1, Math.round(h * 60))} min ago` : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`);
const PROFILE_FUEL = { u91: 'u91', e10: 'e10', p95: 'p95', p98: 'p98', diesel: 'diesel', lpg: 'lpg' };

// ---------- data ----------
const memo = new Map(); // key -> { at, places }
const MEMO_MS = 30 * 60000;
/** Every paid Google search asks the server first, so the beta stays inside Google's free monthly allowance. */
async function allow(calls = 1) { await ctx.api('/api/fuel/quota', { method: 'POST', body: { calls } }); }
function toStation(p) {
  const name = p.displayName?.text || p.displayName || '';
  const loc = p.location ? (typeof p.location.lat === 'function' ? { lat: p.location.lat(), lng: p.location.lng() } : { lat: p.location.latitude ?? p.location.lat, lng: p.location.longitude ?? p.location.lng }) : null;
  const now = Date.now();
  const prices = {};
  for (const f of p.fuelOptions?.fuelPrices || []) {
    const t = String(f.type || '').toUpperCase();
    const m = f.price || {};
    const val = m.units != null ? Number(m.units) + Number(m.nanos || 0) / 1e9 : Number(String(m).replace(/[^\d.]/g, ''));
    const at = f.updateTime ? new Date(f.updateTime).getTime() : null;
    const fuel = FUELS.find((x) => x.g.includes(t));
    if (!fuel || !Number.isFinite(val) || val <= 0) continue;
    const c = cents(val), hours = at ? (now - at) / 3600000 : null;
    if (!prices[fuel.k] || (fuel.g.indexOf(t) < fuel.g.indexOf(prices[fuel.k].t))) prices[fuel.k] = { c, hours, t };
  }
  const [brand, , color] = brandOf(name);
  return { id: p.id, name, addr: p.formattedAddress || '', loc, prices, brand, color };
}
/** Servo Saver stations in a box, from our own copy on the server (free, no allowance). Never throws. */
async function servoIn(box) {
  const now = Date.now();
  // Reuse any earlier answer whose box already covers this one (panning a little doesn't ask again).
  for (const [k, v] of memo) if (k.startsWith('s:') && now - v.at < MEMO_MS && v.box && v.box.s <= box.s && v.box.n >= box.n && v.box.w <= box.w && v.box.e >= box.e) return v.places;
  const key = `s:${[box.s, box.w, box.n, box.e].map((x) => x.toFixed(3)).join(',')}`;
  try {
    const d = await ctx.api(`/api/fuel/servo?s=${box.s.toFixed(4)}&w=${box.w.toFixed(4)}&n=${box.n.toFixed(4)}&e=${box.e.toFixed(4)}`);
    const places = (d.stations || []).map((r) => fromServo(r, brandOf));
    memo.set(key, { at: Date.now(), places, box });
    return places;
  } catch { return []; }
}
/** Google first; if Google can't be used (allowance used up, Maps failed), Servo Saver alone still answers. */
async function combined(googleJob, servoJob) {
  const [g, sv] = await Promise.allSettled([googleJob(), servoJob]);
  const servo = sv.status === 'fulfilled' ? sv.value : [];
  st.note = '';
  if (g.status === 'rejected') {
    if (!servo.length) throw g.reason;
    st.note = `Google prices unavailable (${g.reason?.message || 'error'}). Showing Servo Saver prices only.`;
    return servo;
  }
  return merge(g.value, servo);
}
// ---------- area on the map ----------
// An area is a box (what the map shows), optionally narrowed to a circle (the first 5 km view around you).
const inBox = (p, b) => p && p.lat >= b.s && p.lat <= b.n && p.lng >= b.w && p.lng <= b.e;
const padBox = (b, f) => { const dy = (b.n - b.s) * f, dx = (b.e - b.w) * f; return { s: b.s - dy, n: b.n + dy, w: b.w - dx, e: b.e + dx }; };
const nearArea = (c) => ({ box: boxAround([c], NEAR_KM), circle: { c, km: NEAR_KM } });
const inArea = (s, a) => inBox(s.loc, a.box) && (!a.circle || km(a.circle.c, s.loc) <= a.circle.km + 0.05);
/** All stations in an area: Servo Saver for the whole area, Google where we've searched (one new search per new area). */
async function stationsIn(area) {
  const all = await combined(() => googleFor(area.box), servoIn(padBox(area.box, 0.15)));
  return all.filter((s) => inArea(s, area));
}
const gcache = new Map(); // Google stations seen in the last 30 min: id -> station
const gsearch = []; // Google searches done: { c, r, at }
async function googleFor(b) {
  const now = Date.now();
  for (const [id, s] of gcache) if (now - s.at > MEMO_MS) gcache.delete(id);
  for (let i = gsearch.length - 1; i >= 0; i--) if (now - gsearch[i].at > MEMO_MS) gsearch.splice(i, 1);
  const c = { lat: (b.s + b.n) / 2, lng: (b.w + b.e) / 2 };
  const r = Math.max(2, km({ lat: b.s, lng: b.w }, { lat: b.n, lng: b.e }) / 2);
  // A new Google search only when the view is a new area and close enough in for 20 results to mean something.
  const covered = r > GOOGLE_MAX_KM || gsearch.some((x) => km(x.c, c) <= Math.max(1, r * 0.4) && x.r >= r * 0.7);
  if (!covered) {
    const list = await googleNearby(c, Math.min(10, r));
    gsearch.push({ c, r: Math.min(10, r), at: now });
    for (const s of list) gcache.set(s.id, { ...s, at: now });
  }
  return [...gcache.values()].filter((s) => inBox(s.loc, b));
}
async function googleNearby(center, radiusKm = 10) {
  const lib = await loadPlaces();
  if (!lib?.Place?.searchNearby) throw new Error('Google Maps didn’t load. Check your connection and try again.');
  // One search returns the 20 nearest stations (each search counts against the free allowance).
  await allow(1);
  const res = [await lib.Place.searchNearby({
    fields: ['id', 'displayName', 'formattedAddress', 'location', 'fuelOptions'],
    locationRestriction: { center, radius: Math.round(radiusKm * 1000) },
    includedPrimaryTypes: ['gas_station'], maxResultCount: 20, rankPreference: 'DISTANCE',
  })];
  const seen = new Map();
  for (const { places } of res) for (const p of places || []) if (!seen.has(p.id)) seen.set(p.id, toStation(p));
  return [...seen.values()].filter((s) => s.loc);
}

// polyline (Google encoded) → [{lat,lng}]
function decode(str) {
  const pts = []; let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const k of [0, 1]) {
      let b, shift = 0, result = 0;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (k === 0) lat += d; else lng += d;
    }
    pts.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return pts;
}
const ll = (p) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
async function computeRoute(points) {
  const r = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': MAPS_KEY, 'X-Goog-FieldMask': 'routes.polyline.encodedPolyline,routes.distanceMeters,routes.duration' },
    body: JSON.stringify({ origin: ll(points[0]), destination: ll(points[points.length - 1]), intermediates: points.slice(1, -1).map(ll), travelMode: 'DRIVE', languageCode: 'en-AU', regionCode: 'AU' }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.routes?.[0]) throw new Error(d.error?.message || 'Couldn’t work out that route.');
  const rt = d.routes[0];
  return { enc: rt.polyline.encodedPolyline, path: decode(rt.polyline.encodedPolyline), km: (rt.distanceMeters || 0) / 1000, mins: Math.round(parseInt(rt.duration || '0', 10) / 60) };
}
function distToPath(p, path) {
  let best = Infinity;
  for (let i = 0; i < path.length; i += Math.max(1, Math.floor(path.length / 600))) best = Math.min(best, km(p, path[i]));
  return best;
}
async function alongRoute(route, corridorKm) {
  const key = `r:${route.enc.length}:${route.enc.slice(0, 60)}`;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < MEMO_MS) return hit.places.filter((s) => s.off <= corridorKm);
  const all = await combined(() => googleAlong(route, corridorKm), servoIn(boxAround(route.path, 3.2)));
  for (const s of all) if (s.off == null) s.off = distToPath(s.loc, route.path);
  memo.set(key, { at: Date.now(), places: all });
  return all.filter((s) => s.off <= corridorKm);
}
async function googleAlong(route, corridorKm) {
  let raw = [];
  await allow(1);
  try {
    const r = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': MAPS_KEY, 'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location,places.fuelOptions' },
      body: JSON.stringify({ textQuery: 'petrol station', includedType: 'gas_station', pageSize: 20, searchAlongRouteParameters: { polyline: { encodedPolyline: route.enc } } }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error?.message || 'search failed');
    raw = (d.places || []).map(toStation);
  } catch {
    // Fallback: three circles (start, middle, end of the route).
    const lib = await loadPlaces();
    if (lib?.Place?.searchNearby) {
      await allow(3);
      const pts = [route.path[0], route.path[Math.floor(route.path.length / 2)], route.path[route.path.length - 1]];
      const res = await Promise.all(pts.map((c) => lib.Place.searchNearby({
        fields: ['id', 'displayName', 'formattedAddress', 'location', 'fuelOptions'],
        locationRestriction: { center: c, radius: Math.round(Math.max(3000, corridorKm * 1000 + 1000)) }, includedPrimaryTypes: ['gas_station'], maxResultCount: 20, rankPreference: 'DISTANCE',
      }).catch(() => ({ places: [] }))));
      for (const { places } of res) raw.push(...(places || []).map(toStation));
    }
  }
  const seen = new Map();
  for (const s of raw) if (s.loc && !seen.has(s.id)) { s.off = distToPath(s.loc, route.path); seen.set(s.id, s); }
  return [...seen.values()];
}

// ---------- map ----------
let gm = null; // { map, markers, me, line }
async function mapIn(el, center, zoom = 13) {
  await loadPlaces();
  const { Map } = await google.maps.importLibrary('maps');
  const { AdvancedMarkerElement } = await google.maps.importLibrary('marker');
  const map = new Map(el, { center, zoom, mapId: 'DEMO_MAP_ID', disableDefaultUI: true, zoomControl: false, gestureHandling: 'greedy', clickableIcons: false });
  gm = { map, AME: AdvancedMarkerElement, markers: [], me: null, line: null };
  map.addListener('zoom_changed', () => el.classList.toggle('far', map.getZoom() < 13));
  return gm;
}
function clearMarkers() { for (const m of gm?.markers || []) m.map = null; if (gm) gm.markers = []; }
function meMarker(pos) {
  if (!gm) return;
  if (gm.me) gm.me.map = null;
  gm.me = null;
  if (!pos) return;
  const d = document.createElement('div'); d.className = 'fme';
  gm.me = new gm.AME({ map: gm.map, position: pos, content: d, zIndex: 1 });
}
/** Where the phone is now, or null (no permission, no fix). */
function whereAmI() {
  return new Promise((res) => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude, label: 'your location', here: true }),
      () => res(null), { timeout: 8000, maximumAge: 60000 });
  });
}
// Map moves: our own moves (fitting 5 km, fitting a route) don't count; once the person drags or zooms,
// the stations shown follow the map.
const vw = { auto: false, user: false, timer: 0, autoT: 0, seq: 0 };
function ourMove(fn) { vw.auto = true; vw.user = false; clearTimeout(vw.autoT); vw.autoT = setTimeout(() => (vw.auto = false), 1200); fn(); }
function fitAround(c) { if (!gm?.map) return; const b = boxAround([c], NEAR_KM); ourMove(() => gm.map.fitBounds({ south: b.s, west: b.w, north: b.n, east: b.e }, 0)); }
function fitRoute(path) { if (!gm?.map) return; const b = new google.maps.LatLngBounds(); path.forEach((p) => b.extend(p)); ourMove(() => gm.map.fitBounds(b, 40)); }
function viewArea() {
  const b = gm?.map?.getBounds(); if (!b) return null;
  const ne = b.getNorthEast(), sw = b.getSouthWest();
  return { box: { s: sw.lat(), w: sw.lng(), n: ne.lat(), e: ne.lng() } };
}
function watchView(onMove) {
  const m = gm.map;
  m.addListener('dragstart', () => { vw.auto = false; vw.user = true; });
  m.addListener('zoom_changed', () => { if (!vw.auto) vw.user = true; });
  m.addListener('idle', () => {
    if (!vw.user || vw.auto) return;
    clearTimeout(vw.timer);
    vw.timer = setTimeout(() => { if (gm?.map === m) onMove(); }, 450);
  });
}

// ---------- page ----------
const st = { tab: 'near', center: null, pending: null, me: null, list: false, sel: null, route: null, routeView: 'route', points: [], corridor: 1, stations: [] };

export async function page(q) {
  const { app, esc } = ctx;
  st.tab = ['near', 'route', 'saved'].includes(q?.get('tab')) ? q.get('tab') : st.tab || 'near';
  const prof = await ctx.api('/api/household').catch(() => ({ answers: {} }));
  const a = prof.answers || {};
  if (!localStorage.getItem(LS.fuel)) { const v = (a.vehicles || [])[0]?.fuel; if (PROFILE_FUEL[v]) set(LS.fuel, PROFILE_FUEL[v]); }
  st.home = a.address?.lat ? { lat: a.address.lat, lng: a.address.lng, label: 'Home' } : null;
  st.places = [...(st.home ? [{ name: 'Home', lat: st.home.lat, lng: st.home.lng, address: [a.address.line, a.address.suburb].filter(Boolean).join(', ') }] : []),
    ...(a.places || []).filter((p) => p.lat)];
  st.routes = a.routes || [];
  st.fuelAnswers = a;
  app.innerHTML = `<a class="back" href="#/more">‹ More</a><h1>⛽ Fuel</h1>
    <div class="seg wide" role="tablist">${[['near', 'Nearby'], ['route', 'Route'], ['saved', 'Saved']].map(([k, l]) => `<a href="#/fuel?tab=${k}" data-replace class="${st.tab === k ? 'on' : ''}">${l}</a>`).join('')}</div>
    <div id="fz"></div><p class="small muted" id="fquota"></p>`;
  if (ctx.state.me?.isAdmin) Promise.all([ctx.api('/api/fuel/quota').catch(() => null), ctx.api('/api/fuel/servo/status').catch(() => null)]).then(([u, sv]) => {
    const el = document.getElementById('fquota'); if (!el) return;
    const g = u ? `${u.usedMonth} of ${u.limits.month} Google fuel searches used this month (free allowance 1,000).` : '';
    const s = !sv ? '' : !sv.configured ? ' Servo Saver: key not set (SERVO_SAVER_CONSUMER_ID).'
      : ` Servo Saver: ${sv.count} stations${sv.okAt ? `, copied ${new Date(sv.okAt).toLocaleString('en-AU', { dateStyle: 'short', timeStyle: 'short' })}` : ', not copied yet'}${sv.error ? `. Last error: ${sv.error}` : ''}.`;
    el.textContent = `Admin: ${g}${s}`;
  });
  if (st.tab === 'near') return nearTab();
  if (st.tab === 'route') return routeTab();
  return savedTab();
}

function chipsBar() {
  const fuel = FUELS.find((f) => f.k === get(LS.fuel, 'u91')) || FUELS[0];
  const brands = get(LS.brands, []);
  return `<div class="fchips">
    <button class="fchip on" data-act="fuel">⛽ ${fuel.label}</button>
    <button class="fchip ${brands.length ? 'on' : ''}" data-act="brands">🏷 ${brands.length ? `Brands (${brands.length})` : 'Brands'}</button>
    ${st.tab === 'near' ? '' : st.routeView === 'here' ? '<button class="fchip on" data-act="wholeroute">↺ Whole route</button>' : `<button class="fchip" data-act="corridor">Within ${st.corridor} km</button>`}
    <button class="fchip right" data-act="list">${st.list ? '🗺 Map' : '☰ List'}</button></div>`;
}

function visible(stations) {
  const fk = get(LS.fuel, 'u91');
  const brands = get(LS.brands, []);
  const rows = stations.filter((s) => s.prices[fk] && (!brands.length || brands.includes(s.brand)));
  const vals = rows.map((s) => s.prices[fk].c);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  return { fk, rows: rows.sort((x, y) => x.prices[fk].c - y.prices[fk].c), lo, hi, noPrice: stations.filter((s) => !s.prices[fk] && (!brands.length || brands.includes(s.brand))) };
}

function render(stations, center) {
  const { esc } = ctx;
  const z = document.getElementById('fz-body');
  if (!z) return;
  st.stations = stations;
  const v = visible(stations);
  const info = document.getElementById('fz-info');
  const ages = v.rows.map((s) => s.prices[v.fk].hours).filter((x) => x != null).sort((x, y) => x - y);
  if (info) info.innerHTML = v.rows.length
    ? `${v.rows.length} station${v.rows.length === 1 ? '' : 's'} with ${esc(FUELS.find((f) => f.k === v.fk).label)} prices${v.lo < v.hi ? ` · cheapest <b>${v.lo.toFixed(1)}</b> · dearest <b>${v.hi.toFixed(1)}</b>` : ` · <b>${v.lo.toFixed(1)}</b>`} ¢/L${ages.length ? ` · prices typically ${ago(ages[Math.floor(ages.length / 2)])}` : ''}`
    : (st.tab === 'route' && st.routeView !== 'here' ? 'No prices for this fuel along the route. Try another fuel, more brands or a wider distance off the route.' : 'No prices for this fuel here. Try another fuel or more brands, or move the map.');
  if (info && st.note) info.innerHTML += `<br><span class="muted">${esc(st.note)}</span>`;
  // markers
  if (gm) {
    clearMarkers();
    const shown = v.rows.length > MARKER_CAP ? [...v.rows.slice(0, MARKER_CAP - 1), v.rows[v.rows.length - 1]] : v.rows;
    if (info && shown.length < v.rows.length) info.innerHTML += `<br><span class="muted">The map shows the ${MARKER_CAP - 1} cheapest and the dearest. Zoom in to see every station, or open the list.</span>`;
    for (const s of shown) {
      const p = s.prices[v.fk].c;
      const tag = v.lo < v.hi && p === v.lo ? 'low' : v.lo < v.hi && p === v.hi ? 'high' : '';
      const d = document.createElement('button');
      d.type = 'button';
      d.className = `fmk ${tag}`;
      d.innerHTML = `<b>${p.toFixed(1)}</b>${tag ? `<em>${tag === 'low' ? 'Lowest' : 'Highest'}</em>` : ''}<span style="background:${s.color}">${esc(s.brand === 'Independent' ? s.name.slice(0, 10) : s.brand)}</span>`;
      const m = new gm.AME({ map: gm.map, position: s.loc, content: d, zIndex: tag === 'low' ? 30 : tag === 'high' ? 20 : 10, title: s.name });
      d.addEventListener('click', () => showStation(s));
      gm.markers.push(m);
    }
  }
  const list = document.getElementById('fz-list');
  if (list) list.innerHTML = v.rows.map((s, i) => `<button class="frow" data-id="${esc(s.id)}"><span class="rank">${i + 1}</span>
      <span class="fb" style="background:${s.color}">${esc(s.brand)}</span>
      <span class="fn"><b>${esc(s.name)}</b><small>${esc(s.addr.split(',').slice(0, 2).join(','))}${center ? ` · ${km(center, s.loc).toFixed(1)} km` : ''}${s.off != null ? ` · ${s.off.toFixed(1)} km off route` : ''}</small></span>
      <span class="fp ${v.lo < v.hi && s.prices[v.fk].c === v.lo ? 'low' : v.lo < v.hi && s.prices[v.fk].c === v.hi ? 'high' : ''}"><b>${s.prices[v.fk].c.toFixed(1)}</b><small>${ago(s.prices[v.fk].hours)}</small></span></button>`).join('')
    + (v.noPrice.length ? `<p class="small muted" style="margin:10px 2px">${v.noPrice.length} more station${v.noPrice.length > 1 ? 's' : ''} nearby without a price for this fuel.</p>` : '');
  list?.querySelectorAll('[data-id]').forEach((b) => (b.onclick = () => showStation(stations.find((s) => s.id === b.dataset.id))));
}

function showStation(s) {
  const { esc, sheet } = ctx;
  if (!s) return;
  const placeId = s.src === 'servo' ? '' : `&destination_place_id=${encodeURIComponent(s.id)}`;
  const dest = `https://www.google.com/maps/dir/?api=1&destination=${s.loc.lat},${s.loc.lng}${placeId}`;
  const srcs = new Set(FUELS.filter((f) => s.prices[f.k]).map((f) => s.prices[f.k].src));
  sheet(`<h3>${esc(s.name)}</h3><p class="small muted" style="margin:-4px 0 10px">${esc(s.addr)}</p>
    ${FUELS.filter((f) => s.prices[f.k]).map((f) => `<div class="row" style="justify-content:space-between;padding:6px 0;border-top:1px solid var(--line)"><span>${f.label}</span><span><b>${s.prices[f.k].c.toFixed(1)}</b> ¢/L <small class="muted">${ago(s.prices[f.k].hours)}${s.prices[f.k].src === 'servo' ? ' · Servo Saver' : ' · Google'}</small></span></div>`).join('') || '<p class="muted">No prices for this station yet.</p>'}
    <p style="margin-top:14px"><a class="btn block" href="${dest}" target="_blank" rel="noopener">Directions in Google Maps</a></p>
    <p class="small muted center">${srcs.has('servo') ? 'Servo Saver prices are about a day old.' : 'Prices from Google.'} Check the price board before you fill up.</p>
    ${srcs.has('servo') ? `<p class="small muted center">${SERVO_ATTRIBUTION}</p>` : ''}`);
}

function bindChips(reload) {
  const { sheet, esc } = ctx;
  document.querySelectorAll('.fchips [data-act]').forEach((b) => (b.onclick = () => {
    const act = b.dataset.act;
    if (act === 'list') { st.list = !st.list; document.getElementById('fz').classList.toggle('as-list', st.list); b.textContent = st.list ? '🗺 Map' : '☰ List'; return; }
    if (act === 'fuel') {
      const cur = get(LS.fuel, 'u91');
      const close = sheet(`<h3>Fuel type</h3><div class="pills">${FUELS.map((f) => `<button class="pill-btn ${f.k === cur ? 'on' : ''}" data-f="${f.k}">${f.label}</button>`).join('')}</div>`, (s) => {
        s.querySelectorAll('[data-f]').forEach((x) => (x.onclick = () => { set(LS.fuel, x.dataset.f); close(); reload(); }));
      });
    }
    if (act === 'wholeroute') { st.routeView = 'route'; if (st.route) fitRoute(st.route.path); reload(); return; }
    if (act === 'corridor') {
      const close = sheet(`<h3>How far off the route?</h3><div class="pills">${[0.5, 1, 2, 3].map((r) => `<button class="pill-btn ${r === st.corridor ? 'on' : ''}" data-c="${r}">${r} km</button>`).join('')}</div>`, (s) => {
        s.querySelectorAll('[data-c]').forEach((x) => (x.onclick = () => { st.corridor = Number(x.dataset.c); close(); reload(); }));
      });
    }
    if (act === 'brands') {
      const counts = {};
      for (const s of st.stations) counts[s.brand] = (counts[s.brand] || 0) + 1;
      let sel = get(LS.brands, []);
      const names = Object.keys(counts).sort((x, y) => counts[y] - counts[x]);
      const draw = (s) => {
        s.querySelector('#bl').innerHTML = `<button class="pill-btn ${sel.length ? '' : 'on'}" data-b="__all">All</button>`
          + names.map((n) => `<button class="pill-btn ${sel.includes(n) ? 'on' : ''}" data-b="${esc(n)}">${esc(n)} <small>${counts[n]}</small></button>`).join('');
        s.querySelectorAll('[data-b]').forEach((x) => (x.onclick = () => {
          const n = x.dataset.b;
          if (n === '__all') sel = [];
          else sel = sel.includes(n) ? sel.filter((y) => y !== n) : [...sel, n];
          draw(s);
        }));
      };
      const close = sheet(`<h3>Brands</h3><p class="small muted" style="margin:-4px 0 10px">Pick one or more. All shows every brand.</p><div class="pills" id="bl"></div>
        <p style="margin-top:14px"><button class="btn block" id="bok">Show stations</button></p>`, (s) => {
        draw(s);
        s.querySelector('#bok').onclick = () => { set(LS.brands, sel); close(); reload(); };
      });
    }
  }));
}

function shell(extraTop = '') {
  return `${extraTop}${chipsBar()}<p class="small muted finfo" id="fz-info">Loading prices…</p>
    <div id="fz-body"><div class="fmap" id="fz-map"></div><button class="flocate" id="fz-loc" aria-label="Use my location">➤</button><div id="fz-list" class="flist"></div></div>
    <p class="small muted" style="margin-top:8px">Prices from Google and Servo Saver. Servo Saver prices are about a day old; each price shows how old it is. Check the price board before you fill up.</p>
    <p class="small muted" style="margin-top:4px">${SERVO_ATTRIBUTION}.</p>`;
}

async function nearTab() {
  const { esc, toast } = ctx;
  const fz = document.getElementById('fz');
  if (st.pending) { st.center = st.pending; st.pending = null; } // "Prices near" a saved place
  else {
    // Opening Nearby always starts from where the phone is now; home address if location isn't allowed.
    fz.innerHTML = '<p class="small muted finfo">Finding your location…</p>';
    const here = await whereAmI();
    if (!fz.isConnected) return;
    st.center = here || st.home || null;
  }
  if (!st.center) {
    fz.innerHTML = `<div class="card"><b>Where should we look?</b><p class="small muted" style="margin:6px 0 10px">Allow location, or add your home address in your profile.</p>
      <button class="btn small" id="useloc">Use my location</button> <a class="btn small light" href="#/profile/about">Add home address</a></div>`;
    document.getElementById('useloc').onclick = async () => { const h = await whereAmI(); if (!h) return toast('Location not allowed. You can still use your home address.'); st.pending = h; nearTab(); };
    return;
  }
  fz.innerHTML = shell('<p class="small fwhere" id="fz-where"></p>');
  fz.classList.toggle('as-list', st.list);
  vw.user = false;
  const where = () => {
    const el = document.getElementById('fz-where'); if (!el) return;
    el.innerHTML = vw.user ? 'Prices in the map area. Move or zoom the map to look elsewhere.' : `Within ${NEAR_KM} km of <b>${esc(st.center.label || 'you')}</b>`;
  };
  const reload = async (force) => {
    const seq = ++vw.seq;
    const info = document.getElementById('fz-info'); if (!info) return;
    info.textContent = 'Loading prices…';
    where();
    if (force) { memo.clear(); gcache.clear(); gsearch.length = 0; }
    const area = (vw.user && viewArea()) || nearArea(st.center);
    try { const list = await stationsIn(area); if (seq !== vw.seq) return; render(list, st.center); }
    catch (e) { if (seq === vw.seq) info.textContent = e.message; }
    document.querySelectorAll('.fchips').forEach((c) => (c.outerHTML = chipsBar()));
    bindChips(reload);
  };
  try {
    await mapIn(document.getElementById('fz-map'), st.center, 13);
    fitAround(st.center);
    meMarker(st.center.here ? st.center : null);
    watchView(() => reload());
  } catch { document.getElementById('fz-map').innerHTML = '<p class="muted center" style="padding-top:40%">Map unavailable</p>'; }
  document.getElementById('fz-loc').onclick = async () => {
    const h = await whereAmI();
    if (!h) return toast('Location not allowed. You can still use your home address.');
    st.center = h; fitAround(h); meMarker(h); reload();
  };
  bindChips(reload);
  reload();
}

// ---------- route ----------
function pointInput(i, p, n) {
  const { esc } = ctx;
  const label = i === 0 ? 'From' : i === n - 1 ? 'To' : `Stop ${i}`;
  return `<div class="rpt"><span class="rl">${label}</span><div class="fld"><input data-i="${i}" value="${esc(p?.label || '')}" placeholder="Start typing an address" autocomplete="off"></div>
    <button type="button" class="qpick" data-pick="${i}" aria-label="Choose a saved place" aria-haspopup="listbox" aria-expanded="false">★</button>
    ${i > 0 && i < n - 1 ? `<button class="x" data-del="${i}" aria-label="Remove stop">✕</button>` : '<span></span>'}</div>`;
}
async function routeTab() {
  const { esc, toast, api } = ctx;
  const fz = document.getElementById('fz');
  if (!st.points.length) st.points = [st.home ? { ...st.home } : { label: '' }, { label: '' }];
  const quick = [{ label: 'My location', here: true }, ...st.places.map((p) => ({ label: p.name, sub: p.address, lat: p.lat, lng: p.lng }))];
  const draw = () => {
    fz.innerHTML = `<div class="card rform profile">
        ${st.points.map((p, i) => pointInput(i, p, st.points.length)).join('')}
        <div class="row" style="gap:8px;margin-top:10px"><button class="btn small light" id="addstop">+ Add a stop</button><button class="btn small" id="go">Show fuel along the route</button></div>
      </div><div id="rres"></div>`;
    fz.querySelectorAll('input[data-i]').forEach((el) => {
      const i = Number(el.dataset.i);
      el.addEventListener('focus', () => (st.focus = i));
      el.addEventListener('input', () => { st.points[i] = { label: el.value }; });
      attachAutocomplete(el, (x) => { st.points[i] = { label: x.full ? x.full.replace(/, Australia$/, '') : [x.line, x.suburb].filter(Boolean).join(', '), lat: x.lat, lng: x.lng }; draw(); });
    });
    fz.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => { st.points.splice(Number(b.dataset.del), 1); draw(); }));
    fz.querySelector('#addstop').onclick = () => { if (st.points.length >= 7) return toast('Up to 5 stops'); st.points.splice(st.points.length - 1, 0, { label: '' }); draw(); };
    // Saved-place picker: a ★ button beside each field opens a small menu (My location first).
    const closePick = () => { fz.querySelectorAll('.qp-list').forEach((m) => m.remove()); fz.querySelectorAll('.qpick').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-expanded', 'false'); }); };
    fz.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      const at = Number(b.dataset.pick);
      const open = b.classList.contains('on');
      closePick();
      if (open) return;
      b.classList.add('on'); b.setAttribute('aria-expanded', 'true');
      const menu = document.createElement('div');
      menu.className = 'ac-list qp-list';
      menu.setAttribute('role', 'listbox');
      menu.innerHTML = quick.map((q, k) => `<button type="button" role="option" data-q="${k}"><b>${q.here ? '📍' : '★'} ${esc(q.label)}</b>${q.sub ? `<span>${esc(q.sub)}</span>` : ''}</button>`).join('')
        + (st.places.length ? '' : '<div class="ac-by" style="text-align:left">No saved places yet. Add them in Profile → Save more on Fuel.</div>');
      b.closest('.rpt').appendChild(menu);
      menu.querySelectorAll('[data-q]').forEach((o) => (o.onclick = (ev) => {
        ev.stopPropagation();
        const qv = quick[Number(o.dataset.q)];
        closePick();
        const fill = (pt) => { st.points[at] = pt; st.focus = null; draw(); };
        if (qv.here) navigator.geolocation?.getCurrentPosition((p) => fill({ label: 'My location', lat: p.coords.latitude, lng: p.coords.longitude }), () => toast('Location not allowed'));
        else fill({ label: qv.label, lat: qv.lat, lng: qv.lng });
      }));
    }));
    if (!st.pickOutside) {
      st.pickOutside = true;
      document.addEventListener('click', (e) => {
        if (e.target.closest?.('.qp-list, .qpick')) return;
        document.querySelectorAll('.qp-list').forEach((m) => m.remove());
        document.querySelectorAll('.qpick.on').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-expanded', 'false'); });
      });
    }
    fz.querySelector('#go').onclick = go;
  };
  const go = async () => {
    if (st.points.some((p) => !p.lat)) return toast('Pick each place from the suggestions');
    const res = document.getElementById('rres');
    res.innerHTML = shell('');
    document.getElementById('fz').classList.toggle('as-list', st.list);
    document.getElementById('fz-info').textContent = 'Working out the route…';
    let route;
    try { route = await computeRoute(st.points); } catch (e) { document.getElementById('fz-info').textContent = e.message; return; }
    st.route = route;
    st.routeView = 'route'; // 'route': stations along the route · 'here': every station in the map area (after ➤)
    const reload = async (force) => {
      const seq = ++vw.seq;
      const info = document.getElementById('fz-info'); if (!info) return;
      if (force) { memo.clear(); gcache.clear(); gsearch.length = 0; }
      try {
        if (st.routeView === 'here') {
          info.textContent = 'Loading prices…';
          const list = await stationsIn((vw.user && viewArea()) || nearArea(st.me));
          if (seq !== vw.seq) return;
          render(list, st.me);
          info.innerHTML = `Around you, in the map area. ${info.innerHTML}`;
        } else {
          info.textContent = 'Finding stations along the route…';
          const list = await alongRoute(route, st.corridor);
          if (seq !== vw.seq) return;
          render(list, null);
        }
      } catch (e) { if (seq === vw.seq) info.textContent = e.message; }
      document.querySelectorAll('.fchips').forEach((c) => c.outerHTML = chipsBar());
      bindChips(reload);
    };
    try {
      await mapIn(document.getElementById('fz-map'), route.path[0], 12);
      fitRoute(route.path);
      gm.line = new google.maps.Polyline({ map: gm.map, path: route.path, strokeColor: '#5B2BE0', strokeOpacity: 0.85, strokeWeight: 5 });
      watchView(() => { if (st.routeView === 'here') reload(); });
      whereAmI().then((h) => { if (h && gm) { st.me = h; meMarker(h); } }); // blue dot for where you are now
    } catch {}
    // ➤ jumps to where you are and shows every price around you (the route stays drawn); ↺ Whole route goes back.
    document.getElementById('fz-loc').onclick = async () => {
      const h = await whereAmI();
      if (!h) return toast('Location not allowed');
      st.me = h; meMarker(h); st.routeView = 'here'; fitAround(h); reload();
    };
    res.insertAdjacentHTML('afterbegin', `<p class="small" style="margin:12px 0 6px">${route.km.toFixed(1)} km · about ${route.mins} min drive
      <button class="btn small light" id="saveroute" style="margin-left:8px">★ Save route</button></p>`);
    document.getElementById('saveroute').onclick = () => saveRoute();
    bindChips(reload);
    reload();
  };
  const saveRoute = () => {
    const close = ctx.sheet(`<h3>Save this route</h3><div class="fld profile"><input id="rn" maxlength="30" placeholder="Name, e.g. To work"></div><p style="margin-top:12px"><button class="btn block" id="rs">Save</button></p>`, (s) => {
      s.querySelector('#rs').onclick = async () => {
        const name = s.querySelector('#rn').value.trim();
        if (!name) return;
        const routes = [...st.routes.filter((r) => r.name !== name), { name, points: st.points.map((p) => ({ label: p.label, lat: p.lat, lng: p.lng })) }].slice(-10);
        try {
          const cur = await api('/api/household');
          const fuelKeys = ['vehicles', 'fuel_brands', 'fuel_discounts', 'places'];
          const answers = Object.fromEntries(fuelKeys.filter((k) => cur.answers[k] !== undefined).map((k) => [k, cur.answers[k]]));
          await api('/api/household/fuel', { method: 'PUT', body: { answers: { ...answers, routes } } });
          st.routes = routes; ctx.profileChanged?.(); close(); toast('Route saved');
        } catch (e) { toast(e.message); }
      };
    });
  };
  draw();
  if (st.points.every((p) => p.lat) && st.points.length >= 2 && st.autoGo) { st.autoGo = false; go(); }
}

function savedTab() {
  const { esc } = ctx;
  const fz = document.getElementById('fz');
  fz.innerHTML = `<h2 class="sec-title">Saved places</h2>
    ${st.places.length ? st.places.map((p, i) => `<div class="card srow"><div><b>${esc(p.name)}</b><small>${esc(p.address || '')}</small></div>
      <div class="row" style="gap:6px"><button class="btn small light" data-near="${i}">Prices near</button><button class="btn small light" data-from="${i}">Route from</button></div></div>`).join('')
      : '<p class="small muted">No saved places yet.</p>'}
    <p><a class="btn small light" href="#/profile/fuel">Add or rename places</a></p>
    <h2 class="sec-title">Saved routes</h2>
    ${st.routes.length ? st.routes.map((r, i) => `<div class="card srow"><div><b>${esc(r.name)}</b><small>${r.points.map((p) => esc(p.label.split(',')[0])).join(' → ')}</small></div>
      <div class="row" style="gap:6px"><button class="btn small" data-route="${i}">Show prices</button><button class="btn small danger" data-delr="${i}" aria-label="Delete route">✕</button></div></div>`).join('')
      : '<p class="small muted">No saved routes yet. Plan one in Route and tap ★ Save route.</p>'}`;
  fz.querySelectorAll('[data-near]').forEach((b) => (b.onclick = () => { const p = st.places[Number(b.dataset.near)]; st.pending = { lat: p.lat, lng: p.lng, label: p.name }; window.fwGo('#/fuel?tab=near', { replace: true }); }));
  fz.querySelectorAll('[data-from]').forEach((b) => (b.onclick = () => { const p = st.places[Number(b.dataset.from)]; st.points = [{ label: p.name, lat: p.lat, lng: p.lng }, { label: '' }]; window.fwGo('#/fuel?tab=route', { replace: true }); }));
  fz.querySelectorAll('[data-route]').forEach((b) => (b.onclick = () => { st.points = st.routes[Number(b.dataset.route)].points.map((p) => ({ ...p })); st.autoGo = true; window.fwGo('#/fuel?tab=route', { replace: true }); }));
  fz.querySelectorAll('[data-delr]').forEach((b) => (b.onclick = async () => {
    const routes = st.routes.filter((_, i) => i !== Number(b.dataset.delr));
    const cur = await ctx.api('/api/household');
    const answers = Object.fromEntries(['vehicles', 'fuel_brands', 'fuel_discounts', 'places'].filter((k) => cur.answers[k] !== undefined).map((k) => [k, cur.answers[k]]));
    await ctx.api('/api/household/fuel', { method: 'PUT', body: { answers: { ...answers, routes } } });
    st.routes = routes; ctx.profileChanged?.(); savedTab();
  }));
}
