import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

export const now = () => Date.now();
export const uid = () => randomUUID();
export const token = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export class HttpError extends Error {
  constructor(status, message, code = undefined) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const bad = (message, code) => new HttpError(400, message, code);
export const forbidden = (message = 'Not allowed') => new HttpError(403, message, 'forbidden');
export const notFound = (message = 'Not found') => new HttpError(404, message, 'not_found');

export function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

export function cleanText(value, max, { allowNewlines = true } = {}) {
  if (typeof value !== 'string') return '';
  let out = value.replace(/\r\n?/g, '\n');
  out = allowNewlines ? out.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '') : out.replace(/[\u0000-\u001f\u007f]/g, ' ');
  return out.trim().slice(0, max);
}

export function parseJson(value, fallback) {
  if (typeof value !== 'string' || !value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

const RESERVED = new Set([
  'admin', 'administrator', 'root', 'system', 'chattables', 'support', 'help', 'mod', 'moderator',
  'staff', 'official', 'everyone', 'here', 'me', 'you', 'null', 'undefined', 'api', 'bot', 'settings',
]);

export function validateUsername(value) {
  if (typeof value !== 'string') throw bad('Username is required', 'username');
  const username = value.trim();
  if (!/^[a-zA-Z0-9_.-]{3,20}$/.test(username)) {
    throw bad('Usernames are 3-20 characters: letters, numbers, dot, dash or underscore.', 'username');
  }
  if (/^[._-]|[._-]$/.test(username) || /[._-]{2,}/.test(username)) {
    throw bad('Usernames cannot start or end with punctuation, or repeat it.', 'username');
  }
  if (RESERVED.has(username.toLowerCase())) throw bad('That username is reserved.', 'username');
  return username;
}

export function validatePassword(value) {
  if (typeof value !== 'string' || value.length < 8) throw bad('Passwords need at least 8 characters.', 'password');
  if (value.length > 200) throw bad('That password is too long.', 'password');
  return value;
}

export function validateEmail(value) {
  if (typeof value !== 'string') throw bad('Email is required', 'email');
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw bad('That email address looks wrong.', 'email');
  return email;
}

export function validateDisplayName(value, fallback = '') {
  const name = cleanText(value, 40, { allowNewlines: false });
  return name || fallback;
}

export function validateEmojiName(value) {
  if (typeof value !== 'string') throw bad('Emoji name is required', 'emoji');
  const name = value.trim().toLowerCase();
  if (!/^[a-z0-9_]{2,24}$/.test(name)) throw bad('Emoji names are 2-24 characters: a-z, 0-9, underscore.', 'emoji');
  return name;
}

export function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

export function bytesOfBase64(value) {
  if (typeof value !== 'string') return 0;
  return Math.floor((value.length * 3) / 4);
}

export function isHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isUploadPath(value) {
  return typeof value === 'string' && /^\/uploads\/[a-f0-9-]{36}\.(png|jpe?g|gif|webp)$/i.test(value);
}

export function avatarUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  return isUploadPath(value) || isHttpsUrl(value) ? value : null;
}

export function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || row.username,
    avatar: row.avatar || null,
    bio: row.bio || '',
    createdAt: row.created_at,
    lastSeen: row.last_seen || null,
    rotur: row.rotur_username
      ? { username: row.rotur_username, verified: Boolean(row.rotur_verified) }
      : null,
  };
}
