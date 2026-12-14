const SVG_NS = 'http://www.w3.org/2000/svg';

const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.34 1.87l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.7 1.7 0 00-1.87-.34 1.7 1.7 0 00-1 1.55V21a2 2 0 11-4 0v-.09a1.7 1.7 0 00-1-1.55 1.7 1.7 0 00-1.87.34l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.7 1.7 0 00.34-1.87 1.7 1.7 0 00-1.55-1H3a2 2 0 110-4h.09a1.7 1.7 0 001.55-1 1.7 1.7 0 00-.34-1.87l-.06-.06a2 2 0 112.83-2.83l.06.06a1.7 1.7 0 001.87.34h0a1.7 1.7 0 001-1.55V3a2 2 0 114 0v.09a1.7 1.7 0 001 1.55h0a1.7 1.7 0 001.87-.34l.06-.06a2 2 0 112.83 2.83l-.06.06a1.7 1.7 0 00-.34 1.87v0a1.7 1.7 0 001.55 1H21a2 2 0 110 4h-.09a1.7 1.7 0 00-1.55 1z"/>',
  send: '<path d="M4 12l16-8-5.5 16-3-6.5L4 12z"/><path d="M11.5 13.5L20 4"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14.5s1.5 2 4 2 4-2 4-2"/><path d="M9 9.5h.01M15 9.5h.01"/>',
  sticker: '<path d="M14 3H6a3 3 0 00-3 3v12a3 3 0 003 3h7l8-8V9l-6-6z"/><path d="M13 21v-5a3 3 0 013-3h5"/>',
  gif: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9H8.5A2.5 2.5 0 006 11.5v1A2.5 2.5 0 008.5 15H10v-2H8.5"/><path d="M13 9v6M17 15v-6h3M17 12h2"/>',
  attach: '<path d="M21 11.5l-8.5 8.5a6 6 0 01-8.5-8.5L13 2.5a4 4 0 015.7 5.7L9.4 17.5a2 2 0 01-2.8-2.8l8.1-8.1"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5L6 20"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  users: '<circle cx="9" cy="8" r="3.4"/><path d="M3 20a6 6 0 0112 0"/><path d="M16 5.2a3.4 3.4 0 010 6.6M21 20a6 6 0 00-4-5.7"/>',
  pin: '<path d="M9 4h6l-1 6 4 4H6l4-4-1-6z"/><path d="M12 14v6"/>',
  reply: '<path d="M9 17l-5-5 5-5"/><path d="M4 12h9a6 6 0 016 6v1"/>',
  edit: '<path d="M4 20h4L20 8a2.8 2.8 0 10-4-4L4 16v4z"/><path d="M14 6l4 4"/>',
  trash: '<path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/><path d="M10 11v5M14 11v5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1"/>',
  check: '<path d="M4 12l5 5L20 6"/>',
  'check-check': '<path d="M2 12l5 5L18 6"/><path d="M11 16l2 2L24 7"/>',
  lock: '<rect x="4" y="10" width="16" height="10" rx="2.5"/><path d="M8 10V7a4 4 0 018 0v3"/>',
  eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.6"/>',
  'eye-off': '<path d="M3 3l18 18"/><path d="M10.6 6.2A9.8 9.8 0 0112 6c6.5 0 10 6 10 6a17 17 0 01-3 3.5M6.5 7.5A16 16 0 002 12s3.5 6 10 6a9.7 9.7 0 004-.8"/><path d="M9.9 9.9a3 3 0 004.2 4.2"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5"/><path d="M5 20h14"/>',
  file: '<path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5z"/><path d="M14 3v5h5"/>',
  logout: '<path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>',
  link: '<path d="M10 13a5 5 0 007.5.5l3-3a5 5 0 00-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 00-7.5-.5l-3 3a5 5 0 007 7l1.7-1.7"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3.5 7l8.5 6 8.5-6"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M14 9l3 3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 019.5 4 8.5 8.5 0 1020 14.5z"/>',
  bell: '<path d="M18 8a6 6 0 10-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  'chevron-down': '<path d="M6 9l6 6 6-6"/>',
  'arrow-down': '<path d="M12 5v14M6 13l6 6 6-6"/>',
  rotate: '<path d="M21 12a9 9 0 11-3-6.7"/><path d="M21 4v5h-5"/>',
  crown: '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8z"/>',
  'user-plus': '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0113 0"/><path d="M18 8v6M15 11h6"/>',
  'user-minus': '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0113 0"/><path d="M15 11h6"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h5"/>',
  hash: '<path d="M5 9h14M5 15h14M10 3L8 21M16 3l-2 18"/>',
  message: '<path d="M21 12a8 8 0 01-8 8H7l-4 3v-6a8 8 0 018-13h2a8 8 0 018 8z"/>',
  upload: '<path d="M12 16V5M7 9l5-5 5 5"/><path d="M5 20h14"/>',
  camera: '<path d="M4 8h3l1.5-2h7L17 8h3a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2v-8a2 2 0 012-2z"/><circle cx="12" cy="13" r="3.4"/>',
  'volume-x': '<path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M16 9l5 6M21 9l-5 6"/>',
  sparkles: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z"/>',
  'at-sign': '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 006 0v-1a10 10 0 10-4 8"/>',
  play: '<path d="M7 4l13 8-13 8V4z"/>',
  'message-circle': '<path d="M21 11.5a8.5 8.5 0 01-8.5 8.5c-1.6 0-3-.4-4.3-1.1L3 21l2.1-5.2A8.5 8.5 0 1121 11.5z"/>',
};

