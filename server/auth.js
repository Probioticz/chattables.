import { scrypt as scryptCb, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.js';
import { sha256, token, now } from './util.js';

const scrypt = promisify(scryptCb);
const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_MAXMEM = 128 * 1024 * 1024;
const COOKIE = 'ct_session';

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 32, {
    N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, 'base64');
  if (!expected.length) return false;
  try {
    const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(n), r: Number(r), p: Number(p), maxmem: SCRYPT_MAXMEM,
    });
    return key.length === expected.length && timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    out[key] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

function cookieAttributes() {
  const attrs = ['Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.floor(config.sessionTtlMs / 1000)}`];
  if (config.secureCookies) attrs.push('Secure');
  return attrs.join('; ');
}

export function setSessionCookie(res, rawToken) {
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(rawToken)}; ${cookieAttributes()}`);
}

export function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

export function requestToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[COOKIE]) return cookies[COOKIE];
  const auth = req.headers.authorization || '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  try {
    const url = new URL(req.url, 'http://localhost');
    return url.searchParams.get('token') || null;
  } catch {
    return null;
  }
}

export function createSession(db, userId, req, res) {
  const raw = token(32);
  const id = sha256(raw);
  const ts = now();
  db.prepare('INSERT INTO sessions (id, user_id, created_at, last_used, expires_at, user_agent) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, userId, ts, ts, ts + config.sessionTtlMs, String(req.headers['user-agent'] || '').slice(0, 300));
  if (res) setSessionCookie(res, raw);
  return { raw, id };
}

export function lookupSession(db, raw) {
  if (!raw) return null;
  const id = sha256(raw);
  const row = db.prepare(`
    SELECT s.id AS session_id, s.expires_at, s.last_used, u.*
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.id = ?
  `).get(id);
  if (!row) return null;
  if (row.expires_at < now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    return null;
  }
  if (now() - row.last_used > 3600_000) {
    db.prepare('UPDATE sessions SET last_used = ? WHERE id = ?').run(now(), id);
  }
  return { user: row, session: { id: row.session_id, expiresAt: row.expires_at } };
}

export function authenticateRequest(db, req) {
  return lookupSession(db, requestToken(req));
}

export function destroySession(db, raw) {
  if (!raw) return;
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sha256(raw));
}

export function revokeSessionById(db, userId, sessionId) {
  const rows = db.prepare('SELECT id FROM sessions WHERE user_id = ?').all(userId);
  const match = rows.find((row) => row.id.startsWith(String(sessionId)));
  if (match) db.prepare('DELETE FROM sessions WHERE id = ?').run(match.id);
  return Boolean(match);
}

export function touchSeen(db, userId) {
  db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(now(), userId);
}
