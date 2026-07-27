# 3000 Athletes — shared scoreboard server

A small Node.js server that hosts the live, shared athlete-naming scoreboard.
Everyone who opens the page in a browser sees the same list update in real
time (via WebSocket), and the server verifies each name against Wikidata
before accepting it (no API key needed — Wikidata's API is free and public).

## Requirements

- **Node.js 18 or newer** (needs the built-in `fetch`; check with `node -v`)

## 1. Install

```bash
cd server
npm install
```

This installs `express` (web server), `ws` (WebSocket live sync), and `pg`
(PostgreSQL persistence for Railway).

## 2. Run

```bash
npm start
```

You should see:

```
Athlete quiz server running at http://localhost:3000
```

Open that URL in your browser. The list is stored in `data.json` next to
`server.js`, so it survives a server restart. Delete that file (or use the
"Reset session" button on the page) to start over.

## 3. Let your friends connect

**Option A — same Wi-Fi / local network (easiest for an in-person quiz):**

1. Find your computer's local IP address:
   - macOS: `ipconfig getifaddr en0` (or check System Settings → Wi-Fi → Details)
   - Windows: `ipconfig` → look for "IPv4 Address"
2. Everyone on the same network visits `http://YOUR_LOCAL_IP:3000` — e.g.
   `http://192.168.1.42:3000`
3. Make sure your firewall allows incoming connections on port 3000.

**Option B — friends not on the same network:**

Use a tunneling tool to get a temporary public URL without deploying anywhere:

```bash
npx ngrok http 3000
```

This prints a public `https://...ngrok...` URL you can share. Free ngrok
URLs are temporary and reset each time you restart it.

**Option C — deploy properly (if you want a stable, always-on link):**

Any small Node hosting service works — e.g. Railway, Render, or Fly.io all
have free/cheap tiers. The steps are roughly:

1. Push this `server/` folder to a GitHub repo.
2. Create a new service on the host, point it at the repo.
3. Set the start command to `npm start` (already in `package.json`).
4. Node version: 18+.

For a durable Railway deployment, add a **PostgreSQL** service to the Railway
project and set the application variable `DATABASE_URL` to the database's
connection URL (Railway can reference the PostgreSQL service variable). The
server automatically creates its `game_state` table and stores the entire
shared game there. Railway provides `PORT` automatically.

When `DATABASE_URL` is not configured, local development falls back to
`data.json`. This is convenient locally but is not durable on Railway: its
filesystem may be replaced on redeploy.

## How verification works

For each name, the server:

1. Searches Wikidata for matching entities.
2. Checks if the top matches have a `sport` property (Wikidata property
   `P641`), or an English description that reads like a sport role (e.g.
   "Czech ice hockey player").
3. If verified, resolves the sport name for grouping and adds the entry.
4. If nothing matches as an athlete, the name is rejected. There is no manual
   bypass, so all names on the shared board are Wikidata-verified.

Duplicate names are blocked using a normalized comparison (case, accents,
and spacing ignored), checked server-side so simultaneous submissions from
different people can't both slip through.

## Files

```
server/
├── package.json     - dependencies + start script
├── server.js         - Express + WebSocket server, shared state, Wikidata calls
├── data.json          - local development list (PostgreSQL is used on Railway)
├── src/store.js        - JSON/PostgreSQL persistence adapter
├── src/summaries.js    - tested summary aggregation
├── public/
│   ├── index.html    - the frontend everyone sees and uses
│   └── summaries.js  - browser summary aggregation
└── README.md          - this file
```
