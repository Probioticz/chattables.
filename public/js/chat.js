import { api } from './api.js';
import { createEnvelope, decryptText, encryptText, generateConversationKey, openEnvelope } from './crypto.js';
import { cacheBulk, cacheMessages } from './idb.js';
import { closePopover, openAttachMenu, openEmojiPicker, openGifPicker, openReactionPicker, openStickerPicker } from './pickers.js';
import { openGroupInfo } from './group.js';
import { openSettings } from './settings.js';
import { createSocket } from './socket.js';
import {
  addMessage, applyPresence, cachedKey, convAvatarUser, convById, convTitle, deleteMessageFromCache,
  displayName, isGroup, memberOf, messageById, onlineOf, on, peerOf, refreshUnread, removeConversation,
  replaceMessage, setEmojis, setMessages, setPreview, setTyping, sortedConversations, state, storeKey,
  typingIn, upsertConversation,
} from './store.js';
import {
  avatar, blip, confirmDialog, debounce, formatTime, h, icon, isMobile, isNearBottom, notify,
  openModal, scrollToBottom, shortStamp, throttle, toast,
} from './util.js';
import { groupMessages, openLightbox, plainPreview, renderDateSeparator, renderMessage } from './render.js';

const els = {};
const keyPromises = new Map();
let hasMoreMessages = true;
let loadingOlder = false;
let searchQuery = '';
let userSearchResults = [];
let readTimer = null;
let typingSentAt = 0;

function autosize() {
  if (!els.input) return;
  els.input.style.height = 'auto';
  els.input.style.height = `${Math.min(168, els.input.scrollHeight)}px`;
}

function insertAtCursor(text) {
  const input = els.input;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  input.value = input.value.slice(0, start) + text + input.value.slice(end);
  input.selectionStart = input.selectionEnd = start + text.length;
  input.focus();
  autosize();
  updateComposerState();
  saveDraft();
}

function updateComposerState() {
  if (els.send) els.send.disabled = !els.input.value.trim() && !state.editing;
}

function saveDraft() {
  if (!state.activeId) return;
  const value = els.input.value;
  try {
    if (value) localStorage.setItem(`chattables:draft:${state.activeId}`, value);
    else localStorage.removeItem(`chattables:draft:${state.activeId}`);
  } catch { /* storage can be full */ }
}

function restoreDraft() {
  if (!state.activeId) return '';
  try { return localStorage.getItem(`chattables:draft:${state.activeId}`) || ''; } catch { return ''; }
}

function renderComposerExtras() {
  if (!els.replyBar) return;
  els.replyBar.replaceChildren();
  if (state.editing) {
    els.replyBar.classList.add('show');
    els.replyBar.append(
      h('span', { class: 'small muted' }, 'Editing'),
      h('span', { class: 'composer__reply-text' }, (state.editing.plaintext || '').slice(0, 120)),
      h('button', { class: 'icon-btn icon-btn--sm', title: 'Cancel edit', onclick: () => cancelComposerExtras() }, icon('close', 14)),
    );
    return;
  }
  if (state.replyTo) {
    els.replyBar.classList.add('show');
    els.replyBar.append(
      h('span', { class: 'small muted' }, 'Replying to'),
      h('b', { class: 'small' }, state.replyTo.senderId === state.user.id ? 'you' : displayName(state.replyTo.senderId)),
      h('span', { class: 'composer__reply-text' }, plainPreview(state.replyTo)),
      h('button', { class: 'icon-btn icon-btn--sm', title: 'Cancel reply', onclick: () => cancelComposerExtras() }, icon('close', 14)),
    );
    return;
  }
  els.replyBar.classList.remove('show');
}

function cancelComposerExtras() {
  state.replyTo = null;
  state.editing = null;
  if (els.input) els.input.value = restoreDraft();
  autosize();
  updateComposerState();
  renderComposerExtras();
  els.input?.focus();
}

function conversationPreview(conversation) {
  const known = state.previews.get(conversation.id);
  if (known) return known;
  const last = conversation.lastMessage;
  if (!last) return 'No messages yet';
  if (last.deleted) return 'Message deleted';
  switch (last.kind) {
    case 'sticker': return 'Sticker';
    case 'gif': return 'GIF';
    case 'image': return 'Photo';
    case 'file': return 'File';
    case 'emoji': return 'Custom emoji';
    case 'system': return 'Group updated';
    default: return 'Encrypted message';
  }
}

function conversationRow(conversation) {
  const peer = peerOf(conversation);
  const avWrap = h('div', { class: 'conv__avatar' }, avatar(convAvatarUser(conversation), 42));
  if (peer && onlineOf(peer.id)) avWrap.append(h('span', { class: 'dot-online' }));
  const badges = h('div', { class: 'conv__badges' });
  if (conversation.muted) badges.append(h('span', { class: 'conv__mute', title: 'Muted' }, icon('volume-x', 13)));
  if (conversation.unread > 0) badges.append(h('span', { class: 'unread' }, conversation.unread > 99 ? '99+' : String(conversation.unread)));
  return h('div', {
    class: `conv${state.activeId === conversation.id ? ' active' : ''}`,
    role: 'button', tabindex: '0', dataset: { id: conversation.id },
    onclick: () => openConversation(conversation.id),
    onkeydown: (event) => { if (event.key === 'Enter' || event.key === ' ') openConversation(conversation.id); },
  },
  avWrap,
  h('div', { class: 'conv__main' },
    h('div', { class: 'conv__row' },
      h('span', { class: 'conv__name' }, convTitle(conversation)),
      h('span', { class: 'conv__time' }, shortStamp(conversation.lastMessage?.createdAt || conversation.createdAt))),
    h('div', { class: 'conv__bottom' },
      h('span', { class: 'conv__preview' }, conversationPreview(conversation)),
      badges)));
}

