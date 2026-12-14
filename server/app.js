import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { config, ensureDirs } from './config.js';
import { openDb } from './db.js';
import { createApi } from './api.js';
import { createHub } from './ws.js';
import { authenticateRequest, requestToken } from './auth.js';
import {
  clientIp, readJson, resolveInside, securityHeaders, sendError, sendJson, serveFile,
} from './http.js';
import { HttpError } from './util.js';
import { isImageUpload, uploadFile } from './uploads.js';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function startServer(options = {}) {
  if (options.dataDir) config.dataDir = options.dataDir;
  if (options.dbFile) config.dbFile = options.dbFile;
  if (options.port !== undefined) config.port = options.port;
  if (options.gifsBaseUrl) config.gifsBaseUrl = options.gifsBaseUrl.replace(/\/$/, '');
  config.uploadDir = path.join(config.dataDir, 'uploads');
  ensureDirs();

  const db = openDb(config.dbFile);
  const hub = createHub(db, config);
  const api = createApi({ db, hub });

  const handler = async (req, res) => {
    securityHeaders(res);
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      sendError(res, 400, 'Bad request');
      return;
    }
    const pathname = url.pathname;

    if (pathname.startsWith('/uploads/')) {
      const file = uploadFile(pathname.slice('/uploads/'.length));
      if (!file || !fs.existsSync(file)) {
        sendError(res, 404, 'Not found');
        return;
      }
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      const image = isImageUpload(file);
      if (!image) res.setHeader('Content-Disposition', 'attachment');
      serveFile(req, res, file, { cache: 'public, max-age=31536000, immutable' });
      return;
    }

    if (pathname.startsWith('/api/')) {
      if (MUTATING.has(req.method) && !originAllowed(req)) {
        sendError(res, 403, 'Cross-origin request refused.', 'origin');
        return;
      }
      const match = api.find(req.method, pathname);
      if (!match) {
        sendError(res, 404, 'No such endpoint.', 'not_found');
        return;
      }
      const token = requestToken(req);
      const session = authenticateRequest(db, req);
      let body = {};
      if (MUTATING.has(req.method)) {
        const limit = pathname === '/api/upload' ? Math.ceil(config.maxUploadBytes * 1.45) : 1024 * 1024;
        try {
          body = await readJson(req, limit);
        } catch (error) {
          sendError(res, error.status || 400, error.message || 'Bad request', error.code);
          return;
        }
      }
      const ctx = {
        req, res, url, query: url.searchParams, params: match.params, body,
        user: session?.user || null, session: session?.session || null, token, ip: clientIp(req),
      };
      try {
        await match.handler(ctx);
      } catch (error) {
        if (error instanceof HttpError) {
          sendError(res, error.status, error.message, error.code);
        } else {
          console.error('[api]', req.method, pathname, error);
          sendError(res, 500, 'Something went wrong on the server.', 'internal');
        }
      }
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'Method not allowed.');
      return;
    }

    let target = pathname === '/' ? '/index.html' : pathname;
    const file = resolveInside(config.publicDir, target);
    if (!file) {
      sendError(res, 404, 'Not found');
      return;
    }
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      const isAsset = pathname.startsWith('/assets/');
      serveFile(req, res, file, { cache: isAsset ? 'public, max-age=86400' : 'no-cache' });
      return;
    }
    if (!path.extname(pathname)) {
      const index = path.join(config.publicDir, 'index.html');
      if (fs.existsSync(index)) {
        serveFile(req, res, index, { cache: 'no-cache' });
        return;
      }
    }
    sendError(res, 404, 'Not found');
  };

  const createServer = () => {
    const server = config.tlsCert && config.tlsKey
      ? https.createServer({ cert: fs.readFileSync(config.tlsCert), key: fs.readFileSync(config.tlsKey) }, handler)
      : http.createServer(handler);
    hub.attach(server);
    server.headersTimeout = 20_000;
    server.requestTimeout = 30_000;
    return server;
  };

  const servers = [];
  const listen = (server, port) => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, config.host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const server = createServer();
  servers.push(server);
  await listen(server, config.port);
  if (options.port2 || config.port2) {
    const extra = createServer();
    servers.push(extra);
    await listen(extra, options.port2 || config.port2);
  }

  const address = server.address();
  return {
    server,
    servers,
    db,
    hub,
    port: typeof address === 'object' && address ? address.port : config.port,
    async close() {
      hub.close();
      await Promise.all(servers.map((entry) => new Promise((resolve) => entry.close(resolve))));
      try { db.close(); } catch { /* already closed */ }
    },
  };
}
