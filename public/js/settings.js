import { api } from './api.js';
import { fingerprint, publicKeyString, sealPrivateKey } from './crypto.js';
import { openEmojiUpload } from './pickers.js';
import { emit, state } from './store.js';
import { avatar, confirmDialog, copyText, h, icon, openModal, toast } from './util.js';

const TABS = [
  { id: 'profile', label: 'Profile', icon: 'smile' },
  { id: 'account', label: 'Account', icon: 'users' },
  { id: 'security', label: 'Security', icon: 'shield' },
  { id: 'appearance', label: 'Appearance', icon: 'sun' },
  { id: 'emojis', label: 'Emojis', icon: 'sparkles' },
  { id: 'about', label: 'About', icon: 'info' },
];

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = theme === 'dark' ? '#131316' : '#fbfaf8';
}

async function refreshSelf() {
  try {
    const data = await api.get('/api/me');
    state.user = { ...state.user, ...data.user };
    emit('self', state.user);
  } catch { /* ignore */ }
}

function field(label, control, hint) {
  return h('div', { class: 'field' }, h('label', {}, label), control, hint ? h('div', { class: 'hint' }, hint) : null);
}

function card(title, ...children) {
  return h('div', { class: 'settings-card' }, title ? h('div', { class: 'settings-card__head' }, h('h4', {}, title)) : null, ...children);
}

function profilePane(pane) {
  const name = h('input', { class: 'input', value: state.user.displayName, maxlength: 40 });
  const bio = h('textarea', { class: 'textarea', maxlength: 500, rows: 3 }, state.user.bio || '');
  const fileInput = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
  const avatarSlot = h('div', { title: 'Change avatar', style: { cursor: 'pointer' } }, avatar(state.user, 92));
  avatarSlot.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const uploaded = await api.upload(file);
      await api.patch('/api/me', { avatar: uploaded.url });
      state.user.avatar = uploaded.url;
      avatarSlot.replaceChildren(avatar(state.user, 92));
      emit('self', state.user);
      toast('Avatar updated', 'success');
    } catch (error) { toast(error.message, 'error'); }
  });
  const save = h('button', { class: 'btn btn--primary' }, 'Save profile');
  save.addEventListener('click', async () => {
    if (!name.value.trim()) { toast('Display name cannot be empty.', 'error'); return; }
    save.disabled = true;
    try {
      const data = await api.patch('/api/me', { displayName: name.value.trim(), bio: bio.value });
      state.user = { ...state.user, ...data.user };
      emit('self', state.user);
      toast('Profile saved', 'success');
    } catch (error) { toast(error.message, 'error'); }
    finally { save.disabled = false; }
  });
  pane.append(
    h('h3', {}, 'Profile'),
    h('p', {}, 'How you appear to other people.'),
    card('Photo and name',
      h('div', { class: 'profile-edit' }, avatarSlot,
        h('div', { class: 'profile-edit__meta' },
          h('div', { class: 'row', style: { marginBottom: '8px' } },
            h('span', { class: 'small muted' }, `@${state.user.username}`)),
          h('div', { class: 'hint' }, 'PNG, JPEG, GIF or WebP, up to 8 MB.')),
        fileInput),
      field('Display name', name),
      field('Bio', bio, `${bio.value.length}/500`),
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, save)),
    card('Links',
      h('div', { class: 'kv' }, h('span', { class: 'kv__k' }, 'Username'), h('span', { class: 'kv__v' }, `@${state.user.username}`))));
}

function sessionRow(session, onRevoke) {
  return h('div', { class: 'session-row' },
    h('div', { class: 'session-row__main' },
      h('div', { class: 'session-row__ua' }, session.userAgent || 'Unknown device'),
      h('div', { class: 'session-row__meta' },
        session.current ? 'This device · ' : '',
        `last used ${new Date(session.lastUsed).toLocaleString()}`)),
    session.current ? h('span', { class: 'badge' }, 'Current') : h('button', { class: 'btn btn--sm btn--ghost', onclick: () => onRevoke(session) }, 'Revoke'));
}

