import { api } from './api.js';
import { mountChat } from './chat.js';
import { generateIdentity, importPrivateKey, openSealedPrivateKey, publicKeyString, sealPrivateKey } from './crypto.js';
import { cacheGet, cachePut, openCache } from './idb.js';
import { applyTheme } from './settings.js';
import { state } from './store.js';
import { h, icon } from './util.js';

const root = document.getElementById('app');

async function loadIdentity(user) {
  await openCache(user.id);
  const stored = await cacheGet('meta', 'identity');
  if (!stored?.privateJwk) return null;
  try {
    const privateKey = await importPrivateKey(stored.privateJwk);
    return { privateKey, privateJwk: stored.privateJwk, publicJwk: stored.publicJwk };
  } catch {
    return null;
  }
}

async function saveIdentity(user, identity) {
  await cachePut('meta', {
    key: 'identity',
    privateJwk: identity.privateJwk,
    publicJwk: identity.publicJwk,
  });
}

function brandPanel() {
  return h('section', { class: 'auth__brand' },
    h('div', { class: 'auth__logo' }, h('span', { class: 'auth__logo-mark' }, 'c.'), 'chattables.'),
    h('div', { class: 'auth__pitch' },
      h('h2', {}, 'Chat that keeps its promises.'),
      h('p', {}, 'A simple-looking messenger with end-to-end encryption, groups of up to 1,024, stickers, GIFs, custom emojis and everything else you expect.'),
      h('div', { class: 'auth__features' },
        ['End-to-end encrypted', 'Group chats', 'Stickers & GIFs', 'Custom emojis', 'Rotur & email linking', 'Invite links'].map((label) => h('span', {}, label)))),
    h('div', { class: 'auth__features' },
      h('span', {}, icon('lock', 12), 'Keys stay on your device')));
}

function passwordField({ label = 'Password', placeholder = 'Your password', autocomplete = 'current-password' } = {}) {
  const input = h('input', { class: 'input', type: 'password', placeholder, autocomplete, required: true });
  const toggle = h('button', { class: 'icon-btn pw-toggle', type: 'button', title: 'Show password', 'aria-label': 'Show password' }, icon('eye', 17));
  toggle.addEventListener('click', () => {
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    toggle.replaceChildren(icon(showing ? 'eye' : 'eye-off', 17));
  });
  return { input, el: h('div', { class: 'field' }, h('label', {}, label), h('div', { class: 'pw-wrap' }, input, toggle)) };
}

function showBootError(message) {
  root.replaceChildren(h('div', { class: 'auth' }, brandPanel(),
    h('section', { class: 'auth__panel' }, h('div', { class: 'auth-card' },
      h('h1', {}, 'Could not connect'),
      h('p', { class: 'sub' }, message),
      h('button', { class: 'btn btn--primary btn--block', onclick: () => location.reload() }, 'Try again')))));
}

async function boot() {
  try {
    state.config = await api.get('/api/config');
  } catch (error) {
    showBootError(error.message);
    return;
  }
  let data;
  try {
    data = await api.get('/api/me');
  } catch (error) {
    if (error.status === 401) {
      renderAuth('login');
      return;
    }
    showBootError(error.message);
    return;
  }
  state.user = data.user;
  applyTheme(state.user.theme || 'system');
  const identity = await loadIdentity(state.user);
  if (identity) {
    state.identity = identity;
    await startApp();
    return;
  }
  let bundle = null;
  try {
    bundle = (await api.get('/api/me/keys')).keyBundle;
  } catch { /* ignore */ }
  renderLock(state.user, { setup: !bundle });
}

async function startApp() {
  await mountChat(root);
}

