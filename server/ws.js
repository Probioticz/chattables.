import { WebSocketServer } from 'ws';
import { authenticateRequest, touchSeen } from './auth.js';
import { getConversation, getMembership, memberIds, peerIds } from './models.js';
import { now, parseJson, publicUser } from './util.js';

export function createHub(db, config) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  const clients = new Map();
  const away = new Set();

  const send = (ws, payload) => {
    if (ws.readyState === 1) {
      try {
        ws.send(JSON.stringify(payload));
      } catch {
        /* socket is going away */
      }
    }
  };

  function isOnline(userId) {
    return clients.has(userId) && clients.get(userId).size > 0;
  }

  function onlineUserIds() {
    return [...clients.keys()].filter((userId) => isOnline(userId));
  }

  function broadcastToUser(userId, payload) {
    const sockets = clients.get(userId);
    if (!sockets) return;
    for (const ws of sockets) send(ws, payload);
  }

  function broadcastToConversation(conversationId, payload, { exceptUserId = null } = {}) {
    for (const userId of memberIds(db, conversationId)) {
      if (userId === exceptUserId) continue;
      broadcastToUser(userId, payload);
    }
  }

  function broadcastPresence(userId) {
    const payload = { op: 'presence', userId, online: isOnline(userId), away: away.has(userId), lastSeen: now() };
    for (const peer of peerIds(db, userId)) broadcastToUser(peer, payload);
  }

  function attach(server) {
    server.on('upgrade', (req, socket, head) => {
      let pathname = '/';
      try {
        pathname = new URL(req.url, 'http://localhost').pathname;
      } catch {
        socket.destroy();
        return;
      }
      if (pathname !== '/ws') {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      const auth = authenticateRequest(db, req);
      if (!auth) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      req.authUser = auth.user;
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
  }

  wss.on('connection', (ws, req) => {
    const user = req.authUser;
    if (!user) {
      ws.close(4401, 'unauthorized');
      return;
    }
    ws.userId = user.id;
    ws.isAlive = true;
    ws.opCount = 0;
    ws.opWindow = now();
    away.delete(user.id);
    if (!clients.has(user.id)) clients.set(user.id, new Set());
    clients.get(user.id).add(ws);

    send(ws, {
      op: 'ready',
      user: publicUser(user),
      online: peerIds(db, user.id).filter(isOnline),
    });
    broadcastPresence(user.id);

    ws.on('pong', () => { ws.isAlive = true; });

    ws.on('message', (raw) => {
      if (ws.opCount > 120) {
        send(ws, { op: 'error', error: 'Slow down a little.' });
        return;
      }
      const payload = parseJson(raw.toString(), null);
      if (!payload || typeof payload !== 'object') return;
      const type = String(payload.op || '');

      if (type === 'ping') {
        send(ws, { op: 'pong', t: now() });
        return;
      }

      if (type === 'typing') {
        const conversation = getConversation(db, payload.conversationId);
        if (!conversation) return;
        const member = getMembership(db, conversation.id, user.id);
        if (!member) return;
        broadcastToConversation(conversation.id, {
          op: 'typing',
          conversationId: conversation.id,
          userId: user.id,
          until: now() + 6000,
        }, { exceptUserId: user.id });
        return;
      }

      if (type === 'read') {
        const conversation = getConversation(db, payload.conversationId);
        if (!conversation) return;
        const member = getMembership(db, conversation.id, user.id);
        if (!member) return;
        const seq = Math.max(0, Math.trunc(Number(payload.seq) || 0));
        db.prepare('UPDATE members SET last_read = MAX(last_read, ?) WHERE conversation_id = ? AND user_id = ?')
          .run(seq, conversation.id, user.id);
        broadcastToConversation(conversation.id, {
          op: 'read', conversationId: conversation.id, userId: user.id, seq,
        }, { exceptUserId: user.id });
        return;
      }

      if (type === 'presence') {
        if (payload.status === 'away') away.add(user.id);
        else away.delete(user.id);
        broadcastPresence(user.id);
        return;
      }

      if (type === 'key:request') {
        const conversation = getConversation(db, payload.conversationId);
        if (!conversation) return;
        if (!getMembership(db, conversation.id, user.id)) return;
        broadcastToConversation(conversation.id, {
          op: 'key:request',
          conversationId: conversation.id,
          userId: user.id,
          epoch: conversation.key_epoch,
        }, { exceptUserId: user.id });
        return;
      }
    });

    ws.on('close', () => {
      const sockets = clients.get(user.id);
      if (sockets) {
        sockets.delete(ws);
        if (!sockets.size) clients.delete(user.id);
      }
      if (!isOnline(user.id)) {
        touchSeen(db, user.id);
        broadcastPresence(user.id);
      }
    });

    ws.on('error', () => {});
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try { ws.ping(); } catch { /* ignore */ }
    }
  }, 30_000);
  heartbeat.unref?.();

  function close() {
    clearInterval(heartbeat);
    for (const ws of wss.clients) ws.terminate();
    wss.close();
  }

  return {
    attach, close, isOnline, onlineUserIds, broadcastToUser, broadcastToConversation, broadcastPresence,
  };
}
