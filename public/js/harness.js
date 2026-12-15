// Standalone harness for poking the chattables API and WebSocket by hand.
// It reuses the app's crypto module and socket wrapper, so what you see here is
// exactly what the real client does: same envelopes, same epoch handling.
// Kept out of test*.js so `node --test` does not pick it up as a test file.
import {
  createEnvelope, decryptText, encryptText, generateConversationKey, generateIdentity,
  importPrivateKey, openEnvelope, openSealedPrivateKey, publicKeyString, sealPrivateKey,
} from '/js/crypto.js';
import { createSocket } from '/js/socket.js';

const MAX_LOG = 400;
const $ = (selector) => document.querySelector(selector);

const state = {
  user: null,
  identity: null,
  socket: null,
  conversations: new Map(),
  messages: new Map(),
  keys: new Map(),
  keyPromises: new Map(),
  online: new Set(),
  activeId: null,
  showRaw: false,
  logPaused: false,
  typing: new Map(),
  typingTimer: null,
};

// ---------- tiny DOM helpers ----------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function toast(message) {
  const node = el('div', { class: 'toast' }, message);
  document.body.append(node);
  setTimeout(() => node.remove(), 4000);
}

function pretty(value) {
  const text = JSON.stringify(value, (key, item) => {
    if (typeof item === 'string' && item.length > 160) return `${item.slice(0, 120)}… (${item.length} chars)`;
    return item;
  }, 2);
  if (!text) return String(value);
  return text.length > 4000 ? `${text.slice(0, 4000)}\n… truncated` : text;
}

function log(scope, title, payload, { error = false } = {}) {
  if (state.logPaused) return;
  const box = $('#log');
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const row = el('div', { class: `log__row${error ? ' log__row--err' : ''}` },
    el('span', { class: 'log__time' }, new Date().toLocaleTimeString([], { hour12: false })),
    el('span', { class: `log__scope log__scope--${scope}` }, scope.toUpperCase()),
    el('span', { class: 'log__title' }, title),
    payload === undefined ? null : el('details', {}, el('summary', {}, 'payload'), el('pre', {}, pretty(payload))));
  box.append(row);
  while (box.children.length > MAX_LOG) box.firstElementChild.remove();
  if (atBottom) box.scrollTop = box.scrollHeight;
}

// ---------- API ----------

async function api(method, path, body) {
  const started = performance.now();
  let response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    log('api', `${method} ${path} — network error`, undefined, { error: true });
    throw new Error('Network error. Is the server running?');
  }
  const text = await response.text();
  let data = {};
  if (text) {
    try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
  }
  log('api', `${method} ${path} → ${response.status} · ${Math.round(performance.now() - started)} ms`, data, { error: !response.ok });
  if (!response.ok) {
    const error = new Error(data.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.code = data.code;
    error.data = data;
    throw error;
  }
  return data;
}

// ---------- keys ----------

const keyTag = (conversationId, epoch) => `${conversationId}:${epoch}`;

async function ensureKey(conversation, epoch, { createIfOwner = false } = {}) {
  const cached = state.keys.get(keyTag(conversation.id, epoch));
  if (cached) return cached;
  const tag = keyTag(conversation.id, epoch);
  if (state.keyPromises.has(tag)) return state.keyPromises.get(tag);

  const promise = (async () => {
    let data;
    try {
      data = await api('GET', `/api/conversations/${conversation.id}/keys?epoch=${epoch}`);
    } catch {
      return null;
    }
    if (data.envelope) {
      const raw = await openEnvelope(data.envelope, state.identity?.privateKey, conversation.id, epoch);
      if (raw) {
        state.keys.set(tag, raw);
        log('crypto', `unwrapped conversation key for epoch ${epoch}`);
        return raw;
      }
      log('crypto', `envelope for epoch ${epoch} would not open with this identity`, undefined, { error: true });
    }
    if (createIfOwner && conversation.ownerId === state.user.id && (data.recipients || []).length === 0) {
      const key = generateConversationKey();
      const envelopes = [];
      for (const member of data.members) {
        envelopes.push({ userId: member.id, ...(await createEnvelope(key, member.publicKey, conversation.id, epoch)) });
      }
      if (envelopes.length) {
        await api('PUT', `/api/conversations/${conversation.id}/keys`, { epoch, envelopes });
        state.keys.set(tag, key);
        log('crypto', `created conversation key for epoch ${epoch}`, { envelopes: envelopes.length });
        return key;
      }
    }
    state.socket?.send({ op: 'key:request', conversationId: conversation.id });
    log('crypto', `no key for epoch ${epoch} yet — asked the other members`, undefined, { error: true });
    return null;
  })();

  state.keyPromises.set(tag, promise);
  try {
    return await promise;
  } finally {
    state.keyPromises.delete(tag);
  }
}

