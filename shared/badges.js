// Badges, points and check-ins (phase 1, agreed 4 Dec). Design: "Fair Whack 荣誉勋章成就体系方案" doc + Style D icons.
//
// Every badge is worked out from what the person already did in the app (list, alerts, shares, chats, price reports),
// so existing testers get the badges they have already earned the first time they open the app. Only a few things
// come from the app itself (POST /api/badges/event): Home Screen install, Fuel/Bills visits, profile at 80%.
//
// Points (doc part 5): one-off 20, levels 10 / 30 / 80 / 200, limited 100, hidden 50.
// Check-in: 2 a day, +20 for each 7 days in a row, +30 / +60 / +100 / +250 at 4 / 8 / 12 / 26 weeks in a row
// (a week counts when the app is opened Wednesday to Friday, after the new specials).
// Points only unlock member levels and perks: never cash.
import { listCatOf } from './home.js';

export const TIER_NAMES = ['', 'Bronze', 'Silver', 'Gold', 'Legend'];
export const TIER_POINTS = [0, 10, 30, 80, 200];
export const KIND_POINTS = { once: 20, limited: 100, hidden: 50 };
export const CHECKIN_POINTS = 2;
export const STREAK7_POINTS = 20;
export const WEEK_BONUS = { 4: 30, 8: 60, 12: 100, 26: 250 };
// Member levels from points (provisional, 4 Dec).
export const LEVELS = [['Member', 0], ['Bronze', 200], ['Silver', 600], ['Gold', 1500], ['Legend', 4000]];
// Founding Member: everyone who joined during the beta and the first month after launch.
export const FOUNDING_UNTIL = '2027-02-01T00:00:00Z';
export const VIS = ['everyone', 'friends', 'me'];
const EVENT_KINDS = ['pwa', 'fuel', 'route', 'bills', 'profile80'];
const PET_STORES = ['petbarn', 'petstock', 'petcircle', 'peto'];
const GROCERY_STORES = ['woolworths', 'coles', 'aldi', 'costco'];
const ELECTRONICS_STORES = ['jbhifi', 'thegoodguys', 'harveynorman'];

