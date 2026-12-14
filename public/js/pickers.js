import { api } from './api.js';
import { setEmojis, state } from './store.js';
import { debounce, h, icon, openModal, toast } from './util.js';

const EMOJI_GROUPS = {
  Smileys: '😀 😃 😄 😁 😆 😅 😂 🤣 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 😚 😙 😋 😛 😜 🤪 😝 🤗 🤭 🤫 🤔 🫡 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 🫠 😮‍💨 🤥 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🤧 🥵 🥶 🥴 😵 🤯 🤠 🥳 🥸 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 💩 🤡 👻 👽 🤖 😺 😸 😹 😻 😼 😽 🙀 😿 😾',
  Gestures: '👋 🤚 🖐 ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🫰 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 🫵 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 🫶 👐 🤲 🤝 🙏 💅 🤳 💪 🫂',
  Hearts: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❤️‍🔥 ❤️‍🩹 💕 💞 💓 💗 💖 💘 💝 💟 💯 🔥 ✨ ⭐ 🌟 💫 ⚡ 💥 💦 💨 🎉 🎊 🎈 🎁',
  Animals: '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🐤 🦄 🐝 🦋 🐢 🐙 🦑 🦀 🐬 🐳 🦈 🐊 🦖 🌵 🌲 🌳 🌴 🌱 🍀 🌸 🌼 🌻 🌺 🍄',
  Food: '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🥑 🥦 🥕 🌽 🍞 🥐 🥨 🧀 🍳 🥞 🧇 🍔 🍟 🍕 🌭 🥪 🌮 🌯 🍜 🍝 🍣 🍱 🍤 🍙 🍚 🍥 🥠 🍦 🍧 🍨 🍩 🍪 🎂 🍰 🧁 🍫 🍬 🍭 🍮 ☕ 🍵 🧋 🥤 🍺 🍻 🥂 🍷',
  Things: '⌚ 📱 💻 ⌨️ 🖥 🖨 🖱 💽 💾 📷 📸 📹 🎥 📺 📻 🎧 🎮 🕹 🎲 🧩 🎯 🎳 🎰 🎸 🎹 🎺 🎷 🥁 🎤 🎬 📚 📖 ✏️ 📝 📌 📎 🔗 🔒 🔓 🔑 🔨 🛠 ⚙️ 🧲 🧪 🧬 🔭 🔬 💡 🕯 🧸 🎀 🛒 💎 💰 💳 🧾',
  Symbols: '✅ ❌ ❎ ✔️ ☑️ ⬆️ ⬇️ ⬅️ ➡️ 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🟤 🔺 🔻 🔶 🔷 🔸 🔹 💠 🔔 🔕 📢 📣 💬 💭 🗯 ♻️ ⚠️ 🚫 ⛔ 💤 💢 🔞 🆗 🆒 🆕 🆓 🈶 🉐',
};

let activePopover = null;

export function closePopover() {
  if (!activePopover) return;
  activePopover.close();
  activePopover = null;
}

function positionPopover(el, anchor, placement) {
  const rect = anchor.getBoundingClientRect();
  const width = el.offsetWidth || 326;
  const height = el.offsetHeight || 340;
  const margin = 10;
  const left = Math.min(Math.max(margin, rect.left), window.innerWidth - width - margin);
  const spaceAbove = rect.top - margin - 8;
  const spaceBelow = window.innerHeight - rect.bottom - margin - 8;
  const above = placement === 'top' || (placement !== 'bottom' && spaceAbove > height + 12);
  el.style.left = `${left}px`;
  if (above) {
    el.style.top = '';
    el.style.bottom = `${Math.max(margin, window.innerHeight - rect.top + 8)}px`;
    el.style.maxHeight = `${Math.max(180, Math.min(560, spaceAbove))}px`;
  } else {
    el.style.bottom = '';
    el.style.top = `${rect.bottom + 8}px`;
    el.style.maxHeight = `${Math.max(180, Math.min(560, spaceBelow))}px`;
  }
}

