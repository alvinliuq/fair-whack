// Social loop P1 (3 Dec): chats between friends, built around products. Registered from shared/api.js.
//
// Rules (agreed 3 Dec):
//   - Only friends (accepted) can chat. Blocking or removing a friend closes the chat.
//   - A shared product is a message in the chat; the friend can reply, react (👍 good deal / 🛒 want it / ✅ bought)
//     and add it to their list in one tap. When a shared product goes onto a friend's list, the sharer is told.
//   - Chat pushes are spaced out (one per chat every few minutes while unread) and never count against deal alerts.
//   - Anyone can report a message or a person; Admin → Chat reports.
//   - People you may know: who opened your share links (and whose you opened), then friends of friends.
//   - Recommend a friend: send one friend's card to another friend; they can add them (still needs acceptance).
//     The person recommended is told who recommended them to whom.
const PAGE = 50;
const TEXT_MAX = 500;
const RATE_PER_MIN = 30;
const PUSH_GAP_MS = 3 * 60e3;
const FEEDBACK_DAYS = 60;
// Product cards: like / want / bought. Any message (long-press): the six quick emoji.
export const REACTIONS = ['like', 'want', 'bought', '👍', '❤️', '😂', '😮', '😢', '🙏'];
const REPORT_REASONS = ['spam', 'harassment', 'inappropriate', 'other'];