function renderConversationList() {
  if (!els.convList) return;
  els.convList.replaceChildren();
  const query = searchQuery.trim().toLowerCase();
  const conversations = sortedConversations().filter((conversation) => {
    if (!query) return true;
    return convTitle(conversation).toLowerCase().includes(query)
      || conversation.members.some((member) => member.username.toLowerCase().includes(query));
  });
  if (!conversations.length) {
    els.convList.append(h('div', { class: 'empty', style: { minHeight: '150px', padding: '20px' } },
      h('p', {}, query ? 'No chats match that search.' : 'No chats yet. Start one with the + button.')));
  }
  for (const conversation of conversations) els.convList.append(conversationRow(conversation));

  if (query && userSearchResults.length) {
    els.convList.append(h('div', { class: 'section-title', style: { padding: '12px 10px 2px' } }, 'People'));
    for (const user of userSearchResults) {
      els.convList.append(h('button', {
        class: 'conv', style: { width: '100%', textAlign: 'left' },
        onclick: async () => {
          try {
            const data = await api.post('/api/conversations', { kind: 'dm', username: user.username });
            upsertConversation(data.conversation);
            searchQuery = '';
            els.searchInput.value = '';
            userSearchResults = [];
            renderConversationList();
            openConversation(data.conversation.id);
          } catch (error) { toast(error.message, 'error'); }
        },
      },
      avatar(user, 42),
      h('div', { class: 'conv__main' },
        h('div', { class: 'conv__name' }, user.displayName || user.username),
        h('div', { class: 'conv__preview' }, `@${user.username} · Start a chat`)),
      icon('plus', 16)));
    }
  }
}

function headerSub(conversation) {
  if (conversation.kind === 'group') {
    const online = conversation.members.filter((member) => onlineOf(member.id)).length;
    return `${conversation.members.length} ${conversation.members.length === 1 ? 'member' : 'members'}${online ? ` · ${online} online` : ''}`;
  }
  const peer = peerOf(conversation);
  if (!peer) return '';
  if (onlineOf(peer.id)) return 'online';
  if (peer.lastSeen) return `last seen ${shortStamp(peer.lastSeen)}`;
  return `@${peer.username}`;
}

function renderHeader() {
  if (!els.header) return;
  els.header.replaceChildren();
  const conversation = convById(state.activeId);
  if (!conversation) {
    els.header.append(h('div', { class: 'chat__head-main' },
      h('h2', { class: 'chat__title' }, 'chattables.'),
      h('p', { class: 'chat__sub' }, 'Simple-looking. Heavy-featured.')));
    return;
  }
  const peer = peerOf(conversation);
  const back = h('button', { class: 'icon-btn chat__back', title: 'Chats', onclick: () => els.app?.classList.add('drawer-open') }, icon('menu', 20));
  const search = h('button', { class: 'icon-btn', title: 'Search this chat', onclick: () => openChatSearch() }, icon('search', 19));
  const info = h('button', { class: 'icon-btn keep-mobile', title: 'Details', onclick: () => openGroupInfo(conversation.id) }, icon('info', 19));
  els.header.append(
    back,
    avatar(convAvatarUser(conversation), 40),
    h('div', { class: 'chat__head-main' },
      h('h2', { class: 'chat__title' }, convTitle(conversation)),
      h('p', { class: 'chat__sub' }, peer && onlineOf(peer.id) ? h('span', { class: 'dot-online' }) : null, headerSub(conversation))),
    h('div', { class: 'chat__actions' }, search, info));
}

function showEmptyState(show) {
  if (!els.empty || !els.timeline) return;
  els.empty.style.display = show ? '' : 'none';
  els.timeline.style.display = show ? 'none' : '';
  if (els.composer) els.composer.style.display = show ? 'none' : '';
  if (els.typing) els.typing.style.display = show ? 'none' : '';
}

function renderTyping() {
  if (!els.typing || !state.activeId) return;
  const names = typingIn(state.activeId).map((userId) => displayName(userId));
  els.typing.replaceChildren();
  if (!names.length) return;
  const label = names.length === 1 ? `${names[0]} is typing` : names.length === 2 ? `${names[0]} and ${names[1]} are typing` : 'Several people are typing';
  els.typing.append(label, h('span', { class: 'typing__dots' }, h('i'), h('i'), h('i')));
}

function messageOptions(conversation, grouped) {
  const member = memberOf(conversation, state.user.id);
  return {
    conversation, grouped,
    canManage: member?.role === 'owner' || member?.role === 'admin',
    onAction: handleMessageAction,
    onMedia: openLightbox,
    onJump: jumpToMessage,
    onReact: (message, emoji) => toggleReaction(message, emoji),
  };
}

function renderTimeline() {
  if (!els.timeline) return;
  const conversation = convById(state.activeId);
  if (!conversation) return;
  const scrollTop = els.timeline.scrollTop;
  const wasNearBottom = isNearBottom(els.timeline);
  els.timeline.replaceChildren();
  const inner = h('div', { class: 'timeline__inner' });
  if (hasMoreMessages) {
    inner.append(h('button', { class: 'btn btn--sm btn--ghost timeline__more', onclick: () => loadOlder() },
      icon('chevron-down', 14), 'Load earlier messages'));
  }
  const messages = state.messages.get(conversation.id) || [];
  if (!messages.length) {
    inner.append(h('div', { class: 'empty', style: { minHeight: '220px' } },
      h('div', { class: 'empty__mark' }, 'c.'),
      h('h3', {}, 'No messages yet'),
      h('p', {}, 'Say hello — messages are encrypted on your device before they leave it.')));
  }
  for (const item of groupMessages(messages)) {
    if (item.type === 'date') inner.append(renderDateSeparator(item.ts));
    else inner.append(renderMessage(item.message, messageOptions(conversation, item.grouped)));
  }
  els.timeline.append(inner);
  if (wasNearBottom) scrollToBottom(els.timeline);
  else els.timeline.scrollTop = scrollTop;
  renderTyping();
  updateJumpButton();
}

function updateJumpButton() {
  if (!els.jump || !els.timeline) return;
  const show = !isNearBottom(els.timeline) && (state.messages.get(state.activeId)?.length || 0) > 0;
  els.jump.classList.toggle('show', show);
}

async function hydrateMessages(conversation, messages) {
  const out = [];
  for (const message of messages) {
    if (message.kind === 'system' || !message.ciphertext || message.plaintext != null) { out.push(message); continue; }
    const key = await ensureKey(conversation, message.epoch, { createIfOwner: false });
    if (!key) { out.push({ ...message, plaintext: null }); continue; }
    const text = await decryptText(key, message.ciphertext, message.iv, conversation.id, message.epoch);
    out.push({ ...message, plaintext: text });
  }
  return out;
}

