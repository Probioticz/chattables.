import { now, parseJson, publicUser, uid } from './util.js';

export function getUser(db, id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
}

export function getUserByUsername(db, username) {
  return db.prepare('SELECT * FROM users WHERE username_lower = ?').get(String(username).toLowerCase()) || null;
}

export function getConversation(db, id) {
  return db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) || null;
}

export function getMembership(db, conversationId, userId) {
  return db.prepare(`
    SELECT m.*, u.username, u.display_name, u.avatar, u.rotur_username, u.rotur_verified, u.last_seen
    FROM members m JOIN users u ON u.id = m.user_id
    WHERE m.conversation_id = ? AND m.user_id = ?
  `).get(conversationId, userId) || null;
}

export function memberIds(db, conversationId) {
  return db.prepare('SELECT user_id FROM members WHERE conversation_id = ?').all(conversationId).map((row) => row.user_id);
}

export function peerIds(db, userId) {
  return db.prepare(`
    SELECT DISTINCT m2.user_id FROM members m1
    JOIN members m2 ON m2.conversation_id = m1.conversation_id
    WHERE m1.user_id = ? AND m2.user_id != ?
  `).all(userId, userId).map((row) => row.user_id);
}

export function isAdmin(member) {
  return Boolean(member) && (member.role === 'owner' || member.role === 'admin');
}

function memberView(db, member, hub) {
  return {
    id: member.user_id,
    username: member.username,
    displayName: member.display_name || member.username,
    avatar: member.avatar || null,
    role: member.role,
    joinedAt: member.joined_at,
    lastRead: member.last_read,
    muted: Boolean(member.muted),
    rotur: member.rotur_username ? { username: member.rotur_username, verified: Boolean(member.rotur_verified) } : null,
    online: hub ? hub.isOnline(member.user_id) : false,
    lastSeen: member.last_seen || null,
  };
}

export function serializeConversation(db, conversation, viewerId, hub) {
  const members = db.prepare(`
    SELECT m.*, u.username, u.display_name, u.avatar, u.rotur_username, u.rotur_verified, u.last_seen
    FROM members m JOIN users u ON u.id = m.user_id
    WHERE m.conversation_id = ?
    ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, m.joined_at
  `).all(conversation.id);
  const mine = members.find((member) => member.user_id === viewerId);
  const last = db.prepare(`
    SELECT seq, id, sender_id, kind, created_at, deleted FROM messages
    WHERE conversation_id = ? ORDER BY seq DESC LIMIT 1
  `).get(conversation.id);
  const unread = mine
    ? db.prepare(`
        SELECT COUNT(*) AS count FROM messages
        WHERE conversation_id = ? AND seq > ? AND deleted = 0 AND kind != 'system' AND sender_id != ?
      `).get(conversation.id, mine.last_read, viewerId).count
    : 0;
  return {
    id: conversation.id,
    kind: conversation.kind,
    name: conversation.name || null,
    avatar: conversation.avatar || null,
    ownerId: conversation.owner_id,
    keyEpoch: conversation.key_epoch,
    createdAt: conversation.created_at,
    updatedAt: conversation.updated_at,
    muted: mine ? Boolean(mine.muted) : false,
    unread,
    lastMessage: last ? {
      seq: last.seq,
      id: last.id,
      senderId: last.sender_id,
      kind: last.kind,
      createdAt: last.created_at,
      deleted: Boolean(last.deleted),
    } : null,
    members: members.map((member) => memberView(db, member, hub)),
  };
}

function reactionsFor(db, messageIds) {
  const map = new Map();
  if (!messageIds.length) return map;
  const placeholders = messageIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT message_id, user_id, emoji FROM reactions WHERE message_id IN (${placeholders})`).all(...messageIds);
  for (const row of rows) {
    if (!map.has(row.message_id)) map.set(row.message_id, new Map());
    const byEmoji = map.get(row.message_id);
    if (!byEmoji.has(row.emoji)) byEmoji.set(row.emoji, []);
    byEmoji.get(row.emoji).push(row.user_id);
  }
  return map;
}

export function serializeMessage(row, reactionMap = new Map()) {
  if (!row) return null;
  const reactions = [];
  const byEmoji = reactionMap.get(row.id);
  if (byEmoji) for (const [emoji, userIds] of byEmoji) reactions.push({ emoji, userIds });
  return {
    id: row.id,
    seq: row.seq,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    kind: row.kind,
    ciphertext: row.ciphertext || null,
    iv: row.iv || null,
    epoch: row.epoch,
    meta: parseJson(row.meta, {}),
    systemText: row.system_text || null,
    createdAt: row.created_at,
    editedAt: row.edited_at || null,
    deleted: Boolean(row.deleted),
    pinned: Boolean(row.pinned),
    reactions,
  };
}

export function serializeMessages(db, rows) {
  const map = reactionsFor(db, rows.map((row) => row.id));
  return rows.map((row) => serializeMessage(row, map));
}

export function getMessage(db, id) {
  return db.prepare('SELECT * FROM messages WHERE id = ?').get(id) || null;
}

export function lastMessages(db, conversationId, limit = 50, before = null) {
  const rows = before
    ? db.prepare('SELECT * FROM messages WHERE conversation_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?').all(conversationId, before, limit)
    : db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq DESC LIMIT ?').all(conversationId, limit);
  return rows.reverse();
}

export function insertMessage(db, { conversationId, senderId, kind, ciphertext, iv, epoch, meta, systemText }) {
  const id = uid();
  const createdAt = now();
  const result = db.prepare(`
    INSERT INTO messages (id, conversation_id, sender_id, kind, ciphertext, iv, epoch, meta, system_text, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, conversationId, senderId, kind, ciphertext || null, iv || null, epoch || null, JSON.stringify(meta || {}), systemText || null, createdAt);
  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(createdAt, conversationId);
  return getMessage(db, id);
}

export function insertSystemMessage(db, conversationId, text) {
  return insertMessage(db, {
    conversationId,
    senderId: null,
    kind: 'system',
    ciphertext: null,
    iv: null,
    epoch: null,
    meta: {},
    systemText: text,
  });
}

export function unreadFor(db, conversationId, userId) {
  const member = db.prepare('SELECT last_read FROM members WHERE conversation_id = ? AND user_id = ?').get(conversationId, userId);
  if (!member) return 0;
  return db.prepare(`
    SELECT COUNT(*) AS count FROM messages
    WHERE conversation_id = ? AND seq > ? AND deleted = 0 AND kind != 'system' AND sender_id != ?
  `).get(conversationId, member.last_read, userId).count;
}

export function setLastRead(db, conversationId, userId, seq) {
  db.prepare('UPDATE members SET last_read = MAX(last_read, ?) WHERE conversation_id = ? AND user_id = ?')
    .run(Number(seq) || 0, conversationId, userId);
}

export function dmConversation(db, userA, userB) {
  const [a, b] = userA < userB ? [userA, userB] : [userB, userA];
  const row = db.prepare('SELECT conversation_id FROM dm_pairs WHERE a = ? AND b = ?').get(a, b);
  if (!row) return null;
  return getConversation(db, row.conversation_id);
}

export function userView(row) {
  return publicUser(row);
}
