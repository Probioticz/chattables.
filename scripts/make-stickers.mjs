import fs from 'node:fs';
import path from 'node:path';

const outDir = path.join(process.cwd(), 'public', 'assets', 'stickers');
fs.mkdirSync(outDir, { recursive: true });

const eye = {
  dot: (x, y) => `<circle cx="${x}" cy="${y}" r="5" fill="#26262b"/>`,
  happy: (x, y) => `<path d="M${x - 8} ${y + 1}q8-11 16 0" fill="none" stroke="#26262b" stroke-width="4.5" stroke-linecap="round"/>`,
  wide: (x, y) => `<circle cx="${x}" cy="${y}" r="8.5" fill="#fff" stroke="#26262b" stroke-width="3"/><circle cx="${x + 1}" cy="${y + 1}" r="3.6" fill="#26262b"/>`,
  wink: (x, y) => `<path d="M${x - 7} ${y}q7-7 14 0" fill="none" stroke="#26262b" stroke-width="4" stroke-linecap="round"/>`,
  heart: (x, y) => `<path d="M${x} ${y + 7}c-9-7-12-12-8-16 3-3 7-2 8 1 1-3 5-4 8-1 4 4 1 9-8 16z" fill="#f2607d"/>`,
  sleepy: (x, y) => `<path d="M${x - 8} ${y}q8 6 16 0" fill="none" stroke="#26262b" stroke-width="4" stroke-linecap="round"/>`,
};

const mouth = {
  smile: () => '<path d="M68 99q12 12 24 0" fill="none" stroke="#26262b" stroke-width="4" stroke-linecap="round"/>',
  grin: () => '<path d="M66 96q14 18 28 0z" fill="#26262b"/><path d="M74 105q6 5 12 0z" fill="#f2607d"/>',
  open: () => '<ellipse cx="80" cy="102" rx="9" ry="11" fill="#26262b"/><ellipse cx="80" cy="106" rx="5.5" ry="5" fill="#f2607d"/>',
  flat: () => '<path d="M70 102h20" stroke="#26262b" stroke-width="4" stroke-linecap="round"/>',
  wave: () => '<path d="M68 101q6-6 12 0t12 0" fill="none" stroke="#26262b" stroke-width="4" stroke-linecap="round"/>',
  o: () => '<circle cx="80" cy="102" r="6.5" fill="none" stroke="#26262b" stroke-width="4"/>',
  sad: () => '<path d="M68 106q12-11 24 0" fill="none" stroke="#26262b" stroke-width="4" stroke-linecap="round"/>',
};

const extra = {
  none: () => '',
  hearts: () => '<path d="M126 34c-8-6-11-10-8-14 3-3 6-1 8 2 2-3 5-5 8-2 3 4 0 8-8 14z" fill="#f2607d"/><path d="M36 42c-5-4-7-6-5-9 2-2 4-1 5 1 1-2 3-3 5-1 2 3 0 5-5 9z" fill="#ff9ab0"/>',
  sparkles: () => '<path d="M128 44l4 10 10 4-10 4-4 10-4-10-10-4 10-4z" fill="#ffd166"/><path d="M36 52l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="#fff3c4"/>',
  tears: () => '<path d="M52 92c-4 7-6 10-6 13a6 6 0 0012 0c0-3-2-6-6-13z" fill="#6cc4f5"/><path d="M108 92c-4 7-6 10-6 13a6 6 0 0012 0c0-3-2-6-6-13z" fill="#6cc4f5"/>',
  zzz: () => '<text x="112" y="52" font-family="system-ui,sans-serif" font-size="22" font-weight="700" fill="#5b5b6b">z</text><text x="126" y="38" font-family="system-ui,sans-serif" font-size="15" font-weight="700" fill="#5b5b6b">z</text>',
  sweat: () => '<path d="M120 60c-5 8-7 12-7 15a7 7 0 0014 0c0-3-2-7-7-15z" fill="#6cc4f5"/>',
  fire: () => '<path d="M80 132c-14-8-18-20-12-30 3 6 7 8 9 5 3-5-4-12 2-22 9 7 15 18 13 28-1 5-4 8-7 10 8-1 12-6 13-12 5 9 0 18-8 22-3 2-7 3-10 3z" fill="#ff9f43" opacity="0.9"/>',
  star: () => '<path d="M80 24l6 14 15 2-11 11 3 15-13-8-13 8 3-15-11-11 15-2z" fill="#ffd166"/>',
  crown: () => '<path d="M50 48l10 10 20-16 20 16 10-10-4 24H54z" fill="#ffd166" stroke="#e0a92f" stroke-width="2"/>',
  note: () => '<text x="118" y="56" font-family="system-ui,sans-serif" font-size="28" fill="#7b7bf0">♪</text>',
};