async function ensureKey(conversation, epoch, { createIfOwner = false } = {}) {
  const cached = cachedKey(conversation.id, epoch);
  if (cached) return cached;
  const promiseKey = `${conversation.id}:${epoch}`;
  if (keyPromises.has(promiseKey)) return keyPromises.get(promiseKey);
  const promise = (async () => {
    let data;
    try { data = await api.get(`/api/conversations/${conversation.id}/keys?epoch=${epoch}`); } catch { return null; }
    if (data.envelope) {
      const raw = await openEnvelope(data.envelope, state.identity?.privateKey, conversation.id, epoch);
      if (raw) { storeKey(conversation.id, epoch, raw); return raw; }
    }
    if (createIfOwner && conversation.ownerId === state.user.id && (data.recipients?.length || 0) === 0) {
      const key = generateConversationKey();
      const envelopes = [];
      for (const member of data.members) {
        envelopes.push({ userId: member.id, ...(await createEnvelope(key, member.publicKey, conversation.id, epoch)) });
      }
      if (envelopes.length) {
        await api.put(`/api/conversations/${conversation.id}/keys`, { epoch, envelopes });
        storeKey(conversation.id, epoch, key);
        return key;
      }
    }
    state.socket?.send({ op: 'key:request', conversationId: conversation.id });
    return null;
  })();
  keyPromises.set(promiseKey, promise);
  promise.finally(() => keyPromises.delete(promiseKey));
  return promise;
}

async function distributeKeys(conversation) {
  const key = cachedKey(conversation.id, conversation.keyEpoch);
  if (!key) return;
  let data;
  try { data = await api.get(`/api/conversations/${conversation.id}/keys?epoch=${conversation.keyEpoch}`); } catch { return; }
  const publicKeys = new Map(data.members.map((member) => [member.id, member.publicKey]));
  const recipients = new Set(data.recipients || []);
  const missing = conversation.members.filter((member) => publicKeys.has(member.id) && !recipients.has(member.id));
  if (!missing.length) return;
  const envelopes = [];
  for (const member of missing) {
    envelopes.push({ userId: member.id, ...(await createEnvelope(key, publicKeys.get(member.id), conversation.id, conversation.keyEpoch)) });
  }
  try { await api.put(`/api/conversations/${conversation.id}/keys`, { epoch: conversation.keyEpoch, envelopes }); } catch { /* raced */ }
}

async function rotateKey(conversation) {
  if (!isGroup(conversation)) return null;
  const epoch = conversation.keyEpoch + 1;
  const key = generateConversationKey();
  const data = await api.get(`/api/conversations/${conversation.id}/keys?epoch=${conversation.keyEpoch}`);
  const envelopes = [];
  for (const member of data.members) {
    envelopes.push({ userId: member.id, ...(await createEnvelope(key, member.publicKey, conversation.id, epoch)) });
  }
  await api.put(`/api/conversations/${conversation.id}/keys`, { epoch, rotate: true, envelopes });
  storeKey(conversation.id, epoch, key);
  conversation.keyEpoch = epoch;
  return epoch;
}

async function loadOlder() {
  const conversation = convById(state.activeId);
  if (!conversation || loadingOlder) return;
  const list = state.messages.get(conversation.id) || [];
  const oldest = list[0];
  if (!oldest) return;
  loadingOlder = true;
  const beforeHeight = els.timeline.scrollHeight;
  try {
    const data = await api.get(`/api/conversations/${conversation.id}/messages?before=${oldest.seq}&limit=50`);
    const hydrated = await hydrateMessages(conversation, data.messages);
    const existing = new Set(list.map((message) => message.id));
    const fresh = hydrated.filter((message) => !existing.has(message.id));
    setMessages(conversation.id, [...fresh, ...list]);
    hasMoreMessages = data.hasMore;
    cacheBulk('messages', hydrated);
    renderTimeline();
    els.timeline.scrollTop = els.timeline.scrollHeight - beforeHeight;
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    loadingOlder = false;
  }
}

async function refreshConversation(id) {
  try {
    const data = await api.get(`/api/conversations/${id}`);
    if (state.activeId === id) data.conversation.unread = 0;
    upsertConversation(data.conversation);
    refreshUnread();
    renderConversationList();
    if (state.activeId === id) renderHeader();
    return data.conversation;
  } catch { return null; }
}

export async function openConversation(id) {
  const conversation = convById(id);
  if (!conversation) return;
  state.activeId = id;
  state.replyTo = null;
  state.editing = null;
  if (location.hash !== `#/c/${id}`) history.replaceState(null, '', `#/c/${id}`);
  els.app?.classList.remove('drawer-open');
  showEmptyState(false);
  renderConversationList();
  renderHeader();
  els.input.value = restoreDraft();
  autosize();
  updateComposerState();
  renderComposerExtras();
  renderTyping();

  const cached = await cacheMessages(id, 120);
  if (state.activeId !== id) return;
  if (cached.length) {
    setMessages(id, cached);
    renderTimeline();
    scrollToBottom(els.timeline);
  } else {
    els.timeline.replaceChildren(h('div', { class: 'timeline__loading' }, 'Loading messages…'));
  }

  try {
    const data = await api.get(`/api/conversations/${id}/messages?limit=50`);
    if (state.activeId !== id) return;
    const hydrated = await hydrateMessages(conversation, data.messages);
    const map = new Map();
    for (const message of cached) map.set(message.id, message);
    for (const message of hydrated) map.set(message.id, message);
    const merged = [...map.values()].sort((a, b) => a.seq - b.seq);
    setMessages(id, merged);
    hasMoreMessages = data.hasMore;
    renderTimeline();
    scrollToBottom(els.timeline);
    cacheBulk('messages', hydrated);
    const last = merged[merged.length - 1];
    if (last) setPreview(id, plainPreview(last));
    markRead();
  } catch (error) {
    toast(error.message, 'error');
  }
  distributeKeys(conversation);
  refreshConversation(id);
  if (!isMobile()) els.input.focus();
}

export function refreshChat() {
  renderConversationList();
  renderHeader();
  renderTimeline();
}

