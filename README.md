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
| `BASE_URL` | derived from requests | Public URL used in invite links and emails |
| `ALLOW_REGISTRATION` | `1` | Set to `0` to close signups after creating your accounts |
| `SESSION_TTL_DAYS` | `30` | How long a signed-in session lasts |
| `COOKIE_SECURE` | off | Set to `1` when serving over HTTPS behind a proxy |
| `TLS_CERT` / `TLS_KEY` | — | Paths to a certificate and key; the server then speaks HTTPS/WSS itself |
| `ROTUR_APP_ID` | — | Enables one-click Rotur OAuth account linking |
| `GIPHY_API_KEY` | — | Enables GIF search (without it, users can upload or paste GIF links) |
| `RESEND_API_KEY` / `MAIL_FROM` | — | Sends email verification codes through Resend |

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

## Optional integrations

- **GIF search** — create a Giphy API key and start with `GIPHY_API_KEY=...`.
  Without a key the picker falls back to uploading a GIF or pasting a link.
- **Email codes** — sign up at Resend, verify a sending domain, then set
  `RESEND_API_KEY` and `MAIL_FROM`. Without it, verification codes are printed
  in the server log and shown in the app for local testing.
- **Rotur linking** — register an app at <https://rotur.dev> and set
  `ROTUR_APP_ID` to enable the OAuth button. Without it, users can still link a
  Rotur account by putting the generated code in their Rotur profile bio.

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
- Sticker packs, custom emoji libraries, GIF uploads and drag-and-drop attachments
- Typing indicators, presence, unread badges, mute, notification sounds and titles
- Session management, password change, email verification and Rotur linking
- Installable PWA with an offline shell and a mobile drawer layout