async function distributeKeys(conversation) {
  const key = state.keys.get(keyTag(conversation.id, conversation.keyEpoch));
  if (!key) return;
  let data;
  try {
    data = await api('GET', `/api/conversations/${conversation.id}/keys?epoch=${conversation.keyEpoch}`);
  } catch {
    return;
  }
  const publicKeys = new Map(data.members.map((member) => [member.id, member.publicKey]));
  const recipients = new Set(data.recipients || []);
  const missing = conversation.members.filter((member) => publicKeys.has(member.id) && !recipients.has(member.id));
  if (!missing.length) return;
  const envelopes = [];
  for (const member of missing) {
    envelopes.push({ userId: member.id, ...(await createEnvelope(key, publicKeys.get(member.id), conversation.id, conversation.keyEpoch)) });
  }
  try {
    await api('PUT', `/api/conversations/${conversation.id}/keys`, { epoch: conversation.keyEpoch, envelopes });
    log('crypto', `sent keys to ${missing.length} member(s)`);
  } catch {
    /* somebody else got there first */
  }
}

async function rotateKey() {
  const conversation = state.conversations.get(state.activeId);
  if (!conversation || conversation.kind !== 'group') return;
  const epoch = conversation.keyEpoch + 1;
  const key = generateConversationKey();
  const data = await api('GET', `/api/conversations/${conversation.id}/keys?epoch=${conversation.keyEpoch}`);
  const envelopes = [];
  for (const member of data.members) {
    envelopes.push({ userId: member.id, ...(await createEnvelope(key, member.publicKey, conversation.id, epoch)) });
  }
  await api('PUT', `/api/conversations/${conversation.id}/keys`, { epoch, rotate: true, envelopes });
  state.keys.set(keyTag(conversation.id, epoch), key);
  conversation.keyEpoch = epoch;
  log('crypto', `rotated to epoch ${epoch}`);
  await refreshConversations();
  renderHeader();
  await openConversation(conversation.id);
}

// ---------- auth ----------

async function unlockIdentity(bundle, password) {
  if (!bundle?.wrappedPrivate) {
    const identity = await generateIdentity();
    const sealed = await sealPrivateKey(identity.privateJwk, password);
    await api('PUT', '/api/me/keys', {
      password,
      keyBundle: { publicKey: publicKeyString(identity.publicJwk), ...sealed },
    });
    log('crypto', 'this account had no keys — generated and uploaded a bundle');
    return identity;
  }
  const jwk = await openSealedPrivateKey(bundle.wrappedPrivate, bundle.salt, bundle.iterations, password);
  if (!jwk) throw new Error('Could not unwrap the key bundle. Wrong password?');
  return { privateJwk: jwk, publicJwk: JSON.parse(bundle.publicKey), privateKey: await importPrivateKey(jwk) };
}

async function signIn({ register }) {
  const username = $('#username').value.trim();
  const password = $('#password').value;
  if (!username || !password) {
    toast('Enter a username and a password.');
    return;
  }
  setBusy(true);
  try {
    let data;
    if (register) {
      const identity = await generateIdentity();
      const sealed = await sealPrivateKey(identity.privateJwk, password);
      data = await api('POST', '/api/auth/register', {
        username,
        password,
        displayName: $('#display-name').value.trim() || username,
        keyBundle: { publicKey: publicKeyString(identity.publicJwk), ...sealed },
      });
      state.identity = identity;
    } else {
      data = await api('POST', '/api/auth/login', { username, password });
      state.identity = await unlockIdentity(data.keyBundle, password);
    }
    state.user = data.user;
    log('ui', `signed in as @${state.user.username}`);
    $('#who').textContent = `@${state.user.username}`;
    $('#signout').hidden = false;
    $('#conv-card').hidden = false;
    $('#password').value = '';
    connect();
    await refreshConversations();
  } catch (error) {
    toast(error.message);
  } finally {
    setBusy(false);
  }
}