async function sessionsCard() {
  const wrap = h('div', {});
  const load = async () => {
    wrap.replaceChildren(h('div', { class: 'hint' }, 'Loading sessions…'));
    try {
      const data = await api.get('/api/me/sessions');
      wrap.replaceChildren(...data.sessions.map((session) => sessionRow(session, async (target) => {
        try {
          await api.del(`/api/me/sessions/${target.id}`);
          toast('Session revoked', 'success');
          load();
        } catch (error) { toast(error.message, 'error'); }
      })));
    } catch (error) {
      wrap.replaceChildren(h('div', { class: 'hint' }, error.message));
    }
  };
  load();
  return wrap;
}

function deleteAccountDialog() {
  const password = h('input', { class: 'input', type: 'password', placeholder: 'Your password' });
  const error = h('div', { class: 'error-text' });
  const cancel = h('button', { class: 'btn' }, 'Cancel');
  const remove = h('button', { class: 'btn btn--danger' }, 'Delete my account');
  const modal = openModal({
    title: 'Delete account?',
    body: h('div', { class: 'form-grid' },
      h('p', { class: 'muted', style: { margin: '0', lineHeight: '1.5' } },
        'This removes your account, messages you sent, and your encrypted key bundle. It cannot be undone.'),
      field('Confirm your password', password), error),
    footer: [cancel, remove],
    small: true,
  });
  cancel.addEventListener('click', () => modal.close());
  remove.addEventListener('click', async () => {
    error.textContent = '';
    remove.disabled = true;
    try {
      await api.del('/api/me', { password: password.value });
      try { indexedDB.deleteDatabase(`chattables:${state.user.id}`); } catch { /* ignore */ }
      location.reload();
    } catch (err) {
      error.textContent = err.message;
      remove.disabled = false;
    }
  });
}

function accountPane(pane) {
  pane.append(h('h3', {}, 'Account'), h('p', {}, 'Your sign-in details and sessions.'));
  const logout = h('button', { class: 'btn' }, icon('logout', 16), 'Sign out');
  logout.addEventListener('click', async () => {
    await api.post('/api/auth/logout');
    try { indexedDB.deleteDatabase(`chattables:${state.user.id}`); } catch { /* ignore */ }
    location.reload();
  });
  const deleteBtn = h('button', { class: 'btn btn--danger' }, 'Delete account');
  deleteBtn.addEventListener('click', () => deleteAccountDialog());
  const sessions = h('div', {});
  sessionsCard().then((el) => sessions.replaceWith(el));
  pane.append(
    card('Username',
      h('div', { class: 'row' }, h('code', { class: 'input', style: { padding: '9px 12px' } }, `@${state.user.username}`),
        h('button', { class: 'icon-btn', title: 'Copy', onclick: () => copyText(state.user.username) }, icon('copy', 16))),
      h('div', { class: 'hint' }, 'Usernames are permanent. Your display name can change any time.')),
    card('Active sessions', sessions),
    card('Sign out', h('div', { class: 'row' }, logout, h('div', { class: 'grow' }), deleteBtn),
      h('div', { class: 'hint' }, 'Deleting your account is permanent.')));
}