export function icon(name, size = 20) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name] || ICONS.info;
  return svg;
}

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class' || key === 'className') el.className = value;
    else if (key === 'text') el.textContent = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (key === 'html') el.innerHTML = value;
    else if (key in el && key !== 'list' && typeof value !== 'object') {
      try { el[key] = value; } catch { el.setAttribute(key, value); }
    } else el.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function initials(name = '?') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return [...parts[0]].slice(0, 2).join('').toUpperCase();
  return ([...parts[0]][0] + [...parts[parts.length - 1]][0]).toUpperCase();
}

const HUES = [232, 268, 342, 12, 32, 152, 186, 208, 300, 96];
export function colorFor(seed = '') {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  const hue = HUES[hash % HUES.length];
  return `linear-gradient(145deg, hsl(${hue} 72% 66%), hsl(${(hue + 18) % 360} 62% 52%))`;
}

export function avatar(user, size = 40) {
  const name = user?.displayName || user?.name || user?.username || '?';
  const el = h('div', { class: `avatar${size === 28 ? ' avatar--sm' : size === 64 ? ' avatar--lg' : size === 92 ? ' avatar--xl' : ''}` });
  el.style.background = colorFor(user?.id || name);
  if (user?.avatar) {
    const img = h('img', { src: user.avatar, alt: '', loading: 'lazy' });
    img.addEventListener('error', () => { img.remove(); el.textContent = initials(name); });
    el.append(img);
  } else {
    el.textContent = initials(name);
  }
  if (size && size !== 40) {
    el.style.width = `${size}px`;
    el.style.height = `${size}px`;
    el.style.fontSize = `${Math.max(10, Math.round(size * 0.36))}px`;
  }
  return el;
}

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const fullFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

export const formatTime = (ts) => timeFmt.format(new Date(ts));

export function formatDay(ts) {
  const date = new Date(ts);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  if (sameDay(date, today)) return 'Today';
  if (sameDay(date, yesterday)) return 'Yesterday';
  if (today.getTime() - date.getTime() < 6 * 864e5) return dayFmt.format(date);
  return fullFmt.format(date);
}

export function shortStamp(ts) {
  if (!ts) return '';
  const date = new Date(ts);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return formatTime(ts);
  if (now.getTime() - date.getTime() < 6 * 864e5) return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(date);
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date);
}

export function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function debounce(fn, wait = 200) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

export function throttle(fn, wait = 200) {
  let last = 0;
  let timer;
  return (...args) => {
    const ts = Date.now();
    const remaining = wait - (ts - last);
    if (remaining <= 0) {
      clearTimeout(timer);
      last = ts;
      fn(...args);
    } else if (!timer) {
      timer = setTimeout(() => {
        last = Date.now();
        timer = null;
        fn(...args);
      }, remaining);
    }
  };
}