function setBusy(busy) {
  $('#login').disabled = busy;
  $('#register').disabled = busy;
  $('#login').textContent = busy ? 'Working…' : 'Sign in';
}

async function signOut() {
  try { await api('POST', '/api/auth/logout'); } catch { /* ignore */ }
  state.socket?.close();
  state.socket = null;
  state.user = null;
  state.identity = null;
  state.conversations.clear();
  state.messages.clear();
  state.keys.clear();
  state.activeId = null;
  state.online.clear();
  $('#who').textContent = 'not signed in';
  $('#signout').hidden = true;
  $('#conv-card').hidden = true;
  $('#auth-card').hidden = false;
  setWsPill('offline');
  renderConversations();
  renderHeader();
  renderMessages();
}

// ---------- socket ----------

function setWsPill(status) {
  const pill = $('#ws-pill');
  pill.className = `pill${status === 'online' ? ' pill--online' : status === 'connecting' ? ' pill--connecting' : ''}`;
  pill.textContent = status;
}

function connect() {
  state.socket?.close();
  state.socket = createSocket({
    onStatus: setWsPill,
    onEvent: (payload) => { handleEvent(payload).catch((error) => log('ui', error.message, undefined, { error: true })); },
  });
}

async function handleEvent(payload) {
  log('ws', payload.op || '(no op)', payload);
  switch (payload.op) {
    case 'ready': {
      state.online = new Set(payload.online || []);
      renderConversations();
      renderHeader();
      break;
    }
    case 'presence': {
      if (payload.online) state.online.add(payload.userId);
      else state.online.delete(payload.userId);
      renderHeader();
      renderConversations();
      break;
    }
    case 'conversation:new':
    case 'conversation:update': {
      state.conversations.set(payload.conversation.id, payload.conversation);
      renderConversations();
      if (payload.conversation.id === state.activeId) renderHeader();
      break;
    }
    case 'message': {
      await ingest(payload.message);
      break;
    }
    case 'message:update': {
      const list = state.messages.get(payload.message.conversationId) || [];
      const index = list.findIndex((item) => item.id === payload.message.id);
      const entry = await decorate(payload.message);
      if (index >= 0) list[index] = entry;
      else list.push(entry);
      renderMessages();
      break;
    }
    case 'key:available': {
      if (payload.conversationId === state.activeId) {
        const conversation = state.conversations.get(payload.conversationId);
        if (conversation) {
          await ensureKey(conversation, payload.epoch);
          await redecrypt(payload.conversationId);
        }
      }
      break;
    }
    case 'key:epoch': {
      const conversation = state.conversations.get(payload.conversationId);
      if (conversation) {
        conversation.keyEpoch = payload.epoch;
        await ensureKey(conversation, payload.epoch);
        await redecrypt(payload.conversationId);
        renderHeader();
      }
      break;
    }
    case 'key:request': {
      const conversation = state.conversations.get(payload.conversationId);
      if (conversation) await distributeKeys(conversation);
      break;
    }
    case 'typing': {
      state.typing.set(payload.conversationId, { userId: payload.userId, until: payload.until });
      renderTyping();
      break;
    }
    case 'error': {
      log('ws', payload.error || 'server error', undefined, { error: true });
      break;
    }
    default:
      break;
  }
}

// ---------- conversations ----------

async function refreshConversations() {
  const data = await api('GET', '/api/conversations');
  state.conversations = new Map(data.conversations.map((conversation) => [conversation.id, conversation]));
  renderConversations();
}

function conversationTitle(conversation) {
  if (!conversation) return 'No conversation';
  if (conversation.kind === 'group') return conversation.name || 'Group';
  const peer = conversation.members.find((member) => member.id !== state.user?.id);
  return peer ? peer.displayName : 'Direct message';
}

