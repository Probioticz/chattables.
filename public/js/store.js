export const state = {
  user: null,
  config: null,
  conversations: new Map(),
  messages: new Map(),
  messageIds: new Set(),
  previews: new Map(),
  presence: new Map(),
  typing: new Map(),
  emojis: [],
  emojiMap: new Map(),
  stickerPacks: [],
  identity: null,
  keys: new Map(),
  keyRequests: new Set(),
  activeId: null,
  socket: null,
  online: false,
  draft: new Map(),
  replyTo: null,
  editing: null,
  unread: new Map(),
  settings: { sound: true, notifications: false },
};

const bus = new EventTarget();
export const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));
export const on = (type, fn) => bus.addEventListener(type, (event) => fn(event.detail));

export const convById = (id) => state.conversations.get(id) || null;

export function upsertConversation(conversation) {
  if (!conversation?.id) return null;
  const previous = state.conversations.get(conversation.id);
  const merged = previous ? { ...previous, ...conversation } : conversation;
  if (previous && conversation.unread === undefined) merged.unread = previous.unread;
  // Server counts can lag behind the read receipt for the chat on screen.
  if (merged.id === state.activeId && !document.hidden) merged.unread = 0;
  state.conversations.set(conversation.id, merged);
  return merged;
}

export function removeConversation(id) {
  state.conversations.delete(id);
  state.messages.delete(id);
  state.previews.delete(id);
  state.keys.delete(id);
  if (state.activeId === id) state.activeId = null;
}

export function isGroup(conversation) {
  return conversation?.kind === 'group';
}

export function peerOf(conversation) {
  if (!conversation || conversation.kind !== 'dm') return null;
  return conversation.members.find((member) => member.id !== state.user?.id) || conversation.members[0] || null;
}

export function convTitle(conversation) {
  if (!conversation) return '';
  if (conversation.kind === 'group') return conversation.name || 'Group chat';
  const peer = peerOf(conversation);
  return peer?.displayName || peer?.username || 'Direct message';
}

export function convAvatarUser(conversation) {
  if (!conversation) return null;
  if (conversation.kind === 'group') {
    return { id: conversation.id, displayName: conversation.name || 'Group', avatar: conversation.avatar };
  }
  return peerOf(conversation);
}

export function memberOf(conversation, userId) {
  return conversation?.members?.find((member) => member.id === userId) || null;
}

export function displayName(userId) {
  if (!userId) return 'Someone';
  for (const conversation of state.conversations.values()) {
    const member = memberOf(conversation, userId);
    if (member) return member.displayName || member.username;
  }
  if (state.user?.id === userId) return state.user.displayName;
  return 'Someone';
}

export function avatarFor(userId) {
  for (const conversation of state.conversations.values()) {
    const member = memberOf(conversation, userId);
    if (member) return member;
  }
  if (state.user?.id === userId) return state.user;
  return { id: userId, displayName: 'Someone' };
}

export function addMessage(message, { prepend = false } = {}) {
  if (!message?.id || state.messageIds.has(message.id)) return false;
  state.messageIds.add(message.id);
  const list = state.messages.get(message.conversationId) || [];
  if (prepend) list.unshift(message);
  else {
    let index = list.length;
    while (index > 0 && list[index - 1].seq > message.seq) index -= 1;
    list.splice(index, 0, message);
  }
  state.messages.set(message.conversationId, list);
  return true;
}

export function setMessages(conversationId, messages) {
  const sorted = [...messages].sort((a, b) => a.seq - b.seq);
  state.messages.set(conversationId, sorted);
  for (const message of sorted) state.messageIds.add(message.id);
}

export function replaceMessage(message) {
  const list = state.messages.get(message.conversationId);
  if (!list) return;
  const index = list.findIndex((entry) => entry.id === message.id);
  if (index >= 0) list[index] = { ...list[index], ...message };
  else addMessage(message);
}

export function deleteMessageFromCache(conversationId, messageId) {
  const list = state.messages.get(conversationId);
  if (!list) return;
  const index = list.findIndex((entry) => entry.id === messageId);
  if (index >= 0) list.splice(index, 1);
  state.messageIds.delete(messageId);
}

export function messageById(id) {
  for (const list of state.messages.values()) {
    const found = list.find((message) => message.id === id);
    if (found) return found;
  }
  return null;
}

export function setPreview(conversationId, text) {
  state.previews.set(conversationId, text);
  emit('preview', { conversationId, text });
}

export function applyPresence(userId, online, lastSeen) {
  state.presence.set(userId, { online, lastSeen });
  for (const conversation of state.conversations.values()) {
    for (const member of conversation.members) {
      if (member.id === userId) {
        member.online = online;
        if (lastSeen) member.lastSeen = lastSeen;
      }
    }
  }
  emit('presence', { userId, online });
}

export function onlineOf(userId) {
  const presence = state.presence.get(userId);
  if (presence) return presence.online;
  for (const conversation of state.conversations.values()) {
    const member = memberOf(conversation, userId);
    if (member) return Boolean(member.online);
  }
  return false;
}

export function setTyping(conversationId, userId, until) {
  if (!state.typing.has(conversationId)) state.typing.set(conversationId, new Map());
  const map = state.typing.get(conversationId);
  if (until <= Date.now()) map.delete(userId);
  else map.set(userId, until);
  emit('typing', { conversationId });
}

export function typingIn(conversationId) {
  const map = state.typing.get(conversationId);
  if (!map) return [];
  const now = Date.now();
  return [...map.entries()].filter(([userId, until]) => until > now && userId !== state.user?.id).map(([userId]) => userId);
}

export function cachedKey(conversationId, epoch) {
  return state.keys.get(conversationId)?.get(epoch) || null;
}

export function storeKey(conversationId, epoch, key) {
  if (!state.keys.has(conversationId)) state.keys.set(conversationId, new Map());
  state.keys.get(conversationId).set(epoch, key);
}

export function sortedConversations() {
  return [...state.conversations.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function refreshUnread() {
  let total = 0;
  for (const conversation of state.conversations.values()) total += conversation.unread || 0;
  state.unread.set('total', total);
  updateTitle();
  emit('unread');
}

export function updateTitle() {
  const total = [...state.conversations.values()].reduce((sum, conversation) => sum + (conversation.unread || 0), 0);
  document.title = total > 0 ? `(${total}) chattables.` : 'chattables.';
}

export function setEmojis(emojis) {
  state.emojis = emojis;
  state.emojiMap = new Map(emojis.map((emoji) => [emoji.name, emoji]));
}