async function submitMessage() {
  const conversation = convById(state.activeId);
  if (!conversation) return;
  const text = els.input.value.trim();
  if (!text) return;
  if (state.editing) {
    const target = state.editing;
    state.editing = null;
    els.input.value = '';
    autosize();
    updateComposerState();
    renderComposerExtras();
    try {
      const key = await ensureKey(conversation, target.epoch);
      if (!key) throw new Error('The encryption key is unavailable.');
      const encrypted = await encryptText(key, text, conversation.id, target.epoch);
      const data = await api.patch(`/api/messages/${target.id}`, { ciphertext: encrypted.ciphertext, iv: encrypted.iv, epoch: target.epoch });
      const updated = { ...data.message, plaintext: text };
      replaceMessage(updated);
      renderTimeline();
      cacheBulk('messages', [updated]);
    } catch (error) {
      toast(error.message, 'error');
      els.input.value = text;
      autosize();
    }
    return;
  }
  const replyTo = state.replyTo;
  state.replyTo = null;
  els.input.value = '';
  autosize();
  updateComposerState();
  saveDraft();
  renderComposerExtras();
  await sendMessage(conversation, { kind: 'text', text, meta: replyTo ? { replyTo: replyTo.id } : {} });
}

async function sendMessage(conversation, { kind, text = '', meta = {} }, retried = false) {
  const key = await ensureKey(conversation, conversation.keyEpoch, { createIfOwner: true });
  if (!key) {
    toast('Waiting for the encryption key. Ask a member to come online.', 'error');
    return null;
  }
  try {
    const encrypted = await encryptText(key, text, conversation.id, conversation.keyEpoch);
    const data = await api.post(`/api/conversations/${conversation.id}/messages`, {
      kind, ciphertext: encrypted.ciphertext, iv: encrypted.iv, epoch: conversation.keyEpoch, meta,
    });
    const message = { ...data.message, plaintext: kind === 'text' ? text : null };
    handleCreatedMessage(message);
    blip('out');
    return message;
  } catch (error) {
    if (error.code === 'epoch' && !retried) {
      await refreshConversation(conversation.id);
      const fresh = convById(conversation.id);
      if (fresh) return sendMessage(fresh, { kind, text, meta }, true);
    }
    toast(error.message, 'error');
    return null;
  }
}

function handleCreatedMessage(message) {
  const conversation = convById(message.conversationId);
  if (!conversation) return;
  addMessage(message);
  setPreview(conversation.id, plainPreview(message));
  if (state.activeId === message.conversationId) {
    const near = isNearBottom(els.timeline, 220);
    renderTimeline();
    if (near) scrollToBottom(els.timeline, true);
    markRead();
  }
  renderConversationList();
}

async function sendSticker(packId, stickerId) {
  const conversation = convById(state.activeId);
  if (conversation) await sendMessage(conversation, { kind: 'sticker', meta: { packId, stickerId } });
}

async function sendGif(gif) {
  const conversation = convById(state.activeId);
  if (!conversation) return;
  await sendMessage(conversation, { kind: 'gif', meta: { url: gif.url, width: gif.width || 0, height: gif.height || 0, title: gif.title || '' } });
}

async function uploadAndSend(file, { asImage = false } = {}) {
  const conversation = convById(state.activeId);
  if (!conversation) return;
  try {
    toast(asImage ? 'Uploading photo…' : 'Uploading file…');
    const uploaded = await api.upload(file);
    if (uploaded.kind === 'image' && (asImage || file.type.startsWith('image/'))) {
      const dimensions = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => resolve({ width: 0, height: 0 });
        img.src = uploaded.url;
      });
      await sendMessage(conversation, {
        kind: 'image',
        meta: { url: uploaded.url, width: dimensions.width, height: dimensions.height, name: file.name, size: uploaded.size },
      });
    } else {
      await sendMessage(conversation, {
        kind: 'file',
        meta: { url: uploaded.url, name: uploaded.name || file.name, size: uploaded.size, mime: uploaded.mime },
      });
    }
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function toggleReaction(message, emoji) {
  const existing = message.reactions?.find((reaction) => reaction.emoji === emoji);
  const mine = existing?.userIds.includes(state.user.id);
  if (!message.reactions) message.reactions = [];
  if (mine) {
    existing.userIds = existing.userIds.filter((id) => id !== state.user.id);
    if (!existing.userIds.length) message.reactions = message.reactions.filter((reaction) => reaction !== existing);
  } else if (existing) {
    existing.userIds.push(state.user.id);
  } else {
    message.reactions.push({ emoji, userIds: [state.user.id] });
  }
  renderTimeline();
  try {
    if (mine) await api.del(`/api/messages/${message.id}/reactions/${encodeURIComponent(emoji)}`);
    else await api.post(`/api/messages/${message.id}/reactions`, { emoji });
  } catch (error) {
    toast(error.message, 'error');
    refreshChat();
  }
}

function handleMessageAction(action, message, anchor) {
  closePopover();
  if (action === 'reply') {
    state.replyTo = message;
    renderComposerExtras();
    els.input.focus();
  } else if (action === 'edit') {
    state.editing = message;
    state.replyTo = null;
    els.input.value = message.plaintext || '';
    autosize();
    updateComposerState();
    renderComposerExtras();
    els.input.focus();
  } else if (action === 'delete') {
    confirmDialog({
      title: 'Delete message?',
      message: 'It will be replaced with “This message was deleted” for everyone.',
      confirmText: 'Delete', danger: true,
    }).then(async (ok) => {
      if (!ok) return;
      try {
        const data = await api.del(`/api/messages/${message.id}`);
        replaceMessage(data.message);
        deleteMessageFromCache(message.conversationId, message.id);
        renderTimeline();
      } catch (error) { toast(error.message, 'error'); }
    });
  } else if (action === 'pin') {
    api.post(`/api/messages/${message.id}/pin`, { pinned: !message.pinned })
      .then((data) => { replaceMessage(data.message); renderTimeline(); })
      .catch((error) => toast(error.message, 'error'));
  } else if (action === 'react') {
    openReactionPicker(anchor || els.input, message, (emoji) => toggleReaction(message, emoji));
  }
}

function markRead() {
  clearTimeout(readTimer);
  readTimer = setTimeout(() => {
    const conversation = convById(state.activeId);
    if (!conversation) return;
    const messages = state.messages.get(conversation.id) || [];
    const last = messages[messages.length - 1];
    if (!last) return;
    state.socket?.send({ op: 'read', conversationId: conversation.id, seq: last.seq });
    if (conversation.unread) {
      conversation.unread = 0;
      refreshUnread();
      renderConversationList();
    }
  }, 350);
}