function securityPane(pane) {
  pane.append(h('h3', {}, 'Security'), h('p', {}, 'Your password unlocks the private key that decrypts your messages.'));
  const current = h('input', { class: 'input', type: 'password', placeholder: 'Current password', autocomplete: 'current-password' });
  const next = h('input', { class: 'input', type: 'password', placeholder: 'New password (8+ characters)', autocomplete: 'new-password' });
  const confirm = h('input', { class: 'input', type: 'password', placeholder: 'Repeat new password', autocomplete: 'new-password' });
  const error = h('div', { class: 'error-text' });
  const save = h('button', { class: 'btn btn--primary' }, 'Change password');
  const fingerprintEl = h('div', { class: 'safety' }, 'Calculating…');

  if (state.identity) {
    fingerprint(publicKeyString(state.identity.publicJwk)).then((value) => {
      fingerprintEl.textContent = value.match(/.{1,4}/g).join(' ');
    }).catch(() => { fingerprintEl.textContent = 'Unavailable'; });
  }

  save.addEventListener('click', async () => {
    error.textContent = '';
    if (next.value.length < 8) { error.textContent = 'Passwords need at least 8 characters.'; return; }
    if (next.value !== confirm.value) { error.textContent = 'The new passwords do not match.'; return; }
    if (!state.identity?.privateJwk) { error.textContent = 'Your encryption key is not loaded on this device.'; return; }
    save.disabled = true;
    save.textContent = 'Changing…';
    try {
      const sealed = await sealPrivateKey(state.identity.privateJwk, next.value);
      await api.post('/api/me/password', {
        current: current.value,
        next: next.value,
        keyBundle: { publicKey: publicKeyString(state.identity.publicJwk), ...sealed },
      });
      current.value = next.value = confirm.value = '';
      toast('Password changed. Your key was re-wrapped.', 'success');
    } catch (err) {
      error.textContent = err.message;
    } finally {
      save.disabled = false;
      save.textContent = 'Change password';
    }
  });

  pane.append(
    card('Change password', field('Current password', current), field('New password', next), field('Repeat password', confirm), error, save,
      h('div', { class: 'hint' }, 'Changing your password re-encrypts your key bundle. Other sessions are signed out.')),
    card('Your encryption key', fingerprintEl,
      h('div', { class: 'hint' }, 'This fingerprint identifies your key. Share it out of band to verify a contact.')),
    card('How encryption works',
      h('div', { class: 'hint', style: { lineHeight: '1.6' } },
        'Messages are encrypted with AES-256-GCM using a per-conversation key. That key is wrapped for each member with ECDH P-256 and only your password can unwrap yours. The server stores ciphertext, never plaintext.')));
}

function appearancePane(pane) {
  const theme = h('select', { class: 'select' },
    h('option', { value: 'system' }, 'Match system'),
    h('option', { value: 'light' }, 'Light'),
    h('option', { value: 'dark' }, 'Dark'));
  theme.value = state.user.theme || 'system';
  theme.addEventListener('change', async () => {
    applyTheme(theme.value);
    state.user.theme = theme.value;
    try { await api.patch('/api/me', { theme: theme.value }); } catch (error) { toast(error.message, 'error'); }
  });
  const sound = h('input', { type: 'checkbox' });
  sound.checked = localStorage.getItem('chattables:sound') !== 'off';
  sound.addEventListener('change', () => {
    localStorage.setItem('chattables:sound', sound.checked ? 'on' : 'off');
    state.settings.sound = sound.checked;
  });
  const notifyBtn = h('button', { class: 'btn btn--sm btn--ghost' }, 'Enable notifications');
  notifyBtn.addEventListener('click', async () => {
    if (!('Notification' in window)) { toast('This browser does not support notifications.', 'error'); return; }
    const permission = await Notification.requestPermission();
    notifyBtn.textContent = permission === 'granted' ? 'Notifications on' : 'Notifications blocked';
    if (permission === 'granted') toast('Notifications enabled', 'success');
  });
  if ('Notification' in window && Notification.permission === 'granted') notifyBtn.textContent = 'Notifications on';
  pane.append(h('h3', {}, 'Appearance'), h('p', {}, 'Make it feel like yours.'),
    card('Theme', field('Colour theme', theme)),
    card('Sound', h('label', { class: 'switch' }, sound, 'Play a soft sound for new messages')),
    card('Notifications', h('div', { class: 'row' }, notifyBtn),
      h('div', { class: 'hint' }, 'Desktop notifications appear only when this tab is in the background.')));
}

