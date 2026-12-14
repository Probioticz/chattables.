import { avatar, formatDay, formatTime, h, icon, toast } from './util.js';
import { messageById, state } from './store.js';

export function emojiNode(name, size = 22) {
  const emoji = state.emojiMap.get(name);
  if (emoji) {
    return h('img', { class: 'msg__emoji-img', src: emoji.url, alt: `:${name}:`, title: `:${name}:`, style: { width: `${size}px`, height: `${size}px` } });
  }
  return document.createTextNode(`:${name}:`);
}

function inlineInto(parent, text) {
  const pattern = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\*[^*\n]+\*)|(_[^_\n]+_)|(https?:\/\/[^\s<]+)|(@[a-zA-Z0-9_.-]{3,20})|(:[a-z0-9_]{2,24}:)/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(text))) {
    if (match.index > last) parent.append(document.createTextNode(text.slice(last, match.index)));
    const token = match[0];
    if (match[1]) {
      parent.append(h('code', {}, token.slice(1, -1)));
    } else if (match[2]) {
      parent.append(h('strong', {}, token.slice(2, -2)));
    } else if (match[3]) {
      parent.append(h('s', {}, token.slice(2, -2)));
    } else if (match[4]) {
      parent.append(h('em', {}, token.slice(1, -1)));
    } else if (match[5]) {
      parent.append(h('em', {}, token.slice(1, -1)));
    } else if (match[6]) {
      const trimmed = token.replace(/[.,!?;:]+$/, '');
      parent.append(h('a', { class: 'msg__link', href: trimmed, target: '_blank', rel: 'noopener noreferrer nofollow' }, trimmed.replace(/^https?:\/\//, '')));
      if (trimmed.length < token.length) parent.append(document.createTextNode(token.slice(trimmed.length)));
    } else if (match[7]) {
      parent.append(h('span', { class: 'msg__mention' }, token));
    } else if (match[8]) {
      parent.append(emojiNode(match[8].slice(1, -1)));
    }
    last = match.index + token.length;
  }
  if (last < text.length) parent.append(document.createTextNode(text.slice(last)));
}

export function renderMarkdown(text) {
  const frag = document.createDocumentFragment();
  const parts = String(text || '').split(/```/);
  parts.forEach((part, index) => {
    if (index % 2 === 1) {
      const clean = part.replace(/^[a-zA-Z0-9]+\n/, '');
      frag.append(h('pre', {}, clean.replace(/\n$/, '')));
      return;
    }
    const lines = part.split('\n');
    lines.forEach((line, lineIndex) => {
      if (lineIndex > 0) frag.append(h('br'));
      inlineInto(frag, line);
    });
  });
  return frag;
}

export function plainPreview(message) {
  if (!message) return '';
  if (message.deleted) return 'Message deleted';
  if (message.kind === 'system') return message.systemText || 'System message';
  const decrypted = message.plaintext;
  switch (message.kind) {
    case 'sticker': return 'Sticker';
    case 'gif': return 'GIF';
    case 'image': return 'Photo';
    case 'file': return message.meta?.name ? `File: ${message.meta.name}` : 'File';
    case 'emoji': return `:${message.meta?.name || 'emoji'}:`;
    default: return decrypted ? decrypted.replace(/\s+/g, ' ').slice(0, 90) : 'Encrypted message';
  }
}

export function stickerFor(message) {
  for (const pack of state.stickerPacks) {
    if (pack.id === message.meta?.packId) {
      const sticker = pack.stickers.find((entry) => entry.id === message.meta?.stickerId);
      if (sticker) return sticker;
    }
  }
  return null;
}

export function openLightbox(src) {
  const close = h('button', { class: 'lightbox__close', 'aria-label': 'Close' }, icon('close', 20));
  const overlay = h('div', { class: 'lightbox', role: 'dialog' }, h('img', { src, alt: '' }), close);
  const dismiss = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (event) => { if (event.key === 'Escape') dismiss(); };
  overlay.addEventListener('click', dismiss);
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
}

function renderReply(message, { onJump }) {
  const target = message.meta?.replyTo ? messageById(message.meta.replyTo) : null;
  const name = target ? (target.senderId === state.user?.id ? 'You' : state.user?.id && findName(target.senderId)) : 'Message';
  const preview = target ? plainPreview(target) : 'Original message unavailable';
  return h('div', {
    class: 'msg__reply',
    onclick: () => onJump?.(message.meta.replyTo),
    title: 'Jump to message',
  }, h('b', {}, name), h('span', {}, preview));
}

function findName(userId) {
  for (const conversation of state.conversations.values()) {
    const member = conversation.members.find((entry) => entry.id === userId);
    if (member) return member.displayName || member.username;
  }
  return 'Someone';
}

function renderReactions(message, { onReact }) {
  if (!message.reactions?.length) return null;
  const row = h('div', { class: 'msg__reactions' });
  for (const reaction of message.reactions) {
    const mine = reaction.userIds.includes(state.user?.id);
    const custom = reaction.emoji.startsWith(':') && reaction.emoji.endsWith(':');
    const button = h('button', {
      class: `reaction${mine ? ' reaction--mine' : ''}`,
      title: `${reaction.userIds.length} ${reaction.userIds.length === 1 ? 'person' : 'people'} reacted`,
      onclick: () => onReact?.(reaction.emoji),
    });
    if (custom) button.append(emojiNode(reaction.emoji.slice(1, -1), 15));
    else button.append(document.createTextNode(reaction.emoji));
    if (reaction.userIds.length > 1) button.append(h('span', {}, reaction.userIds.length));
    row.append(button);
  }
  return row;
}

function actionButton(name, label, onClick) {
  return h('button', { class: 'icon-btn', title: label, 'aria-label': label, onclick: onClick }, icon(name, 15));
}

export function renderMessage(message, options = {}) {
  const { conversation, grouped = false, onAction, onMedia, onJump, onReact, mine, canManage = false } = options;
  if (message.kind === 'system') {
    return h('div', { class: 'msg msg--system', dataset: { id: message.id } },
      h('div', { class: 'msg__system' }, message.systemText || 'System message'));
  }

  const isMine = mine ?? (message.senderId === state.user?.id);
  const sender = conversation?.members?.find((member) => member.id === message.senderId) || (isMine ? state.user : null);
  const wrap = h('div', {
    class: `msg${isMine ? ' msg--mine' : ''}${grouped ? ' msg--grouped' : ''}`,
    dataset: { id: message.id, seq: String(message.seq || '') },
  });

  const avatarSlot = h('div', { class: 'msg__avatar' });
  if (!isMine) {
    const av = avatar(sender || { displayName: '?' }, 32);
    av.title = sender?.displayName || sender?.username || '';
    avatarSlot.append(av);
  }

  const content = h('div', { class: 'msg__content' });
  if (!grouped) {
    const head = h('div', { class: 'msg__head' });
    if (!isMine) head.append(h('span', { class: 'msg__name' }, sender?.displayName || sender?.username || 'Someone'));
    head.append(h('time', { class: 'msg__time', title: new Date(message.createdAt).toLocaleString() }, formatTime(message.createdAt)));
    if (message.editedAt) head.append(h('span', { class: 'msg__edited' }, 'edited'));
    if (message.pinned) {
      head.append(h('span', { class: 'msg__pin' }, icon('pin', 12), 'pinned'));
    }
    content.append(head);
  }

  const bubble = h('div', { class: 'msg__bubble' });
  if (message.deleted) {
    bubble.append(h('span', { class: 'msg__deleted' }, 'This message was deleted'));
  } else if (message.kind === 'sticker') {
    bubble.classList.add('msg__bubble--sticker');
    const sticker = stickerFor(message);
    if (sticker) {
      bubble.append(h('img', {
        class: 'msg__sticker', src: sticker.file, alt: sticker.label || 'Sticker',
        title: sticker.label || '', loading: 'lazy',
        onclick: () => onMedia?.(sticker.file),
      }));
    } else {
      bubble.append(h('span', { class: 'msg__deleted' }, 'Sticker unavailable'));
    }
  } else if (message.kind === 'gif' || message.kind === 'image') {
    const url = message.meta?.url;
    if (url) {
      bubble.append(h('img', {
        class: 'msg__media',
        src: url,
        alt: message.kind === 'gif' ? 'GIF' : 'Image',
        loading: 'lazy',
        onclick: () => onMedia?.(url),
      }));
    }
  } else if (message.kind === 'file') {
    const meta = message.meta || {};
    bubble.append(h('a', {
      class: 'msg__file', href: meta.url, download: meta.name || 'file', target: '_blank', rel: 'noopener',
    }, h('span', { class: 'msg__file-icon' }, icon('file', 19)),
      h('span', {}, h('div', { class: 'msg__file-name' }, meta.name || 'File'),
        h('div', { class: 'msg__file-size' }, meta.size ? `${Math.round(meta.size / 1024)} KB` : 'Download'))));
  } else if (message.kind === 'emoji') {
    bubble.classList.add('msg__bubble--sticker');
    bubble.append(emojiNode(message.meta?.name, 72));
  } else {
    bubble.append(renderMarkdown(message.plaintext ?? ''));
  }

  if (!message.deleted && message.meta?.replyTo) {
    bubble.prepend(renderReply(message, { onJump }));
  }

  content.append(bubble);
  const reactions = renderReactions(message, { onReact });
  if (reactions) content.append(reactions);

  if (!message.deleted) {
    const actions = h('div', { class: 'msg__actions' });
    actions.append(actionButton('smile', 'React', () => onAction?.('react', message, actions)));
    actions.append(actionButton('reply', 'Reply', () => onAction?.('reply', message)));
    if (isMine && message.kind === 'text') actions.append(actionButton('edit', 'Edit', () => onAction?.('edit', message)));
    if (isMine || canManage) actions.append(actionButton('pin', message.pinned ? 'Unpin' : 'Pin', () => onAction?.('pin', message)));
    actions.append(actionButton('copy', 'Copy', async () => {
      if (message.plaintext) {
        await navigator.clipboard.writeText(message.plaintext).catch(() => {});
        toast('Copied', 'success');
      }
    }));
    if (isMine || canManage) actions.append(actionButton('trash', 'Delete', () => onAction?.('delete', message)));
    content.append(actions);
  }

  wrap.append(avatarSlot, content);
  return wrap;
}

export function renderDateSeparator(ts) {
  return h('div', { class: 'date-sep' }, formatDay(ts));
}

export function groupMessages(messages) {
  const items = [];
  let lastTs = 0;
  let lastSender = null;
  for (const message of messages) {
    const dayChange = !lastTs || new Date(lastTs).toDateString() !== new Date(message.createdAt).toDateString();
    if (dayChange) items.push({ type: 'date', ts: message.createdAt, key: `date-${message.createdAt}` });
    const grouped = !dayChange && lastSender === message.senderId && message.createdAt - lastTs < 5 * 60_000 && message.kind !== 'system';
    items.push({ type: 'message', message, grouped, key: message.id });
    lastTs = message.createdAt;
    lastSender = message.kind === 'system' ? null : message.senderId;
  }
  return items;
}