function renderLock(user, { setup = false } = {}) {
  const password = passwordField({ label: 'Your password', autocomplete: setup ? 'new-password' : 'current-password' });
  const confirm = passwordField({ label: 'Repeat password', autocomplete: 'new-password' });
  const confirmRow = h('div', { class: 'field' }, confirm.el);
  confirmRow.style.display = setup ? '' : 'none';
  const error = h('div', { class: 'error-text' });
  const submit = h('button', { class: 'btn btn--primary btn--block', type: 'submit' }, setup ? 'Set up encryption' : 'Unlock messages');
  const signOut = h('button', { class: 'btn btn--ghost btn--block', type: 'button' }, 'Sign out');

  const form = h('form', { class: 'auth-form' },
    password.el, confirmRow, error, submit);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    if (setup && password.input.value !== confirm.input.value) {
      error.textContent = 'The passwords do not match.';
      return;
    }
    submit.disabled = true;
    submit.replaceChildren(h('span', { class: 'spinner' }), setup ? 'Setting up…' : 'Unlocking…');
    try {
      let identity;
      if (setup) {
        identity = await generateIdentity();
        const sealed = await sealPrivateKey(identity.privateJwk, password.input.value);
        await api.put('/api/me/keys', {
          password: password.input.value,
          keyBundle: { publicKey: publicKeyString(identity.publicJwk), ...sealed },
        });
      } else {
        const bundle = (await api.get('/api/me/keys')).keyBundle;
        if (!bundle) throw new Error('No key bundle found. Sign in again to set one up.');
        const privateJwk = await openSealedPrivateKey(bundle.wrappedPrivate, bundle.salt, bundle.iterations, password.input.value);
        if (!privateJwk) throw new Error('That password did not unlock your key.');
        identity = { privateJwk, publicJwk: JSON.parse(bundle.publicKey), privateKey: await importPrivateKey(privateJwk) };
      }
      await saveIdentity(user, identity);
      state.identity = identity;
      await startApp();
    } catch (err) {
      error.textContent = err.message;
      submit.disabled = false;
      submit.textContent = setup ? 'Set up encryption' : 'Unlock messages';
    }
  });

  signOut.addEventListener('click', async () => {
    await api.post('/api/auth/logout').catch(() => {});
    location.reload();
  });

  root.replaceChildren(h('div', { class: 'auth' }, brandPanel(),
    h('section', { class: 'auth__panel' }, h('div', { class: 'auth-card' },
      h('h1', {}, setup ? 'Set up encryption' : 'Unlock your messages'),
      h('p', { class: 'sub' }, setup
        ? 'Your messages need a key. Choose your account password to wrap it — only this browser and your password can unwrap it.'
        : 'Your key is wrapped with your password. Enter it to read your messages on this device.'),
      form,
      h('div', { class: 'auth-note' }, icon('lock', 13), ' The server never sees your password or your private key.'),
      signOut))));
  setTimeout(() => password.input.focus(), 60);
}

function strengthOf(password) {
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^a-zA-Z0-9]/.test(password)) score += 1;
  return Math.min(4, score);
}

