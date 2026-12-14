import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const tlsCert = process.env.TLS_CERT || '';
const tlsKey = process.env.TLS_KEY || '';

export const config = {
  root,
  port: Number(process.env.PORT || 12000),
  port2: Number(process.env.PORT2 || 0),
  host: process.env.HOST || '0.0.0.0',
  dataDir: path.resolve(process.env.DATA_DIR || path.join(root, 'data')),
  publicDir: path.join(root, 'public'),
  tlsCert,
  tlsKey,
  gifsBaseUrl: (process.env.GIFS_BASE_URL || 'https://gifs.originchats.com').replace(/\/$/, ''),
  baseUrl: (process.env.BASE_URL || '').replace(/\/$/, ''),
  maxGroupMembers: 1024,
  maxUploadBytes: 8 * 1024 * 1024,
  maxMessageBytes: 24 * 1024,
  sessionTtlMs: Number(process.env.SESSION_TTL_DAYS || 30) * 864e5,
  registrationOpen: process.env.ALLOW_REGISTRATION !== '0',
  secureCookies: process.env.COOKIE_SECURE === '1' || Boolean(tlsCert),
  maxUsernameLength: 20,
  minPasswordLength: 8,
};

config.uploadDir = path.join(config.dataDir, 'uploads');
config.dbFile = path.join(config.dataDir, 'chattables.db');

export function ensureDirs() {
  fs.mkdirSync(config.uploadDir, { recursive: true });
}