function sendTyping() {
  const conversation = convById(state.activeId);
  if (!conversation) return;
  const now = Date.now();
  if (now - typingSentAt < 2500) return;
  typingSentAt = now;
  state.socket?.send({ op: 'typing', conversationId: conversation.id });
}

function jumpToMessage(id) {
  if (!id) return;
  const target = els.timeline?.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.classList.add('fade-in');
    setTimeout(() => target.classList.remove('fade-in'), 600);
    return;
  }
  toast('That message is further up. Load earlier messages to see it.');
}

async function loadConversations() {
  const data = await api.get('/api/conversations');
  const ids = new Set();
  for (const conversation of data.conversations) {
    ids.add(conversation.id);
    upsertConversation(conversation);
  }
  for (const id of [...state.conversations.keys()]) if (!ids.has(id)) removeConversation(id);
  refreshUnread();
  renderConversationList();
  if (state.activeId) renderHeader();
}

async function loadEmojis() {
  try { setEmojis((await api.get('/api/emojis')).emojis); } catch { /* optional */ }
}

async function loadStickers() {
  try {
    const response = await fetch('/assets/stickers.json');
    if (response.ok) state.stickerPacks = (await response.json()).packs || [];
  } catch { /* optional */ }
}

async function prefetchPreviews() {
  const conversations = sortedConversations()
    .filter((conversation) => conversation.lastMessage && !state.previews.has(conversation.id))
    .slice(0, 12);
  for (const conversation of conversations) {
    try {
      const data = await api.get(`/api/conversations/${conversation.id}/messages?limit=4`);
      const hydrated = await hydrateMessages(conversation, data.messages);
      const last = hydrated[hydrated.length - 1];
      if (last) setPreview(conversation.id, plainPreview(last));
      cacheBulk('messages', hydrated);
    } catch { /* skip */ }
  }
  renderConversationList();
}

async function onIncomingMessage(raw) {
  let conversation = convById(raw.conversationId);
  if (!conversation) {
    await loadConversations();
    conversation = convById(raw.conversationId);
    if (!conversation) return;
  }
  const [message] = await hydrateMessages(conversation, [raw]);
  if (!addMessage(message)) return;
  cacheBulk('messages', [message]);
  setPreview(conversation.id, plainPreview(message));
  conversation.lastMessage = {
    seq: message.seq, id: message.id, senderId: message.senderId, kind: message.kind,
    createdAt: message.createdAt, deleted: message.deleted,
  };
  conversation.updatedAt = Math.max(conversation.updatedAt || 0, message.createdAt);
  const mine = message.senderId === state.user.id;
  if (state.activeId === conversation.id) {
    const near = isNearBottom(els.timeline, 260);
    renderTimeline();
    if (near || mine) scrollToBottom(els.timeline, true);
    if (!document.hidden && near) markRead();
  }
  if (!mine && (state.activeId !== conversation.id || document.hidden)) {
    conversation.unread = (conversation.unread || 0) + 1;
    refreshUnread();
    if (!conversation.muted) {
      notify(convTitle(conversation), `${displayName(message.senderId)}: ${plainPreview(message)}`, () => openConversation(conversation.id));
      blip('in');
    }
  }
  renderConversationList();
  updateJumpButton();
}

async function onMessageUpdate(raw) {
  const conversation = convById(raw.conversationId);
  if (!conversation) return;
  const [message] = await hydrateMessages(conversation, [raw]);
  replaceMessage(message);
  cacheBulk('messages', [message]);
  if (state.activeId === conversation.id) renderTimeline();
  const last = state.messages.get(conversation.id)?.at(-1);
  if (last?.id === message.id) setPreview(conversation.id, plainPreview(message));
  renderConversationList();
}

function onReactionEvent(payload) {
  const message = messageById(payload.messageId);
  if (!message) return;
  if (!message.reactions) message.reactions = [];
  let entry = message.reactions.find((reaction) => reaction.emoji === payload.emoji);
  if (payload.action === 'add') {
    if (!entry) {
      entry = { emoji: payload.emoji, userIds: [] };
      message.reactions.push(entry);
    }
    if (!entry.userIds.includes(payload.userId)) entry.userIds.push(payload.userId);
  } else if (entry) {
    entry.userIds = entry.userIds.filter((id) => id !== payload.userId);
    if (!entry.userIds.length) message.reactions = message.reactions.filter((reaction) => reaction !== entry);
  }
  if (state.activeId === payload.conversationId) renderTimeline();
}

async function handleSocketEvent(payload) {
  switch (payload.op) {
    case 'ready':
      for (const userId of payload.online || []) applyPresence(userId, true);
      renderConversationList();
      renderHeader();
      break;
    case 'message': await onIncomingMessage(payload.message); break;
    case 'message:update': await onMessageUpdate(payload.message); break;
    case 'reaction': onReactionEvent(payload); break;
    case 'typing':
      setTyping(payload.conversationId, payload.userId, payload.until);
      if (state.activeId === payload.conversationId) {
        renderTyping();
        setTimeout(() => { if (state.activeId === payload.conversationId) renderTyping(); }, 6200);
      }
      break;
    case 'read': {
      const conversation = convById(payload.conversationId);
      const member = conversation && memberOf(conversation, payload.userId);
      if (member) member.lastRead = Math.max(member.lastRead || 0, payload.seq);
      break;
    }
    case 'presence':
      applyPresence(payload.userId, payload.online, payload.lastSeen);
      renderConversationList();
      renderHeader();
      break;
    case 'conversation:new':
      upsertConversation(payload.conversation);
      renderConversationList();
      if (!state.activeId && !isMobile()) openConversation(payload.conversation.id);
      break;
    case 'conversation:update':
      upsertConversation(payload.conversation);
      renderConversationList();
      if (state.activeId === payload.conversation.id) {
        renderHeader();
        distributeKeys(payload.conversation);
      }
      break;
    case 'conversation:removed':
      removeConversation(payload.conversationId);
      if (state.activeId === payload.conversationId) {
        state.activeId = null;
        renderHeader();
        showEmptyState(true);
        els.timeline.replaceChildren();
        history.replaceState(null, '', '#/');
      }
      renderConversationList();
      toast('You are no longer in that conversation.');
      break;
    case 'key:epoch': {
      const conversation = convById(payload.conversationId);
      if (!conversation) return;
      conversation.keyEpoch = payload.epoch;
      await ensureKey(conversation, payload.epoch, { createIfOwner: false });
      if (state.activeId === conversation.id) renderTimeline();
      renderHeader();
      break;
    }
    case 'key:available': {
      const conversation = convById(payload.conversationId);
      if (!conversation) return;
      conversation.keyEpoch = Math.max(conversation.keyEpoch, payload.epoch);
      await ensureKey(conversation, payload.epoch, { createIfOwner: false });
      if (state.activeId === conversation.id) {
        const list = state.messages.get(conversation.id) || [];
        const missing = list.filter((message) => message.ciphertext && message.plaintext == null);
        if (missing.length) {
          const hydrated = await hydrateMessages(conversation, missing);
          const map = new Map(hydrated.map((message) => [message.id, message]));
          for (let i = 0; i < list.length; i++) if (map.has(list[i].id)) list[i] = map.get(list[i].id);
          cacheBulk('messages', hydrated);
        }
        renderTimeline();
      }
      break;
    }
    case 'key:request': {
      const conversation = convById(payload.conversationId);
      if (conversation) distributeKeys(conversation);
      break;
    }
    case 'emoji:update': loadEmojis(); break;
    case 'error': toast(payload.error || 'Something went wrong.', 'error'); break;
    default: break;
  }
}