export function toast(message, type = '') {
  const root = document.getElementById('toasts');
  const el = h('div', { class: `toast${type ? ` toast--${type}` : ''}`, role: 'status' }, message);
  root.append(el);
  setTimeout(() => {
    el.style.transition = 'opacity .2s, transform .2s';
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    setTimeout(() => el.remove(), 220);
  }, type === 'error' ? 4200 : 2600);
}

export function openModal({ title, body, footer, wide = false, small = false, onClose } = {}) {
  const root = document.getElementById('modal-root');
  const backdrop = h('div', { class: 'modal-backdrop' });
  const closeBtn = h('button', { class: 'icon-btn', 'aria-label': 'Close' }, icon('close', 18));
  const modal = h('div', { class: `modal${wide ? ' modal--wide' : ''}${small ? ' modal--sm' : ''}`, role: 'dialog', 'aria-modal': 'true' });
  const head = h('div', { class: 'modal__head' }, h('h2', {}, title || ''), closeBtn);
  const bodyEl = h('div', { class: 'modal__body' });
  if (body instanceof Node) bodyEl.append(body);
  else if (typeof body === 'string') bodyEl.append(h('p', { class: 'muted' }, body));
  const footEl = h('div', { class: 'modal__foot' });
  if (footer) for (const item of [footer].flat()) footEl.append(item);
  modal.append(head, bodyEl);
  if (footer) modal.append(footEl);
  backdrop.append(modal);
  root.append(backdrop);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('mousedown', (event) => { if (event.target === backdrop) close(); });
  return { close, el: modal, body: bodyEl, footer: footEl, head };
}

export function confirmDialog({ title = 'Are you sure?', message = '', confirmText = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const cancel = h('button', { class: 'btn' }, 'Cancel');
    const ok = h('button', { class: `btn ${danger ? 'btn--danger' : 'btn--primary'}` }, confirmText);
    const modal = openModal({
      title,
      body: h('p', { class: 'muted', style: { lineHeight: '1.55', margin: '0' } }, message),
      footer: [cancel, ok],
      small: true,
      onClose: () => { if (!done) resolve(false); },
    });
    cancel.addEventListener('click', () => { done = true; modal.close(); resolve(false); });
    ok.addEventListener('click', () => { done = true; modal.close(); resolve(true); });
    setTimeout(() => ok.focus(), 30);
  });
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied to clipboard', 'success');
    return true;
  } catch {
    const area = h('textarea', { style: { position: 'fixed', opacity: '0' } });
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    toast(ok ? 'Copied to clipboard' : 'Could not copy', ok ? 'success' : 'error');
    return ok;
  }
}

export const isMobile = () => window.matchMedia('(max-width: 760px)').matches;

let audioCtx = null;
export function blip(kind = 'in') {
  try {
    if (localStorage.getItem('chattables:sound') === 'off') return;
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    const base = kind === 'out' ? 520 : 660;
    osc.frequency.setValueAtTime(base, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(base * 1.35, audioCtx.currentTime + 0.09);
    gain.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.06, audioCtx.currentTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.18);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.2);
  } catch { /* audio is optional */ }
}

export function notify(title, body, onClick) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
  try {
    const notification = new Notification(title, { body, icon: '/assets/icon.svg', silent: true });
    notification.onclick = () => { window.focus(); onClick?.(); notification.close(); };
  } catch { /* ignore */ }
}

export function linkifyInto(parent, text, onMention) {
  const pattern = /(https?:\/\/[^\s<]+|@[a-zA-Z0-9_.-]{3,20})/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(text))) {
    if (match.index > last) parent.append(document.createTextNode(text.slice(last, match.index)));
    const token = match[0];
    if (token.startsWith('@')) {
      parent.append(h('span', { class: 'msg__mention' }, token));
    } else {
      parent.append(h('a', {
        class: 'msg__link', href: token, target: '_blank', rel: 'noopener noreferrer nofollow',
      }, token.replace(/^https?:\/\//, '')));
    }
    last = match.index + token.length;
  }
  if (last < text.length) parent.append(document.createTextNode(text.slice(last)));
}

export function scrollToBottom(el, smooth = false) {
  if (!el) return;
  el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
}

export function isNearBottom(el, threshold = 120) {
  if (!el) return true;
  return el.scrollHeight - el.scrollTop - el.clientHeight < threshold;
}

export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
