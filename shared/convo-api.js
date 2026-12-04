// Chats, one API for 1:1 chats and group chats (3 Dec, evening). Registered from shared/api.js after the chat and
// group routes (uses their helpers on `d`). The app's Chats list and chat screens use these routes; the older
// /api/chats/:id and /api/groups/:id routes stay for older app versions.
//
// A chat is addressed by a key: a friend's user id ("u:…") for a 1:1 chat, or "g:<group id>" for a group.
//
// WhatsApp-style features agreed with Alvin:
//   - Long-press a message: react (👍 ❤️ 😂 😮 😢 🙏), reply (quote), copy, forward, edit (own text, 15 minutes),
//     delete for me / for everyone (own). Swipe a message right to reply.
//   - Ticks on my messages: ✓ sent, ✓✓ delivered (their app has fetched chats since), purple ✓✓ read
//     (groups: read by everyone; "Read by" lists who).
//   - "typing…", mute (8 hours / 1 week / always; @mentions still come through), pin up to 3 chats,
//     search across chats, @mentions in groups, a chat info page with every product shared in the chat ("Shared deals").
//   - Deleting a chat from the list (swipe left): 1:1 clears it for me; a group stays (I'm still a member) but its
//     history is cleared for me and it shows again with the next message. A "dissolved"/"removed" group row is deleted.
// Everything reads in as few database round trips as possible (queries run together), so chats open quickly.
const PAGE = 50;
const TEXT_MAX = 2000;
const EDIT_MS = 15 * 60e3;
const TYPING_MS = 7000;
const PIN_MAX = 3;
const SHARE_MAX = 10; // products shared at once from My List
const FOREVER = '9999-12-31T00:00:00.000Z';

import { cleanGif } from './giphy-api.js';