let wasOnline = false;
function connectSocket() {
  state.socket = createSocket({
    onEvent: handleSocketEvent,
    onStatus: async (status) => {
      state.online = status === 'online';
      if (state.online && !wasOnline) {
        wasOnline = true;
        try { await loadConversations(); } catch { /* offline */ }
        const conversation = convById(state.activeId);
        if (conversation) {
          const list = state.messages.get(conversation.id) || [];
          const lastSeq = list.at(-1)?.seq || 0;
          try {
            const data = await api.get(`/api/conversations/${conversation.id}/messages?after=${lastSeq}&limit=100`);
            if (data.messages.length) {
              const hydrated = await hydrateMessages(conversation, data.messages);
              for (const message of hydrated) addMessage(message);
              cacheBulk('messages', hydrated);
              renderTimeline();
              scrollToBottom(els.timeline);
            }
          } catch { /* ignore */ }
        }
      }
      if (status === 'offline') wasOnline = false;
    },
  });
}

function buildComposer() {
  const input = h('textarea', {
    class: 'composer__input', rows: 1, maxlength: 4000,
    placeholder: 'Write a message…', 'aria-label': 'Message',
  });
  const send = h('button', { class: 'composer__send', title: 'Send', 'aria-label': 'Send', disabled: true }, icon('send', 19));
  const emojiBtn = h('button', { class: 'icon-btn', title: 'Emoji', 'aria-label': 'Emoji' }, icon('smile', 20));
  const stickerBtn = h('button', { class: 'icon-btn', title: 'Stickers', 'aria-label': 'Stickers' }, icon('sticker', 20));
  const gifBtn = h('button', { class: 'icon-btn', title: 'GIFs', 'aria-label': 'GIFs' }, icon('gif', 20));
  const attachBtn = h('button', { class: 'icon-btn', title: 'Attach', 'aria-label': 'Attach' }, icon('attach', 20));
  const replyBar = h('div', { class: 'composer__reply' });
  const hint = h('div', { class: 'composer__hint' }, h('span', { class: 'composer__lock' }, icon('lock', 11), 'End-to-end encrypted'));
  const inner = h('div', { class: 'composer__inner' },
    h('div', { class: 'composer__tools' }, emojiBtn, stickerBtn, gifBtn, attachBtn), input, send);
  const overlay = h('div', { class: 'drag-overlay' }, icon('upload', 28), h('span', {}, 'Drop to send'));
  const composer = h('div', { class: 'composer' }, h('div', { class: 'composer__wrap' }, replyBar, inner, hint), overlay);

  els.input = input;
  els.send = send;
  els.replyBar = replyBar;

  input.addEventListener('input', () => {
    autosize();
    updateComposerState();
    saveDraft();
    if (input.value.trim()) sendTyping();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submitMessage();
    } else if (event.key === 'Escape' && (state.replyTo || state.editing)) {
      event.preventDefault();
      cancelComposerExtras();
    }
  });
  input.addEventListener('paste', (event) => {
    const file = [...(event.clipboardData?.files || [])][0];
    if (file) {
      event.preventDefault();
      uploadAndSend(file, { asImage: file.type.startsWith('image/') });
    }
  });
  send.addEventListener('click', () => submitMessage());
  emojiBtn.addEventListener('click', () => openEmojiPicker(emojiBtn, (emoji) => insertAtCursor(emoji)));
  stickerBtn.addEventListener('click', () => openStickerPicker(stickerBtn, ({ packId, stickerId }) => sendSticker(packId, stickerId)));
  gifBtn.addEventListener('click', () => openGifPicker(gifBtn, (gif) => sendGif(gif)));
  attachBtn.addEventListener('click', () => openAttachMenu(attachBtn, {
    onImage: (file) => uploadAndSend(file, { asImage: true }),
    onFile: (file) => uploadAndSend(file),
  }));

  let dragDepth = 0;
  composer.addEventListener('dragenter', (event) => { event.preventDefault(); dragDepth += 1; overlay.classList.add('show'); });
  composer.addEventListener('dragover', (event) => event.preventDefault());
  composer.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) overlay.classList.remove('show'); });
  composer.addEventListener('drop', (event) => {
    event.preventDefault();
    dragDepth = 0;
    overlay.classList.remove('show');
    const file = event.dataTransfer?.files?.[0];
    if (file) uploadAndSend(file, { asImage: file.type.startsWith('image/') });
  });
  return composer;
}

async function searchUsers(query) {
  if (!query.trim()) return [];
  try { return (await api.get(`/api/users/search?q=${encodeURIComponent(query.trim())}`)).users; } catch { return []; }
}