function memberName(conversation, userId) {
  const member = conversation?.members.find((item) => item.id === userId);
  return member ? member.displayName : userId?.slice(0, 8) || 'someone';
}

async function openConversation(id) {
  const conversation = state.conversations.get(id);
  if (!conversation) return;
  state.activeId = id;
  renderConversations();
  renderHeader();
  const data = await api('GET', `/api/conversations/${id}/messages?limit=50`);
  state.messages.set(id, []);
  for (const message of data.messages) await ingest(message, { silent: true });
  renderMessages();
  await ensureKey(conversation, conversation.keyEpoch, { createIfOwner: true });
  await redecrypt(id);
  renderHeader();
  const list = state.messages.get(id) || [];
  const last = list[list.length - 1];
  if (last) state.socket?.send({ op: 'read', conversationId: id, seq: last.seq });
  conversation.unread = 0;
  renderConversations();
}

async function createDm() {
  const username = $('#peer').value.trim();
  if (!username) return toast('Enter a username.');
  try {
    const data = await api('POST', '/api/conversations', { kind: 'dm', username });
    state.conversations.set(data.conversation.id, data.conversation);
    renderConversations();
    await openConversation(data.conversation.id);
  } catch (error) {
    toast(error.message);
  }
}

async function createGroup() {
  const name = $('#group-name').value.trim();
  if (!name) return toast('Give the group a name.');
  const usernames = $('#group-members').value.split(',').map((item) => item.trim()).filter(Boolean);
  try {
    const data = await api('POST', '/api/conversations', { kind: 'group', name, usernames });
    state.conversations.set(data.conversation.id, data.conversation);
    renderConversations();
    await openConversation(data.conversation.id);
  } catch (error) {
    toast(error.message);
  }
}

// ---------- messages ----------

async function decorate(message) {
  const entry = { ...message, plaintext: null, decryptError: null };
  if (message.deleted || message.kind === 'system' || !message.ciphertext) return entry;
  const key = state.keys.get(keyTag(message.conversationId, message.epoch));
  if (!key) {
    entry.decryptError = `no key for epoch ${message.epoch}`;
    return entry;
  }
  const text = await decryptText(key, message.ciphertext, message.iv, message.conversationId, message.epoch);
  if (text === null) entry.decryptError = 'AES-GCM decryption failed';
  else entry.plaintext = text;
  return entry;
}

async function ingest(message, { silent = false } = {}) {
  const list = state.messages.get(message.conversationId) || [];
  if (list.some((item) => item.id === message.id)) return;
  const entry = await decorate(message);
  list.push(entry);
  list.sort((a, b) => a.seq - b.seq);
  state.messages.set(message.conversationId, list);
  if (state.activeId === message.conversationId) {
    if (!silent) renderMessages({ stickToBottom: true });
    const last = list[list.length - 1];
    if (last) state.socket?.send({ op: 'read', conversationId: message.conversationId, seq: last.seq });
  }
  if (!silent) {
    const conversation = state.conversations.get(message.conversationId);
    if (conversation) {
      conversation.lastMessage = { seq: message.seq, kind: message.kind, senderId: message.senderId, createdAt: message.createdAt };
      renderConversations();
    }
  }
}

async function redecrypt(conversationId) {
  const conversation = state.conversations.get(conversationId);
  const list = state.messages.get(conversationId) || [];
  if (conversation) {
    const epochs = new Set(list.filter((item) => item.decryptError && Number.isInteger(item.epoch)).map((item) => item.epoch));
    for (const epoch of epochs) await ensureKey(conversation, epoch);
  }
  for (let index = 0; index < list.length; index += 1) {
    if (list[index].decryptError && !list[index].deleted) list[index] = await decorate(list[index]);
  }
  if (state.activeId === conversationId) renderMessages();
}

async function sendMessage(kind, text, meta = {}) {
  const conversation = state.conversations.get(state.activeId);
  if (!conversation) return toast('Open a conversation first.');
  const key = await ensureKey(conversation, conversation.keyEpoch, { createIfOwner: true });
  if (!key) return toast('No encryption key for this conversation yet.');
  const encrypted = await encryptText(key, text, conversation.id, conversation.keyEpoch);
  const data = await api('POST', `/api/conversations/${conversation.id}/messages`, {
    kind, ciphertext: encrypted.ciphertext, iv: encrypted.iv, epoch: conversation.keyEpoch, meta,
  });
  await ingest(data.message);
}

