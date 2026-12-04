// Group chats (3 Dec): several friends in one chat, built around products like the 1:1 chats.
// Registered from shared/api.js after registerChatRoutes (uses its helpers on `d`).
//
// Rules:
//   - Anyone starts a group with at least 2 of their friends (3+ people) and becomes its owner.
//   - Every member can add more of THEIR friends; only the owner can remove people.
//   - Only the owner sets the group notice (one line, pinned at the top of the chat; empty clears it).
//   - The owner can hand ownership to another member and then loses the owner's rights. If the owner leaves, the
//     member who has been in the group longest becomes owner.
//   - Only the owner renames the group (empty name = shown as the members' names). Anyone can leave. A group with
//     one person left stays, history and all; it is dissolved (messages deleted) when that last person leaves it or
//     deletes it from their Chats.
//   - The owner can dissolve the group: everyone is taken out and the messages are deleted. Each member keeps one row
//     in Chats saying it was dissolved (or, for someone the owner removed, that they were removed) until they delete it.
//   - "Owner approves new members" (set when starting the group, the owner can change it): people a member adds wait
//     for the owner. Anyone can set Settings → Privacy → "Ask me before adding me to a group": they are invited and
//     join only if they accept (after the owner, if both apply).
//   - Members don't have to be friends with each other: each can send any other member a friend request from the
//     group (the other person still accepts). Messages from someone you blocked are hidden from you.
//   - Shared products, reactions (👍 🛒 ✅ with counts), deleting your own message and reporting work as in 1:1 chats.
//   - Pushes are spaced out per person per group, like 1:1 chats.
const PAGE = 50;
const TEXT_MAX = 500;
const NAME_MAX = 40;
const NOTICE_MAX = 200;
const MAX_MEMBERS = 50;

import { storePhoto, dropPhoto } from './avatar-api.js';