function openNewChatModal() {
  let mode = 'direct';
  const body = h('div');
  const tabs = h('div', { class: 'modal__tabs' });
  const directTab = h('button', { class: 'modal__tab active' }, 'Direct message');
  const groupTab = h('button', { class: 'modal__tab' }, 'Group');
  const inviteTab = h('button', { class: 'modal__tab' }, 'Invite');
  tabs.append(directTab, groupTab, inviteTab);
  const modal = openModal({ title: 'New conversation', body });
  body.before(tabs);

  const directInput = h('input', { class: 'input', placeholder: 'Search by username', type: 'search' });
  const directResults = h('div', { class: 'list' });
  const groupName = h('input', { class: 'input', placeholder: 'Group name', maxlength: 60 });
  const groupInput = h('input', { class: 'input', placeholder: 'Add people by username', type: 'search' });
  const groupResults = h('div', { class: 'list' });
  const chips = h('div', { class: 'chip-row' });
  const selected = new Set();
  const inviteInput = h('input', { class: 'input', placeholder: 'Invite code or link' });
  const inviteBtn = h('button', { class: 'btn btn--primary btn--block' }, 'Join group');
  const groupCreate = h('button', { class: 'btn btn--primary btn--block' }, 'Create group');

  const renderChips = () => {
    chips.replaceChildren();
    for (const username of selected) {
      chips.append(h('span', { class: 'chip' }, username,
        h('button', { title: 'Remove', onclick: () => { selected.delete(username); renderChips(); render(); } }, icon('close', 13))));
    }
  };

  const renderUserResults = async (query, container, onPick) => {
    container.replaceChildren();
    if (!query.trim()) return;
    container.append(h('div', { class: 'popover__empty' }, 'Searching…'));
    const users = await searchUsers(query);
    container.replaceChildren();
    if (!users.length) {
      container.append(h('div', { class: 'popover__empty' }, 'No people found.'));
      return;
    }
    for (const user of users) {
      container.append(h('button', { class: 'list-row list-row--button', onclick: () => onPick(user) },
        avatar(user, 34),
        h('div', { class: 'list-row__main' },
          h('div', { class: 'list-row__title' }, user.displayName || user.username),
          h('div', { class: 'list-row__sub' }, `@${user.username}${user.rotur ? ' · Rotur linked' : ''}`)),
        icon(selected.has(user.username) ? 'check' : 'plus', 16)));
    }
  };

  const render = () => {
    body.replaceChildren();
    if (mode === 'direct') {
      body.append(h('div', { class: 'form-grid' },
        h('div', { class: 'field' }, h('label', {}, 'Find someone'), directInput),
        directResults,
        h('div', { class: 'hint' }, 'Direct messages are encrypted between the two of you.')));
    } else if (mode === 'group') {
      body.append(h('div', { class: 'form-grid' },
        h('div', { class: 'field' }, h('label', {}, 'Group name'), groupName),
        h('div', { class: 'field' }, h('label', {}, 'Members'), groupInput),
        chips, groupResults,
        h('div', { class: 'hint' }, 'Groups can hold up to 1,024 people.'),
        groupCreate));
    } else {
      body.append(h('div', { class: 'form-grid' },
        h('div', { class: 'field' }, h('label', {}, 'Invite code'), inviteInput),
        inviteBtn,
        h('div', { class: 'hint' }, 'Ask a friend to share their group invite link.')));
    }
  };

  const setMode = (next) => {
    mode = next;
    directTab.classList.toggle('active', mode === 'direct');
    groupTab.classList.toggle('active', mode === 'group');
    inviteTab.classList.toggle('active', mode === 'invite');
    render();
  };
  directTab.addEventListener('click', () => setMode('direct'));
  groupTab.addEventListener('click', () => setMode('group'));
  inviteTab.addEventListener('click', () => setMode('invite'));

  directInput.addEventListener('input', debounce(() => renderUserResults(directInput.value, directResults, async (user) => {
    try {
      const data = await api.post('/api/conversations', { kind: 'dm', username: user.username });
      upsertConversation(data.conversation);
      modal.close();
      openConversation(data.conversation.id);
    } catch (error) { toast(error.message, 'error'); }
  }), 220));

  groupInput.addEventListener('input', debounce(() => renderUserResults(groupInput.value, groupResults, (user) => {
    selected.add(user.username);
    groupInput.value = '';
    groupResults.replaceChildren();
    renderChips();
    render();
  }), 220));

  groupCreate.addEventListener('click', async () => {
    const name = groupName.value.trim();
    if (!name) { toast('Give the group a name.', 'error'); return; }
    groupCreate.disabled = true;
    try {
      const data = await api.post('/api/conversations', { kind: 'group', name, usernames: [...selected] });
      upsertConversation(data.conversation);
      modal.close();
      openConversation(data.conversation.id);
    } catch (error) {
      toast(error.message, 'error');
      groupCreate.disabled = false;
    }
  });

  inviteBtn.addEventListener('click', async () => {
    const raw = inviteInput.value.trim();
    const code = raw.includes('/') ? raw.split('/').filter(Boolean).pop() : raw;
    if (!code) { toast('Enter an invite code.', 'error'); return; }
    modal.close();
    await joinInvite(code);
  });

  render();
  setTimeout(() => directInput.focus(), 40);
  return modal;
}

export async function joinInvite(code) {
  try {
    const preview = await api.get(`/api/invites/${encodeURIComponent(code)}`);
    const name = preview.conversation.name || 'this group';
    if (!preview.alreadyMember) {
      const ok = await confirmDialog({
        title: `Join ${name}?`,
        message: `${preview.conversation.memberCount} ${preview.conversation.memberCount === 1 ? 'member' : 'members'}. You will only be able to read messages sent after you join.`,
        confirmText: 'Join group',
      });
      if (!ok) return;
    }
    const data = await api.post(`/api/invites/${encodeURIComponent(code)}/join`);
    upsertConversation(data.conversation);
    history.replaceState(null, '', '#/');
    renderConversationList();
    openConversation(data.conversation.id);
  } catch (error) {
    toast(error.message, 'error');
  }
}