export function openPopover(anchor, content, { placement = 'top' } = {}) {
  closePopover();
  const el = h('div', { class: 'popover', role: 'dialog' });
  el.append(content);
  document.getElementById('popover-root').append(el);
  positionPopover(el, anchor, placement);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    observer.disconnect();
    el.remove();
    document.removeEventListener('mousedown', onDoc, true);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', reposition);
    if (activePopover?.el === el) activePopover = null;
  };
  const onDoc = (event) => {
    if (el.contains(event.target) || anchor.contains(event.target)) return;
    close();
  };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  const reposition = () => positionPopover(el, anchor, placement);
  const observer = new ResizeObserver(reposition);
  observer.observe(el);
  setTimeout(() => {
    document.addEventListener('mousedown', onDoc, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', reposition);
  }, 0);
  activePopover = { el, close };
  return { el, close };
}

export function openEmojiPicker(anchor, onPick, { allowUpload = true } = {}) {
  const body = h('div', { class: 'popover__body' });
  const search = h('input', { class: 'input', placeholder: 'Search emojis', type: 'search' });
  const tabs = h('div', { class: 'popover__tabs' });
  const tabEmoji = h('button', { class: 'popover__tab active' }, 'Emoji');
  const tabCustom = h('button', { class: 'popover__tab' }, 'Custom');
  tabs.append(tabEmoji, tabCustom);
  const wrap = h('div', { class: 'popover__stack' }, tabs, h('div', { class: 'popover__search' }, search), body);

  let tab = 'emoji';
  const render = () => {
    body.replaceChildren();
    const query = search.value.trim().toLowerCase();
    if (tab === 'emoji') {
      for (const [name, list] of Object.entries(EMOJI_GROUPS)) {
        const emojis = list.split(' ').filter(Boolean);
        const matches = query ? emojis.filter((emoji) => emoji.includes(query)) : emojis;
        if (!matches.length) continue;
        body.append(h('div', { class: 'emoji-cat' }, name));
        const grid = h('div', { class: 'emoji-grid' });
        for (const emoji of matches) {
          grid.append(h('button', {
            class: 'emoji-btn', type: 'button', title: emoji,
            onclick: () => { onPick(emoji); popover.close(); },
          }, emoji));
        }
        body.append(grid);
      }
      if (!body.childElementCount) body.append(h('div', { class: 'popover__empty' }, 'No emojis match that search.'));
      return;
    }
    const custom = state.emojis.filter((emoji) => !query || emoji.name.includes(query));
    if (custom.length) {
      const grid = h('div', { class: 'emoji-grid' });
      for (const emoji of custom) {
        grid.append(h('button', {
          class: 'emoji-btn', type: 'button', title: `:${emoji.name}:`,
          onclick: () => { onPick(`:${emoji.name}:`); popover.close(); },
        }, h('img', { src: emoji.url, alt: emoji.name })));
      }
      body.append(h('div', { class: 'emoji-cat' }, 'Custom emojis'), grid);
    } else {
      body.append(h('div', { class: 'popover__empty' }, query ? 'No custom emojis match.' : 'No custom emojis yet. Upload one below.'));
    }
    if (allowUpload) {
      body.append(h('div', { class: 'popover__section' },
        h('button', { class: 'btn btn--sm btn--ghost', onclick: () => { popover.close(); openEmojiUpload(); } }, icon('plus', 15), 'Upload a custom emoji')));
    }
  };

  tabEmoji.addEventListener('click', () => { tab = 'emoji'; tabEmoji.classList.add('active'); tabCustom.classList.remove('active'); render(); });
  tabCustom.addEventListener('click', () => { tab = 'custom'; tabCustom.classList.add('active'); tabEmoji.classList.remove('active'); render(); });
  search.addEventListener('input', debounce(render, 120));
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      const first = body.querySelector('.emoji-btn');
      first?.click();
    }
  });
  render();
  const popover = openPopover(anchor, wrap);
  setTimeout(() => search.focus(), 30);
  return popover;
}