export function registerChatRoutes(d) {
  const { route, json, HttpError, body, nowIso, uid, COLS, pub, ACT, sortOffers, ensureSocial, notify } = d;
  const pairOf = (x, y) => (x < y ? `${x}|${y}` : `${y}|${x}`);

  /** The friendship row, only when accepted. */
  async function friendOf(env, me, otherId) {
    const f = await env.DB.prepare("SELECT pair FROM friendships WHERE pair = ? AND status = 'accepted'").bind(pairOf(me, otherId)).first();
    if (!f) throw new HttpError(404, 'You can only chat with friends');
    const u = await env.DB.prepare('SELECT id, name, handle FROM users WHERE id = ?').bind(otherId).first();
    if (!u) throw new HttpError(404, 'Not found');
    return { pair: f.pair, friend: u };
  }

  /** Product messages carry the product and the best current offer across matched stores. */
  async function products(env, ids) {
    ids = [...new Set(ids.filter(Boolean))];
    const out = new Map();
    if (!ids.length) return out;
    const rows = [];
    for (let i = 0; i < ids.length; i += 80) {
      const chunk = ids.slice(i, i + 80);
      rows.push(...(await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all()).results);
    }
    const canons = [...new Set(rows.map((r) => r.canonical_product_id).filter(Boolean))];
    const twins = new Map();
    for (let i = 0; i < canons.length; i += 80) {
      const chunk = canons.slice(i, i + 80);
      for (const r of (await env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE canonical_product_id IN (${chunk.map(() => '?').join(',')}) AND ${ACT}`).bind(...chunk).all()).results) {
        if (!twins.has(r.canonical_product_id)) twins.set(r.canonical_product_id, []);
        twins.get(r.canonical_product_id).push(pub(r));
      }
    }
    for (const r of rows) {
      const product = pub(r);
      const offers = (twins.get(r.canonical_product_id) || [product]).sort(sortOffers);
      out.set(r.id, { product, best: offers[0] || product, stores: offers.length });
    }
    return out;
  }

  async function reactionsFor(env, ids) {
    const out = new Map();
    for (let i = 0; i < ids.length; i += 80) {
      const chunk = ids.slice(i, i + 80);
      if (!chunk.length) continue;
      for (const r of (await env.DB.prepare(`SELECT message_id, user_id, emoji FROM chat_reactions WHERE message_id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all()).results) {
        if (!out.has(r.message_id)) out.set(r.message_id, []);
        out.get(r.message_id).push(r);
      }
    }
    return out;
  }

  /** The people on contact cards, with where the viewer stands with each. */
  async function contacts(env, me, ids) {
    ids = [...new Set(ids.filter(Boolean))];
    const out = new Map();
    if (!ids.length) return out;
    const q = ids.map(() => '?').join(',');
    const [us, fs] = await Promise.all([
      env.DB.prepare(`SELECT id, name, handle FROM users WHERE id IN (${q})`).bind(...ids).all(),
      env.DB.prepare(`SELECT pair, status, requested_by, blocked_by FROM friendships WHERE pair IN (${q})`).bind(...ids.map((id) => pairOf(me, id))).all(),
    ]);
    const fBy = new Map(fs.results.map((f) => [f.pair, f]));
    for (const u of us.results) {
      const id = u.id;
      const f = id === me ? null : fBy.get(pairOf(me, id));
      const status = id === me ? 'self' : !f ? 'none' : f.status === 'accepted' ? 'friends' : f.status === 'blocked' ? (f.blocked_by === me ? 'you_blocked' : 'none')
        : f.requested_by === me ? 'requested' : 'they_requested';
      out.set(id, { id: u.id, name: u.name, handle: u.handle, status });
    }
    return out;
  }

  async function messagesOut(env, me, rows) {
    const prods = await products(env, rows.map((r) => r.product_id));
    const reacts = await reactionsFor(env, rows.map((r) => r.id));
    const people = await contacts(env, me, rows.filter((r) => !r.deleted_at).map((r) => r.contact_id));
    return rows.map((r) => {
      const rs = reacts.get(r.id) || [];
      return {
        ...(r.contact_id && !r.deleted_at && people.has(r.contact_id) ? { contact: people.get(r.contact_id) } : {}),
        id: r.id, kind: r.kind, mine: r.from_user === me, text: r.deleted_at ? null : r.body, deleted: !!r.deleted_at,
        createdAt: r.created_at, replyTo: r.reply_to || null,
        ...(r.product_id && !r.deleted_at ? prods.get(r.product_id) || {} : {}),
        reactions: { mine: rs.find((x) => x.user_id === me)?.emoji || null, theirs: rs.find((x) => x.user_id !== me)?.emoji || null },
      };
    });
  }

  const preview = (m, me, names) => {
    if (m.deleted_at) return 'Message deleted';
    if (m.kind === 'product') return `${m.from_user === me ? 'You shared' : 'Shared'}: ${m.pname || 'a product'}`;
    if (m.kind === 'contact') return `${m.from_user === me ? 'You recommended' : 'Recommended'}: ${m.cname || 'a friend'}`;
    if (m.kind === 'added') return m.from_user === me ? `You added ${m.pname || 'their find'} to your list` : `${names.get(m.from_user) || 'They'} added your find to their list`;
    return (m.from_user === me ? 'You: ' : '') + (m.body || '');
  };

  /** Unread chat messages for me (all chats). Used by /api/social for the Me badge. */
  d.unreadChats = async (env, me) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM chat_messages m
      JOIN friendships f ON f.pair = m.pair AND f.status = 'accepted'
      LEFT JOIN chat_reads r ON r.user_id = ? AND r.pair = m.pair
      WHERE m.to_user = ? AND m.deleted_at IS NULL AND m.created_at > COALESCE(r.read_at, '')`).bind(me, me).first()).n
    + (d.unreadGroups ? await d.unreadGroups(env, me) : 0);

  /** My chats: every friend, most recent conversation first. */
  route('GET', '/api/chats', async ({ env, user }) => {
    const me = (await ensureSocial(env, user)).id;
    const friends = (await env.DB.prepare(`SELECT f.pair, u.id, u.name, u.handle, f.updated_at FROM friendships f
        JOIN users u ON u.id = CASE WHEN f.a = ? THEN f.b ELSE f.a END
        WHERE f.status = 'accepted' AND (f.a = ? OR f.b = ?)`).bind(me, me, me).all()).results;
    // A chat I deleted shows again only once there is something newer than the moment I deleted it.
    const cleared = new Map((await env.DB.prepare('SELECT pair, cleared_at FROM chat_reads WHERE user_id = ? AND cleared_at IS NOT NULL').bind(me).all()).results.map((r) => [r.pair, r.cleared_at]));
    const last = new Map((await env.DB.prepare(`SELECT m.*, p.name AS pname, cu.name AS cname FROM chat_messages m LEFT JOIN retailer_product p ON p.id = m.product_id LEFT JOIN users cu ON cu.id = m.contact_id
        WHERE (m.from_user = ? OR m.to_user = ?) AND m.created_at = (SELECT MAX(x.created_at) FROM chat_messages x WHERE x.pair = m.pair)`).bind(me, me).all()).results
      .filter((m) => !cleared.has(m.pair) || m.created_at > cleared.get(m.pair)).map((m) => [m.pair, m]));
    const unread = new Map((await env.DB.prepare(`SELECT m.pair, COUNT(*) AS n FROM chat_messages m LEFT JOIN chat_reads r ON r.user_id = ? AND r.pair = m.pair
        WHERE m.to_user = ? AND m.deleted_at IS NULL AND m.created_at > COALESCE(r.read_at, '') GROUP BY m.pair`).bind(me, me).all()).results.map((r) => [r.pair, r.n]));
    const names = new Map(friends.map((f) => [f.id, f.name]));
    const chats = friends.filter((f) => !cleared.has(f.pair) || last.has(f.pair)).map((f) => {
      const m = last.get(f.pair);
      return { friend: { id: f.id, name: f.name, handle: f.handle }, last: m ? { text: preview(m, me, names), at: m.created_at, kind: m.kind } : null, unread: unread.get(f.pair) || 0, at: m?.created_at || f.updated_at };
    });
    // Group chats sit in the same list (shared/group-api.js).
    if (d.groupChatRows) chats.push(...(await d.groupChatRows(env, me)));
    chats.sort((a, b) => (b.last ? 1 : 0) - (a.last ? 1 : 0) || String(b.at).localeCompare(String(a.at)));
    return json({ chats });
  });

  /**
   * One chat. Without ?after: the latest messages (?before= for older). With ?after=<iso>: only newer ones (the app
   * polls this while the chat is open), plus the reactions of recent messages. ?read=1 marks it read.
   */
  route('GET', '/api/chats/:id', async ({ env, user, params, url }) => {
    const me = user.id;
    const { pair, friend } = await friendOf(env, me, params.id);
    const cl = (await env.DB.prepare('SELECT cleared_at FROM chat_reads WHERE user_id = ? AND pair = ?').bind(me, pair).first())?.cleared_at || '';
    let after = url.searchParams.get('after'), before = url.searchParams.get('before');
    if (after && after < cl) after = cl;
    let rows;
    if (after) rows = (await env.DB.prepare('SELECT * FROM chat_messages WHERE pair = ? AND created_at > ? ORDER BY created_at LIMIT 100').bind(pair, after).all()).results;
    else rows = (await env.DB.prepare(`SELECT * FROM chat_messages WHERE pair = ? AND created_at > ? ${before ? 'AND created_at < ?' : ''} ORDER BY created_at DESC LIMIT ${PAGE + 1}`)
      .bind(...(before ? [pair, cl, before] : [pair, cl])).all()).results.reverse();
    const more = !after && rows.length > PAGE;
    if (more) rows = rows.slice(1);
    const messages = await messagesOut(env, me, rows);
    let reactions;
    if (after) {
      const recent = (await env.DB.prepare(`SELECT r.message_id, r.user_id, r.emoji FROM chat_reactions r JOIN chat_messages m ON m.id = r.message_id
          WHERE m.pair = ? AND m.created_at > ?`).bind(pair, new Date(Date.now() - 14 * 86400e3).toISOString()).all()).results;
      reactions = {};
      for (const r of recent) {
        reactions[r.message_id] = reactions[r.message_id] || { mine: null, theirs: null };
        reactions[r.message_id][r.user_id === me ? 'mine' : 'theirs'] = r.emoji;
      }
    }
    const theirRead = await env.DB.prepare('SELECT read_at FROM chat_reads WHERE user_id = ? AND pair = ?').bind(friend.id, pair).first();
    if (url.searchParams.get('read') === '1') {
      const now = nowIso();
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, read_at) VALUES (?, ?, ?) ON CONFLICT(user_id, pair) DO UPDATE SET read_at = excluded.read_at`).bind(me, pair, now),
        // Products this friend shared count as seen too (Shared with you).
        env.DB.prepare('UPDATE shares SET seen_at = ? WHERE from_user = ? AND to_user = ? AND seen_at IS NULL').bind(now, friend.id, me),
      ]);
    }
    return json({ friend, messages, more, reactions, theirReadAt: theirRead?.read_at || null, now: nowIso() });
  });

  async function rateCheck(env, me) {
    const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE from_user = ? AND created_at > ?').bind(me, new Date(Date.now() - 60e3).toISOString()).first();
    if (r.n >= RATE_PER_MIN) throw new HttpError(429, 'Slow down a little — try again in a minute');
  }

  /** Tell the other person, but not for every message: once per chat every few minutes while they haven't read it. */
  async function pushChat(env, to, pair, title, bodyText, fromId, url, force) {
    const r = await env.DB.prepare('SELECT read_at, last_push_at, muted_until FROM chat_reads WHERE user_id = ? AND pair = ?').bind(to, pair).first();
    // Muted chats stay quiet (an @mention in a group still comes through).
    if (!force && r?.muted_until && r.muted_until > nowIso()) return;
    if (force) {
      await env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, last_push_at) VALUES (?, ?, ?) ON CONFLICT(user_id, pair) DO UPDATE SET last_push_at = excluded.last_push_at`).bind(to, pair, nowIso()).run();
      await notify(env, to, { kind: 'chat', title, body: bodyText, url: url || `/#/chat/${encodeURIComponent(fromId)}` });
      return;
    }
    const lastPush = r?.last_push_at ? Date.parse(r.last_push_at) : 0;
    const readSince = r?.read_at && r.last_push_at && r.read_at > r.last_push_at;
    if (lastPush && Date.now() - lastPush < PUSH_GAP_MS && !readSince) return;
    await env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, last_push_at) VALUES (?, ?, ?) ON CONFLICT(user_id, pair) DO UPDATE SET last_push_at = excluded.last_push_at`).bind(to, pair, nowIso()).run();
    await notify(env, to, { kind: 'chat', title, body: bodyText, url: url || `/#/chat/${encodeURIComponent(fromId)}` });
  }
  // Shared with group chats (shared/group-api.js).
  Object.assign(d, { chatProducts: products, chatReactions: reactionsFor, chatContacts: contacts, pushChat, rateCheck, preview, friendOf, recommend: (...a) => recommend(...a) });

  /** Send a text, or share a product into the chat ({ product_id, text }). */
  route('POST', '/api/chats/:id', async ({ env, user, params, request }) => {
    const me = await ensureSocial(env, user);
    const { pair, friend } = await friendOf(env, me.id, params.id);
    const b = await body(request);
    const text = String(b.text || '').replace(/\s+$/g, '').replace(/^\s+/, '').slice(0, TEXT_MAX) || null;
    if (b.contact_id) return recommend(env, me, pair, friend, String(b.contact_id), text);
    let product = null;
    if (b.product_id) {
      product = await env.DB.prepare('SELECT id, name FROM retailer_product WHERE id = ?').bind(String(b.product_id)).first();
      if (!product) throw new HttpError(404, 'Product not found');
    }
    if (!text && !product) throw new HttpError(400, 'Write a message');
    await rateCheck(env, me.id);
    const id = uid(), at = nowIso();
    await env.DB.prepare('INSERT INTO chat_messages (id, pair, from_user, to_user, kind, body, product_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, pair, me.id, friend.id, product ? 'product' : 'text', text, product?.id || null, at).run();
    if (product) {
      // Also listed in their "Shared with you".
      await env.DB.batch([
        env.DB.prepare('DELETE FROM shares WHERE from_user = ? AND to_user = ? AND product_id = ?').bind(me.id, friend.id, product.id),
        env.DB.prepare('INSERT INTO shares (id, from_user, to_user, product_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(uid(), me.id, friend.id, product.id, text, at),
      ]);
    }
    await env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, read_at) VALUES (?, ?, ?) ON CONFLICT(user_id, pair) DO UPDATE SET read_at = excluded.read_at`).bind(me.id, pair, at).run();
    await pushChat(env, friend.id, pair, me.name, product ? `Shared ${product.name}${text ? `: “${text}”` : ''}` : text, me.id);
    const [msg] = await messagesOut(env, me.id, [{ id, pair, from_user: me.id, to_user: friend.id, kind: product ? 'product' : 'text', body: text, product_id: product?.id || null, created_at: at }]);
    return json({ ok: true, message: msg });
  });

  /** Recommend my friend `contactId` to `friend` (both must be my friends; not to themselves). */
  async function recommend(env, me, pair, friend, contactId, text) {
    if (contactId === friend.id) throw new HttpError(400, 'Choose someone else to recommend');
    const c = await env.DB.prepare("SELECT u.id, u.name FROM friendships f JOIN users u ON u.id = ? WHERE f.pair = ? AND f.status = 'accepted'").bind(contactId, pairOf(me.id, contactId)).first();
    if (!c) throw new HttpError(400, 'You can only recommend your friends');
    await rateCheck(env, me.id);
    const id = uid(), at = nowIso();
    await env.DB.prepare("INSERT INTO chat_messages (id, pair, from_user, to_user, kind, body, contact_id, created_at) VALUES (?, ?, ?, ?, 'contact', ?, ?, ?)")
      .bind(id, pair, me.id, friend.id, text, c.id, at).run();
    await env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, read_at) VALUES (?, ?, ?) ON CONFLICT(user_id, pair) DO UPDATE SET read_at = excluded.read_at`).bind(me.id, pair, at).run();
    await pushChat(env, friend.id, pair, me.name, `Recommended a friend: ${c.name}`, me.id);
    const [msg] = await messagesOut(env, me.id, [{ id, pair, from_user: me.id, to_user: friend.id, kind: 'contact', body: text, contact_id: c.id, created_at: at }]);
    return json({ ok: true, message: msg });
  }
  /** Recommend one friend to several friends at once (Me → Friends → Manage → Recommend). */
  route('POST', '/api/friends/:id/recommend', async ({ env, user, params, request }) => {
    const me = await ensureSocial(env, user);
    const b = await body(request);
    const to = [...new Set((Array.isArray(b.to) ? b.to : []).map(String))].filter((t) => t !== params.id).slice(0, 30);
    if (!to.length) throw new HttpError(400, 'Choose at least one friend');
    const text = String(b.text || '').trim().slice(0, TEXT_MAX) || null;
    let sent = 0;
    for (const t of to) {
      let f;
      try { f = await friendOf(env, me.id, t); } catch { continue; }
      await recommend(env, me, f.pair, f.friend, params.id, text);
      sent++;
    }
    if (!sent) throw new HttpError(400, 'You can only send to friends');
    return json({ ok: true, sent });
  });
  /** On a recommendation card: ask that person to be friends. They are told who recommended them. */
  route('POST', '/api/chat-messages/:id/add-contact', async ({ env, user, params }) => {
    const m = await env.DB.prepare("SELECT * FROM chat_messages WHERE id = ? AND to_user = ? AND kind = 'contact' AND deleted_at IS NULL").bind(params.id, user.id).first();
    if (!m) throw new HttpError(404, 'Not found');
    const c = await env.DB.prepare('SELECT id, name, handle FROM users WHERE id = ?').bind(m.contact_id).first();
    if (!c) throw new HttpError(404, 'This person is no longer on Fair Whack');
    const status = await d.requestFriend(env, user, c);
    if (status === 'requested') {
      const by = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(m.from_user).first();
      // requestFriend has just queued "<name> wants to be friends": say who recommended them (the device reads it after the wake-up).
      await env.DB.prepare(`UPDATE notifications SET body = ? WHERE id = (SELECT id FROM notifications WHERE user_id = ? AND kind = 'friend_request' AND shown_at IS NULL ORDER BY created_at DESC LIMIT 1)`)
        .bind(`${by?.name || 'A friend'} recommended you · Tap to accept or decline`, c.id).run();
    }
    return json({ ok: true, status });
  });

  /**
   * Delete a 1:1 chat for me (Chats → swipe left): it leaves my list and its history is gone for me; products this
   * friend shared leave my "Shared with you". It shows again when either of us sends something new. Messages both of
   * us have deleted are removed for good. Works whether or not we are still friends.
   */
  route('DELETE', '/api/chats/:id', async ({ env, user, params }) => clearDm(env, user.id, params.id));
  async function clearDm(env, me, other) {
    if (other === me || /^g:/.test(other)) throw new HttpError(400, 'Not a chat');
    const pair = pairOf(me, other), at = nowIso();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, read_at, cleared_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(user_id, pair) DO UPDATE SET read_at = excluded.read_at, cleared_at = excluded.cleared_at`).bind(me, pair, at, at),
      env.DB.prepare('DELETE FROM shares WHERE from_user = ? AND to_user = ?').bind(other, me),
    ]);
    const theirs = (await env.DB.prepare('SELECT cleared_at FROM chat_reads WHERE user_id = ? AND pair = ?').bind(other, pair).first())?.cleared_at;
    if (theirs) {
      const upTo = theirs < at ? theirs : at;
      await env.DB.batch([
        env.DB.prepare('DELETE FROM chat_reactions WHERE message_id IN (SELECT id FROM chat_messages WHERE pair = ? AND created_at <= ?)').bind(pair, upTo),
        env.DB.prepare('DELETE FROM chat_messages WHERE pair = ? AND created_at <= ?').bind(pair, upTo),
      ]);
    }
    return json({ ok: true });
  }
  d.clearDm = clearDm;

  /** React to a friend's message: like | want | bought, or null to take it back. */
  route('POST', '/api/chat-messages/:id/react', async ({ env, user, params, request }) => {
    const m = await env.DB.prepare(`SELECT * FROM chat_messages WHERE id = ? AND (from_user = ? OR to_user = ?
        OR (pair LIKE 'g:%' AND EXISTS (SELECT 1 FROM chat_group_members g WHERE 'g:' || g.group_id = chat_messages.pair AND g.user_id = ?)))`).bind(params.id, user.id, user.id, user.id).first();
    if (!m || m.deleted_at) throw new HttpError(404, 'Not found');
    if (m.pair.startsWith('g:')) await d.groupMember(env, m.pair.slice(2), user.id);
    else await friendOf(env, user.id, m.from_user === user.id ? m.to_user : m.from_user);
    const emoji = (await body(request)).emoji;
    if (emoji == null) await env.DB.prepare('DELETE FROM chat_reactions WHERE message_id = ? AND user_id = ?').bind(m.id, user.id).run();
    else {
      if (!REACTIONS.includes(emoji)) throw new HttpError(400, 'Unknown reaction');
      await env.DB.prepare(`INSERT INTO chat_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at`).bind(m.id, user.id, emoji, nowIso()).run();
    }
    return json({ ok: true, emoji: emoji ?? null });
  });

  /**
   * Delete a message. ?for=me: only from my view (any message I can see). Otherwise (my own messages): for everyone,
   * the others see "Message deleted".
   */
  route('DELETE', '/api/chat-messages/:id', async ({ env, user, params, url }) => {
    if (url.searchParams.get('for') === 'me') {
      const m = await env.DB.prepare(`SELECT id FROM chat_messages WHERE id = ? AND (from_user = ? OR to_user = ?
          OR (pair LIKE 'g:%' AND EXISTS (SELECT 1 FROM chat_group_members g WHERE 'g:' || g.group_id = chat_messages.pair AND g.user_id = ?)))`).bind(params.id, user.id, user.id, user.id).first();
      if (!m) throw new HttpError(404, 'Not found');
      await env.DB.prepare('INSERT OR IGNORE INTO chat_hidden (user_id, message_id) VALUES (?, ?)').bind(user.id, m.id).run();
      return json({ ok: true });
    }
    const m = await env.DB.prepare('SELECT * FROM chat_messages WHERE id = ? AND from_user = ?').bind(params.id, user.id).first();
    if (!m) throw new HttpError(404, 'Not found');
    await env.DB.batch([
      env.DB.prepare('UPDATE chat_messages SET deleted_at = ? WHERE id = ?').bind(nowIso(), m.id),
      ...(m.product_id ? [env.DB.prepare('DELETE FROM shares WHERE from_user = ? AND to_user = ? AND product_id = ?').bind(m.from_user, m.to_user, m.product_id)] : []),
    ]);
    return json({ ok: true });
  });

  /** Report a person (optionally one message). Works even if they are no longer friends. */
  route('POST', '/api/chats/:id/report', async ({ env, user, params, request }) => {
    const b = await body(request);
    const reason = REPORT_REASONS.includes(b.reason) ? b.reason : null;
    if (!reason) throw new HttpError(400, 'Choose a reason');
    const them = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(params.id).first();
    if (!them || them.id === user.id) throw new HttpError(404, 'Not found');
    let messageId = null;
    if (b.message_id) {
      const m = await env.DB.prepare(`SELECT id FROM chat_messages WHERE id = ? AND from_user = ? AND (to_user = ?
          OR (pair LIKE 'g:%' AND EXISTS (SELECT 1 FROM chat_group_members g WHERE 'g:' || g.group_id = chat_messages.pair AND g.user_id = ?)))`).bind(String(b.message_id), them.id, user.id, user.id).first();
      messageId = m?.id || null;
    }
    await env.DB.prepare('INSERT INTO chat_reports (id, reporter, reported, message_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(uid(), user.id, them.id, messageId, reason, String(b.note || '').trim().slice(0, 300) || null, nowIso()).run();
    return json({ ok: true });
  });

  // ----- the sharer is told when a shared product goes onto a friend's list -----
  /** Called by addItem when a product is newly added to someone's list. */
  d.onListAdd = async (env, user, productId) => {
    const p = await env.DB.prepare('SELECT id, name, canonical_product_id AS c FROM retailer_product WHERE id = ?').bind(productId).first();
    if (!p) return;
    const since = new Date(Date.now() - FEEDBACK_DAYS * 86400e3).toISOString();
    const m = await env.DB.prepare(`SELECT m.id, m.pair, m.from_user, m.product_id FROM chat_messages m
        JOIN retailer_product mp ON mp.id = m.product_id
        WHERE m.kind = 'product' AND m.from_user <> ?1
          AND ((m.to_user = ?1 AND EXISTS (SELECT 1 FROM friendships f WHERE f.pair = m.pair AND f.status = 'accepted'))
            OR (m.pair LIKE 'g:%' AND EXISTS (SELECT 1 FROM chat_group_members gm WHERE 'g:' || gm.group_id = m.pair AND gm.user_id = ?1 AND gm.joined_at <= m.created_at)))
          AND m.deleted_at IS NULL AND m.created_at > ?
          AND (m.product_id = ? OR (? IS NOT NULL AND mp.canonical_product_id = ?))
          AND NOT EXISTS (SELECT 1 FROM chat_messages a WHERE a.kind = 'added' AND a.reply_to = m.id)
          AND m.created_at > COALESCE((SELECT r.cleared_at FROM chat_reads r WHERE r.user_id = ?1 AND r.pair = m.pair), '')
        ORDER BY m.created_at DESC LIMIT 1`).bind(user.id, since, p.id, p.c, p.c).first();
    if (!m) return;
    const me = await ensureSocial(env, user);
    const grp = m.pair.startsWith('g:');
    await env.DB.prepare("INSERT INTO chat_messages (id, pair, from_user, to_user, kind, product_id, reply_to, created_at) VALUES (?, ?, ?, ?, 'added', ?, ?, ?)")
      .bind(uid(), m.pair, me.id, grp ? m.pair : m.from_user, m.product_id, m.id, nowIso()).run();
    await notify(env, m.from_user, { kind: 'chat', title: `${me.name} added your find to their list`, body: `${p.name} · Tap to say hi`,
      url: grp ? `/#/group/${encodeURIComponent(m.pair.slice(2))}` : `/#/chat/${encodeURIComponent(me.id)}` });
  };

  // ----- People you may know -----
  route('GET', '/api/friends/suggestions', async ({ env, user }) => {
    const me = user.id;
    const known = new Set([me, ...(await env.DB.prepare('SELECT a, b FROM friendships WHERE a = ? OR b = ?').bind(me, me).all()).results.flatMap((r) => [r.a, r.b])]);
    for (const r of (await env.DB.prepare('SELECT other_id FROM friend_suggest_hidden WHERE user_id = ?').bind(me).all()).results) known.add(r.other_id);
    const cand = new Map();
    const add = (id, fn) => { if (known.has(id) || /^d:/.test(id)) return; const c = cand.get(id) || { id, openedMine: false, openedTheirs: false, mutual: 0 }; fn(c); cand.set(id, c); };
    for (const r of (await env.DB.prepare('SELECT DISTINCT user_id FROM share_link_views WHERE owner_id = ?').bind(me).all()).results) add(r.user_id, (c) => { c.openedMine = true; });
    for (const r of (await env.DB.prepare('SELECT DISTINCT owner_id FROM share_link_views WHERE user_id = ?').bind(me).all()).results) add(r.owner_id, (c) => { c.openedTheirs = true; });
    const mutual = (await env.DB.prepare(`WITH mine AS (SELECT CASE WHEN a = ?1 THEN b ELSE a END AS f FROM friendships WHERE status = 'accepted' AND (a = ?1 OR b = ?1))
        SELECT CASE WHEN fr.a IN (SELECT f FROM mine) THEN fr.b ELSE fr.a END AS cand, COUNT(*) AS n
        FROM friendships fr WHERE fr.status = 'accepted' AND (fr.a IN (SELECT f FROM mine) OR fr.b IN (SELECT f FROM mine)) GROUP BY cand`).bind(me).all()).results;
    for (const r of mutual) add(r.cand, (c) => { c.mutual = r.n; });
    for (const r of (await env.DB.prepare(`SELECT m.contact_id, u.name FROM chat_messages m JOIN users u ON u.id = m.from_user
        WHERE m.to_user = ? AND m.kind = 'contact' AND m.deleted_at IS NULL ORDER BY m.created_at DESC`).bind(me).all()).results) add(r.contact_id, (c) => { c.introducedBy = c.introducedBy || r.name; });
    const ids = [...cand.keys()];
    if (!ids.length) return json({ people: [] });
    const users = new Map();
    for (let i = 0; i < ids.length; i += 80) {
      const chunk = ids.slice(i, i + 80);
      for (const u of (await env.DB.prepare(`SELECT id, name, handle, is_design FROM users WHERE id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all()).results) if (!u.is_design) users.set(u.id, u);
    }
    const people = [...cand.values()].filter((c) => users.has(c.id))
      .map((c) => ({ id: c.id, name: users.get(c.id).name, handle: users.get(c.id).handle, mutual: c.mutual, openedMine: c.openedMine, openedTheirs: c.openedTheirs, introducedBy: c.introducedBy || null, score: (c.introducedBy ? 150 : 0) + (c.openedMine ? 100 : 0) + (c.openedTheirs ? 60 : 0) + c.mutual * 10 }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, 12)
      .map(({ score, ...p }) => p);
    return json({ people });
  });
  route('POST', '/api/friends/suggestions/:id/hide', async ({ env, user, params }) => {
    await env.DB.prepare('INSERT OR IGNORE INTO friend_suggest_hidden (user_id, other_id, created_at) VALUES (?, ?, ?)').bind(user.id, params.id, nowIso()).run();
    return json({ ok: true });
  });
  /** Ask someone from the suggestions (by id: only people we suggested can be asked this way). */
  route('POST', '/api/friends/suggestions/:id/add', async ({ env, user, params }) => {
    const u = await env.DB.prepare('SELECT id, name, handle FROM users WHERE id = ?').bind(params.id).first();
    if (!u) throw new HttpError(404, 'Not found');
    return json({ ok: true, status: await d.requestFriend(env, user, u) });
  });

  // ----- Admin → Chat reports -----
  route('GET', '/api/admin/chat-reports', async ({ env }) => {
    const rows = (await env.DB.prepare(`SELECT r.*, a.name AS reporter_name, b.name AS reported_name, m.body AS message, m.kind AS message_kind, m.created_at AS message_at
        FROM chat_reports r LEFT JOIN users a ON a.id = r.reporter LEFT JOIN users b ON b.id = r.reported LEFT JOIN chat_messages m ON m.id = r.message_id
        ORDER BY r.status = 'open' DESC, r.created_at DESC LIMIT 200`).all()).results;
    return json({ reports: rows });
  }, { admin: true });
  route('POST', '/api/admin/chat-reports/:id/done', async ({ env, params }) => {
    await env.DB.prepare("UPDATE chat_reports SET status = 'done' WHERE id = ?").bind(params.id).run();
    return json({ ok: true });
  }, { admin: true });
}