export function registerGroupRoutes(d) {
  const { route, json, HttpError, body, nowIso, uid, ensureSocial, requestFriend, notify } = d;
  const pairOf = (x, y) => (x < y ? `${x}|${y}` : `${y}|${x}`);
  const gpair = (id) => `g:${id}`;

  /** The group, if I'm in it. */
  async function groupMember(env, groupId, me) {
    const g = await env.DB.prepare(`SELECT g.* FROM chat_groups g JOIN chat_group_members m ON m.group_id = g.id AND m.user_id = ? WHERE g.id = ?`).bind(me, groupId).first();
    if (!g) throw new HttpError(404, 'You are not in this group');
    return g;
  }
  d.groupMember = groupMember;
  async function groupOwner(env, groupId, me) {
    const g = await groupMember(env, groupId, me);
    if (g.owner_id !== me) throw new HttpError(403, 'Only the group owner can do this');
    return g;
  }

  async function members(env, groupId) {
    return (await env.DB.prepare(`SELECT u.id, u.name, u.handle, m.joined_at, m.added_by FROM chat_group_members m JOIN users u ON u.id = m.user_id
        WHERE m.group_id = ? ORDER BY m.joined_at, u.name`).bind(groupId).all()).results;
  }

  /** Where I stand with each person (same words as contact cards). */
  async function statuses(env, me, ids) {
    const out = new Map();
    for (const id of ids) {
      if (id === me) { out.set(id, 'self'); continue; }
      const f = await env.DB.prepare('SELECT status, requested_by, blocked_by FROM friendships WHERE pair = ?').bind(pairOf(me, id)).first();
      out.set(id, !f ? 'none' : f.status === 'accepted' ? 'friends' : f.status === 'blocked' ? (f.blocked_by === me ? 'you_blocked' : 'none')
        : f.requested_by === me ? 'requested' : 'they_requested');
    }
    return out;
  }

  /** The name shown: the group's name, or the other members' names. */
  const titleOf = (g, list, me) => {
    if (g.name) return g.name;
    const others = list.filter((u) => u.id !== me).map((u) => u.name);
    if (!others.length) return 'Just you';
    return others.length <= 3 ? others.join(', ') : `${others.slice(0, 3).join(', ')} +${others.length - 3}`;
  };

  async function blockedByMe(env, me) {
    return new Set((await env.DB.prepare("SELECT a, b FROM friendships WHERE status = 'blocked' AND blocked_by = ? AND (a = ? OR b = ?)").bind(me, me, me).all()).results
      .map((r) => (r.a === me ? r.b : r.a)));
  }

  async function messagesOut(env, me, rows, names) {
    const prods = await d.chatProducts(env, rows.map((r) => r.product_id));
    const reacts = await d.chatReactions(env, rows.map((r) => r.id));
    return rows.map((r) => {
      const rs = reacts.get(r.id) || [];
      const counts = {};
      for (const x of rs) counts[x.emoji] = (counts[x.emoji] || 0) + 1;
      return {
        id: r.id, kind: r.kind, mine: r.from_user === me, from: { id: r.from_user, name: names.get(r.from_user) || 'Someone' },
        text: r.deleted_at ? null : r.body, deleted: !!r.deleted_at, createdAt: r.created_at,
        ...(r.product_id && !r.deleted_at ? prods.get(r.product_id) || {} : {}),
        reactions: { mine: rs.find((x) => x.user_id === me)?.emoji || null, counts },
      };
    });
  }

  /** Every name that can appear as a sender (members, and people who have left). */
  async function senderNames(env, rows, list) {
    const names = new Map(list.map((u) => [u.id, u.name]));
    for (const id of new Set(rows.map((r) => r.from_user))) {
      if (names.has(id)) continue;
      const u = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(id).first();
      if (u) names.set(id, u.name);
    }
    return names;
  }

  async function addEvent(env, groupId, from, text) {
    const id = uid(), at = nowIso();
    await env.DB.prepare("INSERT INTO chat_messages (id, pair, from_user, to_user, kind, body, created_at) VALUES (?, ?, ?, ?, 'event', ?, ?)")
      .bind(id, gpair(groupId), from, gpair(groupId), text, at).run();
    await env.DB.prepare('UPDATE chat_groups SET updated_at = ? WHERE id = ?').bind(at, groupId).run();
    return at;
  }

  const listNames = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

  /** Only my accepted friends can be put into a group by me. */
  async function myFriends(env, me, ids) {
    const out = [];
    for (const id of ids) {
      if (id === me) continue;
      const u = await env.DB.prepare(`SELECT u.id, u.name FROM friendships f JOIN users u ON u.id = ? WHERE f.pair = ? AND f.status = 'accepted'`).bind(id, pairOf(me, id)).first();
      if (u) out.push(u);
    }
    return out;
  }

  async function pushGroup(env, groupId, fromId, title, text) {
    for (const u of await members(env, groupId)) {
      if (u.id === fromId) continue;
      await d.pushChat(env, u.id, gpair(groupId), title, text, fromId, `/#/group/${encodeURIComponent(groupId)}`);
    }
  }

  // ----- used by /api/chats and /api/social -----
  d.groupChatRows = async (env, me) => {
    const groups = (await env.DB.prepare(`SELECT g.* FROM chat_groups g JOIN chat_group_members m ON m.group_id = g.id WHERE m.user_id = ?`).bind(me).all()).results;
    const out = [];
    for (const g of groups) {
      const list = await members(env, g.id);
      const last = await env.DB.prepare(`SELECT m.*, p.name AS pname, u.name AS fname FROM chat_messages m LEFT JOIN retailer_product p ON p.id = m.product_id
          LEFT JOIN users u ON u.id = m.from_user WHERE m.pair = ? ORDER BY m.created_at DESC LIMIT 1`).bind(gpair(g.id)).first();
      const unread = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM chat_messages m LEFT JOIN chat_reads r ON r.user_id = ? AND r.pair = m.pair
          WHERE m.pair = ? AND m.from_user <> ? AND m.deleted_at IS NULL AND m.created_at > COALESCE(r.read_at, '')`).bind(me, gpair(g.id), me).first()).n;
      let text = null;
      if (last) {
        const who = last.from_user === me ? 'You' : (last.fname || 'Someone').split(' ')[0];
        text = last.deleted_at ? 'Message deleted' : last.kind === 'event' ? last.body
          : last.kind === 'product' ? `${who} shared: ${last.pname || 'a product'}` : `${who}: ${last.body || ''}`;
      }
      out.push({ group: { id: g.id, name: g.name, title: titleOf(g, list, me), count: list.length },
        last: last ? { text, at: last.created_at, kind: last.kind } : null, unread, at: last?.created_at || g.updated_at });
    }
    return out;
  };
  d.unreadGroups = async (env, me) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM chat_messages m
      JOIN chat_group_members g ON 'g:' || g.group_id = m.pair AND g.user_id = ?
      LEFT JOIN chat_reads r ON r.user_id = ? AND r.pair = m.pair
      WHERE m.pair LIKE 'g:%' AND m.from_user <> ? AND m.deleted_at IS NULL AND m.created_at > COALESCE(r.read_at, '')`).bind(me, me, me).first()).n;
  /** My groups, for the share sheet. */
  d.myGroups = async (env, me) => (await d.groupChatRows(env, me)).sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .map((c) => ({ id: c.group.id, title: c.group.title, count: c.group.count }));

  // ----- routes -----
  /** Start a group with some of my friends ({ members: [ids], name? }). */
  route('POST', '/api/groups', async ({ env, user, request }) => {
    const me = await ensureSocial(env, user);
    const b = await body(request);
    const ids = [...new Set((Array.isArray(b.members) ? b.members : []).map(String))].slice(0, MAX_MEMBERS - 1);
    const friends = await myFriends(env, me.id, ids);
    if (friends.length < 2) throw new HttpError(400, 'Choose at least 2 friends for a group');
    const name = String(b.name || '').trim().replace(/\s+/g, ' ').slice(0, NAME_MAX) || null;
    const id = uid(), at = nowIso();
    const approve = b.approveInvites ? 1 : 0;
    await env.DB.batch([
      env.DB.prepare('INSERT INTO chat_groups (id, name, created_by, owner_id, approve_invites, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, name, me.id, me.id, approve, at, at),
      env.DB.prepare('INSERT INTO chat_group_members (group_id, user_id, added_by, joined_at) VALUES (?, ?, ?, ?)').bind(id, me.id, me.id, at),
    ]);
    const g = { id, name, owner_id: me.id, approve_invites: approve };
    const { added, pending } = await admit(env, g, me, friends);
    await addEvent(env, id, me.id, `${me.name} started the group${name ? ` “${name}”` : ''}${added.length ? ` with ${listNames(added.map((f) => f.name))}` : ''}`);
    if (pending.length) await addEvent(env, id, me.id, `Invited ${listNames(pending.map((f) => f.name))} · they join once they accept`);
    await env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, read_at) VALUES (?, ?, ?) ON CONFLICT(user_id, pair) DO UPDATE SET read_at = excluded.read_at`).bind(me.id, gpair(id), nowIso()).run();
    await pushGroup(env, id, me.id, `${me.name} added you to a group`, name || `With ${listNames(added.map((f) => f.name))}`);
    return json({ ok: true, id, added: added.length, pending: pending.map((p) => ({ name: p.name, stage: p.stage })) });
  });

  /** One group chat: like GET /api/chats/:id (?after= polling, ?before= older, ?read=1), plus the members. */
  route('GET', '/api/groups/:id', async ({ env, user, url, params }) => {
    const me = user.id;
    const g = await groupMember(env, params.id, me);
    const pair = gpair(g.id);
    const after = url.searchParams.get('after'), before = url.searchParams.get('before');
    let rows;
    if (after) rows = (await env.DB.prepare('SELECT * FROM chat_messages WHERE pair = ? AND created_at > ? ORDER BY created_at LIMIT 100').bind(pair, after).all()).results;
    else rows = (await env.DB.prepare(`SELECT * FROM chat_messages WHERE pair = ? ${before ? 'AND created_at < ?' : ''} ORDER BY created_at DESC LIMIT ${PAGE + 1}`)
      .bind(...(before ? [pair, before] : [pair])).all()).results.reverse();
    const more = !after && rows.length > PAGE;
    if (more) rows = rows.slice(1);
    const blocked = await blockedByMe(env, me);
    rows = rows.filter((r) => !blocked.has(r.from_user));
    const list = await members(env, g.id);
    const st = await statuses(env, me, list.map((u) => u.id));
    const messages = await messagesOut(env, me, rows, await senderNames(env, rows, list));
    let reactions;
    if (after) {
      // Recent messages' reactions, so counts stay current while the chat is open.
      const recent = (await env.DB.prepare(`SELECT r.message_id, r.user_id, r.emoji FROM chat_reactions r JOIN chat_messages m ON m.id = r.message_id
          WHERE m.pair = ? AND m.created_at > ?`).bind(pair, new Date(Date.now() - 14 * 86400e3).toISOString()).all()).results;
      reactions = {};
      for (const r of recent) {
        const x = (reactions[r.message_id] = reactions[r.message_id] || { mine: null, counts: {} });
        if (r.user_id === me) x.mine = r.emoji;
        x.counts[r.emoji] = (x.counts[r.emoji] || 0) + 1;
      }
    }
    if (url.searchParams.get('read') === '1') {
      await env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, read_at) VALUES (?, ?, ?) ON CONFLICT(user_id, pair) DO UPDATE SET read_at = excluded.read_at`).bind(me, pair, nowIso()).run();
    }
    return json({
      group: { id: g.id, name: g.name, title: titleOf(g, list, me), ownerId: g.owner_id, isOwner: g.owner_id === me,
        notice: g.notice ? { text: g.notice, by: list.find((u) => u.id === g.notice_by)?.name || null, at: g.notice_at } : null,
        members: list.map((u) => ({ id: u.id, name: u.name, handle: u.handle, status: st.get(u.id), owner: u.id === g.owner_id }))
          .sort((a, b) => (b.owner ? 1 : 0) - (a.owner ? 1 : 0)) },
      messages, more, reactions, now: nowIso(),
    });
  });

  /** Send a text, or share a product ({ product_id, text }). */
  route('POST', '/api/groups/:id', async ({ env, user, params, request }) => {
    const me = await ensureSocial(env, user);
    const g = await groupMember(env, params.id, me.id);
    const b = await body(request);
    const text = String(b.text || '').trim().slice(0, TEXT_MAX) || null;
    let product = null;
    if (b.product_id) {
      product = await env.DB.prepare('SELECT id, name FROM retailer_product WHERE id = ?').bind(String(b.product_id)).first();
      if (!product) throw new HttpError(404, 'Product not found');
    }
    if (!text && !product) throw new HttpError(400, 'Write a message');
    await d.rateCheck(env, me.id);
    const id = uid(), at = nowIso(), pair = gpair(g.id);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO chat_messages (id, pair, from_user, to_user, kind, body, product_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, pair, me.id, pair, product ? 'product' : 'text', text, product?.id || null, at),
      env.DB.prepare('UPDATE chat_groups SET updated_at = ? WHERE id = ?').bind(at, g.id),
      env.DB.prepare(`INSERT INTO chat_reads (user_id, pair, read_at) VALUES (?, ?, ?) ON CONFLICT(user_id, pair) DO UPDATE SET read_at = excluded.read_at`).bind(me.id, pair, at),
    ]);
    await pushGroup(env, g.id, me.id, g.name || 'Group chat', `${me.name}: ${product ? `shared ${product.name}${text ? ` “${text}”` : ''}` : text}`);
    const [msg] = await messagesOut(env, me.id, [{ id, from_user: me.id, kind: product ? 'product' : 'text', body: text, product_id: product?.id || null, created_at: at }], new Map([[me.id, me.name]]));
    return json({ ok: true, message: msg });
  });

  /** Rename ({ name }; empty = back to the members' names). Owner only. */
  route('PUT', '/api/groups/:id', async ({ env, user, params, request }) => {
    const g = await groupOwner(env, params.id, user.id);
    const name = String((await body(request)).name || '').trim().replace(/\s+/g, ' ').slice(0, NAME_MAX) || null;
    if (name === g.name) return json({ ok: true, name });
    await env.DB.prepare('UPDATE chat_groups SET name = ? WHERE id = ?').bind(name, g.id).run();
    await addEvent(env, g.id, user.id, name ? `${user.name} named the group “${name}”` : `${user.name} removed the group name`);
    return json({ ok: true, name });
  });

  /** Add some of my friends ({ ids }). */
  route('POST', '/api/groups/:id/members', async ({ env, user, params, request }) => {
    const g = await groupMember(env, params.id, user.id);
    const b = await body(request);
    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(String))];
    const inGroup = new Set((await members(env, g.id)).map((u) => u.id));
    const add = (await myFriends(env, user.id, ids.filter((id) => !inGroup.has(id)))).slice(0, MAX_MEMBERS - inGroup.size);
    if (!add.length) throw new HttpError(400, inGroup.size >= MAX_MEMBERS ? `A group can have up to ${MAX_MEMBERS} people` : 'Choose friends who aren’t in the group yet');
    const { added, pending } = await admit(env, g, user, add);
    if (added.length) await addEvent(env, g.id, user.id, `${user.name} added ${listNames(added.map((f) => f.name))}`);
    for (const f of added) await notify(env, f.id, { kind: 'chat', title: `${user.name} added you to a group`, body: g.name || 'Tap to say hi', url: `/#/group/${encodeURIComponent(g.id)}` });
    return json({ ok: true, added: added.length, pending: pending.map((p) => ({ name: p.name, stage: p.stage })) });
  });

  /** Leave. The last one out dissolves the group: its messages are deleted. */
  route('POST', '/api/groups/:id/leave', async ({ env, user, params }) => {
    const g = await groupMember(env, params.id, user.id);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM chat_group_members WHERE group_id = ? AND user_id = ?').bind(g.id, user.id),
      env.DB.prepare('DELETE FROM chat_reads WHERE user_id = ? AND pair = ?').bind(user.id, gpair(g.id)),
    ]);
    const next = await env.DB.prepare('SELECT u.id, u.name FROM chat_group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? ORDER BY m.joined_at, u.name LIMIT 1').bind(g.id).first();
    if (!next) { await dissolveEmpty(env, g.id); return json({ ok: true, dissolved: true }); }
    {
      await addEvent(env, g.id, user.id, `${user.name} left the group`);
      if (g.owner_id === user.id) {
        await env.DB.prepare('UPDATE chat_groups SET owner_id = ? WHERE id = ?').bind(next.id, g.id).run();
        await addEvent(env, g.id, next.id, `${next.name} is now the group owner`);
      }
    }
    return json({ ok: true });
  });

  /** Owner: set the group notice ({ text }; empty clears it). Everyone is told. */
  route('PUT', '/api/groups/:id/notice', async ({ env, user, params, request }) => {
    const g = await groupOwner(env, params.id, user.id);
    const text = String((await body(request)).text || '').trim().replace(/\s+/g, ' ').slice(0, NOTICE_MAX) || null;
    if (text === g.notice) return json({ ok: true, notice: text });
    const at = nowIso();
    await env.DB.prepare('UPDATE chat_groups SET notice = ?, notice_by = ?, notice_at = ? WHERE id = ?').bind(text, text ? user.id : null, text ? at : null, g.id).run();
    await addEvent(env, g.id, user.id, text ? `${user.name} updated the group notice: “${text}”` : `${user.name} removed the group notice`);
    if (text) await pushGroup(env, g.id, user.id, `Group notice · ${g.name || 'your group'}`, text);
    return json({ ok: true, notice: text });
  });

  /** Owner: remove someone from the group (not themselves: they leave instead). */
  route('DELETE', '/api/groups/:id/members/:uid', async ({ env, user, params }) => {
    const g = await groupOwner(env, params.id, user.id);
    if (params.uid === user.id) throw new HttpError(400, 'To go, leave the group instead');
    const u = await env.DB.prepare('SELECT u.id, u.name FROM chat_group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? AND m.user_id = ?').bind(g.id, params.uid).first();
    if (!u) throw new HttpError(404, 'This person is not in the group');
    const title = titleOf(g, await members(env, g.id), u.id);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM chat_group_members WHERE group_id = ? AND user_id = ?').bind(g.id, u.id),
      env.DB.prepare('DELETE FROM chat_reads WHERE user_id = ? AND pair = ?').bind(u.id, gpair(g.id)),
      env.DB.prepare(`INSERT INTO chat_group_gone (group_id, user_id, title, reason, by_name, at) VALUES (?, ?, ?, 'removed', ?, ?)
          ON CONFLICT(group_id, user_id) DO UPDATE SET title = excluded.title, reason = 'removed', by_name = excluded.by_name, at = excluded.at`).bind(g.id, u.id, title, user.name, nowIso()),
    ]);
    await addEvent(env, g.id, user.id, `${user.name} removed ${u.name}`);
    await notify(env, u.id, { kind: 'chat', title: `${user.name} removed you from a group`, body: title, url: `/#/group/${encodeURIComponent(g.id)}` });
    return json({ ok: true });
  });

  /** Owner: hand ownership to another member ({ user_id }). The old owner becomes a normal member. */
  route('POST', '/api/groups/:id/owner', async ({ env, user, params, request }) => {
    const g = await groupOwner(env, params.id, user.id);
    const to = String((await body(request)).user_id || '');
    if (to === user.id) throw new HttpError(400, 'You are already the owner');
    const u = await env.DB.prepare('SELECT u.id, u.name FROM chat_group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? AND m.user_id = ?').bind(g.id, to).first();
    if (!u) throw new HttpError(404, 'This person is not in the group');
    await env.DB.prepare('UPDATE chat_groups SET owner_id = ? WHERE id = ?').bind(u.id, g.id).run();
    await addEvent(env, g.id, user.id, `${user.name} made ${u.name} the group owner`);
    await notify(env, u.id, { kind: 'chat', title: `You're now the owner of ${g.name || 'a group'}`, body: `${user.name} handed the group to you`, url: `/#/group/${encodeURIComponent(g.id)}` });
    return json({ ok: true });
  });

  async function deleteGroup(env, id) {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM chat_reactions WHERE message_id IN (SELECT id FROM chat_messages WHERE pair = ?)').bind(gpair(id)),
      env.DB.prepare('DELETE FROM chat_messages WHERE pair = ?').bind(gpair(id)),
      env.DB.prepare('DELETE FROM chat_reads WHERE pair = ?').bind(gpair(id)),
      env.DB.prepare('DELETE FROM chat_group_members WHERE group_id = ?').bind(id),
      env.DB.prepare('DELETE FROM chat_group_invites WHERE group_id = ?').bind(id),
      env.DB.prepare('DELETE FROM chat_hidden WHERE message_id NOT IN (SELECT id FROM chat_messages)'),
      env.DB.prepare('DELETE FROM user_avatars WHERE user_id = ?').bind(gpair(id)),
      env.DB.prepare('DELETE FROM chat_groups WHERE id = ?').bind(id),
    ]);
  }
  d.deleteGroup = deleteGroup;

  /** Group photo (5 Dec): only the owner sets or removes it; everyone sees a note in the chat. */
  route('PUT', '/api/groups/:id/avatar', async ({ env, user, params, request }) => {
    const g = await groupOwner(env, params.id, user.id);
    const v = await storePhoto(env, request, gpair(g.id), HttpError);
    await addEvent(env, g.id, user.id, `${user.name} changed the group photo`);
    return json({ ok: true, v });
  });
  route('DELETE', '/api/groups/:id/avatar', async ({ env, user, params }) => {
    const g = await groupOwner(env, params.id, user.id);
    await dropPhoto(env, gpair(g.id));
    await addEvent(env, g.id, user.id, `${user.name} removed the group photo`);
    return json({ ok: true });
  });
  /** The last person is gone: delete the group, and any "removed" rows other people still have for it. */
  async function dissolveEmpty(env, id) {
    await env.DB.prepare('DELETE FROM chat_group_gone WHERE group_id = ?').bind(id).run();
    await deleteGroup(env, id);
  }
  d.dissolveEmpty = dissolveEmpty;

  /** Owner: dissolve the group. Everyone is taken out, the messages are deleted; each member keeps a "dissolved" row. */
  route('DELETE', '/api/groups/:id', async ({ env, user, params }) => {
    const g = await groupOwner(env, params.id, user.id);
    const list = await members(env, g.id);
    const at = nowIso();
    await env.DB.batch(list.map((u) => env.DB.prepare(`INSERT INTO chat_group_gone (group_id, user_id, title, reason, by_name, at) VALUES (?, ?, ?, 'dissolved', ?, ?)
        ON CONFLICT(group_id, user_id) DO UPDATE SET title = excluded.title, reason = 'dissolved', by_name = excluded.by_name, at = excluded.at`).bind(g.id, u.id, titleOf(g, list, u.id), user.name, at)));
    await deleteGroup(env, g.id);
    for (const u of list) if (u.id !== user.id) await notify(env, u.id, { kind: 'chat', title: `${user.name} dissolved a group`, body: titleOf(g, list, u.id), url: `/#/group/${encodeURIComponent(g.id)}` });
    return json({ ok: true });
  });

  /**
   * Owner: remove a shared deal (Chat info → Shared deals → swipe left). Every message sharing that product in the
   * group leaves the chat for everyone (and the "added it to their list" notes about it); replies quoting it show
   * "This deal was removed by the group owner".
   */
  route('DELETE', '/api/groups/:id/deals/:pid', async ({ env, user, params }) => {
    const g = await groupOwner(env, params.id, user.id);
    const ids = (await env.DB.prepare("SELECT id FROM chat_messages WHERE pair = ? AND kind = 'product' AND product_id = ? AND removed_by IS NULL").bind(gpair(g.id), params.pid).all()).results.map((r) => r.id);
    if (!ids.length) throw new HttpError(404, 'This deal is no longer in the group');
    const q = ids.map(() => '?').join(','), at = nowIso();
    await env.DB.batch([
      env.DB.prepare(`UPDATE chat_messages SET deleted_at = COALESCE(deleted_at, ?), removed_by = ? WHERE pair = ? AND (id IN (${q}) OR (kind = 'added' AND reply_to IN (${q})))`).bind(at, user.id, gpair(g.id), ...ids, ...ids),
      env.DB.prepare(`DELETE FROM chat_reactions WHERE message_id IN (${q})`).bind(...ids),
    ]);
    return json({ ok: true, removed: ids.length });
  });

  /** Owner: group settings ({ approveInvites }). */
  route('PUT', '/api/groups/:id/settings', async ({ env, user, params, request }) => {
    const g = await groupOwner(env, params.id, user.id);
    const on = (await body(request)).approveInvites ? 1 : 0;
    if (on !== (g.approve_invites ? 1 : 0)) {
      await env.DB.prepare('UPDATE chat_groups SET approve_invites = ? WHERE id = ?').bind(on, g.id).run();
      await addEvent(env, g.id, user.id, on ? `${user.name} turned on: the owner approves new members` : `${user.name} turned off owner approval for new members`);
    }
    return json({ ok: true, approveInvites: !!on });
  });

  // ----- invitations: owner approval, and people who asked to be asked first -----
  /**
   * Put people into the group, or invite them: when a member (not the owner) adds people to a group that needs the
   * owner's approval, they wait for the owner; people who asked to be asked first get an invitation.
   * Returns { added: [users], pending: [users] }.
   */
  async function admit(env, g, adder, people) {
    const at = nowIso();
    const added = [], pending = [];
    const consent = new Set();
    if (people.length) {
      for (const r of (await env.DB.prepare(`SELECT id FROM users WHERE group_consent = 1 AND id IN (${people.map(() => '?').join(',')})`).bind(...people.map((p) => p.id)).all()).results) consent.add(r.id);
    }
    const stmts = [];
    for (const p of people) {
      const stage = adder.id !== g.owner_id && g.approve_invites ? 'owner' : consent.has(p.id) ? 'user' : null;
      if (!stage) {
        added.push(p);
        stmts.push(env.DB.prepare('INSERT OR IGNORE INTO chat_group_members (group_id, user_id, added_by, joined_at) VALUES (?, ?, ?, ?)').bind(g.id, p.id, adder.id, at));
        stmts.push(env.DB.prepare('DELETE FROM chat_group_gone WHERE group_id = ? AND user_id = ?').bind(g.id, p.id));
        stmts.push(env.DB.prepare('DELETE FROM chat_group_invites WHERE group_id = ? AND user_id = ?').bind(g.id, p.id));
      } else {
        pending.push({ ...p, stage });
        stmts.push(env.DB.prepare(`INSERT INTO chat_group_invites (id, group_id, user_id, invited_by, stage, created_at) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(group_id, user_id) DO UPDATE SET invited_by = excluded.invited_by, stage = excluded.stage, created_at = excluded.created_at`).bind(uid(), g.id, p.id, adder.id, stage, at));
      }
    }
    if (stmts.length) await env.DB.batch(stmts);
    const title = g.name || 'a group';
    for (const p of pending) {
      if (p.stage === 'user') await notify(env, p.id, { kind: 'chat', title: `${adder.name} invited you to a group`, body: `${title} · Tap to join or decline`, url: '/#/chats' });
    }
    if (pending.some((p) => p.stage === 'owner')) {
      await notify(env, g.owner_id, { kind: 'chat', title: `${adder.name} wants to add people to ${title}`, body: 'Tap to approve or decline', url: `/#/group/${encodeURIComponent(g.id)}` });
    }
    return { added, pending };
  }

  /** Owner: approve or decline someone waiting ({ approve }). If they asked to be asked first, they are invited next. */
  route('POST', '/api/groups/:id/invites/:inv', async ({ env, user, params, request }) => {
    const g = await groupOwner(env, params.id, user.id);
    const inv = await env.DB.prepare("SELECT i.*, u.name FROM chat_group_invites i JOIN users u ON u.id = i.user_id WHERE i.id = ? AND i.group_id = ? AND i.stage = 'owner'").bind(params.inv, g.id).first();
    if (!inv) throw new HttpError(404, 'This request has already been handled');
    if (!(await body(request)).approve) {
      await env.DB.prepare('DELETE FROM chat_group_invites WHERE id = ?').bind(inv.id).run();
      return json({ ok: true, status: 'declined' });
    }
    const consent = (await env.DB.prepare('SELECT group_consent FROM users WHERE id = ?').bind(inv.user_id).first())?.group_consent;
    if (consent) {
      await env.DB.prepare("UPDATE chat_group_invites SET stage = 'user' WHERE id = ?").bind(inv.id).run();
      const by = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(inv.invited_by).first();
      await notify(env, inv.user_id, { kind: 'chat', title: `${by?.name || user.name} invited you to a group`, body: `${g.name || 'A group'} · Tap to join or decline`, url: '/#/chats' });
      return json({ ok: true, status: 'invited' });
    }
    await joinFromInvite(env, g, inv);
    return json({ ok: true, status: 'added' });
  });

  async function joinFromInvite(env, g, inv) {
    const at = nowIso();
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO chat_group_members (group_id, user_id, added_by, joined_at) VALUES (?, ?, ?, ?)').bind(g.id, inv.user_id, inv.invited_by, at),
      env.DB.prepare('DELETE FROM chat_group_invites WHERE id = ?').bind(inv.id),
      env.DB.prepare('DELETE FROM chat_group_gone WHERE group_id = ? AND user_id = ?').bind(g.id, inv.user_id),
    ]);
    const who = await env.DB.prepare('SELECT u.name, b.name AS by_name FROM users u LEFT JOIN users b ON b.id = ? WHERE u.id = ?').bind(inv.invited_by, inv.user_id).first();
    await addEvent(env, g.id, inv.user_id, `${who?.name || 'Someone'} joined${who?.by_name ? ` (invited by ${who.by_name})` : ''}`);
  }

  /** My invitations (Chats, top). */
  d.groupInvites = async (env, me) => (await env.DB.prepare(`SELECT i.id, i.group_id, g.name, b.name AS by_name, i.created_at FROM chat_group_invites i
      JOIN chat_groups g ON g.id = i.group_id LEFT JOIN users b ON b.id = i.invited_by WHERE i.user_id = ? AND i.stage = 'user' ORDER BY i.created_at DESC`).bind(me).all()).results
    .map((r) => ({ id: r.id, groupId: r.group_id, title: r.name || 'A group', by: r.by_name || 'Someone', at: r.created_at }));
  route('GET', '/api/group-invites', async ({ env, user }) => json({ invites: await d.groupInvites(env, user.id) }));
  /** Join or decline an invitation ({ accept }). */
  route('POST', '/api/group-invites/:inv', async ({ env, user, params, request }) => {
    const inv = await env.DB.prepare("SELECT * FROM chat_group_invites WHERE id = ? AND user_id = ? AND stage = 'user'").bind(params.inv, user.id).first();
    if (!inv) throw new HttpError(404, 'This invitation is no longer open');
    if (!(await body(request)).accept) {
      await env.DB.prepare('DELETE FROM chat_group_invites WHERE id = ?').bind(inv.id).run();
      return json({ ok: true, joined: false });
    }
    const g = await env.DB.prepare('SELECT * FROM chat_groups WHERE id = ?').bind(inv.group_id).first();
    if (!g) { await env.DB.prepare('DELETE FROM chat_group_invites WHERE id = ?').bind(inv.id).run(); throw new HttpError(404, 'This group no longer exists'); }
    const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM chat_group_members WHERE group_id = ?').bind(g.id).first()).n;
    if (n >= MAX_MEMBERS) throw new HttpError(400, `This group is full (${MAX_MEMBERS} people)`);
    await joinFromInvite(env, g, inv);
    return json({ ok: true, joined: true, groupId: g.id });
  });

  /** Ask another member to be friends (they still accept). They're told which group it's from. */
  route('POST', '/api/groups/:id/members/:uid/friend', async ({ env, user, params }) => {
    const g = await groupMember(env, params.id, user.id);
    const u = await env.DB.prepare('SELECT u.id, u.name, u.handle FROM chat_group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? AND m.user_id = ?').bind(g.id, params.uid).first();
    if (!u) throw new HttpError(404, 'This person is not in the group');
    const before = await env.DB.prepare('SELECT 1 FROM friendships WHERE pair = ?').bind(pairOf(user.id, u.id)).first();
    const status = await requestFriend(env, user, u);
    if (status === 'requested' && !before) {
      const list = await members(env, g.id);
      await env.DB.prepare(`UPDATE notifications SET body = ? WHERE id = (SELECT id FROM notifications WHERE user_id = ? AND kind = 'friend_request' AND shown_at IS NULL ORDER BY created_at DESC LIMIT 1)`)
        .bind(`From the group “${titleOf(g, list, u.id)}” · Tap to accept or decline`, u.id).run();
    }
    return json({ ok: true, status });
  });
}