// ---------- rendering ----------

function renderConversations() {
  const box = $('#convs');
  box.replaceChildren();
  const list = [...state.conversations.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (!list.length) {
    box.append(el('p', { class: 'hint', style: 'margin: 0' }, 'No conversations yet.'));
    return;
  }
  for (const conversation of list) {
    const peer = conversation.kind === 'dm' ? conversation.members.find((member) => member.id !== state.user?.id) : null;
    const online = peer ? state.online.has(peer.id) : false;
    const unread = conversation.unread ? ` · ${conversation.unread} unread` : '';
    box.append(el('button', {
      class: `conv${conversation.id === state.activeId ? ' conv--active' : ''}`,
      type: 'button',
      onclick: () => openConversation(conversation.id).catch((error) => toast(error.message)),
    },
    el('span', { class: 'conv__name' }, conversationTitle(conversation)),
    el('span', { class: 'conv__meta' },
      `${conversation.kind} · epoch ${conversation.keyEpoch}${unread}${online ? ' · online' : ''}`)));
  }
}

function renderHeader() {
  const conversation = state.conversations.get(state.activeId);
  if (!conversation) {
    $('#conv-title').textContent = 'No conversation';
    $('#conv-meta').textContent = 'Pick a conversation on the left.';
    $('#rotate-key').hidden = true;
    return;
  }
  $('#conv-title').textContent = conversationTitle(conversation);
  const hasKey = Boolean(state.keys.get(keyTag(conversation.id, conversation.keyEpoch)));
  const online = conversation.members.filter((member) => state.online.has(member.id)).length;
  $('#conv-meta').textContent = [
    conversation.kind,
    `${conversation.members.length} member${conversation.members.length === 1 ? '' : 's'}`,
    `${online} online`,
    `epoch ${conversation.keyEpoch}`,
    hasKey ? 'key ready' : 'no key yet',
  ].join(' · ');
  $('#rotate-key').hidden = !(conversation.kind === 'group' && conversation.ownerId === state.user?.id);
}

function renderMessages({ stickToBottom = false } = {}) {
  const box = $('#messages');
  const conversation = state.conversations.get(state.activeId);
  const list = state.messages.get(state.activeId) || [];
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  box.replaceChildren();

  if (!conversation) {
    box.append(el('p', { class: 'hint' }, 'Sign in, then open or create a conversation.'));
    return;
  }

  for (const message of list) {
    if (message.kind === 'system') {
      box.append(el('div', { class: 'msg msg--system' }, message.systemText || '(system message)'));
      continue;
    }
    const mine = message.senderId === state.user.id;
    const body = el('div', { class: 'msg__body' });
    if (message.deleted) {
      body.textContent = '(deleted)';
    } else if (message.decryptError) {
      body.textContent = `🔒 ${message.decryptError}`;
    } else if (message.kind === 'gif' || message.kind === 'image') {
      body.append(el('img', { src: message.meta?.url || '', alt: message.meta?.title || message.kind }));
      if (message.meta?.title) body.append(el('div', { class: 'msg__meta' }, message.meta.title));
    } else if (message.kind === 'sticker') {
      body.textContent = `[sticker ${message.meta?.packId || '?'}/${message.meta?.stickerId || '?'}]`;
    } else if (message.kind === 'emoji') {
      body.textContent = `[custom emoji :${message.meta?.name || '?'}:]`;
    } else {
      body.textContent = message.plaintext ?? '';
    }

    const entry = el('div', { class: `msg${mine ? ' msg--mine' : ''}${message.decryptError ? ' msg--error' : ''}` },
      body,
      el('div', { class: 'msg__meta' },
        `${mine ? 'you' : memberName(conversation, message.senderId)} · ${new Date(message.createdAt).toLocaleTimeString()} · ${message.kind} · epoch ${message.epoch}`),
      state.showRaw && message.ciphertext
        ? el('div', { class: 'msg__raw' }, `ct ${message.ciphertext.slice(0, 96)}${message.ciphertext.length > 96 ? '…' : ''}`, el('br'), `iv ${message.iv}`)
        : null);
    box.append(entry);
  }

  if (!list.length) box.append(el('p', { class: 'hint' }, 'No messages yet. Say something.'));
  if (stickToBottom || atBottom) box.scrollTop = box.scrollHeight;
}

function renderTyping() {
  const box = $('#typing');
  const conversation = state.conversations.get(state.activeId);
  const entry = state.typing.get(state.activeId);
  clearTimeout(state.typingTimer);
  if (!conversation || !entry || entry.until < Date.now()) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.textContent = `${memberName(conversation, entry.userId)} is typing…`;
  state.typingTimer = setTimeout(renderTyping, Math.max(0, entry.until - Date.now()) + 100);
}

// ---------- GIF picker ----------

async function searchGifs(query) {
  const box = $('#gif-results');
  box.replaceChildren(el('p', { class: 'hint', style: 'margin: 0' }, 'Searching…'));
  try {
    const data = await api('GET', `/api/gifs?q=${encodeURIComponent(query)}`);
    box.replaceChildren();
    if (!data.items?.length) {
      box.append(el('p', { class: 'hint', style: 'margin: 0' }, data.error || 'No GIFs found.'));
      return;
    }
    for (const gif of data.items) {
      box.append(el('button', {
        type: 'button',
        title: gif.title || 'GIF',
        onclick: async () => {
          await sendMessage('gif', '', { url: gif.url, width: gif.width, height: gif.height, title: gif.title || '' });
          $('#gif-panel').hidden = true;
        },
      }, el('img', { src: gif.url, alt: gif.title || 'GIF', loading: 'lazy' })));
    }
  } catch (error) {
    box.replaceChildren(el('p', { class: 'hint', style: 'margin: 0' }, error.message));
  }
}

// ---------- wiring ----------

$('#auth-form').addEventListener('submit', (event) => {
  event.preventDefault();
  signIn({ register: false });
});
$('#register').addEventListener('click', () => signIn({ register: true }));
$('#signout').addEventListener('click', signOut);
$('#new-dm').addEventListener('click', createDm);
$('#new-group').addEventListener('click', createGroup);
$('#rotate-key').addEventListener('click', () => rotateKey().catch((error) => toast(error.message)));
$('#show-raw').addEventListener('change', (event) => {
  state.showRaw = event.target.checked;
  renderMessages();
});
$('#log-pause').addEventListener('click', (event) => {
  state.logPaused = !state.logPaused;
  event.target.textContent = state.logPaused ? 'Resume' : 'Pause';
});
$('#log-clear').addEventListener('click', () => $('#log').replaceChildren());

$('#composer').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('#text');
  const text = input.value;
  if (!text.trim()) return;
  input.value = '';
  sendMessage('text', text).catch((error) => toast(error.message));
});

$('#text').addEventListener('input', () => {
  if (!state.activeId) return;
  const now = Date.now();
  if (state.lastTypingAt && now - state.lastTypingAt < 2500) return;
  state.lastTypingAt = now;
  state.socket?.send({ op: 'typing', conversationId: state.activeId });
});

$('#gif-toggle').addEventListener('click', () => {
  const panel = $('#gif-panel');
  panel.hidden = !panel.hidden;
  if (!panel.hidden) searchGifs('');
});

let gifTimer = null;
$('#gif-search').addEventListener('input', (event) => {
  clearTimeout(gifTimer);
  const query = event.target.value.trim();
  gifTimer = setTimeout(() => searchGifs(query), 300);
});

renderMessages();
log('ui', 'test client loaded — sign in or create an account');

// A live cookie means the session survived a reload, but the private key only
// comes back when the password is typed again.
fetch('/api/me', { credentials: 'same-origin' })
  .then((response) => (response.ok ? response.json() : null))
  .then((data) => {
    if (!data?.user) return;
    $('#username').value = data.user.username;
    log('ui', `cookie session still valid for @${data.user.username} — sign in again to unlock the keys`);
  })
  .catch(() => {});