function openChatSearch() {
  const conversation = convById(state.activeId);
  if (!conversation) return;
  const input = h('input', { class: 'input', placeholder: 'Search messages on this device', type: 'search' });
  const results = h('div', { class: 'list', style: { marginTop: '10px' } });
  const modal = openModal({ title: 'Search this chat', body: h('div', {}, input, results), small: true });
  const run = () => {
    const query = input.value.trim().toLowerCase();
    results.replaceChildren();
    if (!query) {
      results.append(h('div', { class: 'popover__empty' }, 'Type to search messages cached on this device.'));
      return;
    }
    const matches = (state.messages.get(conversation.id) || [])
      .filter((message) => (message.plaintext || message.systemText || '').toLowerCase().includes(query))
      .slice(-40).reverse();
    if (!matches.length) {
      results.append(h('div', { class: 'popover__empty' }, 'No matches in the messages loaded here.'));
      return;
    }
    for (const message of matches) {
      results.append(h('button', {
        class: 'list-row list-row--button',
        onclick: () => { modal.close(); jumpToMessage(message.id); },
      },
      avatar(message.senderId === state.user.id ? state.user : (memberOf(conversation, message.senderId) || { displayName: '?' }), 30),
      h('div', { class: 'list-row__main' },
        h('div', { class: 'list-row__title' }, plainPreview(message)),
        h('div', { class: 'list-row__sub' }, `${message.senderId === state.user.id ? 'You' : displayName(message.senderId)} · ${formatTime(message.createdAt)}`))));
    }
  };
  input.addEventListener('input', debounce(run, 120));
  run();
  setTimeout(() => input.focus(), 40);
}

function buildShell(root) {
  const searchInput = h('input', { type: 'search', placeholder: 'Search chats', 'aria-label': 'Search chats' });
  els.searchInput = searchInput;
  const convList = h('div', { class: 'conv-list scroll' });
  els.convList = convList;
  els.meAvatar = h('div', { class: 'me-avatar-slot' }, avatar(state.user, 34));
  els.meName = h('div', { class: 'sidebar__me-name' }, state.user.displayName);
  els.meHandle = h('div', { class: 'sidebar__me-handle' }, `@${state.user.username}`);
  const me = h('div', { class: 'sidebar__me' }, els.meAvatar,
    h('div', { class: 'sidebar__me-info' }, els.meName, els.meHandle),
    h('button', { class: 'icon-btn', title: 'Settings', 'aria-label': 'Settings', onclick: () => openSettings() }, icon('settings', 19)));
  const sidebar = h('aside', { class: 'sidebar' },
    h('div', { class: 'sidebar__top' },
      h('a', { class: 'brand', href: '#/' }, h('span', { class: 'brand__mark' }, 'c.'), 'chattables.'),
      h('button', { class: 'icon-btn', title: 'New chat', 'aria-label': 'New chat', onclick: () => openNewChatModal() }, icon('plus', 20))),
    h('div', { class: 'sidebar__search' }, h('label', { class: 'search' }, icon('search', 16), searchInput)),
    convList, me);

  els.header = h('header', { class: 'chat__head' });
  els.timeline = h('div', { class: 'timeline scroll' });
  els.empty = h('div', { class: 'empty' },
    h('div', { class: 'empty__mark' }, 'c.'),
    h('h3', {}, 'Your messages'),
    h('p', {}, 'Pick a chat from the sidebar, or start a new one. Everything is encrypted on this device before it is sent.'),
    h('button', { class: 'btn btn--primary', style: { marginTop: '6px' }, onclick: () => openNewChatModal() }, icon('plus', 16), 'New chat'));
  els.jump = h('button', { class: 'jump', onclick: () => { scrollToBottom(els.timeline, true); markRead(); } }, icon('arrow-down', 14), 'New messages');
  els.typing = h('div', { class: 'typing' });
  els.composer = buildComposer();
  const body = h('div', { class: 'chat__body' }, els.timeline, els.empty, els.jump);
  const chat = h('main', { class: 'chat' }, els.header, body, els.typing, els.composer);
  const app = h('div', { class: 'app' }, sidebar, chat,
    h('div', { class: 'drawer-backdrop', onclick: () => app.classList.remove('drawer-open') }));
  root.replaceChildren(app);
  els.app = app;

  els.timeline.addEventListener('scroll', throttle(() => {
    updateJumpButton();
    if (isNearBottom(els.timeline, 80)) markRead();
  }, 150));

  searchInput.addEventListener('input', debounce(async () => {
    searchQuery = searchInput.value;
    renderConversationList();
    if (searchQuery.trim().length >= 2) {
      userSearchResults = await searchUsers(searchQuery);
      if (searchQuery === searchInput.value) renderConversationList();
    } else {
      userSearchResults = [];
    }
  }, 180));

  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      els.searchInput?.focus();
      els.searchInput?.select();
    }
  });

  window.addEventListener('hashchange', handleHash);
  on('self', () => {
    els.meName.textContent = state.user.displayName;
    els.meHandle.textContent = `@${state.user.username}`;
    els.meAvatar.replaceChildren(avatar(state.user, 34));
    for (const conversation of state.conversations.values()) {
      const member = memberOf(conversation, state.user.id);
      if (member) { member.displayName = state.user.displayName; member.avatar = state.user.avatar; }
    }
    renderHeader();
    renderConversationList();
    renderTimeline();
  });
}

function handleHash() {
  const hash = location.hash;
  const conversationMatch = hash.match(/^#\/c\/([^/]+)/);
  const joinMatch = hash.match(/^#\/join\/([A-Za-z0-9]+)/);
  if (conversationMatch && convById(conversationMatch[1])) openConversation(conversationMatch[1]);
  else if (joinMatch) joinInvite(joinMatch[1]);
  else if (state.activeId) closeConversation();
}

export async function mountChat(root) {
  els.root = root;
  buildShell(root);
  showEmptyState(true);
  await Promise.all([loadConversations(), loadEmojis(), loadStickers()]);
  connectSocket();
  const joinMatch = location.hash.match(/^#\/join\/([A-Za-z0-9]+)/);
  const conversationMatch = location.hash.match(/^#\/c\/([^/]+)/);
  if (joinMatch) {
    await joinInvite(joinMatch[1]);
  } else if (conversationMatch && convById(conversationMatch[1])) {
    await openConversation(conversationMatch[1]);
  } else if (!isMobile() && sortedConversations().length) {
    await openConversation(sortedConversations()[0].id);
  } else {
    showEmptyState(true);
    renderHeader();
    if (isMobile()) els.app?.classList.add('drawer-open');
  }
  renderConversationList();
  prefetchPreviews();
  window.addEventListener('focus', () => { if (state.activeId) markRead(); });
}

export function closeConversation() {
  state.activeId = null;
  state.replyTo = null;
  state.editing = null;
  showEmptyState(true);
  els.timeline.replaceChildren();
  renderHeader();
  renderConversationList();
  history.replaceState(null, '', '#/');
  if (isMobile()) els.app?.classList.add('drawer-open');
}

export { refreshConversation, rotateKey };
