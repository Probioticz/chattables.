import { config } from './config.js';
import { Router, clientIp, sendJson } from './http.js';
import {
  HttpError, avatarUrl, bad, bytesOfBase64, cleanText, clampInt, forbidden, isHttpsUrl, isUploadPath,
  notFound, now, publicUser, sha256, token, uid, validateDisplayName, validateEmail,
  validateEmojiName, validatePassword, validateUsername,
} from './util.js';
import {
  dmConversation, getConversation, getMembership, getMessage, getUser, getUserByUsername, insertMessage,
  insertSystemMessage, isAdmin, lastMessages, memberIds, serializeConversation, serializeMessage,
  serializeMessages, setLastRead,
} from './models.js';
import {
  clearSessionCookie, createSession, destroySession, hashPassword, revokeSessionById, touchSeen, verifyPassword,
} from './auth.js';
import { rateLimit } from './ratelimit.js';
import { saveDataUrl } from './uploads.js';
import { sendVerificationEmail } from './email.js';
import { fetchProfile, verifyValidator } from './rotur.js';

const MAX_BIO = 500;
const MAX_GROUP_NAME = 60;

export function createApi({ db, hub }) {
  const router = new Router();

  const auth = (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Sign in to continue.', 'unauthorized');
    return ctx.user;
  };
  const limit = (key, count, windowMs) => {
    const result = rateLimit(key, count, windowMs);
    if (!result.ok) throw new HttpError(429, `Too many attempts. Try again in ${result.retryAfter}s.`, 'rate_limited');
  };
  const needConversation = (ctx) => {
    const conversation = getConversation(db, ctx.params.id);
    if (!conversation) throw notFound('Conversation not found.');
    return conversation;
  };
  const needMember = (ctx, conversation) => {
    const user = auth(ctx);
    const member = getMembership(db, conversation.id, user.id);
    if (!member) throw notFound('Conversation not found.');
    return member;
  };
  const needAdmin = (ctx, conversation) => {
    const member = needMember(ctx, conversation);
    if (!isAdmin(member)) throw forbidden('Only group admins can do that.');
    return member;
  };

  function meView(row) {
    return {
      ...publicUser(row),
      email: row.email || null,
      emailVerified: Boolean(row.email_verified),
      theme: row.theme || 'system',
      hasKey: Boolean(row.key_public && row.key_wrapped),
      rotur: row.rotur_username
        ? { username: row.rotur_username, verified: Boolean(row.rotur_verified), linkedAt: row.rotur_linked_at }
        : null,
    };
  }

  function keyBundleFrom(body) {
    const source = body && typeof body === 'object' ? body : {};
    const publicKey = typeof source.publicKey === 'string' ? source.publicKey : '';
    const wrappedPrivate = typeof source.wrappedPrivate === 'string' ? source.wrappedPrivate : '';
    const salt = typeof source.salt === 'string' ? source.salt : '';
    const iterations = Number(source.iterations);
    if (!publicKey || publicKey.length > 8192) throw bad('The encryption public key is missing.', 'key');
    if (!wrappedPrivate || wrappedPrivate.length > 16384) throw bad('The encrypted private key is missing.', 'key');
    if (!salt || salt.length > 256) throw bad('The key salt is missing.', 'key');
    if (!Number.isFinite(iterations) || iterations < 50_000 || iterations > 2_000_000) {
      throw bad('The key derivation settings are invalid.', 'key');
    }
    return { publicKey, wrappedPrivate, salt, iterations };
  }

  function keyBundleOut(row) {
    if (!row.key_public || !row.key_wrapped) return null;
    return {
      publicKey: row.key_public,
      wrappedPrivate: row.key_wrapped,
      salt: row.key_salt,
      iterations: row.key_iter,
    };
  }

  function pushConversation(conversationId, op = 'conversation:update') {
    const conversation = getConversation(db, conversationId);
    if (!conversation) return;
    for (const userId of memberIds(db, conversationId)) {
      hub.broadcastToUser(userId, { op, conversation: serializeConversation(db, conversation, userId, hub) });
    }
  }

  function pushMessage(row) {
    if (!row) return;
    const message = serializeMessage(row);
    hub.broadcastToConversation(row.conversation_id, { op: 'message', message });
    return message;
  }

  function systemMessage(conversationId, text) {
    const row = insertSystemMessage(db, conversationId, text);
    pushMessage(row);
    return row;
  }

  function actorName(user) {
    return user.display_name || user.username;
  }

  function sanitizeMeta(conversationId, kind, raw) {
    const fields = {
      text: ['replyTo'],
      sticker: ['replyTo', 'packId', 'stickerId'],
      gif: ['replyTo', 'url', 'width', 'height', 'title'],
      image: ['replyTo', 'url', 'width', 'height', 'name', 'size'],
      file: ['replyTo', 'url', 'name', 'size', 'mime'],
      emoji: ['replyTo', 'name'],
    }[kind] || [];
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const field of fields) {
      const value = raw[field];
      if (value === undefined || value === null) continue;
      if (field === 'replyTo') {
        if (typeof value === 'string' && value.length <= 64) out.replyTo = value;
        continue;
      }
      if (field === 'url') {
        if (typeof value === 'string' && (isUploadPath(value) || isHttpsUrl(value))) out.url = value.slice(0, 600);
        continue;
      }
      if (field === 'width' || field === 'height' || field === 'size') {
        const n = Number(value);
        if (Number.isFinite(n) && n >= 0 && n < 100_000_000) out[field] = Math.trunc(n);
        continue;
      }
      if (typeof value === 'string') out[field] = cleanText(value, 160, { allowNewlines: false });
    }
    if (out.replyTo) {
      const target = getMessage(db, out.replyTo);
      if (!target || target.conversation_id !== conversationId) delete out.replyTo;
    }
    if ((kind === 'image' || kind === 'file' || kind === 'gif') && !out.url) throw bad('That attachment is missing its file.', 'meta');
    if (kind === 'sticker' && (!out.packId || !out.stickerId)) throw bad('That sticker is missing its id.', 'meta');
    if (kind === 'emoji' && !out.name) throw bad('That emoji is missing its name.', 'meta');
    if (JSON.stringify(out).length > 4000) throw bad('Message details are too large.', 'meta');
    return out;
  }

  // ---------- account ----------

  router.post('/api/auth/register', async (ctx) => {
    if (!config.registrationOpen) throw forbidden('Registration is closed on this server.');
    limit(`register:${ctx.ip}`, 10, 3600_000);
    const username = validateUsername(ctx.body.username);
    const password = validatePassword(ctx.body.password);
    const displayName = validateDisplayName(ctx.body.displayName, username);
    const bundle = ctx.body.keyBundle ? keyBundleFrom(ctx.body.keyBundle) : null;
    if (getUserByUsername(db, username)) throw new HttpError(409, 'That username is taken.', 'username_taken');
    const passwordHash = await hashPassword(password);
    const id = uid();
    const ts = now();
    db.prepare(`
      INSERT INTO users (id, username, username_lower, password_hash, display_name, key_public, key_wrapped, key_salt, key_iter, created_at, last_seen)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, username, username.toLowerCase(), passwordHash, displayName,
      bundle?.publicKey || null, bundle?.wrappedPrivate || null, bundle?.salt || null, bundle?.iterations || null, ts, ts);
    createSession(db, id, ctx.req, ctx.res);
    const user = getUser(db, id);
    sendJson(ctx.res, 201, { user: meView(user), keyBundle: keyBundleOut(user) });
  });

  router.post('/api/auth/login', async (ctx) => {
    const username = String(ctx.body.username || '').trim().toLowerCase();
    limit(`login:${ctx.ip}:${username}`, 10, 300_000);
    const user = username ? db.prepare('SELECT * FROM users WHERE username_lower = ?').get(username) : null;
    const ok = user ? await verifyPassword(String(ctx.body.password || ''), user.password_hash) : false;
    if (!ok) throw new HttpError(401, 'Wrong username or password.', 'bad_credentials');
    createSession(db, user.id, ctx.req, ctx.res);
    touchSeen(db, user.id);
    sendJson(ctx.res, 200, { user: meView(user), keyBundle: keyBundleOut(user) });
  });

  router.post('/api/auth/logout', async (ctx) => {
    if (ctx.token) destroySession(db, ctx.token);
    clearSessionCookie(ctx.res);
    sendJson(ctx.res, 200, { ok: true });
  });

  router.get('/api/me', async (ctx) => {
    const user = auth(ctx);
    sendJson(ctx.res, 200, { user: meView(user) });
  });

  router.patch('/api/me', async (ctx) => {
    const user = auth(ctx);
    const displayName = ctx.body.displayName !== undefined ? validateDisplayName(ctx.body.displayName, user.username) : user.display_name;
    const bio = ctx.body.bio !== undefined ? cleanText(ctx.body.bio, MAX_BIO) : user.bio;
    const avatar = ctx.body.avatar !== undefined ? avatarUrl(ctx.body.avatar) : user.avatar;
    const theme = ['light', 'dark', 'system'].includes(ctx.body.theme) ? ctx.body.theme : user.theme;
    db.prepare('UPDATE users SET display_name = ?, bio = ?, avatar = ?, theme = ? WHERE id = ?')
      .run(displayName, bio, avatar, theme, user.id);
    sendJson(ctx.res, 200, { user: meView(getUser(db, user.id)) });
  });

  router.post('/api/me/password', async (ctx) => {
    const user = auth(ctx);
    limit(`password:${user.id}`, 5, 600_000);
    const current = String(ctx.body.current || '');
    const next = validatePassword(ctx.body.next);
    if (!(await verifyPassword(current, user.password_hash))) throw bad('That is not your current password.', 'password');
    const hash = await hashPassword(next);
    const bundle = ctx.body.keyBundle ? keyBundleFrom(ctx.body.keyBundle) : null;
    if (bundle) {
      db.prepare('UPDATE users SET password_hash = ?, key_public = ?, key_wrapped = ?, key_salt = ?, key_iter = ? WHERE id = ?')
        .run(hash, bundle.publicKey, bundle.wrappedPrivate, bundle.salt, bundle.iterations, user.id);
    } else {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, user.id);
    }
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(user.id, ctx.session.id);
    sendJson(ctx.res, 200, { ok: true, keyBundle: keyBundleOut(getUser(db, user.id)) });
  });

  router.get('/api/me/sessions', async (ctx) => {
    const user = auth(ctx);
    const rows = db.prepare('SELECT id, created_at, last_used, expires_at, user_agent FROM sessions WHERE user_id = ? ORDER BY last_used DESC').all(user.id);
    sendJson(ctx.res, 200, {
      sessions: rows.map((row) => ({
        id: row.id.slice(0, 16),
        createdAt: row.created_at,
        lastUsed: row.last_used,
        expiresAt: row.expires_at,
        userAgent: row.user_agent || '',
        current: row.id === ctx.session.id,
      })),
    });
  });

  router.delete('/api/me/sessions/:id', async (ctx) => {
    const user = auth(ctx);
    const ok = revokeSessionById(db, user.id, ctx.params.id);
    if (!ok) throw notFound('Session not found.');
    sendJson(ctx.res, 200, { ok: true });
  });

  router.delete('/api/me', async (ctx) => {
    const user = auth(ctx);
    limit(`delete:${user.id}`, 5, 600_000);
    if (!(await verifyPassword(String(ctx.body.password || ''), user.password_hash))) throw bad('Wrong password.', 'password');
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    clearSessionCookie(ctx.res);
    sendJson(ctx.res, 200, { ok: true });
  });

  // ---------- encryption keys ----------

  router.get('/api/me/keys', async (ctx) => {
    const user = auth(ctx);
    sendJson(ctx.res, 200, { keyBundle: keyBundleOut(user) });
  });

  router.put('/api/me/keys', async (ctx) => {
    const user = auth(ctx);
    limit(`keys:${user.id}`, 10, 600_000);
    if (!(await verifyPassword(String(ctx.body.password || ''), user.password_hash))) throw bad('Wrong password.', 'password');
    const bundle = keyBundleFrom(ctx.body.keyBundle);
    db.prepare('UPDATE users SET key_public = ?, key_wrapped = ?, key_salt = ?, key_iter = ? WHERE id = ?')
      .run(bundle.publicKey, bundle.wrappedPrivate, bundle.salt, bundle.iterations, user.id);
    sendJson(ctx.res, 200, { ok: true, keyBundle: keyBundleOut(getUser(db, user.id)) });
  });

  // ---------- email linking ----------

  router.post('/api/me/email', async (ctx) => {
    const user = auth(ctx);
    limit(`email:${user.id}`, 5, 600_000);
    const email = validateEmail(ctx.body.email);
    const taken = db.prepare('SELECT id FROM users WHERE email_lower = ? AND id != ?').get(email, user.id);
    if (taken) throw new HttpError(409, 'That email is already linked to another account.', 'email_taken');
    const code = String(Math.floor(100000 + Math.random() * 900000));
    db.prepare(`
      INSERT INTO email_verifications (user_id, email, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, code_hash = excluded.code_hash,
        expires_at = excluded.expires_at, created_at = excluded.created_at
    `).run(user.id, email, sha256(`${user.id}:${code}`), now() + 900_000, now());
    const result = await sendVerificationEmail(email, code);
    sendJson(ctx.res, 200, {
      sent: result.delivered,
      email,
      ...(result.devCode ? { devCode: result.devCode } : {}),
      ...(result.error ? { error: result.error } : {}),
    });
  });

  router.post('/api/me/email/verify', async (ctx) => {
    const user = auth(ctx);
    limit(`emailverify:${user.id}`, 10, 600_000);
    const code = String(ctx.body.code || '').trim();
    const row = db.prepare('SELECT * FROM email_verifications WHERE user_id = ?').get(user.id);
    if (!row || row.expires_at < now()) throw bad('That code expired. Request a new one.', 'email_code');
    if (sha256(`${user.id}:${code}`) !== row.code_hash) throw bad('That code is not right.', 'email_code');
    const taken = db.prepare('SELECT id FROM users WHERE email_lower = ? AND id != ?').get(row.email, user.id);
    if (taken) throw new HttpError(409, 'That email is already linked to another account.', 'email_taken');
    db.prepare('UPDATE users SET email = ?, email_lower = ?, email_verified = 1 WHERE id = ?').run(row.email, row.email, user.id);
    db.prepare('DELETE FROM email_verifications WHERE user_id = ?').run(user.id);
    sendJson(ctx.res, 200, { user: meView(getUser(db, user.id)) });
  });

  router.delete('/api/me/email', async (ctx) => {
    const user = auth(ctx);
    db.prepare('UPDATE users SET email = NULL, email_lower = NULL, email_verified = 0 WHERE id = ?').run(user.id);
    sendJson(ctx.res, 200, { user: meView(getUser(db, user.id)) });
  });

  // ---------- Rotur linking ----------

  router.get('/api/rotur/status', async (ctx) => {
    sendJson(ctx.res, 200, { oauth: Boolean(config.roturAppId), appId: config.roturAppId || null });
  });

  router.post('/api/me/rotur/challenge', async (ctx) => {
    const user = auth(ctx);
    limit(`rotur:${user.id}`, 8, 600_000);
    const username = String(ctx.body.username || '').trim();
    if (!/^[a-zA-Z0-9_.-]{1,32}$/.test(username)) throw bad('That Rotur username looks wrong.', 'rotur');
    const profile = await fetchProfile(username);
    if (!profile) throw notFound('No public Rotur account with that name was found.');
    const code = `chattables-verify-${token(4).replace(/[^a-z0-9]/gi, '').slice(0, 6).toUpperCase()}`;
    db.prepare(`
      INSERT INTO rotur_challenges (user_id, username, code, expires_at, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, code = excluded.code,
        expires_at = excluded.expires_at, created_at = excluded.created_at
    `).run(user.id, profile.username, code, now() + 900_000, now());
    sendJson(ctx.res, 200, {
      code,
      username: profile.username,
      displayName: profile.display_name || profile.username,
      avatar: profile.pfp || null,
    });
  });

  router.post('/api/me/rotur/verify', async (ctx) => {
    const user = auth(ctx);
    limit(`roturverify:${user.id}`, 10, 600_000);
    const row = db.prepare('SELECT * FROM rotur_challenges WHERE user_id = ?').get(user.id);
    if (!row || row.expires_at < now()) throw bad('That Rotur challenge expired. Start again.', 'rotur');
    const profile = await fetchProfile(row.username);
    if (!profile) throw notFound('That Rotur account could not be read.');
    const bio = String(profile.bio || '');
    if (!bio.toLowerCase().includes(row.code.toLowerCase())) {
      throw bad('The verification code is not in your Rotur bio yet.', 'rotur_bio');
    }
    const roturId = String(profile.id || profile.username.toLowerCase());
    const taken = db.prepare('SELECT id FROM users WHERE rotur_id = ? AND id != ?').get(roturId, user.id);
    if (taken) throw new HttpError(409, 'That Rotur account is already linked to another user.', 'rotur_taken');
    db.prepare('UPDATE users SET rotur_id = ?, rotur_username = ?, rotur_verified = 1, rotur_linked_at = ? WHERE id = ?')
      .run(roturId, profile.username, now(), user.id);
    db.prepare('DELETE FROM rotur_challenges WHERE user_id = ?').run(user.id);
    sendJson(ctx.res, 200, { user: meView(getUser(db, user.id)) });
  });

  router.post('/api/me/rotur/oauth', async (ctx) => {
    const user = auth(ctx);
    limit(`roturverify:${user.id}`, 10, 600_000);
    if (!config.roturAppId) throw bad('Rotur OAuth is not configured on this server.', 'rotur_config');
    const validator = String(ctx.body.validator || '');
    if (!validator || validator.length > 4096) throw bad('The Rotur validator is missing.', 'rotur');
    const result = await verifyValidator(validator, config.roturAppId);
    if (!result.valid) throw bad(result.error || 'Rotur could not verify that sign-in.', 'rotur');
    const roturId = String(result.id || result.username || '').toLowerCase();
    if (!roturId) throw bad('Rotur did not return an account id.', 'rotur');
    const taken = db.prepare('SELECT id FROM users WHERE rotur_id = ? AND id != ?').get(roturId, user.id);
    if (taken) throw new HttpError(409, 'That Rotur account is already linked to another user.', 'rotur_taken');
    db.prepare('UPDATE users SET rotur_id = ?, rotur_username = ?, rotur_verified = 1, rotur_linked_at = ? WHERE id = ?')
      .run(roturId, result.username || roturId, now(), user.id);
    sendJson(ctx.res, 200, { user: meView(getUser(db, user.id)) });
  });

  router.delete('/api/me/rotur', async (ctx) => {
    const user = auth(ctx);
    db.prepare('UPDATE users SET rotur_id = NULL, rotur_username = NULL, rotur_verified = 0, rotur_linked_at = NULL WHERE id = ?').run(user.id);
    sendJson(ctx.res, 200, { user: meView(getUser(db, user.id)) });
  });

  // ---------- users ----------

  router.get('/api/users/search', async (ctx) => {
    const user = auth(ctx);
    const q = String(ctx.query.get('q') || '').trim().toLowerCase();
    if (!q) return sendJson(ctx.res, 200, { users: [] });
    const rows = db.prepare(`
      SELECT * FROM users WHERE username_lower LIKE ? AND id != ? ORDER BY username_lower LIMIT 12
    `).all(`${q}%`, user.id);
    sendJson(ctx.res, 200, { users: rows.map((row) => ({ ...publicUser(row), online: hub.isOnline(row.id) })) });
  });

  router.get('/api/users/:username', async (ctx) => {
    auth(ctx);
    const row = getUserByUsername(db, ctx.params.username);
    if (!row) throw notFound('No such user.');
    sendJson(ctx.res, 200, { user: { ...publicUser(row), online: hub.isOnline(row.id) } });
  });

  // ---------- conversations ----------

  router.get('/api/conversations', async (ctx) => {
    const user = auth(ctx);
    const rows = db.prepare(`
      SELECT c.* FROM conversations c JOIN members m ON m.conversation_id = c.id
      WHERE m.user_id = ? ORDER BY c.updated_at DESC
    `).all(user.id);
    sendJson(ctx.res, 200, { conversations: rows.map((row) => serializeConversation(db, row, user.id, hub)) });
  });

  router.post('/api/conversations', async (ctx) => {
    const user = auth(ctx);
    const kind = ctx.body.kind === 'group' ? 'group' : 'dm';
    if (kind === 'dm') {
      const target = getUserByUsername(db, String(ctx.body.username || ''));
      if (!target) throw notFound('No such user.');
      if (target.id === user.id) throw bad('You cannot start a conversation with yourself.', 'dm_self');
      const existing = dmConversation(db, user.id, target.id);
      if (existing) {
        return sendJson(ctx.res, 200, { conversation: serializeConversation(db, existing, user.id, hub), existing: true });
      }
      const id = uid();
      const ts = now();
      const [a, b] = user.id < target.id ? [user.id, target.id] : [target.id, user.id];
      db.exec('BEGIN');
      try {
        db.prepare('INSERT INTO conversations (id, kind, owner_id, key_epoch, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
          .run(id, 'dm', user.id, ts, ts);
        db.prepare('INSERT INTO members (conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(id, user.id, 'owner', ts);
        db.prepare('INSERT INTO members (conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(id, target.id, 'member', ts);
        db.prepare('INSERT INTO dm_pairs (a, b, conversation_id) VALUES (?, ?, ?)').run(a, b, id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      const conversation = getConversation(db, id);
      pushConversation(id, 'conversation:new');
      return sendJson(ctx.res, 201, { conversation: serializeConversation(db, conversation, user.id, hub) });
    }

    const name = cleanText(ctx.body.name, MAX_GROUP_NAME, { allowNewlines: false });
    if (!name) throw bad('Give the group a name.', 'group_name');
    const usernames = Array.isArray(ctx.body.usernames) ? ctx.body.usernames.slice(0, config.maxGroupMembers) : [];
    const seen = new Set([user.id]);
    const members = [];
    for (const username of usernames) {
      const row = getUserByUsername(db, String(username || ''));
      if (row && !seen.has(row.id)) {
        seen.add(row.id);
        members.push(row);
      }
    }
    if (members.length + 1 > config.maxGroupMembers) throw bad(`Groups can hold at most ${config.maxGroupMembers} people.`, 'group_limit');
    const id = uid();
    const ts = now();
    db.exec('BEGIN');
    try {
      db.prepare('INSERT INTO conversations (id, kind, name, owner_id, key_epoch, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
        .run(id, 'group', name, user.id, ts, ts);
      db.prepare('INSERT INTO members (conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(id, user.id, 'owner', ts);
      for (const member of members) {
        db.prepare('INSERT INTO members (conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(id, member.id, 'member', ts);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    const conversation = getConversation(db, id);
    pushConversation(id, 'conversation:new');
    systemMessage(id, `${actorName(user)} created the group`);
    sendJson(ctx.res, 201, { conversation: serializeConversation(db, conversation, user.id, hub) });
  });

  router.get('/api/conversations/:id', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    needMember(ctx, conversation);
    const pinned = serializeMessages(db, db.prepare('SELECT * FROM messages WHERE conversation_id = ? AND pinned = 1 AND deleted = 0 ORDER BY seq DESC').all(conversation.id));
    sendJson(ctx.res, 200, { conversation: serializeConversation(db, conversation, user.id, hub), pinned });
  });

  router.patch('/api/conversations/:id', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    const member = needMember(ctx, conversation);
    if (conversation.kind === 'group' && !isAdmin(member)) throw forbidden('Only group admins can edit the group.');
    const name = ctx.body.name !== undefined ? cleanText(ctx.body.name, MAX_GROUP_NAME, { allowNewlines: false }) : conversation.name;
    if (conversation.kind === 'group' && !name) throw bad('Give the group a name.', 'group_name');
    const avatar = ctx.body.avatar !== undefined ? avatarUrl(ctx.body.avatar) : conversation.avatar;
    db.prepare('UPDATE conversations SET name = ?, avatar = ?, updated_at = ? WHERE id = ?').run(name, avatar, now(), conversation.id);
    if (ctx.body.name !== undefined && name !== conversation.name) systemMessage(conversation.id, `${actorName(user)} renamed the group to “${name}”`);
    pushConversation(conversation.id);
    sendJson(ctx.res, 200, { conversation: serializeConversation(db, getConversation(db, conversation.id), user.id, hub) });
  });

  router.post('/api/conversations/:id/members', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    needAdmin(ctx, conversation);
    if (conversation.kind !== 'group') throw bad('Direct messages already have both people.', 'dm_members');
    const usernames = Array.isArray(ctx.body.usernames) ? ctx.body.usernames : [];
    if (!usernames.length) throw bad('Pick at least one person to add.', 'members');
    const current = memberIds(db, conversation.id);
    if (current.length >= config.maxGroupMembers) throw bad(`This group is full (${config.maxGroupMembers} people).`, 'group_limit');
    const added = [];
    const ts = now();
    for (const username of usernames) {
      if (current.length + added.length >= config.maxGroupMembers) break;
      const row = getUserByUsername(db, String(username || ''));
      if (!row || current.includes(row.id) || added.some((entry) => entry.id === row.id)) continue;
      db.prepare('INSERT INTO members (conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(conversation.id, row.id, 'member', ts);
      added.push(row);
    }
    if (!added.length) throw bad('Those people are already in the group.', 'members');
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(ts, conversation.id);
    systemMessage(conversation.id, `${actorName(user)} added ${added.map((row) => row.display_name || row.username).join(', ')}`);
    for (const row of added) {
      hub.broadcastToUser(row.id, { op: 'conversation:new', conversation: serializeConversation(db, getConversation(db, conversation.id), row.id, hub) });
    }
    pushConversation(conversation.id);
    sendJson(ctx.res, 200, { conversation: serializeConversation(db, getConversation(db, conversation.id), user.id, hub), added: added.map(publicUser) });
  });

  router.post('/api/conversations/:id/members/:userId/role', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    needMember(ctx, conversation);
    if (conversation.kind !== 'group') throw bad('Only groups have roles.', 'role');
    if (conversation.owner_id !== user.id) throw forbidden('Only the owner can change roles.');
    const target = getUser(db, ctx.params.userId);
    if (!target || !getMembership(db, conversation.id, target.id)) throw notFound('That person is not in this group.');
    if (target.id === conversation.owner_id) throw bad('The owner already has full control.', 'role');
    const role = ctx.body.role === 'admin' ? 'admin' : 'member';
    db.prepare('UPDATE members SET role = ? WHERE conversation_id = ? AND user_id = ?').run(role, conversation.id, target.id);
    systemMessage(conversation.id, `${actorName(user)} made ${target.display_name || target.username} ${role === 'admin' ? 'an admin' : 'a member'}`);
    pushConversation(conversation.id);
    sendJson(ctx.res, 200, { ok: true, role });
  });

  router.delete('/api/conversations/:id/members/:userId', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    needAdmin(ctx, conversation);
    if (conversation.kind !== 'group') throw bad('You cannot remove someone from a direct message.', 'dm_members');
    const target = getUser(db, ctx.params.userId);
    if (!target) throw notFound('No such user.');
    if (target.id === conversation.owner_id) throw forbidden('The owner cannot be removed.');
    const membership = getMembership(db, conversation.id, target.id);
    if (!membership) throw notFound('That person is not in this group.');
    db.prepare('DELETE FROM members WHERE conversation_id = ? AND user_id = ?').run(conversation.id, target.id);
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now(), conversation.id);
    systemMessage(conversation.id, `${actorName(user)} removed ${target.display_name || target.username}`);
    hub.broadcastToUser(target.id, { op: 'conversation:removed', conversationId: conversation.id });
    pushConversation(conversation.id);
    sendJson(ctx.res, 200, { ok: true });
  });

  router.post('/api/conversations/:id/leave', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    const member = needMember(ctx, conversation);
    if (conversation.kind === 'dm') throw bad('You cannot leave a direct message.', 'dm_leave');
    const remaining = memberIds(db, conversation.id).filter((id) => id !== user.id);
    db.prepare('DELETE FROM members WHERE conversation_id = ? AND user_id = ?').run(conversation.id, user.id);
    if (!remaining.length) {
      db.prepare('DELETE FROM conversations WHERE id = ?').run(conversation.id);
      hub.broadcastToUser(user.id, { op: 'conversation:removed', conversationId: conversation.id });
      return sendJson(ctx.res, 200, { ok: true, deleted: true });
    }
    if (member.role === 'owner') {
      const next = db.prepare("SELECT user_id FROM members WHERE conversation_id = ? ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, joined_at LIMIT 1").get(conversation.id);
      db.prepare("UPDATE members SET role = 'owner' WHERE conversation_id = ? AND user_id = ?").run(conversation.id, next.user_id);
      db.prepare('UPDATE conversations SET owner_id = ? WHERE id = ?').run(next.user_id, conversation.id);
    }
    systemMessage(conversation.id, `${actorName(user)} left the group`);
    hub.broadcastToUser(user.id, { op: 'conversation:removed', conversationId: conversation.id });
    pushConversation(conversation.id);
    sendJson(ctx.res, 200, { ok: true });
  });

  router.delete('/api/conversations/:id', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    needMember(ctx, conversation);
    if (conversation.kind === 'group' && conversation.owner_id !== user.id) throw forbidden('Only the owner can delete this group.');
    for (const userId of memberIds(db, conversation.id)) {
      hub.broadcastToUser(userId, { op: 'conversation:removed', conversationId: conversation.id });
    }
    db.prepare('DELETE FROM conversations WHERE id = ?').run(conversation.id);
    sendJson(ctx.res, 200, { ok: true });
  });

  router.post('/api/conversations/:id/mute', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    needMember(ctx, conversation);
    const muted = ctx.body.muted ? 1 : 0;
    db.prepare('UPDATE members SET muted = ? WHERE conversation_id = ? AND user_id = ?').run(muted, conversation.id, user.id);
    sendJson(ctx.res, 200, { muted: Boolean(muted) });
  });

  router.post('/api/conversations/:id/read', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    needMember(ctx, conversation);
    const seq = Math.max(0, Math.trunc(Number(ctx.body.seq) || 0));
    setLastRead(db, conversation.id, user.id, seq);
    hub.broadcastToConversation(conversation.id, { op: 'read', conversationId: conversation.id, userId: user.id, seq }, { exceptUserId: user.id });
    sendJson(ctx.res, 200, { ok: true });
  });

  router.post('/api/conversations/:id/typing', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    needMember(ctx, conversation);
    hub.broadcastToConversation(conversation.id, {
      op: 'typing', conversationId: conversation.id, userId: user.id, until: now() + 6000,
    }, { exceptUserId: user.id });
    sendJson(ctx.res, 200, { ok: true });
  });

  // ---------- messages ----------

  router.get('/api/conversations/:id/messages', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    needMember(ctx, conversation);
    const limitCount = clampInt(ctx.query.get('limit'), 1, 100, 50);
    const before = Number(ctx.query.get('before')) || null;
    const after = Number(ctx.query.get('after')) || null;
    let rows;
    if (after) {
      rows = db.prepare('SELECT * FROM messages WHERE conversation_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?').all(conversation.id, after, limitCount);
    } else {
      rows = lastMessages(db, conversation.id, limitCount, before);
    }
    sendJson(ctx.res, 200, { messages: serializeMessages(db, rows), hasMore: rows.length === limitCount });
  });

  router.post('/api/conversations/:id/messages', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    needMember(ctx, conversation);
    limit(`message:${user.id}`, 40, 10_000);
    const kind = ['text', 'sticker', 'gif', 'image', 'file', 'emoji'].includes(ctx.body.kind) ? ctx.body.kind : 'text';
    const ciphertext = typeof ctx.body.ciphertext === 'string' ? ctx.body.ciphertext : '';
    const iv = typeof ctx.body.iv === 'string' ? ctx.body.iv : '';
    if (!ciphertext || !/^[A-Za-z0-9+/=_-]+$/.test(ciphertext)) throw bad('The encrypted message is missing.', 'message');
    if (bytesOfBase64(ciphertext) > config.maxMessageBytes) throw bad('That message is too long.', 'message');
    if (!iv || iv.length > 128) throw bad('The message IV is missing.', 'message');
    const epoch = Number(ctx.body.epoch);
    if (!Number.isInteger(epoch) || epoch < 1) throw bad('The message key epoch is missing.', 'epoch');
    if (epoch !== conversation.key_epoch) {
      throw new HttpError(409, 'Your encryption key is out of date.', 'epoch');
    }
    const meta = sanitizeMeta(conversation.id, kind, ctx.body.meta);
    const row = insertMessage(db, {
      conversationId: conversation.id,
      senderId: user.id,
      kind,
      ciphertext,
      iv,
      epoch,
      meta,
    });
    const message = pushMessage(row);
    sendJson(ctx.res, 201, { message });
  });

  router.patch('/api/messages/:id', async (ctx) => {
    const user = auth(ctx);
    const row = getMessage(db, ctx.params.id);
    if (!row) throw notFound('Message not found.');
    const conversation = getConversation(db, row.conversation_id);
    needMember(ctx, conversation);
    if (row.sender_id !== user.id) throw forbidden('You can only edit your own messages.');
    if (row.deleted) throw bad('That message was deleted.', 'deleted');
    if (row.kind !== 'text') throw bad('Only text messages can be edited.', 'kind');
    const ciphertext = typeof ctx.body.ciphertext === 'string' ? ctx.body.ciphertext : '';
    const iv = typeof ctx.body.iv === 'string' ? ctx.body.iv : '';
    if (!ciphertext || bytesOfBase64(ciphertext) > config.maxMessageBytes) throw bad('The encrypted message is missing.', 'message');
    if (!iv || iv.length > 128) throw bad('The message IV is missing.', 'message');
    const epoch = Number(ctx.body.epoch);
    if (epoch !== row.epoch) throw new HttpError(409, 'The message key is out of date.', 'epoch');
    db.prepare('UPDATE messages SET ciphertext = ?, iv = ?, edited_at = ? WHERE id = ?').run(ciphertext, iv, now(), row.id);
    const message = serializeMessage(getMessage(db, row.id));
    hub.broadcastToConversation(conversation.id, { op: 'message:update', message });
    sendJson(ctx.res, 200, { message });
  });

  router.delete('/api/messages/:id', async (ctx) => {
    const user = auth(ctx);
    const row = getMessage(db, ctx.params.id);
    if (!row) throw notFound('Message not found.');
    const conversation = getConversation(db, row.conversation_id);
    const member = needMember(ctx, conversation);
    if (row.sender_id !== user.id && !isAdmin(member)) throw forbidden('You can only delete your own messages.');
    db.prepare('UPDATE messages SET deleted = 1, ciphertext = NULL, iv = NULL, meta = ?, pinned = 0 WHERE id = ?').run('{}', row.id);
    const message = serializeMessage(getMessage(db, row.id));
    hub.broadcastToConversation(conversation.id, { op: 'message:update', message });
    sendJson(ctx.res, 200, { message });
  });

  router.post('/api/messages/:id/reactions', async (ctx) => {
    const user = auth(ctx);
    const row = getMessage(db, ctx.params.id);
    if (!row) throw notFound('Message not found.');
    const conversation = getConversation(db, row.conversation_id);
    needMember(ctx, conversation);
    if (row.deleted) throw bad('That message was deleted.', 'deleted');
    const emoji = String(ctx.body.emoji || '').trim();
    if (!emoji || emoji.length > 48 || /[\u0000-\u001f]/.test(emoji)) throw bad('That reaction is not valid.', 'emoji');
    db.prepare('INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
      .run(row.id, user.id, emoji, now());
    hub.broadcastToConversation(conversation.id, { op: 'reaction', conversationId: conversation.id, messageId: row.id, emoji, userId: user.id, action: 'add' });
    sendJson(ctx.res, 200, { ok: true });
  });

  router.delete('/api/messages/:id/reactions/:emoji', async (ctx) => {
    const user = auth(ctx);
    const row = getMessage(db, ctx.params.id);
    if (!row) throw notFound('Message not found.');
    const conversation = getConversation(db, row.conversation_id);
    needMember(ctx, conversation);
    db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(row.id, user.id, ctx.params.emoji);
    hub.broadcastToConversation(conversation.id, { op: 'reaction', conversationId: conversation.id, messageId: row.id, emoji: ctx.params.emoji, userId: user.id, action: 'remove' });
    sendJson(ctx.res, 200, { ok: true });
  });

  router.post('/api/messages/:id/pin', async (ctx) => {
    const user = auth(ctx);
    const row = getMessage(db, ctx.params.id);
    if (!row) throw notFound('Message not found.');
    const conversation = getConversation(db, row.conversation_id);
    const member = needMember(ctx, conversation);
    if (row.sender_id !== user.id && !isAdmin(member)) throw forbidden('Only admins or the sender can pin messages.');
    const pinned = ctx.body.pinned ? 1 : 0;
    db.prepare('UPDATE messages SET pinned = ? WHERE id = ?').run(pinned, row.id);
    const message = serializeMessage(getMessage(db, row.id));
    hub.broadcastToConversation(conversation.id, { op: 'message:update', message });
    sendJson(ctx.res, 200, { message });
  });

  // ---------- encryption envelopes ----------

  router.put('/api/conversations/:id/keys', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    const member = needMember(ctx, conversation);
    const epoch = Number(ctx.body.epoch);
    const rotate = Boolean(ctx.body.rotate);
    if (!Number.isInteger(epoch) || epoch < 1) throw bad('Bad key epoch.', 'epoch');
    let target = conversation.key_epoch;
    if (rotate) {
      if (conversation.kind === 'group' && !isAdmin(member)) throw forbidden('Only group admins can rotate the key.');
      if (epoch !== conversation.key_epoch + 1) throw new HttpError(409, 'The key epoch moved. Try again.', 'epoch');
      db.prepare('UPDATE conversations SET key_epoch = ?, updated_at = ? WHERE id = ?').run(epoch, now(), conversation.id);
      target = epoch;
      hub.broadcastToConversation(conversation.id, { op: 'key:epoch', conversationId: conversation.id, epoch });
    } else if (epoch !== conversation.key_epoch) {
      throw new HttpError(409, 'Your encryption key is out of date.', 'epoch');
    }
    const ids = new Set(memberIds(db, conversation.id));
    const existing = db.prepare('SELECT COUNT(*) AS count FROM key_envelopes WHERE conversation_id = ? AND epoch = ?').get(conversation.id, target).count;
    if (!existing && conversation.owner_id !== user.id) {
      throw forbidden('Only the conversation owner can create the first key.');
    }
    const envelopes = Array.isArray(ctx.body.envelopes) ? ctx.body.envelopes.slice(0, config.maxGroupMembers) : [];
    const ts = now();
    const saved = [];
    for (const envelope of envelopes) {
      if (!envelope || !ids.has(envelope.userId)) continue;
      const epk = typeof envelope.epk === 'string' ? envelope.epk : '';
      const iv = typeof envelope.iv === 'string' ? envelope.iv : '';
      const ct = typeof envelope.ct === 'string' ? envelope.ct : '';
      if (!epk || !iv || !ct || epk.length > 8192 || iv.length > 128 || ct.length > 8192) continue;
      db.prepare(`
        INSERT INTO key_envelopes (conversation_id, epoch, user_id, epk, iv, ct, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(conversation_id, epoch, user_id) DO UPDATE SET epk = excluded.epk, iv = excluded.iv, ct = excluded.ct
      `).run(conversation.id, target, envelope.userId, epk, iv, ct, user.id, ts);
      saved.push(envelope.userId);
    }
    for (const userId of saved) {
      hub.broadcastToUser(userId, { op: 'key:available', conversationId: conversation.id, epoch: target });
    }
    sendJson(ctx.res, 200, { ok: true, epoch: target, saved });
  });

  router.get('/api/conversations/:id/keys', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    needMember(ctx, conversation);
    const epoch = clampInt(ctx.query.get('epoch'), 1, 1_000_000, conversation.key_epoch);
    const envelope = db.prepare('SELECT epk, iv, ct FROM key_envelopes WHERE conversation_id = ? AND epoch = ? AND user_id = ?')
      .get(conversation.id, epoch, user.id);
    const rows = db.prepare(`
      SELECT u.id, u.username, u.display_name, u.key_public FROM members m JOIN users u ON u.id = m.user_id
      WHERE m.conversation_id = ?
    `).all(conversation.id);
    const recipients = db.prepare('SELECT user_id FROM key_envelopes WHERE conversation_id = ? AND epoch = ?').all(conversation.id, epoch).map((row) => row.user_id);
    sendJson(ctx.res, 200, {
      epoch,
      keyEpoch: conversation.key_epoch,
      envelope: envelope || null,
      recipients,
      members: rows.filter((row) => row.key_public).map((row) => ({
        id: row.id, username: row.username, displayName: row.display_name || row.username, publicKey: row.key_public,
      })),
      missingKeys: rows.filter((row) => !row.key_public).map((row) => row.id),
    });
  });

  // ---------- invites ----------

  router.post('/api/conversations/:id/invites', async (ctx) => {
    const user = auth(ctx);
    const conversation = needConversation(ctx);
    needMember(ctx, conversation);
    if (conversation.kind !== 'group') throw bad('Invites are for groups.', 'invite');
    const code = token(6).replace(/[-_]/g, 'x');
    const expiresAt = now() + 7 * 864e5;
    db.prepare('INSERT INTO invites (code, conversation_id, created_by, created_at, expires_at, max_uses) VALUES (?, ?, ?, ?, ?, NULL)')
      .run(code, conversation.id, user.id, now(), expiresAt);
    sendJson(ctx.res, 201, { code, url: `${config.baseUrl}/#/join/${code}`, expiresAt });
  });

  router.get('/api/invites/:code', async (ctx) => {
    auth(ctx);
    const invite = db.prepare('SELECT * FROM invites WHERE code = ?').get(ctx.params.code);
    if (!invite) throw notFound('That invite is not valid.');
    if (invite.expires_at && invite.expires_at < now()) throw new HttpError(410, 'That invite expired.', 'invite_expired');
    const conversation = getConversation(db, invite.conversation_id);
    if (!conversation) throw notFound('That group no longer exists.');
    sendJson(ctx.res, 200, {
      invite: { code: invite.code, expiresAt: invite.expires_at },
      conversation: {
        id: conversation.id,
        name: conversation.name,
        avatar: conversation.avatar,
        memberCount: memberIds(db, conversation.id).length,
      },
      alreadyMember: Boolean(getMembership(db, conversation.id, ctx.user.id)),
    });
  });

  router.post('/api/invites/:code/join', async (ctx) => {
    const user = auth(ctx);
    limit(`join:${user.id}`, 20, 600_000);
    const invite = db.prepare('SELECT * FROM invites WHERE code = ?').get(ctx.params.code);
    if (!invite) throw notFound('That invite is not valid.');
    if (invite.expires_at && invite.expires_at < now()) throw new HttpError(410, 'That invite expired.', 'invite_expired');
    const conversation = getConversation(db, invite.conversation_id);
    if (!conversation) throw notFound('That group no longer exists.');
    if (getMembership(db, conversation.id, user.id)) {
      return sendJson(ctx.res, 200, { conversation: serializeConversation(db, conversation, user.id, hub), alreadyMember: true });
    }
    if (memberIds(db, conversation.id).length >= config.maxGroupMembers) throw bad('That group is full.', 'group_limit');
    db.prepare('INSERT INTO members (conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(conversation.id, user.id, 'member', now());
    db.prepare('UPDATE invites SET uses = uses + 1 WHERE code = ?').run(invite.code);
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now(), conversation.id);
    systemMessage(conversation.id, `${actorName(user)} joined the group`);
    hub.broadcastToUser(user.id, { op: 'conversation:new', conversation: serializeConversation(db, conversation, user.id, hub) });
    pushConversation(conversation.id);
    sendJson(ctx.res, 200, { conversation: serializeConversation(db, getConversation(db, conversation.id), user.id, hub) });
  });

  // ---------- custom emojis ----------

  router.get('/api/emojis', async (ctx) => {
    auth(ctx);
    const rows = db.prepare('SELECT e.*, u.username FROM emojis e JOIN users u ON u.id = e.owner_id ORDER BY e.created_at DESC LIMIT 500').all();
    sendJson(ctx.res, 200, {
      emojis: rows.map((row) => ({ id: row.id, name: row.name, url: row.url, owner: row.username })),
    });
  });

  router.post('/api/emojis', async (ctx) => {
    const user = auth(ctx);
    limit(`emoji:${user.id}`, 20, 600_000);
    const name = validateEmojiName(ctx.body.name);
    const url = avatarUrl(ctx.body.url);
    if (!url) throw bad('Upload an image for the emoji first.', 'emoji');
    const id = uid();
    db.prepare(`
      INSERT INTO emojis (id, owner_id, name, url, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(owner_id, name) DO UPDATE SET url = excluded.url
    `).run(id, user.id, name, url, now());
    const row = db.prepare('SELECT * FROM emojis WHERE owner_id = ? AND name = ?').get(user.id, name);
    sendJson(ctx.res, 201, { emoji: { id: row.id, name: row.name, url: row.url, owner: user.username } });
  });

  router.delete('/api/emojis/:id', async (ctx) => {
    const user = auth(ctx);
    const row = db.prepare('SELECT * FROM emojis WHERE id = ?').get(ctx.params.id);
    if (!row) throw notFound('Emoji not found.');
    if (row.owner_id !== user.id) throw forbidden('That emoji belongs to someone else.');
    db.prepare('DELETE FROM emojis WHERE id = ?').run(row.id);
    sendJson(ctx.res, 200, { ok: true });
  });

  // ---------- uploads, gifs, config ----------

  router.post('/api/upload', async (ctx) => {
    auth(ctx);
    const result = saveDataUrl(ctx.body.dataUrl);
    sendJson(ctx.res, 201, result);
  });

  router.get('/api/gifs', async (ctx) => {
    auth(ctx);
    if (!config.giphyKey) {
      return sendJson(ctx.res, 200, { enabled: false, items: [] });
    }
    const q = String(ctx.query.get('q') || '').trim().slice(0, 60);
    const url = new URL(q ? 'https://api.giphy.com/v1/gifs/search' : 'https://api.giphy.com/v1/gifs/trending');
    url.searchParams.set('api_key', config.giphyKey);
    url.searchParams.set('limit', '24');
    url.searchParams.set('rating', 'pg-13');
    if (q) url.searchParams.set('q', q);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error('giphy');
      const data = await res.json();
      const items = (data.data || []).map((gif) => {
        const images = gif.images || {};
        const full = images.fixed_height || images.original || {};
        const preview = images.fixed_height_small || images.fixed_height_downsampled || full;
        return {
          id: gif.id,
          title: gif.title || '',
          url: full.url || '',
          preview: preview.url || full.url || '',
          width: Number(full.width) || 0,
          height: Number(full.height) || 0,
        };
      }).filter((item) => item.url);
      sendJson(ctx.res, 200, { enabled: true, items });
    } catch {
      sendJson(ctx.res, 200, { enabled: true, items: [], error: 'GIF search is unavailable right now.' });
    }
  });

  router.get('/api/config', async (ctx) => {
    sendJson(ctx.res, 200, {
      registrationOpen: config.registrationOpen,
      roturOauth: Boolean(config.roturAppId),
      roturAppId: config.roturAppId || null,
      gifSearch: Boolean(config.giphyKey),
      maxGroupMembers: config.maxGroupMembers,
      maxUploadBytes: config.maxUploadBytes,
      version: '1.0.0',
    });
  });

  router.get('/api/health', async (ctx) => {
    sendJson(ctx.res, 200, { ok: true, service: 'chattables', version: '1.0.0', uptime: process.uptime() });
  });

  return router;
}
