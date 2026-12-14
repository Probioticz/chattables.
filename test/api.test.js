import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { startServer } from '../server/app.js';

const BUNDLE = {
  publicKey: 'test-public-key',
  wrappedPrivate: 'test-wrapped-private-key',
  salt: 'test-salt',
  iterations: 310000,
};

let app;
let base;
let gifServer;
let gifBase;
let dir;
let aliceUser;
let bobUser;

function client() {
  let cookie = '';
  async function call(method, route, body, { allowError = false } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (cookie) headers.cookie = cookie;
    const res = await fetch(base + route, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const raw of res.headers.getSetCookie()) {
      const match = /^ct_session=([^;]*)/.exec(raw);
      if (match) cookie = `ct_session=${match[1]}`;
    }
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok && !allowError) throw new Error(`${method} ${route} -> ${res.status}: ${text}`);
    return { status: res.status, data };
  }
  return {
    call,
    get cookie() { return cookie; },
    get: (route, opts) => call('GET', route, undefined, opts),
    post: (route, body, opts) => call('POST', route, body, opts),
    patch: (route, body, opts) => call('PATCH', route, body, opts),
    put: (route, body, opts) => call('PUT', route, body, opts),
    del: (route, body, opts) => call('DELETE', route, body, opts),
  };
}

const cachedSessions = new Map();

async function login(username, password = 'chattables123') {
  if (password === 'chattables123' && cachedSessions.has(username)) return cachedSessions.get(username);
  const c = client();
  await c.post('/api/auth/login', { username, password });
  if (password === 'chattables123') cachedSessions.set(username, c);
  return c;
}

async function register(username, displayName) {
  const c = client();
  const { status, data } = await c.post('/api/auth/register', {
    username,
    password: 'chattables123',
    displayName,
    keyBundle: BUNDLE,
  });
  assert.equal(status, 201);
  assert.equal(data.user.username, username);
  cachedSessions.set(username, c);
  return { client: c, user: data.user };
}

function openSocket(cookie) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`, { headers: { cookie } });
    const seen = [];
    const waiters = [];
    ws.on('message', (raw) => {
      const payload = JSON.parse(raw.toString());
      seen.push(payload);
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        if (waiters[i].predicate(payload)) {
          waiters[i].resolve(payload);
          waiters.splice(i, 1);
        }
      }
    });
    ws.on('error', reject);
    ws.on('open', () => resolve({
      ws,
      waitFor(predicate, timeout = 4000) {
        const found = seen.find(predicate);
        if (found) return Promise.resolve(found);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error('timed out waiting for websocket message')), timeout);
          waiters.push({ predicate, resolve: (payload) => { clearTimeout(timer); res(payload); } });
        });
      },
    }));
  });
}

before(async () => {
  gifServer = http.createServer((req, res) => {
    const query = new URL(req.url, 'http://localhost').searchParams.get('q') || '';
    const gifs = [
      {
        id: 'abc123', title: query ? `${query} dance` : 'party hard', url: '/api/gif/abc123',
        width: 320, height: 200, format: 'webp', likes: 12, uploaderName: 'mist',
      },
      {
        id: 'movie1', title: 'a video', url: '/api/gif/movie1',
        width: 100, height: 100, format: 'mp4', likes: 3, uploaderName: 'someone',
      },
    ];
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true, gifs, total: gifs.length }));
  });
  await new Promise((resolve) => gifServer.listen(0, '127.0.0.1', resolve));
  gifBase = `http://127.0.0.1:${gifServer.address().port}`;

  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chattables-test-'));
  app = await startServer({ dataDir: dir, dbFile: path.join(dir, 'test.db'), port: 0, gifsBaseUrl: gifBase });
  base = `http://127.0.0.1:${app.port}`;
});