function renderAuth(mode = 'login') {
  const registrationOpen = state.config?.registrationOpen !== false;
  if (!registrationOpen && mode === 'register') mode = 'login';

  const error = h('div', { class: 'error-text' });
  const tabs = h('div', { class: 'auth-tabs' },
    h('button', { class: mode === 'login' ? 'active' : '', type: 'button', onclick: () => renderAuth('login') }, 'Sign in'),
    registrationOpen ? h('button', { class: mode === 'register' ? 'active' : '', type: 'button', onclick: () => renderAuth('register') }, 'Create account') : null);

  const username = h('input', {
    class: 'input', placeholder: 'username', autocomplete: 'username', required: true,
    autocapitalize: 'none', spellcheck: false, maxlength: 20,
  });
  const password = passwordField({ autocomplete: mode === 'login' ? 'current-password' : 'new-password' });
  const submit = h('button', { class: 'btn btn--primary btn--block', type: 'submit' },
    mode === 'login' ? 'Sign in' : 'Create account');

  const form = h('form', { class: 'auth-form' },
    h('div', { class: 'field' }, h('label', {}, 'Username'), username),
    password.el, error);

  let confirm = null;
  let displayName = null;
  let strength = null;
  if (mode === 'register') {
    displayName = h('input', { class: 'input', placeholder: 'Display name (optional)', maxlength: 40 });
    confirm = passwordField({ label: 'Confirm password', placeholder: 'Repeat your password', autocomplete: 'new-password' });
    const bar = h('span', {});
    strength = h('div', { class: 'strength' }, bar);
    password.input.addEventListener('input', () => {
      const score = strengthOf(password.input.value);
      bar.style.width = `${score * 25}%`;
      bar.style.background = score <= 1 ? 'var(--danger)' : score === 2 ? '#d99b2b' : score === 3 ? '#7aa93c' : 'var(--success)';
    });
    form.append(h('div', { class: 'field' }, h('label', {}, 'Display name'), displayName), confirm.el, strength);
  }
  form.append(submit);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    const name = username.value.trim();
    const pass = password.input.value;
    if (!name || !pass) {
      error.textContent = 'Fill in your username and password.';
      return;
    }
    submit.disabled = true;
    submit.replaceChildren(h('span', { class: 'spinner' }), mode === 'login' ? 'Signing in…' : 'Creating…');
    try {
      if (mode === 'register') {
        if (pass !== confirm.input.value) throw new Error('The passwords do not match.');
        if (pass.length < 8) throw new Error('Passwords need at least 8 characters.');
        const identity = await generateIdentity();
        const sealed = await sealPrivateKey(identity.privateJwk, pass);
        const data = await api.post('/api/auth/register', {
          username: name,
          password: pass,
          displayName: displayName.value.trim() || name,
          keyBundle: { publicKey: publicKeyString(identity.publicJwk), ...sealed },
        });
        state.user = data.user;
        await openCache(data.user.id);
        await saveIdentity(data.user, identity);
        state.identity = identity;
        applyTheme(data.user.theme || 'system');
        await startApp();
      } else {
        const data = await api.post('/api/auth/login', { username: name, password: pass });
        state.user = data.user;
        applyTheme(data.user.theme || 'system');
        await openCache(data.user.id);
        if (data.keyBundle) {
          const jwk = await openSealedPrivateKey(data.keyBundle.wrappedPrivate, data.keyBundle.salt, data.keyBundle.iterations, pass);
          if (jwk) {
            const identity = { privateJwk: jwk, publicJwk: JSON.parse(data.keyBundle.publicKey), privateKey: await importPrivateKey(jwk) };
            await saveIdentity(data.user, identity);
            state.identity = identity;
            await startApp();
          } else {
            renderLock(data.user);
          }
        } else {
          const identity = await generateIdentity();
          const sealed = await sealPrivateKey(identity.privateJwk, pass);
          await api.put('/api/me/keys', {
            password: pass,
            keyBundle: { publicKey: publicKeyString(identity.publicJwk), ...sealed },
          });
          await saveIdentity(data.user, identity);
          state.identity = identity;
          await startApp();
        }
      }
    } catch (err) {
      error.textContent = err.message || 'Something went wrong.';
      form.classList.remove('shake');
      void form.offsetWidth;
      form.classList.add('shake');
      submit.disabled = false;
      submit.textContent = mode === 'login' ? 'Sign in' : 'Create account';
    }
  });

  const panel = h('section', { class: 'auth__panel' },
    h('div', { class: 'auth-card' },
      h('h1', {}, mode === 'login' ? 'Welcome back' : 'Make an account'),
      h('p', { class: 'sub' }, mode === 'login'
        ? 'Sign in to pick up where you left off.'
        : 'Username and password. That is all you need.'),
      tabs,
      form,
      mode === 'register'
        ? h('div', { class: 'auth-note' },
          icon('lock', 13), ' Your password also wraps your encryption key. We cannot reset it or read your messages.')
        : h('div', { class: 'auth-note' },
          icon('lock', 13), ' Messages are end-to-end encrypted. Signing in here unlocks your key on this device.'),
      h('p', { class: 'auth-foot' },
        mode === 'login' ? 'New here? ' : 'Already have an account? ',
        h('a', {
          href: '#', onclick: (event) => { event.preventDefault(); renderAuth(mode === 'login' ? 'register' : 'login'); },
        }, mode === 'login' ? 'Create an account' : 'Sign in')),
      registrationOpen ? null : h('p', { class: 'auth-foot' }, 'Registration is closed on this server.')));

  root.replaceChildren(h('div', { class: 'auth' }, brandPanel(), panel));
  setTimeout(() => username.focus(), 60);
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

registerServiceWorker();
boot();