export function openReactionPicker(anchor, message, onReact) {
  const quick = h('div', { class: 'quick-reactions' });
  for (const emoji of ['❤️', '😂', '👍', '😮', '😢', '🎉']) {
    quick.append(h('button', {
      type: 'button', title: emoji,
      onclick: () => { onReact(emoji); popover.close(); },
    }, emoji));
  }
  const more = h('button', { class: 'btn btn--sm btn--ghost', style: { margin: '0 8px 8px' } }, icon('smile', 15), 'More reactions');
  more.addEventListener('click', () => {
    const rect = more.getBoundingClientRect();
    const fake = { getBoundingClientRect: () => rect, contains: () => false };
    popover.close();
    openEmojiPicker(fake, (emoji) => onReact(emoji), { allowUpload: false });
  });
  const wrap = h('div', {}, quick, more);
  const popover = openPopover(anchor, wrap, { placement: 'top' });
  return popover;
}

export function openStickerPicker(anchor, onPick) {
  const packs = state.stickerPacks;
  if (!packs.length) {
    const wrap = h('div', { class: 'popover__empty' }, 'Sticker packs are loading…');
    return openPopover(anchor, wrap);
  }
  let active = packs[0].id;
  const tabs = h('div', { class: 'pack-tabs' });
  const body = h('div', { class: 'popover__body' });
  const render = () => {
    body.replaceChildren();
    const pack = packs.find((entry) => entry.id === active) || packs[0];
    const grid = h('div', { class: 'sticker-grid' });
    for (const sticker of pack.stickers) {
      grid.append(h('button', {
        class: 'sticker-btn', type: 'button', title: sticker.label,
        onclick: () => { onPick({ packId: pack.id, stickerId: sticker.id }); popover.close(); },
      }, h('img', { src: sticker.file, alt: sticker.label, loading: 'lazy' })));
    }
    body.append(grid);
  };
  for (const pack of packs) {
    const tab = h('button', { class: `pack-tab${pack.id === active ? ' active' : ''}` }, pack.name);
    tab.addEventListener('click', () => {
      active = pack.id;
      for (const child of tabs.children) child.classList.toggle('active', child === tab);
      render();
    });
    tabs.append(tab);
  }
  render();
  const wrap = h('div', { class: 'popover__stack' }, tabs, body);
  const popover = openPopover(anchor, wrap);
  return popover;
}