async function emojisPane(pane) {
  pane.append(h('h3', {}, 'Custom emojis'), h('p', {}, 'Upload small images and use them anywhere as :name:.'));
  const add = h('button', { class: 'btn btn--primary' }, icon('plus', 16), 'Upload emoji');
  add.addEventListener('click', () => {
    const modal = openEmojiUpload();
    modal.el.addEventListener('transitionend', () => {});
    setTimeout(async () => {
      const check = setInterval(async () => {
        if (!document.getElementById('modal-root')?.childElementCount) {
          clearInterval(check);
          pane.replaceChildren();
          emojisPane(pane);
        }
      }, 500);
    }, 500);
  });
  const list = h('div', { class: 'list' });
  try {
    const data = await api.get('/api/emojis');
    if (!data.emojis.length) list.append(h('div', { class: 'hint' }, 'No custom emojis yet.'));
    for (const emoji of data.emojis) {
      list.append(h('div', { class: 'list-row' },
        h('img', { src: emoji.url, alt: emoji.name, style: { width: '30px', height: '30px', objectFit: 'contain' } }),
        h('div', { class: 'list-row__main' },
          h('div', { class: 'list-row__title' }, `:${emoji.name}:`),
          h('div', { class: 'list-row__sub' }, `by @${emoji.owner}`)),
        emoji.owner === state.user.username
          ? h('button', {
            class: 'icon-btn icon-btn--sm', title: 'Delete emoji',
            onclick: async () => {
              const ok = await confirmDialog({ title: `Delete :${emoji.name}:?`, message: 'Messages using it will show the plain :name: text.', confirmText: 'Delete', danger: true });
              if (!ok) return;
              try {
                await api.del(`/api/emojis/${emoji.id}`);
                toast('Emoji deleted', 'success');
                pane.replaceChildren();
                emojisPane(pane);
              } catch (error) { toast(error.message, 'error'); }
            },
          }, icon('trash', 15))
          : null));
    }
  } catch (error) {
    list.append(h('div', { class: 'hint' }, error.message));
  }
  pane.append(card('Your emoji library', add, list));
}

function aboutPane(pane) {
  pane.append(h('h3', {}, 'About chattables'), h('p', {}, 'A simple-looking chat app with a lot going on underneath.'));
  pane.append(
    card('This server',
      h('div', { class: 'kv' }, h('span', { class: 'kv__k' }, 'Version'), h('span', { class: 'kv__v' }, state.config?.version || '1.0.0')),
      h('div', { class: 'kv' }, h('span', { class: 'kv__k' }, 'Group limit'), h('span', { class: 'kv__v' }, `${state.config?.maxGroupMembers || 1024} people`)),
      h('div', { class: 'kv' }, h('span', { class: 'kv__k' }, 'GIFs'), h('span', { class: 'kv__v' }, 'OriginChats'))),
    card('Features',
      h('div', { class: 'chip-row' },
        ['End-to-end encryption', 'Group chats up to 1,024', 'Stickers', 'GIFs', 'Custom emojis', 'Reactions', 'Replies', 'Pinning', 'Edits', 'Read receipts', 'Typing indicators', 'Invite links', 'Key rotation'].map((feature) => h('span', { class: 'chip' }, feature)))),
    card('Links',
      h('a', { href: 'https://github.com', target: '_blank', rel: 'noopener' }, 'Source and issues ↗')),
    h('div', { class: 'hint' }, 'No trackers, no ads, no analytics. Your keys live in this browser.'));
}

export function openSettings(initial = 'profile') {
  const nav = h('div', { class: 'settings__nav' });
  const pane = h('div', { class: 'settings__pane' });
  const modal = openModal({ title: 'Settings', body: h('div', { class: 'settings' }, nav, pane), wide: true });
  const renderers = {
    profile: profilePane,
    account: accountPane,
    security: securityPane,
    appearance: appearancePane,
    emojis: emojisPane,
    about: aboutPane,
  };
  let current = initial;
  const show = (id) => {
    current = id;
    for (const child of nav.children) child.classList.toggle('active', child.dataset.tab === id);
    pane.replaceChildren();
    renderers[id]?.(pane);
  };
  for (const tab of TABS) {
    nav.append(h('button', { dataset: { tab: tab.id }, onclick: () => show(tab.id) }, icon(tab.icon, 16), tab.label));
  }
  pane.addEventListener('switch', (event) => show(event.detail));
  show(current);
  return modal;
}

export { applyTheme };