function sticker({ id, bg, eyes = 'dot', m = 'smile', blush = true, fx = 'none', tilt = 0, body = '#ffffff' }) {
  const ex = extra[fx] ? extra[fx]() : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" width="160" height="160" role="img">
<defs><linearGradient id="bg-${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg[0]}"/><stop offset="1" stop-color="${bg[1]}"/></linearGradient></defs>
<rect width="160" height="160" rx="38" fill="url(#bg-${id})"/>
<g transform="rotate(${tilt} 80 84)">
<path d="M80 34c27 0 47 19 47 45s-20 45-47 45S33 105 33 79s20-45 47-45z" fill="${body}" opacity="0.97"/>
${blush ? '<ellipse cx="56" cy="92" rx="9" ry="5" fill="#ff9ab0" opacity="0.55"/><ellipse cx="104" cy="92" rx="9" ry="5" fill="#ff9ab0" opacity="0.55"/>' : ''}
${eye[eyes](63, 78)}
${eye[eyes === 'wink' ? 'dot' : eyes](97, 78)}
${mouth[m]()}
</g>
${ex}
</svg>`;
}

const packs = [
  {
    id: 'blobs', name: 'Blobs', stickers: [
      { id: 'hello', label: 'hello', bg: ['#ffd6e0', '#ff9fbc'], eyes: 'happy', m: 'wave', tilt: -4 },
      { id: 'love', label: 'love', bg: ['#ffe0e9', '#ffb3c7'], eyes: 'heart', m: 'grin', fx: 'hearts' },
      { id: 'laugh', label: 'laughing', bg: ['#fff3c4', '#ffd166'], eyes: 'happy', m: 'open', tilt: 3 },
      { id: 'cool', label: 'cool', bg: ['#d9f0ff', '#8fd3ff'], eyes: 'dot', m: 'smile', tilt: -2, fx: 'star' },
      { id: 'cry', label: 'crying', bg: ['#e3e9ff', '#b9c6ff'], eyes: 'sleepy', m: 'sad', fx: 'tears' },
      { id: 'sleepy', label: 'sleepy', bg: ['#e8e0ff', '#c3b5ff'], eyes: 'sleepy', m: 'o', fx: 'zzz' },
      { id: 'wow', label: 'wow', bg: ['#e0f7ef', '#9ee6cc'], eyes: 'wide', m: 'o', tilt: 2 },
      { id: 'party', label: 'party', bg: ['#ffe6cc', '#ffc078'], eyes: 'happy', m: 'grin', fx: 'sparkles' },
    ],
  },
  {
    id: 'reactions', name: 'Reactions', stickers: [
      { id: 'yes', label: 'yes!', bg: ['#d8f5d0', '#8fe08a'], eyes: 'happy', m: 'grin', fx: 'sparkles' },
      { id: 'no', label: 'nope', bg: ['#ffd9d9', '#ff9b9b'], eyes: 'dot', m: 'flat', tilt: -6 },
      { id: 'thanks', label: 'thanks', bg: ['#ffe8f0', '#ffc0d6'], eyes: 'happy', m: 'smile', fx: 'hearts' },
      { id: 'please', label: 'please', bg: ['#e6f0ff', '#a9c9ff'], eyes: 'wide', m: 'o', fx: 'sweat' },
      { id: 'oops', label: 'oops', bg: ['#ffe9d6', '#ffc39b'], eyes: 'wide', m: 'wave', fx: 'sweat', tilt: 4 },
      { id: 'hype', label: 'hype', bg: ['#fff0c2', '#ffd45e'], eyes: 'happy', m: 'open', fx: 'fire' },
      { id: 'bruh', label: 'bruh', bg: ['#e4e4ef', '#bfbfd4'], eyes: 'dot', m: 'flat', tilt: -3 },
      { id: 'king', label: 'king', bg: ['#ffeec2', '#ffd166'], eyes: 'happy', m: 'smile', fx: 'crown' },
    ],
  },
  {
    id: 'cozy', name: 'Cozy', stickers: [
      { id: 'coffee', label: 'coffee', bg: ['#efe3d6', '#d7bfa8'], eyes: 'sleepy', m: 'smile', tilt: 2 },
      { id: 'music', label: 'music', bg: ['#e8e4ff', '#beb4ff'], eyes: 'happy', m: 'wave', fx: 'note' },
      { id: 'rain', label: 'rainy day', bg: ['#dfeaf7', '#a8c6e8'], eyes: 'sleepy', m: 'smile', fx: 'tears' },
      { id: 'sun', label: 'sunny', bg: ['#fff4cf', '#ffdc7a'], eyes: 'happy', m: 'grin', fx: 'sparkles' },
      { id: 'star', label: 'starry', bg: ['#e6e2ff', '#b3a9ff'], eyes: 'happy', m: 'smile', fx: 'star' },
      { id: 'shy', label: 'shy', bg: ['#ffe3ee', '#ffb3d1'], eyes: 'wink', m: 'smile', fx: 'hearts' },
      { id: 'sad', label: 'sad', bg: ['#e6eefc', '#b8c9ea'], eyes: 'sleepy', m: 'sad', fx: 'tears', tilt: -2 },
      { id: 'zen', label: 'zen', bg: ['#dff3e8', '#a6dcc0'], eyes: 'happy', m: 'smile', fx: 'none', tilt: 1 },
    ],
  },
];

const manifest = { packs: [] };
for (const pack of packs) {
  const stickers = [];
  for (const item of pack.stickers) {
    const file = `${pack.id}-${item.id}.svg`;
    fs.writeFileSync(path.join(outDir, file), sticker({ ...item, id: `${pack.id}-${item.id}` }), 'utf8');
    stickers.push({ id: item.id, label: item.label, file: `/assets/stickers/${file}` });
  }
  manifest.packs.push({ id: pack.id, name: pack.name, stickers });
}
fs.writeFileSync(path.join(process.cwd(), 'public', 'assets', 'stickers.json'), JSON.stringify(manifest, null, 2), 'utf8');
console.log(`wrote ${manifest.packs.reduce((n, p) => n + p.stickers.length, 0)} stickers`);