export function openGifPicker(anchor, onPick) {
  const body = h('div', { class: 'popover__body' });
  const search = h('input', { class: 'input', placeholder: 'Search GIFs', type: 'search' });
  const searchWrap = h('div', { class: 'popover__search' }, search);
  const uploadInput = h('input', { type: 'file', accept: 'image/gif', style: { display: 'none' } });
  const uploadBtn = h('button', { class: 'btn btn--sm btn--ghost' }, icon('upload', 15), 'Upload a GIF');
  uploadBtn.addEventListener('click', () => uploadInput.click());
  uploadInput.addEventListener('change', async () => {
    const file = uploadInput.files?.[0];
    if (!file) return;
    try {
      uploadBtn.disabled = true;
      const result = await api.upload(file);
      onPick({ url: result.url, width: 0, height: 0, title: file.name });
      popover.close();
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      uploadBtn.disabled = false;
    }
  });

  const urlInput = h('input', { class: 'input', placeholder: '…or paste a GIF / image link', type: 'url' });
  const useLink = h('button', { class: 'btn btn--sm btn--ghost' }, 'Use link');
  useLink.addEventListener('click', () => {
    const value = urlInput.value.trim();
    if (!/^https?:\/\//i.test(value)) { toast('Paste a full https:// link', 'error'); return; }
    onPick({ url: value, width: 0, height: 0, title: '' });
    popover.close();
  });

  const grid = h('div', { class: 'gif-grid' });
  const status = h('div', { class: 'popover__empty' });
  const load = async (query = '') => {
    status.textContent = 'Loading…';
    grid.replaceChildren();
    try {
      const data = await api.get(`/api/gifs?q=${encodeURIComponent(query)}`);
      if (data.error) { status.textContent = data.error; return; }
      status.textContent = data.items.length ? '' : (query ? 'No GIFs found.' : 'No GIFs to show right now.');
      for (const gif of data.items) {
        const label = gif.title || 'GIF';
        grid.append(h('button', {
          class: 'gif-btn', type: 'button', title: gif.uploader ? `${label} · ${gif.uploader}` : label,
          onclick: () => {
            onPick({ url: gif.url, width: gif.width, height: gif.height, title: gif.title || '' });
            popover.close();
          },
        }, h('img', { src: gif.url, alt: label, loading: 'lazy' })));
      }
    } catch {
      status.textContent = 'GIF search is unavailable right now.';
    }
  };
  search.addEventListener('input', debounce(() => load(search.value.trim()), 300));
  load('');

  body.append(grid, status);
  const foot = h('div', { class: 'popover__section', style: { borderTop: '1px solid var(--line)' } },
    h('div', { class: 'row' }, urlInput, useLink), uploadBtn);
  urlInput.style.flex = '1';
  urlInput.style.minWidth = '0';
  const wrap = h('div', { class: 'popover__stack' }, searchWrap, body, foot);
  const popover = openPopover(anchor, wrap);
  setTimeout(() => search.focus(), 30);
  return popover;
}

export function openAttachMenu(anchor, { onImage, onFile }) {
  const imageInput = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
  const fileInput = h('input', { type: 'file', style: { display: 'none' } });
  imageInput.addEventListener('change', () => { if (imageInput.files?.[0]) onImage(imageInput.files[0]); popover.close(); });
  fileInput.addEventListener('change', () => { if (fileInput.files?.[0]) onFile(fileInput.files[0]); popover.close(); });
  const wrap = h('div', { class: 'popover__section' },
    h('button', { class: 'btn btn--sm btn--ghost', onclick: () => imageInput.click() }, icon('image', 16), 'Photo'),
    h('button', { class: 'btn btn--sm btn--ghost', onclick: () => fileInput.click() }, icon('file', 16), 'File'),
    imageInput, fileInput);
  const popover = openPopover(anchor, wrap);
  return popover;
}

export function openEmojiUpload() {
  const name = h('input', { class: 'input', placeholder: 'e.g. party_parrot', maxlength: 24 });
  const file = h('input', { class: 'input', type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp' });
  const preview = h('div', { class: 'row', style: { minHeight: '44px' } });
  const error = h('div', { class: 'error-text' });
  file.addEventListener('change', () => {
    preview.replaceChildren();
    const chosen = file.files?.[0];
    if (!chosen) return;
    const img = h('img', {
      src: URL.createObjectURL(chosen), alt: 'Preview',
      style: { width: '40px', height: '40px', borderRadius: '8px', objectFit: 'contain' },
    });
    preview.append(img, h('span', { class: 'small muted' }, chosen.name));
  });
  const form = h('div', { class: 'form-grid' },
    h('div', { class: 'field' }, h('label', {}, 'Name'), name,
      h('div', { class: 'hint' }, 'Used as :name: in messages. 2-24 characters, a-z, 0-9, underscore.')),
    h('div', { class: 'field' }, h('label', {}, 'Image'), file),
    preview, error);
  const cancel = h('button', { class: 'btn' }, 'Cancel');
  const save = h('button', { class: 'btn btn--primary' }, 'Upload emoji');
  const modal = openModal({ title: 'New custom emoji', body: form, footer: [cancel, save], small: true });
  cancel.addEventListener('click', () => modal.close());
  save.addEventListener('click', async () => {
    error.textContent = '';
    const emojiName = name.value.trim().toLowerCase();
    if (!/^[a-z0-9_]{2,24}$/.test(emojiName)) {
      error.textContent = 'Names are 2-24 characters: a-z, 0-9, underscore.';
      return;
    }
    if (!file.files?.[0]) {
      error.textContent = 'Choose an image first.';
      return;
    }
    save.disabled = true;
    save.textContent = 'Uploading…';
    try {
      const uploaded = await api.upload(file.files[0]);
      await api.post('/api/emojis', { name: emojiName, url: uploaded.url });
      const data = await api.get('/api/emojis');
      setEmojis(data.emojis);
      toast(`:${emojiName}: added`, 'success');
      modal.close();
    } catch (uploadError) {
      error.textContent = uploadError.message;
    } finally {
      save.disabled = false;
      save.textContent = 'Upload emoji';
    }
  });
  setTimeout(() => name.focus(), 40);
  return modal;
}