// kind: once | tier | limited | hidden. shape (Style D): coin = one-off, medal = levels, trophy = limited,
// bag = brand member, gift = hidden. soon: shown, but not earnable yet (needs a later phase).
export const BADGES = [
  { id: 'gday_mate', series: 'Getting started', name: "G'day Mate", kind: 'once', shape: 'coin', icon: 'smile', line: 'Welcome aboard. Let’s save some dollars.', metric: 'always' },
  { id: 'first_snag', series: 'Getting started', name: 'First Snag', kind: 'once', shape: 'coin', icon: 'snag', line: 'Your first item on the list. Snagged it!', metric: 'itemsAny', how: 'Add your first item to My List' },
  { id: 'alert_ready', series: 'Getting started', name: 'Alert Ready', kind: 'once', shape: 'coin', icon: 'bell', line: 'You’ll hear it first when the price drops.', metric: 'alertSet', how: 'Turn on a ❤️ alert for an item' },
  { id: 'home_screen_hero', series: 'Getting started', name: 'Home Screen Hero', kind: 'once', shape: 'coin', icon: 'phone', line: 'Fair Whack, right on your home screen.', metric: 'pwa', how: 'Add Fair Whack to your Home Screen and open it from there' },
  { id: 'know_your_mob', series: 'Getting started', name: 'Know Your Mob', kind: 'once', shape: 'coin', icon: 'idcard', line: 'Profile 80% done. Smarter picks ahead.', metric: 'profile80', how: 'Fill in your profile to 80%' },
  { id: 'list_legend', series: 'List Builder', name: 'List Legend', kind: 'tier', shape: 'medal', icon: 'list', line: 'A list this good deserves a medal.', metric: 'items', steps: [10, 30, 60, 100], unit: 'items on My List' },
  { id: 'category_collector', series: 'List Builder', name: 'Category Collector', kind: 'tier', shape: 'medal', icon: 'grid', line: 'Your list covers more and more of life.', metric: 'categories', steps: [3, 5, 8], unit: 'categories on My List' },
  { id: 'wednesday_warrior', series: 'Bargain Hunter', name: 'Wednesday Warrior', kind: 'tier', shape: 'medal', icon: 'cal', line: 'Back every week when the new specials drop.', metric: 'bestWeeks', steps: [4, 8, 12, 26], unit: 'weeks in a row' },
  { id: 'patience_pays', series: 'Bargain Hunter', name: 'Patience Pays', kind: 'tier', shape: 'medal', icon: 'clock', line: 'You waited, and the price came down.', metric: 'patience', steps: [1, 5, 15, 40], unit: 'target prices caught' },
  { id: 'servo_sleuth', series: 'Save More', name: 'Servo Sleuth', kind: 'tier', shape: 'medal', icon: 'fuel', line: 'Always knows where the cheap fuel is.', metric: 'fuelDays', steps: [5, 50, 100, 200], unit: 'days checking fuel' },
  { id: 'road_tripper', series: 'Save More', name: 'Road Tripper', kind: 'once', shape: 'coin', icon: 'road', line: 'Planned a trip past the cheapest servos.', metric: 'route', how: 'Plan a route in Fuel' },
  { id: 'bill_buster', series: 'Save More', name: 'Bill Buster', kind: 'once', shape: 'coin', icon: 'bolt', line: 'Checked your power and gas for a better deal.', metric: 'bills', how: 'Answer the Bills questions and see your savings' },
  { id: 'shout_a_mate', series: 'Good Mate', name: 'Shout a Mate', kind: 'tier', shape: 'medal', icon: 'share', line: 'Your shared deals keep your mates saving.', metric: 'shareOpens', steps: [1, 10, 50, 100], unit: 'shares opened by friends' },
  { id: 'good_mate', series: 'Good Mate', name: 'Good Mate', kind: 'tier', shape: 'medal', icon: 'users', line: 'Brought your mates along to Fair Whack.', metric: 'invites', steps: [1, 3, 10, 25], unit: 'friends who joined and stayed a week' },
  { id: 'trendsetter', series: 'Good Mate', name: 'Trendsetter', kind: 'tier', shape: 'medal', icon: 'flame', line: 'Your finds end up on your mates’ lists.', metric: 'friendAdds', steps: [5, 20, 50, 100], unit: 'shares added to friends’ lists' },
  { id: 'matchmaker', series: 'Good Mate', name: 'Matchmaker', kind: 'once', shape: 'coin', icon: 'link', line: 'Introduced two mates who now save together.', metric: 'matchmaker', how: 'Recommend a friend to another friend, and they become friends' },
  { id: 'group_gaffer', series: 'Good Mate', name: 'Group Gaffer', kind: 'once', shape: 'coin', icon: 'chats', line: 'Runs the group chat where the deals land.', metric: 'groupGaffer', how: 'Start a group where 3 or more people chat' },
  { id: 'family_captain', series: 'Good Mate', name: 'Family Captain', kind: 'once', shape: 'coin', icon: 'house', line: 'Keeps the whole household’s list on track.', soon: 'Coming with family lists' },
  { id: 'fair_dinkum_detective', series: 'Fair Dinkum', name: 'Fair Dinkum Detective', kind: 'tier', shape: 'medal', icon: 'detective', line: 'Spotted a wrong price and helped fix it.', metric: 'priceFixes', steps: [1, 5, 20, 50], unit: 'wrong prices confirmed' },
  { id: 'same_same_spotter', series: 'Fair Dinkum', name: 'Same-Same Spotter', kind: 'tier', shape: 'medal', icon: 'notsame', line: 'Knows when “the same” isn’t the same.', metric: 'notSame', steps: [1, 10, 50, 100], unit: '“not the same” reports confirmed' },
  { id: 'brand_fan', series: 'Brand Insider', name: 'Brand Fan', kind: 'tier', shape: 'bag', icon: 'star', line: 'Follows the brands you love.', steps: [5, 10, 30, 50], soon: 'After public launch' },
  { id: 'insider_deal', series: 'Brand Insider', name: 'Insider Deal', kind: 'once', shape: 'bag', icon: 'tag', line: 'Your first buy through Your Brands, Your Deals.', soon: 'After public launch' },
  { id: 'true_blue_regular', series: 'Brand Insider', name: 'True Blue Regular', kind: 'tier', shape: 'bag', icon: 'repeat', line: 'Keeps coming back to a favourite brand.', steps: [1, 5, 10, 20], soon: 'After public launch' },
  { id: 'founding_member', series: 'Limited edition', name: 'Founding Member', kind: 'limited', shape: 'trophy', icon: 'sprout', line: 'Here from the very start. Legend.', metric: 'founding', how: 'Joined during the beta or the first month' },
  { id: 'night_owl', series: 'Hidden', name: 'Night Owl', kind: 'hidden', shape: 'gift', icon: 'owl', line: 'Shopping lists at midnight? Respect.', metric: 'nightOwl' },
  { id: 'sausage_sizzle', series: 'Hidden', name: 'Sausage Sizzle', kind: 'hidden', shape: 'gift', icon: 'grill', line: 'A Bunnings run and a snag. True blue weekend.', metric: 'sausage' },
  { id: 'pet_parent', series: 'Hidden', name: 'Pet Parent', kind: 'hidden', shape: 'gift', icon: 'paw', line: 'Your pets eat well, for less.', metric: 'pets' },
  { id: 'full_house', series: 'Hidden', name: 'Full House', kind: 'hidden', shape: 'gift', icon: 'layers', line: 'Groceries, tech, pets and tools on one list.', metric: 'fullHouse' },
];
const BY_ID = new Map(BADGES.map((b) => [b.id, b]));