export function registerConvoRoutes(d) {
  const { route, json, HttpError, body, nowIso, uid, ensureSocial } = d;
  const pairOf = (x, y) => (x < y ? `${x}|${y}` : `${y}|${x}`);
  const isGroupKey = (k) => /^g:/.test(k);
  const qs = (n) => Array.from({ length: n }, () => '?').join(',');
  // A group's circle: the first two other members, those with a profile photo first (5 Dec).
  const facesFrom = (list, me) => list.filter((x) => x.id !== me).sort((a, b) => (b.avatar_v ? 1 : 0) - (a.avatar_v ? 1 : 0)).slice(0, 2).map((x) => ({ id: x.id, name: x.name }));
  // A sticker/GIF message keeps GIPHY's image in body as JSON ({ id, url, w, h, s: sticker?, t: title }).
  const gifOf = (b) => { try { const g = JSON.parse(b || ''); return g?.url ? { id: g.id, url: g.url, w: g.w, h: g.h, sticker: !!g.s, title: g.t || '' } : null; } catch { return null; } };
  const gifLabel = (b) => (gifOf(b)?.sticker === false ? '🎞️ GIF' : '✨ Sticker');
  const all = async (env, sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results;
  const one = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).first();

  const titleOf = (g, list, me) => {
    if (g.name) return g.name;
    const others = list.filter((u) => u.id !== me).map((u) => u.name);
    if (!others.length) return 'Just you';
    return others.length <= 3 ? others.join(', ') : `${others.slice(0, 3).join(', ')} +${others.length - 3}`;
  };

  /** Where I stand with each person (friends, request sent…), in one query. */
  async function statuses(env, me, ids) {
    const out = new Map(ids.map((id) => [id, id === me ? 'self' : 'none']));
    const others = ids.filter((id) => id !== me);
    if (!others.length) return out;
    for (const f of await all(env, `SELECT pair, status, requested_by, blocked_by FROM friendships WHERE pair IN (${qs(others.length)})`, ...others.map((id) => pairOf(me, id)))) {
      const id = f.pair.split('|').find((x) => x !== me);
      out.set(id, f.status === 'accepted' ? 'friends' : f.status === 'blocked' ? (f.blocked_by === me ? 'you_blocked' : 'none') : f.requested_by === me ? 'requested' : 'they_requested');
    }
    return out;
  }

  /**
   * Open a chat by key. 1:1: we must be friends. Group: I must be a member; if I was removed or it was dissolved,
   * { gone } says so. Returns { kind, key, pair, friend?, group?, members, floor } — floor: I only see messages after it.
   */
  async function open(env, me, key) {
    if (isGroupKey(key)) {
      const gid = key.slice(2), pair = key;
      const [g, list, mine] = await Promise.all([
        one(env, 'SELECT g.*, m.joined_at FROM chat_groups g JOIN chat_group_members m ON m.group_id = g.id AND m.user_id = ? WHERE g.id = ?', me, gid),
        all(env, 'SELECT u.id, u.name, u.handle, u.chat_seen_at, u.avatar_v, m.joined_at FROM chat_group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? ORDER BY m.joined_at, u.name', gid),
        one(env, 'SELECT * FROM chat_reads WHERE user_id = ? AND pair = ?', me, pair),
      ]);
      if (!g) {
        const gone = await one(env, 'SELECT * FROM chat_group_gone WHERE group_id = ? AND user_id = ?', gid, me);
        if (gone) return { gone: { reason: gone.reason, title: gone.title, by: gone.by_name, at: gone.at }, key };
        throw new HttpError(404, 'You are not in this group');
      }
      const floor = [mine?.cleared_at || '', g.joined_at || ''].sort().at(-1);
      return { kind: 'group', key, pair, group: g, members: list, mine, floor };
    }
    const friendId = key;
    const [f, u, mine] = await Promise.all([
      one(env, "SELECT pair FROM friendships WHERE pair = ? AND status = 'accepted'", pairOf(me, friendId)),
      one(env, 'SELECT id, name, handle, chat_seen_at FROM users WHERE id = ?', friendId),
      one(env, 'SELECT * FROM chat_reads WHERE user_id = ? AND pair = ?', me, pairOf(me, friendId)),
    ]);
    if (!f || !u) throw new HttpError(404, 'You can only chat with friends');
    return { kind: 'dm', key, pair: f.pair, friend: u, members: [u], mine, floor: mine?.cleared_at || '' };
  }

  /** Messages for the app: products with today's best offer, recommended people, quoted messages, reactions. */
  async function out(env, me, rows, names) {
    const ids = rows.map((r) => r.id);
    const quoteIds = [...new Set(rows.map((r) => r.quote_id).filter(Boolean))];
    const [prods, reacts, people, quotes] = await Promise.all([
      d.chatProducts(env, rows.filter((r) => !r.deleted_at).map((r) => r.product_id)),
      d.chatReactions(env, ids),
      d.chatContacts(env, me, rows.filter((r) => !r.deleted_at).map((r) => r.contact_id)),
      quoteIds.length ? all(env, `SELECT m.id, m.from_user, m.kind, m.body, m.product_id, m.deleted_at, m.removed_by, p.name AS pname, u.name AS fname FROM chat_messages m
          LEFT JOIN retailer_product p ON p.id = m.product_id LEFT JOIN users u ON u.id = m.from_user WHERE m.id IN (${qs(quoteIds.length)})`, ...quoteIds) : [],
    ]);
    const q = new Map(quotes.map((x) => [x.id, x]));
    // A reply to a shared product shows the whole product card (photo, name, store, today's price).
    const qProdIds = quotes.filter((x) => x.kind === 'product' && x.product_id && !x.deleted_at && !x.removed_by && !prods.has(x.product_id)).map((x) => x.product_id);
    if (qProdIds.length) for (const [id, v] of await d.chatProducts(env, qProdIds)) prods.set(id, v);
    return rows.map((r) => {
      const rs = reacts.get(r.id) || [];
      const counts = {};
      for (const x of rs) counts[x.emoji] = (counts[x.emoji] || 0) + 1;
      const qt = r.quote_id ? q.get(r.quote_id) : null;
      return {
        id: r.id, kind: r.kind, mine: r.from_user === me, from: { id: r.from_user, name: names.get(r.from_user) || 'Someone' },
        text: r.deleted_at || r.kind === 'gif' ? null : r.body, deleted: !!r.deleted_at, createdAt: r.created_at, editedAt: r.edited_at || null,
        forwarded: !!r.forwarded, replyTo: r.reply_to || null, removed: !!r.removed_by,
        mentions: r.mentions ? JSON.parse(r.mentions) : [],
        quote: qt ? { id: qt.id, mine: qt.from_user === me, from: qt.from_user === me ? 'You' : qt.fname || 'Someone', kind: qt.kind,
          text: qt.removed_by ? 'This deal was removed by the group owner' : qt.deleted_at ? 'Message deleted' : qt.kind === 'product' ? `🛒 ${qt.pname || 'A product'}` : qt.kind === 'contact' ? '🤝 A friend’s card' : qt.kind === 'gif' ? gifLabel(qt.body) : (qt.body || '').slice(0, 140),
          ...(qt.kind === 'gif' && !qt.deleted_at && !qt.removed_by && gifOf(qt.body) ? { gif: gifOf(qt.body) } : {}),
          ...(qt.kind === 'product' && !qt.deleted_at && !qt.removed_by && prods.has(qt.product_id) ? { card: prods.get(qt.product_id), note: (qt.body || '').slice(0, 140) || null } : {}) } : null,
        ...(r.kind === 'gif' && !r.deleted_at ? { gif: gifOf(r.body) } : {}),
        ...(r.contact_id && !r.deleted_at && people.has(r.contact_id) ? { contact: people.get(r.contact_id) } : {}),
        ...(r.product_id && !r.deleted_at ? prods.get(r.product_id) || {} : {}),
        reactions: { mine: rs.find((x) => x.user_id === me)?.emoji || null, counts, by: rs.map((x) => ({ name: x.user_id === me ? 'You' : names.get(x.user_id) || 'Someone', emoji: x.emoji })) },
      };
    });
  }

  async function namesFor(env, c, rows, me, myName) {
    const names = new Map([[me, myName || 'You'], ...c.members.map((u) => [u.id, u.name])]);
    const missing = [...new Set(rows.map((r) => r.from_user))].filter((id) => !names.has(id));
    if (missing.length) for (const u of await all(env, `SELECT id, name FROM users WHERE id IN (${qs(missing.length)})`, ...missing)) names.set(u.id, u.name);
    return names;
  }

  const markSeen = (env, me) => env.DB.prepare('UPDATE users SET chat_seen_at = ? WHERE id = ?').bind(nowIso(), me).run();

  // ----- Chats list -----
  /**
   * Every chat: 1:1 chats with friends (hidden after I delete one, until something new), groups (incl. "dissolved" /
   * "removed" rows), group invitations, pinned first. Few round trips whatever the number of chats.
   */
  route('GET', '/api/conv', async ({ env, user }) => {
    const me = (await ensureSocial(env, user)).id;
    const [friends, reads, groups, gone, invites] = await Promise.all([
      all(env, `SELECT f.pair, u.id, u.name, u.handle, f.updated_at FROM friendships f JOIN users u ON u.id = CASE WHEN f.a = ? THEN f.b ELSE f.a END
          WHERE f.status = 'accepted' AND (f.a = ? OR f.b = ?)`, me, me, me),
      all(env, 'SELECT * FROM chat_reads WHERE user_id = ?', me),
      all(env, `SELECT g.*, m.joined_at FROM chat_groups g JOIN chat_group_members m ON m.group_id = g.id AND m.user_id = ?`, me),
      all(env, 'SELECT * FROM chat_group_gone WHERE user_id = ?', me),
      d.groupInvites(env, me),
      markSeen(env, me),
    ]);
    const rd = new Map(reads.map((r) => [r.pair, r]));
    const gids = groups.map((g) => g.id);
    const pairs = [...friends.map((f) => f.pair), ...gids.map((id) => `g:${id}`)];
    let last = [], unread = [], members = [], hidden = new Set();
    if (pairs.length) {
      [last, unread, members, hidden] = await Promise.all([
        all(env, `SELECT m.*, p.name AS pname, c.name AS cname, u.name AS fname FROM chat_messages m LEFT JOIN retailer_product p ON p.id = m.product_id
            LEFT JOIN users c ON c.id = m.contact_id LEFT JOIN users u ON u.id = m.from_user
            WHERE m.pair IN (${qs(pairs.length)}) AND m.created_at = (SELECT MAX(x.created_at) FROM chat_messages x WHERE x.pair = m.pair)`, ...pairs),
        all(env, `SELECT m.pair, COUNT(*) AS n FROM chat_messages m LEFT JOIN chat_reads r ON r.user_id = ? AND r.pair = m.pair
            WHERE m.pair IN (${qs(pairs.length)}) AND m.from_user <> ? AND m.deleted_at IS NULL AND m.created_at > COALESCE(r.read_at, '') GROUP BY m.pair`, me, ...pairs, me),
        gids.length ? all(env, `SELECT m.group_id, u.id, u.name, u.avatar_v FROM chat_group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id IN (${qs(gids.length)}) ORDER BY m.joined_at`, ...gids) : [],
        all(env, `SELECT h.message_id FROM chat_hidden h WHERE h.user_id = ?`, me).then((r) => new Set(r.map((x) => x.message_id))),
      ]);
    }
    const lastBy = new Map(last.map((m) => [m.pair, m]));
    const unreadBy = new Map(unread.map((r) => [r.pair, r.n]));
    const now = nowIso();
    const prefs = (pair) => ({ pinned: !!rd.get(pair)?.pinned_at, pinnedAt: rd.get(pair)?.pinned_at || null, muted: !!(rd.get(pair)?.muted_until && rd.get(pair).muted_until > now) });
    const preview = (m, mine) => {
      if (hidden.has(m.id)) return 'Message deleted for you';
      if (m.removed_by) return 'A deal was removed by the group owner';
      if (m.deleted_at) return 'Message deleted';
      const who = m.from_user === me ? 'You' : (m.fname || 'Someone').split(' ')[0];
      if (m.kind === 'event') return m.body;
      if (m.kind === 'product') return `${mine ? who + ' shared' : m.from_user === me ? 'You shared' : 'Shared'}: ${m.pname || 'a product'}`;
      if (m.kind === 'contact') return `${m.from_user === me ? 'You recommended' : 'Recommended'}: ${m.cname || 'a friend'}`;
      if (m.kind === 'gif') return (mine || m.from_user === me ? `${who}: ` : '') + gifLabel(m.body);
      if (m.kind === 'added') return m.from_user === me ? `You added ${m.pname || 'a find'} to your list` : `${who} added ${m.pname || 'a find'} to their list`;
      return (mine || m.from_user === me ? `${who}: ` : '') + (m.body || '');
    };
    const chats = [];
    for (const f of friends) {
      const r = rd.get(f.pair), m = lastBy.get(f.pair);
      const visible = m && m.created_at > (r?.cleared_at || '');
      if (r?.cleared_at && !visible) continue;
      chats.push({ key: f.id, kind: 'dm', title: f.name, friend: { id: f.id, name: f.name, handle: f.handle },
        last: visible ? { text: preview(m, false), at: m.created_at, kind: m.kind, mine: m.from_user === me } : null,
        unread: unreadBy.get(f.pair) || 0, at: visible ? m.created_at : f.updated_at, ...prefs(f.pair) });
    }
    const memBy = new Map();
    for (const x of members) { if (!memBy.has(x.group_id)) memBy.set(x.group_id, []); memBy.get(x.group_id).push(x); }
    for (const g of groups) {
      const pair = `g:${g.id}`, r = rd.get(pair), m = lastBy.get(pair);
      const floor = [r?.cleared_at || '', g.joined_at || ''].sort().at(-1);
      const visible = m && m.created_at >= floor;
      if (r?.cleared_at && !visible) continue;
      const list = memBy.get(g.id) || [];
      chats.push({ key: pair, kind: 'group', title: titleOf(g, list, me), group: { id: g.id, name: g.name, count: list.length, owner: g.owner_id === me, faces: facesFrom(list, me) },
        last: visible ? { text: preview(m, true), at: m.created_at, kind: m.kind, mine: m.from_user === me } : null,
        unread: visible ? unreadBy.get(pair) || 0 : 0, at: visible ? m.created_at : g.updated_at, ...prefs(pair) });
    }
    for (const x of gone) {
      chats.push({ key: `g:${x.group_id}`, kind: 'group', title: x.title, group: { id: x.group_id, count: 0 }, gone: x.reason,
        last: { text: x.reason === 'dissolved' ? `${x.by_name || 'The owner'} dissolved the group` : 'You were removed from this group', at: x.at, kind: 'event' },
        unread: 0, at: x.at, pinned: false, muted: false });
    }
    chats.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (a.pinned && b.pinned ? String(b.pinnedAt).localeCompare(String(a.pinnedAt)) : 0)
      || (b.last ? 1 : 0) - (a.last ? 1 : 0) || String(b.at).localeCompare(String(a.at)));
    return json({ chats, invites, friendCount: friends.length });
  });

  // ----- one chat -----
  /**
   * Messages: the latest page, or ?before= older, or ?after= newer (polling every few seconds while open, which also
   * returns edits, deletions and reaction changes since then). ?read=1 marks it read. Also: "typing…", what others
   * have read (ticks), my previous read time (the "unread messages" line), and the chat's details.
   */
  route('GET', '/api/conv/:key', async ({ env, user, params, url }) => {
    const me = user.id;
    const c = await open(env, me, params.key);
    if (c.gone) return json({ gone: c.gone });
    const after = url.searchParams.get('after'), before = url.searchParams.get('before');
    const floor = c.floor;
    const since = after && after > floor ? after : floor;
    const [rowsRaw, reads, hiddenRows, blocked, changed] = await Promise.all([
      after ? all(env, `SELECT * FROM chat_messages WHERE pair = ? AND created_at ${after > floor ? '>' : '>='} ? ORDER BY created_at LIMIT 200`, c.pair, since)
        : all(env, `SELECT * FROM chat_messages WHERE pair = ? AND created_at >= ? ${before ? 'AND created_at < ?' : ''} ORDER BY created_at DESC LIMIT ${PAGE + 1}`,
          ...(before ? [c.pair, floor, before] : [c.pair, floor])),
      all(env, 'SELECT user_id, read_at, typing_at FROM chat_reads WHERE pair = ?', c.pair),
      all(env, `SELECT h.message_id FROM chat_hidden h JOIN chat_messages m ON m.id = h.message_id WHERE h.user_id = ? AND m.pair = ?`, me, c.pair),
      c.kind === 'group' ? all(env, "SELECT a, b FROM friendships WHERE status = 'blocked' AND blocked_by = ? AND (a = ? OR b = ?)", me, me, me) : [],
      // While polling: messages edited or deleted since the last poll, and reactions on recent messages.
      after ? all(env, `SELECT * FROM chat_messages WHERE pair = ? AND created_at > ? AND created_at <= ? AND (edited_at > ? OR deleted_at > ?)`, c.pair, floor, after, after, after) : [],
    ]);
    let rows = after ? rowsRaw : rowsRaw.reverse();
    const more = !after && rows.length > PAGE;
    if (more) rows = rows.slice(1);
    const hidden = new Set(hiddenRows.map((h) => h.message_id));
    const blockedIds = new Set(blocked.map((r) => (r.a === me ? r.b : r.a)));
    const keep = (r) => !hidden.has(r.id) && !blockedIds.has(r.from_user);
    // Deals the group owner removed are gone from the chat (the poll's updates still say so, to take them off screen).
    rows = rows.filter((r) => keep(r) && !r.removed_by);
    const names = await namesFor(env, c, [...rows, ...changed], me, user.name);
    const [messages, updates] = await Promise.all([out(env, me, rows, names), out(env, me, changed.filter(keep), names)]);
    let reactions;
    if (after) {
      const recent = await all(env, `SELECT r.message_id, r.user_id, r.emoji FROM chat_reactions r JOIN chat_messages m ON m.id = r.message_id
          WHERE m.pair = ? AND m.created_at > ?`, c.pair, [floor, new Date(Date.now() - 14 * 86400e3).toISOString()].sort().at(-1));
      reactions = {};
      for (const r of recent) {
        const x = (reactions[r.message_id] = reactions[r.message_id] || { mine: null, counts: {}, by: [] });
        if (r.user_id === me) x.mine = r.emoji;
        x.counts[r.emoji] = (x.counts[r.emoji] || 0) + 1;
        x.by.push({ name: r.user_id === me ? 'You' : names.get(r.user_id) || 'Someone', emoji: r.emoji });
      }
    }
    const now = nowIso();
    const typingCut = new Date(Date.now() - TYPING_MS).toISOString();
    const others = c.members.filter((u) => u.id !== me);
    const readBy = new Map(reads.map((r) => [r.user_id, r]));
    const readers = others.map((u) => ({ id: u.id, name: u.name, readAt: readBy.get(u.id)?.read_at || null, seenAt: u.chat_seen_at || null }));
    const typing = others.filter((u) => (readBy.get(u.id)?.typing_at || '') > typingCut).map((u) => u.name);
    const myReadAt = readBy.get(me)?.read_at || null;
    if (url.searchParams.get('read') === '1') {
      const stmts = [env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, read_at) VALUES (?, ?, ?) ON CONFLICT(user_id, pair) DO UPDATE SET read_at = excluded.read_at`).bind(me, c.pair, now),
        env.DB.prepare('UPDATE users SET chat_seen_at = ? WHERE id = ?').bind(now, me)];
      if (c.kind === 'dm') stmts.push(env.DB.prepare('UPDATE shares SET seen_at = ? WHERE from_user = ? AND to_user = ? AND seen_at IS NULL').bind(now, c.friend.id, me));
      await env.DB.batch(stmts);
    }
    const res = { messages, more, updates, reactions, readers, typing, myReadAt, now };
    // The chat's details (not on every poll).
    if (!after || url.searchParams.get('full') === '1') res.conv = await details(env, me, c);
    return json(res);
  });

  async function details(env, me, c) {
    const now = nowIso();
    const prefs = { muted: !!(c.mine?.muted_until && c.mine.muted_until > now), mutedUntil: c.mine?.muted_until && c.mine.muted_until > now ? c.mine.muted_until : null, pinned: !!c.mine?.pinned_at };
    if (c.kind === 'dm') return { kind: 'dm', key: c.key, title: c.friend.name, friend: { id: c.friend.id, name: c.friend.name, handle: c.friend.handle }, ...prefs };
    const g = c.group;
    const [st, approvals] = await Promise.all([
      statuses(env, me, c.members.map((u) => u.id)),
      g.owner_id === me ? all(env, `SELECT i.id, u.id AS uid, u.name, b.name AS by_name FROM chat_group_invites i JOIN users u ON u.id = i.user_id
          LEFT JOIN users b ON b.id = i.invited_by WHERE i.group_id = ? AND i.stage = 'owner' ORDER BY i.created_at`, g.id) : [],
    ]);
    return {
      kind: 'group', key: c.key, title: titleOf(g, c.members, me), ...prefs,
      group: { id: g.id, name: g.name, title: titleOf(g, c.members, me), ownerId: g.owner_id, isOwner: g.owner_id === me, approveInvites: !!g.approve_invites,
        notice: g.notice ? { text: g.notice, by: c.members.find((u) => u.id === g.notice_by)?.name || null, at: g.notice_at } : null,
        members: c.members.map((u) => ({ id: u.id, name: u.name, handle: u.handle, status: st.get(u.id), owner: u.id === g.owner_id }))
          .sort((a, b) => (b.owner ? 1 : 0) - (a.owner ? 1 : 0)),
        faces: facesFrom(c.members, me),
        approvals: approvals.map((a) => ({ id: a.id, userId: a.uid, name: a.name, by: a.by_name })) },
    };
  }

  /** People @mentioned in a group message: "@Full Name" of a member (longest names first, so "@Ann Lee" beats "@Ann"). */
  function mentionsIn(text, members, me) {
    if (!text || !text.includes('@')) return [];
    const low = text.toLowerCase();
    const hits = new Set();
    for (const u of [...members].sort((a, b) => b.name.length - a.name.length)) {
      if (u.id === me) continue;
      const tag = '@' + u.name.toLowerCase();
      const i = low.indexOf(tag);
      if (i >= 0 && !/[\p{L}\p{N}]/u.test(low[i + tag.length] || '')) hits.add(u.id);
    }
    return [...hits];
  }

  /**
   * Share several products from My List at once (5 Dec): { product_ids: [up to 10], text }. Each product is its own
   * card in the chat (in the order chosen); the note, if any, follows as one text message. One notification.
   */
  route('POST', '/api/conv/:key/products', async ({ env, user, params, request, waitUntil }) => {
    const me = await ensureSocial(env, user);
    const c = await open(env, me.id, params.key);
    if (c.gone) throw new HttpError(400, c.gone.reason === 'dissolved' ? 'This group was dissolved' : 'You were removed from this group');
    const b = await body(request);
    const ids = [...new Set((Array.isArray(b.product_ids) ? b.product_ids : []).map(String))];
    if (!ids.length) throw new HttpError(400, 'Choose at least one product');
    if (ids.length > SHARE_MAX) throw new HttpError(400, `You can send up to ${SHARE_MAX} products at a time`);
    const text = String(b.text || '').replace(/^\s+|\s+$/g, '').slice(0, TEXT_MAX) || null;
    const found = new Map((await all(env, `SELECT id, name FROM retailer_product WHERE id IN (${qs(ids.length)})`, ...ids)).map((p) => [p.id, p]));
    const prods = ids.map((id) => found.get(id)).filter(Boolean);
    if (!prods.length) throw new HttpError(404, 'Product not found');
    await d.rateCheck(env, me.id);
    const to = c.kind === 'dm' ? c.friend.id : c.pair;
    const t0 = Date.now();
    const at = (i) => new Date(t0 + i).toISOString(); // one millisecond apart: they keep the chosen order
    const rows = prods.map((p, i) => ({ id: uid(), pair: c.pair, from_user: me.id, to_user: to, kind: 'product', body: null, product_id: p.id, contact_id: null, quote_id: null, forwarded: 0, mentions: null, created_at: at(i) }));
    if (text) rows.push({ id: uid(), pair: c.pair, from_user: me.id, to_user: to, kind: 'text', body: text, product_id: null, contact_id: null, quote_id: null, forwarded: 0, mentions: c.kind === 'group' ? JSON.stringify(mentionsIn(text, c.members, me.id)) : null, created_at: at(prods.length) });
    for (const r of rows) if (r.mentions === '[]') r.mentions = null;
    const last = rows[rows.length - 1].created_at;
    const stmts = rows.map((r) => env.DB.prepare(`INSERT INTO chat_messages (id, pair, from_user, to_user, kind, body, product_id, contact_id, quote_id, forwarded, mentions, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, ?, ?)`).bind(r.id, r.pair, r.from_user, r.to_user, r.kind, r.body, r.product_id, r.mentions, r.created_at));
    stmts.push(env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, read_at, typing_at) VALUES (?, ?, ?, NULL) ON CONFLICT(user_id, pair) DO UPDATE SET read_at = excluded.read_at, typing_at = NULL`).bind(me.id, c.pair, last));
    if (c.kind === 'group') stmts.push(env.DB.prepare('UPDATE chat_groups SET updated_at = ? WHERE id = ?').bind(last, c.group.id));
    if (c.kind === 'dm') for (const p of prods) {
      stmts.push(env.DB.prepare('DELETE FROM shares WHERE from_user = ? AND to_user = ? AND product_id = ?').bind(me.id, c.friend.id, p.id));
      stmts.push(env.DB.prepare('INSERT INTO shares (id, from_user, to_user, product_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(uid(), me.id, c.friend.id, p.id, text, last));
    }
    await env.DB.batch(stmts);
    const what = prods.length === 1 ? `Shared ${prods[0].name}` : `Shared ${prods.length} products: ${prods.slice(0, 2).map((p) => p.name).join(', ')}${prods.length > 2 ? '…' : ''}`;
    const full = what + (text ? ` — “${text}”` : '');
    const pushes = [];
    if (c.kind === 'dm') pushes.push(() => d.pushChat(env, c.friend.id, c.pair, me.name, full, me.id));
    else {
      const title = c.group.name || 'Group chat';
      const mentioned = text ? mentionsIn(text, c.members, me.id) : [];
      for (const u of c.members) if (u.id !== me.id) pushes.push(() => d.pushChat(env, u.id, c.pair, mentioned.includes(u.id) ? `${me.name} mentioned you in ${title}` : title, `${me.name}: ${full.replace(/^Shared/, 'shared')}`, me.id, `/#/group/${encodeURIComponent(c.group.id)}`, mentioned.includes(u.id)));
    }
    const sendAll = async () => { for (const f of pushes) await f().catch(() => {}); };
    if (waitUntil) waitUntil(sendAll()); else await sendAll();
    const names = new Map([[me.id, me.name], ...c.members.map((u) => [u.id, u.name])]);
    return json({ ok: true, messages: await out(env, me.id, rows, names) });
  });

  /** Send: { text } | { product_id, text } | { contact_id, text }, optional quote_id (reply) and forwarded. */
  route('POST', '/api/conv/:key', async ({ env, user, params, request, waitUntil }) => {
    const me = await ensureSocial(env, user);
    const c = await open(env, me.id, params.key);
    if (c.gone) throw new HttpError(400, c.gone.reason === 'dissolved' ? 'This group was dissolved' : 'You were removed from this group');
    const b = await body(request);
    const text = String(b.text || '').replace(/^\s+|\s+$/g, '').slice(0, TEXT_MAX) || null;
    let product = null, contact = null, quote = null;
    if (b.product_id) {
      product = await one(env, 'SELECT id, name FROM retailer_product WHERE id = ?', String(b.product_id));
      if (!product) throw new HttpError(404, 'Product not found');
    }
    if (b.contact_id) {
      contact = await one(env, "SELECT u.id, u.name FROM friendships f JOIN users u ON u.id = ? WHERE f.pair = ? AND f.status = 'accepted'", String(b.contact_id), pairOf(me.id, String(b.contact_id)));
      if (!contact) throw new HttpError(400, 'You can only recommend your friends');
      if (c.kind === 'dm' && contact.id === c.friend.id) throw new HttpError(400, 'Choose someone else to recommend');
    }
    const gif = b.gif ? cleanGif(b.gif) : null;
    if (b.gif && !gif) throw new HttpError(400, 'That sticker can’t be sent');
    if (b.quote_id) quote = await one(env, 'SELECT id FROM chat_messages WHERE id = ? AND pair = ?', String(b.quote_id), c.pair);
    if (!text && !product && !contact && !gif) throw new HttpError(400, 'Write a message');
    await d.rateCheck(env, me.id);
    const id = uid(), at = nowIso();
    const kind = product ? 'product' : contact ? 'contact' : gif ? 'gif' : 'text';
    const stored = gif ? JSON.stringify(gif) : text;
    const to = c.kind === 'dm' ? c.friend.id : c.pair;
    const mentions = c.kind === 'group' && kind === 'text' ? mentionsIn(text, c.members, me.id) : [];
    const stmts = [
      env.DB.prepare(`INSERT INTO chat_messages (id, pair, from_user, to_user, kind, body, product_id, contact_id, quote_id, forwarded, mentions, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, c.pair, me.id, to, kind, stored, product?.id || null, contact?.id || null, quote?.id || null, b.forwarded ? 1 : 0, mentions.length ? JSON.stringify(mentions) : null, at),
      env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, read_at, typing_at) VALUES (?, ?, ?, NULL) ON CONFLICT(user_id, pair) DO UPDATE SET read_at = excluded.read_at, typing_at = NULL`).bind(me.id, c.pair, at),
    ];
    if (c.kind === 'group') stmts.push(env.DB.prepare('UPDATE chat_groups SET updated_at = ? WHERE id = ?').bind(at, c.group.id));
    if (product && c.kind === 'dm') {
      stmts.push(env.DB.prepare('DELETE FROM shares WHERE from_user = ? AND to_user = ? AND product_id = ?').bind(me.id, c.friend.id, product.id));
      stmts.push(env.DB.prepare('INSERT INTO shares (id, from_user, to_user, product_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(uid(), me.id, c.friend.id, product.id, text, at));
    }
    await env.DB.batch(stmts);
    const sent = gif ? (gif.s ? 'sent a sticker' : 'sent a GIF') : null;
    const what = product ? `shared ${product.name}${text ? ` “${text}”` : ''}` : contact ? `recommended a friend: ${contact.name}` : sent || text;
    // Notifications go out after the answer (the sender doesn't wait for them); in tests/dev they run inline.
    const pushes = [];
    if (c.kind === 'dm') pushes.push(() => d.pushChat(env, c.friend.id, c.pair, me.name, product ? `Shared ${product.name}${text ? `: “${text}”` : ''}` : contact ? `Recommended a friend: ${contact.name}` : gif ? (gif.s ? 'Sent a sticker' : 'Sent a GIF') : text, me.id));
    else {
      const title = c.group.name || 'Group chat';
      for (const u of c.members) {
        if (u.id === me.id) continue;
        const mentioned = mentions.includes(u.id);
        pushes.push(() => d.pushChat(env, u.id, c.pair, mentioned ? `${me.name} mentioned you in ${title}` : title, `${me.name}: ${what}`, me.id, `/#/group/${encodeURIComponent(c.group.id)}`, mentioned));
      }
    }
    const sendAll = async () => { for (const f of pushes) await f().catch(() => {}); };
    if (waitUntil) waitUntil(sendAll()); else await sendAll();
    const names = new Map([[me.id, me.name], ...c.members.map((u) => [u.id, u.name])]);
    const [msg] = await out(env, me.id, [{ id, pair: c.pair, from_user: me.id, to_user: to, kind, body: stored, product_id: product?.id || null, contact_id: contact?.id || null, quote_id: quote?.id || null, forwarded: b.forwarded ? 1 : 0, mentions: mentions.length ? JSON.stringify(mentions) : null, created_at: at }], names);
    return json({ ok: true, message: msg });
  });

  /** Edit my own text message within 15 minutes ({ text }). */
  route('PUT', '/api/chat-messages/:id', async ({ env, user, request, params }) => {
    const m = await one(env, 'SELECT * FROM chat_messages WHERE id = ? AND from_user = ?', params.id, user.id);
    if (!m || m.deleted_at) throw new HttpError(404, 'Not found');
    if (m.kind !== 'text') throw new HttpError(400, 'Only text messages can be edited');
    if (Date.now() - Date.parse(m.created_at) > EDIT_MS) throw new HttpError(400, 'Messages can be edited for 15 minutes after sending');
    const text = String((await body(request)).text || '').replace(/^\s+|\s+$/g, '').slice(0, TEXT_MAX);
    if (!text) throw new HttpError(400, 'Write a message');
    const at = nowIso();
    await env.DB.prepare('UPDATE chat_messages SET body = ?, edited_at = ? WHERE id = ?').bind(text, at, m.id).run();
    return json({ ok: true, text, editedAt: at });
  });

  /** "typing…" (the app calls this every few seconds while I type). */
  route('POST', '/api/conv/:key/typing', async ({ env, user, params }) => {
    const pair = isGroupKey(params.key) ? params.key : pairOf(user.id, params.key);
    await env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, typing_at) VALUES (?, ?, ?) ON CONFLICT(user_id, pair) DO UPDATE SET typing_at = excluded.typing_at`).bind(user.id, pair, nowIso()).run();
    return json({ ok: true });
  });

  /** Mute ({ mute: '8h' | '1w' | 'always' | null }) and pin ({ pin: true | false }, up to 3). */
  route('PUT', '/api/conv/:key/prefs', async ({ env, user, params, request }) => {
    const c = await open(env, user.id, params.key);
    if (c.gone) throw new HttpError(400, 'This chat is closed');
    const b = await body(request);
    if ('mute' in b) {
      const ms = { '8h': 8 * 3600e3, '1w': 7 * 86400e3 }[b.mute];
      const until = b.mute === 'always' ? FOREVER : ms ? new Date(Date.now() + ms).toISOString() : null;
      await env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, muted_until) VALUES (?, ?, ?) ON CONFLICT(user_id, pair) DO UPDATE SET muted_until = excluded.muted_until`).bind(user.id, c.pair, until).run();
    }
    if ('pin' in b) {
      if (b.pin) {
        const n = (await one(env, 'SELECT COUNT(*) AS n FROM chat_reads WHERE user_id = ? AND pinned_at IS NOT NULL AND pair <> ?', user.id, c.pair)).n;
        if (n >= PIN_MAX) throw new HttpError(400, `You can pin up to ${PIN_MAX} chats`);
      }
      await env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, pinned_at) VALUES (?, ?, ?) ON CONFLICT(user_id, pair) DO UPDATE SET pinned_at = excluded.pinned_at`).bind(user.id, c.pair, b.pin ? nowIso() : null).run();
    }
    return json({ ok: true });
  });

  /**
   * Delete a chat from my list (swipe left). 1:1: cleared for me (see DELETE /api/chats/:id). Group: I stay a member,
   * its history is cleared for me and it shows again with the next message — unless I'm the only one left, then the
   * group is dissolved. A dissolved/removed group row: gone.
   */
  route('DELETE', '/api/conv/:key', async ({ env, user, params }) => {
    const me = user.id, key = params.key;
    if (!isGroupKey(key)) return d.clearDm(env, me, key);
    const gid = key.slice(2), at = nowIso();
    const member = await one(env, 'SELECT 1 FROM chat_group_members WHERE group_id = ? AND user_id = ?', gid, me);
    if (!member) {
      await env.DB.prepare('DELETE FROM chat_group_gone WHERE group_id = ? AND user_id = ?').bind(gid, me).run();
      return json({ ok: true });
    }
    // The only one left: deleting the chat dissolves the group (its messages are deleted).
    const n = (await one(env, 'SELECT COUNT(*) AS n FROM chat_group_members WHERE group_id = ?', gid)).n;
    if (n <= 1) { await d.dissolveEmpty(env, gid); return json({ ok: true, dissolved: true }); }
    await env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, read_at, cleared_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id, pair) DO UPDATE SET read_at = excluded.read_at, cleared_at = excluded.cleared_at`).bind(me, key, at, at).run();
    return json({ ok: true });
  });

  /** Shared deals: every product shared in this chat (newest first, once each) with today's best price. */
  route('GET', '/api/conv/:key/products', async ({ env, user, params }) => {
    const c = await open(env, user.id, params.key);
    if (c.gone) return json({ items: [] });
    const rows = await all(env, `SELECT m.id, m.product_id, m.from_user, m.created_at FROM chat_messages m
        WHERE m.pair = ? AND m.kind = 'product' AND m.deleted_at IS NULL AND m.created_at >= ?
          AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.user_id = ? AND h.message_id = m.id) ORDER BY m.created_at DESC LIMIT 200`, c.pair, c.floor, user.id);
    const seen = new Set(), list = [];
    for (const r of rows) { if (!seen.has(r.product_id)) { seen.add(r.product_id); list.push(r); } }
    const prods = await d.chatProducts(env, list.map((r) => r.product_id));
    const names = await namesFor(env, c, list, user.id, user.name);
    return json({ items: list.filter((r) => prods.has(r.product_id)).map((r) => ({ messageId: r.id, at: r.created_at, by: r.from_user === user.id ? 'You' : names.get(r.from_user) || 'Someone', ...prods.get(r.product_id) })) });
  });

  /** Search my chats: names, messages and shared products ({ q }). */
  route('GET', '/api/chat-search', async ({ env, user, url }) => {
    const me = user.id;
    const q = String(url.searchParams.get('q') || '').trim().slice(0, 60);
    if (q.length < 2) return json({ messages: [] });
    const like = `%${q.replace(/[%_]/g, '')}%`;
    const rows = await all(env, `SELECT m.id, m.pair, m.from_user, m.kind, m.body, m.created_at, p.name AS pname, u.name AS fname, g.name AS gname
        FROM chat_messages m LEFT JOIN retailer_product p ON p.id = m.product_id LEFT JOIN users u ON u.id = m.from_user
        LEFT JOIN chat_groups g ON 'g:' || g.id = m.pair
        LEFT JOIN chat_reads r ON r.user_id = ? AND r.pair = m.pair
        WHERE m.deleted_at IS NULL AND m.kind IN ('text', 'product') AND (m.body LIKE ? OR p.name LIKE ?)
          AND m.created_at > COALESCE(r.cleared_at, '')
          AND NOT EXISTS (SELECT 1 FROM chat_hidden h WHERE h.user_id = ? AND h.message_id = m.id)
          AND ((m.pair LIKE 'g:%' AND EXISTS (SELECT 1 FROM chat_group_members gm WHERE 'g:' || gm.group_id = m.pair AND gm.user_id = ? AND gm.joined_at <= m.created_at))
            OR (m.pair NOT LIKE 'g:%' AND (m.from_user = ? OR m.to_user = ?) AND EXISTS (SELECT 1 FROM friendships f WHERE f.pair = m.pair AND f.status = 'accepted')))
        ORDER BY m.created_at DESC LIMIT 40`, me, like, like, me, me, me, me);
    const otherIds = [...new Set(rows.filter((r) => !r.pair.startsWith('g:')).map((r) => r.pair.split('|').find((x) => x !== me)))];
    const others = new Map(otherIds.length ? (await all(env, `SELECT id, name FROM users WHERE id IN (${qs(otherIds.length)})`, ...otherIds)).map((u) => [u.id, u.name]) : []);
    return json({ messages: rows.map((r) => {
      const isG = r.pair.startsWith('g:');
      const other = isG ? null : r.pair.split('|').find((x) => x !== me);
      return { id: r.id, key: isG ? r.pair : other, title: isG ? r.gname || 'Group chat' : others.get(other) || 'Chat', at: r.created_at,
        from: r.from_user === me ? 'You' : r.fname || 'Someone', text: r.kind === 'product' ? `🛒 ${r.pname || 'A product'}${r.body ? ` · ${r.body}` : ''}` : r.body };
    }) });
  });

  // ----- Privacy -----
  route('GET', '/api/privacy', async ({ env, user }) => {
    const u = await one(env, 'SELECT group_consent FROM users WHERE id = ?', user.id);
    return json({ groupConsent: !!u?.group_consent });
  });
  route('PUT', '/api/privacy', async ({ env, user, request }) => {
    const b = await body(request);
    await env.DB.prepare('UPDATE users SET group_consent = ? WHERE id = ?').bind(b.groupConsent ? 1 : 0, user.id).run();
    return json({ ok: true, groupConsent: !!b.groupConsent });
  });
}
