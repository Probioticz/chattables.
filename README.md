# chattables.

A simple-looking, heavy-featured messenger: end-to-end encrypted chats over
WebSockets, groups up to 1,024 people, stickers, GIFs, custom emojis, invite
links, reactions, replies, pins, message edits, read receipts and typing
indicators. Server-side it is a small Node app with SQLite storage; the client
is plain ES modules with no build step.

## Requirements

- Node.js **22.5 or newer** (the server uses the built-in `node:sqlite`)
- A modern browser (WebCrypto is required, so serve over HTTPS or use `localhost`)

## Quick start

```bash
git clone https://github.com/Probioticz/chattables..git
cd chattables.
npm install
npm start
```

Open <http://localhost:12000> and create the first account. That is the whole
setup: no external database, no build step, no config file.

For development with auto-restart:

```bash
npm run dev
```

## Where data lives

Everything is written to `./data`:

- `data/chattables.db` — SQLite database (users, sessions, conversations, messages)
- `data/uploads/` — uploaded images, GIFs and custom emojis

Back up that directory and you have backed up the server. Point `DATA_DIR`
somewhere else (for example a mounted volume) to move it.

Message bodies are stored encrypted; the server never holds the private keys.
Losing a user's password means losing their ability to decrypt on a new device —
there is no server-side key escrow.

## Configuration

All configuration is environment variables; every one of them is optional.

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `12000` | HTTP/WebSocket port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATA_DIR` | `./data` | SQLite file and uploads |
| `BASE_URL` | derived from requests | Public URL used in invite links |
| `ALLOW_REGISTRATION` | `1` | Set to `0` to close signups after creating your accounts |
| `SESSION_TTL_DAYS` | `30` | How long a signed-in session lasts |
| `COOKIE_SECURE` | off | Set to `1` when serving over HTTPS behind a proxy |
| `TLS_CERT` / `TLS_KEY` | — | Paths to a certificate and key; the server then speaks HTTPS/WSS itself |
| `GIFS_BASE_URL` | `https://gifs.originchats.com` | GIF service the picker searches |

Example:

```bash
PORT=8080 DATA_DIR=/srv/chattables/data COOKIE_SECURE=1 BASE_URL=https://chat.example.com npm start
```

## Running behind a reverse proxy (recommended)

WebCrypto only works in a secure context, so production needs TLS. Terminate it
in Caddy or nginx and forward both HTTP and the WebSocket upgrade.

Caddy:

```
chat.example.com {
    reverse_proxy 127.0.0.1:12000
}
```

nginx:

```nginx
server {
    listen 443 ssl;
    server_name chat.example.com;

    location / {
        proxy_pass http://127.0.0.1:12000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 1h;
    }
}
```

Run the app with `COOKIE_SECURE=1 BASE_URL=https://chat.example.com` so session
cookies and invite links use the public address.

## GIFs

The picker searches the public [OriginChats](https://originchats.com) GIF
library. No API key is needed: the server proxies requests to
`https://gifs.originchats.com` and only passes image formats through. Point
`GIFS_BASE_URL` at another OriginChats-compatible service if you host your own.

Users can also upload a GIF or paste a direct image link from the same panel.

## Test client

Open `http://localhost:12000/test.html` for a bare-bones page that drives the
same API, WebSocket and crypto code as the real app: sign in or create an
account, start DMs and groups, send text and GIFs, rotate group keys, and flip
**show ciphertext** to see the encrypted envelopes next to the decrypted text.
An event log on the right lists every request, socket frame and crypto step.

It is a debugging aid, not part of the product, and it needs the server running.

## Tests

```bash
npm test
```

The suite boots its own server on a temporary port with a throwaway data
directory, so it never touches your real database.

## Feature tour

- Direct messages and groups up to 1,024 members, with roles, kicks and invite links
- Per-device key pairs, per-conversation group keys, key rotation and safety numbers
- Replies, edits, deletes, reactions, pins, message search and read receipts
- Sticker packs, custom emoji libraries, OriginChats GIF search and drag-and-drop attachments
- Typing indicators, presence, unread badges, mute, notification sounds and titles
- Session management and password change
- Installable PWA with an offline shell and a mobile drawer layout