// ---------- Melbourne calendar ----------
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit' });
const hourFmt = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', hour: 'numeric', hourCycle: 'h23' });
export const melDay = (d = new Date()) => dayFmt.format(new Date(d));
const melHour = (iso) => Number(hourFmt.format(new Date(iso)));
const dayNum = (day) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86400000);
const numDay = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
// Weeks run Wednesday to Tuesday (1970-01-07 was a Wednesday, day 6). A week counts when opened Wed, Thu or Fri.
const weekOf = (n) => Math.floor((n - 6) / 7);
const wedToFri = (n) => ((n - 6) % 7 + 7) % 7 <= 2;

/** Day streak, week streak and the bonus awards (with stable refs) from the days the app was opened. */
export function streaks(days, today = melDay()) {
  const nums = [...new Set(days)].map(dayNum).sort((a, b) => a - b);
  const awards = [];
  let run = 0, prev = null;
  for (const n of nums) {
    run = prev !== null && n === prev + 1 ? run + 1 : 1;
    prev = n;
    if (run % 7 === 0) awards.push({ ref: `d7:${numDay(n)}`, pts: STREAK7_POINTS, kind: 'streak7' });
  }
  const t = dayNum(today);
  const set = new Set(nums);
  let dayStreak = 0;
  for (let n = set.has(t) ? t : t - 1; set.has(n); n--) dayStreak++;
  const weeks = [...new Set(nums.filter(wedToFri).map(weekOf))].sort((a, b) => a - b);
  let wrun = 0, wprev = null, bestWeeks = 0;
  for (const w of weeks) {
    wrun = wprev !== null && w === wprev + 1 ? wrun + 1 : 1;
    wprev = w;
    bestWeeks = Math.max(bestWeeks, wrun);
    if (WEEK_BONUS[wrun]) awards.push({ ref: `w${wrun}:${w}`, pts: WEEK_BONUS[wrun], kind: 'week' });
  }
  const cw = weekOf(t);
  const wset = new Set(weeks);
  let weekStreak = 0;
  for (let w = wset.has(cw) ? cw : cw - 1; wset.has(w); w--) weekStreak++;
  return { dayStreak, weekStreak, bestWeeks, awards };
}

export const levelOf = (pts) => {
  let i = 0;
  while (i + 1 < LEVELS.length && pts >= LEVELS[i + 1][1]) i++;
  const next = LEVELS[i + 1];
  return { name: LEVELS[i][0], index: i, points: pts, from: LEVELS[i][1], next: next ? next[0] : null, nextAt: next ? next[1] : null };
};

/** Level reached (0 = none) for a badge at a value. */
export function tierFor(b, v) {
  if (b.kind !== 'tier') return v ? 0 : -1; // one-off kinds: 0 = unlocked, -1 = not yet
  let t = 0;
  (b.steps || []).forEach((s, i) => { if (v >= s) t = i + 1; });
  return t;
}