after(async () => {
  await app.close();
  await new Promise((resolve) => gifServer.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('config and health endpoints', async () => {
  const c = client();
  const config = await c.get('/api/config');
  assert.equal(config.status, 200);
  assert.equal(config.data.maxGroupMembers, 1024);
  assert.equal(config.data.registrationOpen, true);
  assert.equal(config.data.gifProvider, 'originchats');
  assert.equal(config.data.roturOauth, undefined);

  const health = await c.get('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);

  const missing = await c.get('/api/nope', { allowError: true });
  assert.equal(missing.status, 404);
  assert.ok(missing.data.error);
});

test('registration, login and profile', async () => {
  const alice = await register('alice', 'Alice A');
  const bob = await register('bob', 'Bob B');
  aliceUser = alice.user;
  bobUser = bob.user;

  const dup = await alice.client.post('/api/auth/register', {
    username: 'alice', password: 'chattables123', keyBundle: BUNDLE,
  }, { allowError: true });
  assert.equal(dup.status, 409);

  const bad = await client().post('/api/auth/login', { username: 'alice', password: 'wrong-pass' }, { allowError: true });
  assert.equal(bad.status, 401);

  const me = await alice.client.get('/api/me');
  assert.equal(me.data.user.displayName, 'Alice A');

  const patched = await alice.client.patch('/api/me', { displayName: 'Alice Prime', bio: 'hello there' });
  assert.equal(patched.data.user.displayName, 'Alice Prime');
  assert.equal(patched.data.user.bio, 'hello there');

  const sessions = await alice.client.get('/api/me/sessions');
  assert.ok(sessions.data.sessions.length >= 1);
  assert.equal(sessions.data.sessions.filter((s) => s.current).length, 1);

  const unauth = await client().get('/api/me', { allowError: true });
  assert.equal(unauth.status, 401);

  // keep bob logged in for later tests
  assert.equal(bob.user.username, 'bob');
});

test('key bundle read and update', async () => {
  const c = await login('alice');
  const keys = await c.get('/api/me/keys');
  assert.equal(keys.data.keyBundle.publicKey, BUNDLE.publicKey);

  const wrong = await c.put('/api/me/keys', { password: 'nope', keyBundle: BUNDLE }, { allowError: true });
  assert.equal(wrong.status, 400);

  const updated = await c.put('/api/me/keys', {
    password: 'chattables123',
    keyBundle: { ...BUNDLE, publicKey: 'rotated-public-key' },
  });
  assert.equal(updated.data.keyBundle.publicKey, 'rotated-public-key');

  const invalid = await c.put('/api/me/keys', {
    password: 'chattables123',
    keyBundle: { ...BUNDLE, iterations: 10 },
  }, { allowError: true });
  assert.equal(invalid.status, 400);

  // restore for other tests
  await c.put('/api/me/keys', { password: 'chattables123', keyBundle: BUNDLE });
});

test('direct messages, edits, reactions, pins and reads', async () => {
  const alice = await login('alice');
  const bob = await login('bob');

  const self = await alice.post('/api/conversations', { kind: 'dm', username: 'alice' }, { allowError: true });
  assert.equal(self.status, 400);

  const dm = await alice.post('/api/conversations', { kind: 'dm', username: 'bob' });
  assert.equal(dm.status, 201);
  const conversationId = dm.data.conversation.id;

  const again = await alice.post('/api/conversations', { kind: 'dm', username: 'bob' });
  assert.equal(again.status, 200);
  assert.equal(again.data.existing, true);
  assert.equal(again.data.conversation.id, conversationId);

  const badEpoch = await alice.post(`/api/conversations/${conversationId}/messages`, {
    ciphertext: 'AAAA', iv: 'BBBB', epoch: 2,
  }, { allowError: true });
  assert.equal(badEpoch.status, 409);

  const sent = await alice.post(`/api/conversations/${conversationId}/messages`, {
    ciphertext: 'QUJDRA==', iv: 'BBBB', epoch: 1, kind: 'text', meta: { text: 'hi' },
  });
  assert.equal(sent.status, 201);
  const messageId = sent.data.message.id;

  const list = await bob.get(`/api/conversations/${conversationId}/messages`);
  assert.equal(list.data.messages.at(-1).id, messageId);
  assert.equal(list.data.messages.at(-1).ciphertext, 'QUJDRA==');

  const unreadBefore = await bob.get('/api/conversations');
  assert.equal(unreadBefore.data.conversations.find((c) => c.id === conversationId).unread, 1);

  await bob.post(`/api/conversations/${conversationId}/read`, { seq: sent.data.message.seq });
  const unreadAfter = await bob.get('/api/conversations');
  assert.equal(unreadAfter.data.conversations.find((c) => c.id === conversationId).unread, 0);

  const edited = await alice.patch(`/api/messages/${messageId}`, { ciphertext: 'RURJVA==', iv: 'CCCC', epoch: 1 });
  assert.equal(edited.data.message.ciphertext, 'RURJVA==');
  assert.ok(edited.data.message.editedAt);

  const forbiddenEdit = await bob.patch(`/api/messages/${messageId}`, { ciphertext: 'Tk9QRQ==', iv: 'DDDD', epoch: 1 }, { allowError: true });
  assert.equal(forbiddenEdit.status, 403);

  await bob.post(`/api/messages/${messageId}/reactions`, { emoji: '❤️' });
  await bob.post(`/api/messages/${messageId}/reactions`, { emoji: '🎉' });
  const reacted = await bob.get(`/api/conversations/${conversationId}/messages`);
  const reaction = reacted.data.messages.find((m) => m.id === messageId).reactions.find((r) => r.emoji === '❤️');
  assert.deepEqual(reaction.userIds, [bobUser.id]);

  await bob.del(`/api/messages/${messageId}/reactions/${encodeURIComponent('❤️')}`);
  const unreacted = await bob.get(`/api/conversations/${conversationId}/messages`);
  assert.equal(unreacted.data.messages.find((m) => m.id === messageId).reactions.some((r) => r.emoji === '❤️'), false);

  const pinned = await alice.post(`/api/messages/${messageId}/pin`, { pinned: true });
  assert.equal(pinned.data.message.pinned, true);

  const deleted = await alice.del(`/api/messages/${messageId}`);
  assert.equal(deleted.data.message.deleted, true);
  assert.equal(deleted.data.message.ciphertext, null);

  const deletedEdit = await alice.patch(`/api/messages/${messageId}`, { ciphertext: 'WFla', iv: 'EEEE', epoch: 1 }, { allowError: true });
  assert.equal(deletedEdit.status, 400);
});

test('group management, invites and key rotation', async () => {
  const alice = await login('alice');
  const bob = await login('bob');
  const carolReg = await register('carol', 'Carol C');
  const daveReg = await register('dave', 'Dave D');

  const group = await alice.post('/api/conversations', {
    kind: 'group', name: 'Test group', usernames: ['bob', 'carol'],
  });
  assert.equal(group.status, 201);
  assert.equal(group.data.conversation.kind, 'group');
  assert.equal(group.data.conversation.members.length, 3);
  const groupId = group.data.conversation.id;

  const messages = await bob.get(`/api/conversations/${groupId}/messages`);
  assert.ok(messages.data.messages.some((m) => m.systemText && /created the group/.test(m.systemText)));

  const renameForbidden = await carolReg.client.patch(`/api/conversations/${groupId}`, { name: 'Hacked' }, { allowError: true });
  assert.equal(renameForbidden.status, 403);

  const renamed = await alice.patch(`/api/conversations/${groupId}`, { name: 'Renamed group' });
  assert.equal(renamed.data.conversation.name, 'Renamed group');

  const duplicateAdd = await alice.post(`/api/conversations/${groupId}/members`, { usernames: ['bob'] }, { allowError: true });
  assert.equal(duplicateAdd.status, 400);

  const added = await alice.post(`/api/conversations/${groupId}/members`, { usernames: ['dave'] });
  assert.equal(added.data.added.length, 1);
  assert.equal(added.data.conversation.members.length, 4);

  const promote = await alice.post(`/api/conversations/${groupId}/members/${bobUser.id}/role`, { role: 'admin' });
  assert.equal(promote.data.role, 'admin');

  const ownerRole = await alice.post(`/api/conversations/${groupId}/members/${aliceUser.id}/role`, { role: 'admin' }, { allowError: true });
  assert.equal(ownerRole.status, 400);

  const removeForbidden = await carolReg.client.del(`/api/conversations/${groupId}/members/${bobUser.id}`, undefined, { allowError: true });
  assert.equal(removeForbidden.status, 403);

  const mute = await bob.post(`/api/conversations/${groupId}/mute`, { muted: true });
  assert.equal(mute.data.muted, true);
  const unmute = await bob.post(`/api/conversations/${groupId}/mute`, { muted: false });
  assert.equal(unmute.data.muted, false);

  const invite = await alice.post(`/api/conversations/${groupId}/invites`, {});
  assert.equal(invite.status, 201);
  assert.match(invite.data.code, /^[A-Za-z0-9]+$/);

  const erinReg = await register('erin', 'Erin E');
  const preview = await erinReg.client.get(`/api/invites/${invite.data.code}`);
  assert.equal(preview.data.conversation.name, 'Renamed group');
  assert.equal(preview.data.alreadyMember, false);

  // dave was added before the invite existed, so joining is idempotent
  const joined = await daveReg.client.post(`/api/invites/${invite.data.code}/join`, {});
  assert.equal(joined.data.alreadyMember, true);

  const erinJoin = await erinReg.client.post(`/api/invites/${invite.data.code}/join`, {});
  assert.equal(erinJoin.status, 200);
  assert.equal(erinJoin.data.conversation.members.length, 5);

  const badInvite = await erinReg.client.get('/api/invites/doesnotexist', { allowError: true });
  assert.equal(badInvite.status, 404);

  // envelopes at epoch 1
  const saved = await alice.put(`/api/conversations/${groupId}/keys`, {
    epoch: 1,
    envelopes: [
      { userId: aliceUser.id, epk: 'epk-a', iv: 'iv-a', ct: 'ct-a' },
      { userId: bobUser.id, epk: 'epk-b', iv: 'iv-b', ct: 'ct-b' },
    ],
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.saved.length, 2);

  const bobKeys = await bob.get(`/api/conversations/${groupId}/keys?epoch=1`);
  assert.equal(bobKeys.data.envelope.ct, 'ct-b');
  assert.equal(bobKeys.data.keyEpoch, 1);
  assert.ok(bobKeys.data.recipients.includes(aliceUser.id));

  const rotateForbidden = await carolReg.client.put(`/api/conversations/${groupId}/keys`, { epoch: 2, rotate: true, envelopes: [] }, { allowError: true });
  assert.equal(rotateForbidden.status, 403);

  const rotated = await alice.put(`/api/conversations/${groupId}/keys`, {
    epoch: 2, rotate: true,
    envelopes: [{ userId: bobUser.id, epk: 'epk-2', iv: 'iv-2', ct: 'ct-2' }],
  });
  assert.equal(rotated.data.epoch, 2);

  const stale = await bob.post(`/api/conversations/${groupId}/messages`, {
    ciphertext: 'QUJDRA==', iv: 'BBBB', epoch: 1,
  }, { allowError: true });
  assert.equal(stale.status, 409);

  const current = await bob.post(`/api/conversations/${groupId}/messages`, {
    ciphertext: 'QUJDRA==', iv: 'BBBB', epoch: 2,
  });
  assert.equal(current.status, 201);

  const staleRotate = await alice.put(`/api/conversations/${groupId}/keys`, { epoch: 2, rotate: true, envelopes: [] }, { allowError: true });
  assert.equal(staleRotate.status, 409);

  // member removal and leave
  const removed = await alice.del(`/api/conversations/${groupId}/members/${bobUser.id}`);
  assert.equal(removed.status, 200);

  const left = await daveReg.client.post(`/api/conversations/${groupId}/leave`, {});
  assert.equal(left.data.ok, true);

  const carolLeft = await carolReg.client.post(`/api/conversations/${groupId}/leave`, {});
  assert.equal(carolLeft.data.ok, true);

  const groupDeleteForbidden = await erinReg.client.del(`/api/conversations/${groupId}`, undefined, { allowError: true });
  assert.equal(groupDeleteForbidden.status, 403);

  const deletedGroup = await alice.del(`/api/conversations/${groupId}`);
  assert.equal(deletedGroup.data.ok, true);

  const gone = await alice.get(`/api/conversations/${groupId}`, { allowError: true });
  assert.equal(gone.status, 404);
});


test('websocket delivery, typing and read receipts', async () => {
  const alice = await login('alice');
  const bob = await login('bob');

  const aliceSocket = await openSocket(alice.cookie);
  const bobSocket = await openSocket(bob.cookie);
  try {
    const ready = await bobSocket.waitFor((m) => m.op === 'ready');
    assert.equal(ready.user.username, 'bob');

    const dm = await alice.post('/api/conversations', { kind: 'dm', username: 'bob' });
    const conversationId = dm.data.conversation.id;

    const sent = await alice.post(`/api/conversations/${conversationId}/messages`, {
      ciphertext: 'V1M=', iv: 'SXY=', epoch: 1,
    });
    const delivered = await bobSocket.waitFor((m) => m.op === 'message' && m.message.id === sent.data.message.id);
    assert.equal(delivered.message.conversationId, conversationId);

    aliceSocket.ws.send(JSON.stringify({ op: 'typing', conversationId }));
    const typing = await bobSocket.waitFor((m) => m.op === 'typing' && m.conversationId === conversationId);
    assert.equal(typing.userId, aliceUser.id);

    bobSocket.ws.send(JSON.stringify({ op: 'read', conversationId, seq: sent.data.message.seq }));
    const read = await aliceSocket.waitFor((m) => m.op === 'read' && m.conversationId === conversationId);
    assert.equal(read.seq, sent.data.message.seq);

    aliceSocket.ws.send(JSON.stringify({ op: 'ping' }));
    const pong = await aliceSocket.waitFor((m) => m.op === 'pong');
    assert.ok(pong.t);
  } finally {
    aliceSocket.ws.close();
    bobSocket.ws.close();
  }
});

test('uploads, custom emojis and originchats gifs', async () => {
  const alice = await login('alice');
  const bob = await login('bob');

  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const upload = await alice.post('/api/upload', { dataUrl: png });
  assert.equal(upload.status, 201);
  assert.match(upload.data.url, /^\/uploads\//);

  const emoji = await alice.post('/api/emojis', { name: 'partyparrot', url: upload.data.url });
  assert.equal(emoji.status, 201);
  assert.equal(emoji.data.emoji.name, 'partyparrot');

  const list = await bob.get('/api/emojis');
  assert.ok(list.data.emojis.some((e) => e.name === 'partyparrot'));

  const otherDelete = await bob.del(`/api/emojis/${emoji.data.emoji.id}`, undefined, { allowError: true });
  assert.equal(otherDelete.status, 403);

  const ownDelete = await alice.del(`/api/emojis/${emoji.data.emoji.id}`);
  assert.equal(ownDelete.data.ok, true);

  const badName = await alice.post('/api/emojis', { name: 'no spaces allowed', url: upload.data.url }, { allowError: true });
  assert.equal(badName.status, 400);

  const gifs = await alice.get('/api/gifs?q=cat');
  assert.equal(gifs.status, 200);
  assert.equal(gifs.data.enabled, true);
  assert.equal(gifs.data.items.length, 1);
  assert.equal(gifs.data.items[0].url, `${gifBase}/api/gif/abc123`);
  assert.equal(gifs.data.items[0].title, 'cat dance');
  assert.equal(gifs.data.items[0].width, 320);
  assert.equal(gifs.data.items[0].uploader, 'mist');

  const anonymous = await client().get('/api/gifs?q=cat', { allowError: true });
  assert.equal(anonymous.status, 401);

  const badUpload = await alice.post('/api/upload', { dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' }, { allowError: true });
  assert.equal(badUpload.status, 400);
});

test('password rotation and session revocation', async () => {
  const c = await login('alice');
  const other = client();
  await other.post('/api/auth/login', { username: 'alice', password: 'chattables123' });

  const wrong = await c.post('/api/me/password', { current: 'nope', next: 'newpassword123' }, { allowError: true });
  assert.equal(wrong.status, 400);

  const changed = await c.post('/api/me/password', {
    current: 'chattables123', next: 'newpassword123', keyBundle: { ...BUNDLE, publicKey: 'after-password-change' },
  });
  assert.equal(changed.data.ok, true);
  assert.equal(changed.data.keyBundle.publicKey, 'after-password-change');

  const revoked = await other.get('/api/me', { allowError: true });
  assert.equal(revoked.status, 401);

  const oldLogin = await client().post('/api/auth/login', { username: 'alice', password: 'chattables123' }, { allowError: true });
  assert.equal(oldLogin.status, 401);

  const newLogin = await client().post('/api/auth/login', { username: 'alice', password: 'newpassword123' });
  assert.equal(newLogin.status, 200);

  // restore the original password for later tests
  const restore = await c.post('/api/me/password', {
    current: 'newpassword123', next: 'chattables123', keyBundle: BUNDLE,
  });
  assert.equal(restore.data.ok, true);
});

test('account deletion requires the password', async () => {
  const reg = await register('frank', 'Frank F');
  const wrong = await reg.client.del('/api/me', { password: 'nope' }, { allowError: true });
  assert.equal(wrong.status, 400);

  const deleted = await reg.client.del('/api/me', { password: 'chattables123' });
  assert.equal(deleted.data.ok, true);

  const gone = await reg.client.get('/api/me', { allowError: true });
  assert.equal(gone.status, 401);

  const login = await client().post('/api/auth/login', { username: 'frank', password: 'chattables123' }, { allowError: true });
  assert.equal(login.status, 401);
});