export function registerBadgeRoutes(d) {
  const { route, json, HttpError, body, nowIso } = d;
  const all = async (env, sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results || [];
  const one = async (env, sql, ...args) => (await env.DB.prepare(sql).bind(...args).first()) || {};

  /** Every query the badge page needs, sent to the database in ONE round trip (8 Dec speed-up: was ~20 one after another). */
  const READS = [
    ['items', `SELECT li.created_at, li.alert_mode, li.category AS picked, rp.retailer, rp.category, rp.name
        FROM list_items li JOIN lists l ON l.id = li.list_id LEFT JOIN retailer_product rp ON rp.id = li.product_id WHERE l.user_id = ?1`],
    ['events', 'SELECT kind, COUNT(*) AS n FROM user_events WHERE user_id = ?1 GROUP BY kind'],
    ['days', 'SELECT day FROM user_checkins WHERE user_id = ?1'],
    ['pushes', `SELECT DISTINCT pl.product_id, pl.sent_at FROM push_log pl
        JOIN list_items li ON li.product_id = pl.product_id AND li.alert_mode = 'target' JOIN lists l ON l.id = li.list_id AND l.user_id = pl.user_id
        WHERE pl.user_id = ?1`],
    ['counts', `SELECT
        (SELECT COUNT(*) FROM shares WHERE from_user = ?1 AND seen_at IS NOT NULL)
          + (SELECT COUNT(*) FROM share_link_views WHERE owner_id = ?1 AND user_id != owner_id) AS shareOpens,
        (SELECT COUNT(DISTINCT from_user || '|' || COALESCE(product_id, '')) FROM chat_messages WHERE to_user = ?1 AND kind = 'added')
          + (SELECT COALESCE(SUM(friend_adds), 0) FROM share_links WHERE user_id = ?1) AS friendAdds,
        (SELECT COUNT(*) FROM chat_messages m JOIN friendships f
            ON f.pair = CASE WHEN m.to_user < m.contact_id THEN m.to_user || '|' || m.contact_id ELSE m.contact_id || '|' || m.to_user END
            AND f.status = 'accepted'
          WHERE m.from_user = ?1 AND m.kind = 'contact' AND m.contact_id IS NOT NULL) AS matchmaker,
        (SELECT COUNT(*) FROM chat_groups g WHERE g.created_by = ?1 AND
          (SELECT COUNT(DISTINCT m.from_user) FROM chat_messages m WHERE m.pair = 'g:' || g.id AND m.kind IN ('text', 'product') AND m.deleted_at IS NULL) >= 3) AS groupGaffer,
        (SELECT COUNT(*) FROM price_reports WHERE user_id = ?1 AND status = 'fixed') AS priceFixes,
        (SELECT COUNT(*) FROM match_candidate WHERE reported_by = ?1 AND status = 'rejected') AS notSame,
        (SELECT COALESCE(SUM(pts), 0) FROM points_ledger WHERE user_id = ?1) AS points`],
    ['invited', 'SELECT created_at, last_active_at FROM users WHERE referred_by = ?1'],
    ['unlocked', 'SELECT badge_id, tier, unlocked_at, seen_at FROM badge_unlocks WHERE user_id = ?1'],
    ['prefs', 'SELECT badge_id, vis, pinned_at FROM badge_prefs WHERE user_id = ?1'],
    ['ledger', "SELECT ref FROM points_ledger WHERE user_id = ?1 AND kind IN ('streak7', 'week')"],
  ];

  async function readAll(env, id) {
    const res = await env.DB.batch(READS.map(([, sql]) => env.DB.prepare(sql).bind(id)));
    const out = {};
    READS.forEach(([k], i) => { out[k] = res[i]?.results || []; });
    return out;
  }

  /** Every number the badges look at, for one person, from the rows readAll() fetched. */
  function stats(user, r) {
    const items = r.items;
    const c = r.counts[0] || {};
    const dayAgo = Date.now() - 24 * 3600000;
    const cats = new Set(items.map((x) => listCatOf(x.picked, x.category)).filter((x) => x && x !== 'Other'));
    const stores = new Set(items.map((x) => x.retailer));
    const has = (list) => list.some((x) => stores.has(x));
    const events = new Map(r.events.map((e) => [e.kind, e.n]));
    const days = r.days.map((x) => x.day);
    const st = streaks(days);
    const daySet = new Set(days.map(dayNum));
    // Patience Pays: an alert for a target-price item went out, and the app was opened within 2 days of it.
    const patience = r.pushes.filter((p) => { const n = dayNum(melDay(p.sent_at)); return daySet.has(n) || daySet.has(n + 1) || daySet.has(n + 2); }).length;
    const invites = r.invited.filter((u) => u.last_active_at && Date.parse(u.last_active_at) - Date.parse(u.created_at) >= 7 * 86400000).length;
    return {
      always: 1,
      itemsAny: items.length,
      items: items.filter((x) => Date.parse(x.created_at) <= dayAgo).length, // held for a day: adding and removing doesn't count
      alertSet: items.some((x) => x.alert_mode && x.alert_mode !== 'off') ? 1 : 0,
      categories: cats.size,
      pwa: events.has('pwa') ? 1 : 0,
      profile80: events.has('profile80') ? 1 : 0,
      fuelDays: events.get('fuel') || 0,
      route: events.has('route') ? 1 : 0,
      bills: events.has('bills') ? 1 : 0,
      bestWeeks: st.bestWeeks,
      patience,
      shareOpens: c.shareOpens || 0, invites, friendAdds: c.friendAdds || 0,
      matchmaker: c.matchmaker ? 1 : 0, groupGaffer: c.groupGaffer ? 1 : 0, priceFixes: c.priceFixes || 0, notSame: c.notSame || 0,
      founding: user.created_at && user.created_at < FOUNDING_UNTIL ? 1 : 0,
      nightOwl: items.some((x) => { const h = melHour(x.created_at); return h >= 23 || h < 3; }) ? 1 : 0,
      sausage: stores.has('bunnings') && items.some((x) => GROCERY_STORES.includes(x.retailer) && /sausage|snag/i.test(x.name || '')) ? 1 : 0,
      pets: items.filter((x) => PET_STORES.includes(x.retailer) || listCatOf(x.picked, x.category) === 'Pets').length >= 10 ? 1 : 0,
      fullHouse: has(GROCERY_STORES) && has(ELECTRONICS_STORES) && has(PET_STORES) && stores.has('bunnings') ? 1 : 0,
      _streak: st,
    };
  }

  /** Works out every badge, saves new unlocks and points (one more round trip, only when something is new). */
  async function sync(env, user) {
    const r = await readAll(env, user.id);
    const s = stats(user, r);
    const unlocked = r.unlocked;
    const have = new Set(unlocked.map((u) => `${u.badge_id}:${u.tier}`));
    const awarded = new Set(r.ledger.map((x) => x.ref));
    const now = nowIso();
    const writes = [];
    let points = (r.counts[0] || {}).points || 0;
    for (const b of BADGES) {
      if (b.soon || !b.metric) continue;
      const t = tierFor(b, s[b.metric] || 0);
      const reached = b.kind === 'tier' ? Array.from({ length: t }, (_, i) => i + 1) : t === 0 ? [0] : [];
      for (const tier of reached) {
        if (have.has(`${b.id}:${tier}`)) continue;
        have.add(`${b.id}:${tier}`);
        unlocked.push({ badge_id: b.id, tier, unlocked_at: now, seen_at: null });
        const pts = b.kind === 'tier' ? TIER_POINTS[tier] : KIND_POINTS[b.kind];
        points += pts;
        writes.push(env.DB.prepare('INSERT OR IGNORE INTO badge_unlocks (user_id, badge_id, tier, unlocked_at) VALUES (?, ?, ?, ?)').bind(user.id, b.id, tier, now));
        writes.push(env.DB.prepare('INSERT OR IGNORE INTO points_ledger (user_id, ref, pts, kind, created_at) VALUES (?, ?, ?, ?, ?)').bind(user.id, `badge:${b.id}:${tier}`, pts, 'badge', now));
      }
    }
    for (const a of s._streak.awards) {
      if (awarded.has(a.ref)) continue;
      points += a.pts;
      writes.push(env.DB.prepare('INSERT OR IGNORE INTO points_ledger (user_id, ref, pts, kind, created_at) VALUES (?, ?, ?, ?, ?)').bind(user.id, a.ref, a.pts, a.kind, now));
    }
    if (writes.length) await env.DB.batch(writes);
    const prefs = new Map(r.prefs.map((p) => [p.badge_id, p]));
    return { s, unlocked, prefs, points };
  }

  /** One badge as the app shows it to its owner. */
  function view(b, s, unlocked, prefs) {
    const mine = unlocked.filter((u) => u.badge_id === b.id);
    const top = mine.reduce((m, u) => (u.tier >= (m?.tier ?? -1) ? u : m), null);
    const lit = !!top;
    const hiddenLocked = b.kind === 'hidden' && !lit;
    const value = b.metric ? s[b.metric] || 0 : 0;
    const tier = lit ? top.tier : -1;
    const steps = b.steps || [];
    const cur = Math.max(tier, 0);
    const next = b.kind === 'tier' && cur < steps.length ? { tier: cur + 1, at: steps[cur], name: TIER_NAMES[cur + 1] } : null;
    const p = prefs.get(b.id);
    return {
      id: b.id, series: b.series, kind: b.kind, shape: b.shape,
      name: hiddenLocked ? '???' : b.name,
      icon: hiddenLocked ? 'q' : b.icon,
      line: hiddenLocked ? 'Keep exploring. Some badges are a surprise.' : b.line,
      how: hiddenLocked ? null : b.how || (b.unit ? `${steps.join(' / ')} ${b.unit}` : null),
      soon: b.soon || null,
      lit, tier, tierName: tier > 0 ? TIER_NAMES[tier] : null, maxTier: steps.length,
      value: hiddenLocked ? null : value,
      next: hiddenLocked ? null : next,
      unit: b.unit || null,
      unlockedAt: top ? top.unlocked_at : null,
      vis: p?.vis || 'friends',
      pinned: !!p?.pinned_at,
      pinnedAt: p?.pinned_at || null,
    };
  }

  function showcaseOf(list) {
    const lit = list.filter((b) => b.lit);
    const pinned = lit.filter((b) => b.pinned).sort((a, b) => (a.pinnedAt < b.pinnedAt ? -1 : 1));
    if (pinned.length) return pinned.slice(0, 3);
    // Nothing pinned: the highest levels, newest first.
    return [...lit].sort((a, b) => (b.tier - a.tier) || (a.unlockedAt < b.unlockedAt ? 1 : -1)).slice(0, 3);
  }

  async function full(env, user) {
    const { s, unlocked, prefs, points } = await sync(env, user);
    const badges = BADGES.map((b) => view(b, s, unlocked, prefs));
    const fresh = unlocked.filter((u) => !u.seen_at).map((u) => {
      const b = BY_ID.get(u.badge_id);
      return { id: u.badge_id, tier: u.tier, tierName: u.tier ? TIER_NAMES[u.tier] : null, points: b.kind === 'tier' ? TIER_POINTS[u.tier] : KIND_POINTS[b.kind] };
    });
    return {
      badges,
      showcase: showcaseOf(badges).map((b) => b.id),
      total: BADGES.length,
      litCount: badges.filter((b) => b.lit).length,
      points,
      level: levelOf(points),
      streak: { days: s._streak.dayStreak, weeks: s._streak.weekStreak },
      fresh,
    };
  }

  route('GET', '/api/badges', async ({ env, user }) => json(await full(env, user)));

  // Opening the app: today's check-in (2 points), then any badges just earned.
  route('POST', '/api/badges/checkin', async ({ env, user }) => {
    const day = melDay();
    const r = await env.DB.prepare('INSERT OR IGNORE INTO user_checkins (user_id, day) VALUES (?, ?)').bind(user.id, day).run();
    const first = !!(r.meta?.changes ?? r.changes);
    if (first) await env.DB.prepare('INSERT OR IGNORE INTO points_ledger (user_id, ref, pts, kind, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(user.id, `day:${day}`, CHECKIN_POINTS, 'checkin', nowIso()).run();
    const f = await full(env, user);
    return json({ checkedIn: first, day, ...f });
  });

  route('POST', '/api/badges/event', async ({ env, user, request }) => {
    const b = await body(request);
    const kind = String(b.kind || '');
    if (!EVENT_KINDS.includes(kind)) throw new HttpError(400, 'Unknown event');
    await env.DB.prepare('INSERT OR IGNORE INTO user_events (user_id, kind, day) VALUES (?, ?, ?)').bind(user.id, kind, melDay()).run();
    return json({ ok: true });
  });

  // The "Badge unlocked" pop-up was shown.
  route('POST', '/api/badges/seen', async ({ env, user, request }) => {
    const b = await body(request);
    const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter((x) => BY_ID.has(x)).slice(0, 50);
    if (ids.length) await env.DB.prepare(`UPDATE badge_unlocks SET seen_at = ? WHERE user_id = ? AND seen_at IS NULL AND badge_id IN (${ids.map(() => '?').join(',')})`)
      .bind(nowIso(), user.id, ...ids).run();
    else if (b.all) await env.DB.prepare('UPDATE badge_unlocks SET seen_at = ? WHERE user_id = ? AND seen_at IS NULL').bind(nowIso(), user.id).run();
    return json({ ok: true });
  });

  // Who can see a badge (everyone | friends | me), and pin / unpin it to the showcase (3 at most).
  route('PUT', '/api/badges/:id/prefs', async ({ env, user, request, params }) => {
    const b = BY_ID.get(params.id);
    if (!b) throw new HttpError(404, 'No such badge');
    const x = await body(request);
    const cur = await one(env, 'SELECT vis, pinned_at FROM badge_prefs WHERE user_id = ? AND badge_id = ?', user.id, b.id);
    const vis = x.vis !== undefined ? String(x.vis) : cur.vis || 'friends';
    if (!VIS.includes(vis)) throw new HttpError(400, 'Choose everyone, friends or only me');
    let pinned = cur.pinned_at || null;
    if (x.pinned !== undefined) {
      if (x.pinned && !pinned) {
        const lit = await one(env, 'SELECT 1 AS ok FROM badge_unlocks WHERE user_id = ? AND badge_id = ?', user.id, b.id);
        if (!lit.ok) throw new HttpError(400, 'Unlock this badge first');
        const n = (await one(env, 'SELECT COUNT(*) AS n FROM badge_prefs WHERE user_id = ? AND pinned_at IS NOT NULL', user.id)).n;
        if (n >= 3) throw new HttpError(400, 'You can pin 3 badges. Unpin one first.');
        pinned = nowIso();
      } else if (!x.pinned) pinned = null;
    }
    await env.DB.prepare(`INSERT INTO badge_prefs (user_id, badge_id, vis, pinned_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id, badge_id) DO UPDATE SET vis = excluded.vis, pinned_at = excluded.pinned_at`).bind(user.id, b.id, vis, pinned).run();
    return json({ ok: true, vis, pinned: !!pinned });
  });

  // Someone else's badges: only those they let this person see (everyone, or friends when friends).
  route('GET', '/api/badges/user/:id', async ({ env, user, params }) => {
    const other = await one(env, 'SELECT id, name, created_at FROM users WHERE id = ?', params.id);
    if (!other.id) throw new HttpError(404, 'Not found');
    if (other.id === user.id) return json(await full(env, user));
    const pair = user.id < other.id ? `${user.id}|${other.id}` : `${other.id}|${user.id}`;
    const friend = !!(await one(env, "SELECT 1 AS ok FROM friendships WHERE pair = ? AND status = 'accepted'", pair)).ok;
    const unlocked = await all(env, 'SELECT badge_id, tier, unlocked_at FROM badge_unlocks WHERE user_id = ?', other.id);
    const prefs = new Map((await all(env, 'SELECT badge_id, vis, pinned_at FROM badge_prefs WHERE user_id = ?', other.id)).map((p) => [p.badge_id, p]));
    const seeable = (id) => { const v = prefs.get(id)?.vis || 'friends'; return v === 'everyone' || (v === 'friends' && friend); };
    const badges = BADGES.filter((b) => seeable(b.id)).map((b) => view(b, {}, unlocked, prefs)).filter((b) => b.lit)
      .map(({ value, next, how, unit, vis, ...rest }) => rest);
    return json({ user: { id: other.id, name: other.name }, badges, showcase: showcaseOf(badges).map((b) => b.id) });
  });

  return { sync, full };
}

/** Rows to delete when a tester is removed or merged away. */
export function badgeCleanup(db, id) {
  return ['badge_unlocks', 'badge_prefs', 'points_ledger', 'user_checkins', 'user_events']
    .map((t) => db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(id));
}
