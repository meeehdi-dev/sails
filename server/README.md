# Sails server

`pnpm server` (or `node server/main.ts`, Node >= 26). Config via env:

| Var               | Default            | Meaning                                                   |
| ----------------- | ------------------ | --------------------------------------------------------- |
| `PORT`            | `8787`             | listen port                                               |
| `DB_PATH`         | `./data/sails.db`  | SQLite file (schema versioned with `PRAGMA user_version`) |
| `ALLOWED_ORIGINS` | empty              | comma-separated CORS/WS origins; `*` allows any           |
| `TRUST_PROXY`     | unset              | `1` = take the client IP from `CF-Connecting-IP`          |
| `BACKUP_DIR`      | `<DB dir>/backups` | daily `VACUUM INTO` snapshots; `off` disables             |
| `BACKUP_KEEP`     | `7`                | snapshots kept                                            |

## Client IP, `TRUST_PROXY` and rate limits

Per-IP rate limits and WebSocket connection caps key on the client IP. Behind a reverse proxy the socket address is the proxy's, so every player would share one bucket.

- **`TRUST_PROXY=1` (Cloudflare → Traefik → container):** the client IP is `CF-Connecting-IP` when it is a valid IP, else the socket address. `X-Forwarded-For` is never read. Cloudflare overwrites any client-sent `CF-Connecting-IP`, so this is safe only while the container is reachable through Cloudflare alone (no public origin port, no direct hits on the Traefik host); otherwise anyone can forge the header.
- **No proxy:** leave `TRUST_PROXY` unset.

## SQLite, backups and processes

- WAL mode and `busy_timeout = 5000`. Migrations run in one `BEGIN IMMEDIATE` transaction that re-reads `user_version`, so the old and new container of a rolling deploy can open the same file safely.
- **D1 migration (rolling deploy):** drops `lanterns`, `sky_finds`, `bottles` and rebuilds `players` (SQLite cannot `DROP COLUMN` a UNIQUE column) with `recovery_hash` kept as a nullable, non-unique, unused column. The previous container still inserts `recovery_hash`, so its registrations keep working while it drains; any old code touching the dropped tables (lantern, bottle, sky routes) errors until it stops. Drop the column in a later release once no old container runs. The migration is not reversible, and the boot backup runs _after_ migrating, so the pre-migration copy is the previous daily snapshot: take a manual snapshot first. **Deploy order:** D1 must ship in a later deploy than S0, because the old `origin/main` container runs hourly prunes on the dropped tables. Before deploying, run `PRAGMA foreign_key_check` on the latest backup.
- **In-memory state is per process:** WebSocket presence/positions and all rate limiters reset on restart, and during a rolling deploy two processes briefly each hold half the players. Clients reconnect with backoff and re-authenticate on their own.
- **Backups:** at boot (if today's UTC snapshot is missing) and every 24 h, `VACUUM INTO <BACKUP_DIR>/sails-YYYYMMDD.db`; the newest `BACKUP_KEEP` are kept. Failures are logged (`backup failed`), never fatal. Coolify does not back up volumes, and these copies live on the **same volume**, so they only cover corruption or bad writes, not loss of the volume or host. Copy them off-host.

## Dev: Vite proxy and WebSocket origin

`pnpm dev` proxies `/v1` and `/ws` to 8787 (`vite.config.ts`). The `/ws` proxy sets `changeOrigin` and `rewriteWsOrigin`, so `Origin` and `Host` both name the server and the handshake passes the server's same-origin rule (a WebSocket whose `Origin` host equals its `Host` is allowed even when `ALLOWED_ORIGINS` is empty). `ALLOWED_ORIGINS` stays empty in dev. WebSocket close codes: `4401` bad token (the client must re-authenticate), `4408` auth timeout (the client just reconnects).

## Cairns

Every city island with a dock has one cairn (`:id` is the island id, URL-encoded; anything else is 404 on GET, 422 on POST).

- `GET /v1/cairns/:id` (token optional): `{ total, stones }`. `total` counts every stone ever placed (the founding stone excluded); `stones` is the newest 500, oldest first, each `{ id, by, at, you }` with `by` the placer's current name, `at` rounded to the day and `you` true for your own. The client draws all `total` stones and shows the older ones unnamed.
- `POST /v1/cairns/:id/stones {id}` (token): the id is client-made (`[A-Za-z0-9_-]{8,40}`). Returns `{ seq }`; `seq` is global and autoincrement, and the stack order is `seq` order.
- **Rule:** nobody places two stones in a row on one cairn (another player's stone in between is enough). Retrying the same id by the same player returns the same `seq` with 200.
- **Rate limit:** burst 5, then one per 20 s, per player (every POST counts, refused ones too); 429 with `Retry-After`.
- **409 meanings:** `Not twice in a row` (you placed the last stone: the client drops its stone and says so) or `Id taken` (the stone id belongs to someone else or another cairn: dropped silently). 422: bad id or unknown cairn (dropped silently).
- **Atomicity:** the "last stone" check and the insert are two statements, safe because the server is a single process and `node:sqlite` calls are synchronous (no `await` between them). Running several processes needs a transaction or a conditional insert first.

## Map record: visits, discoveries, live announcements

Strictly online: the server is the only record of discoveries, charts and stamps; the client keeps what it is told in memory and stores nothing (offline shows and records nothing; nothing is queued).

- `POST /v1/visits {kind, key}` (token): `kind` is `visit` (a city, key = island id), `sight` (a city with a lighthouse) or `festival` (key = `theme:cityId`, only while that theme celebrates). The key is checked against the shared generator (422 otherwise). `festival` also needs a fresh position within 1.5 km (403). `pass` and `secret` are gone (422). Returns `{isNew, stamp, first, you}`; `stamp` is `{kind, key, at, hour, moon}` with the **server's** time and world-clock hour/moon (the stamp, kept once per player and place). `visit` claims the island's first discovery (`first` = who found it first; `sight` claims nothing). Rate limit: burst 20 then 0.5/s with a nearby position, burst 10 then 1/20 s without one.
- `GET /v1/visits` (token): `{visits}`, the player's own record, oldest first (stamps and chart marks derive from it).
- `GET /v1/charts?cells=cx:cz,...` or `?recent=1` (newest 400 discoveries anywhere): everyone's first discoveries `{id, name, at (day), you}`. Names of cities are generated from the seed on the client; players never name islands.
- WebSocket `{t:'found', id, by, at, notify}` goes to every other connected player on a **first** discovery (map update always). `notify` (pop-up "Ada discovered Mossbottom") is true only for cities, at most 3 per discoverer then 1/min, and 4 per server then 1 per 5 s; the rest update the map quietly. Clients also refetch charts around the boat every 2 min.
- Migration V1 (user_version 18) adds `visits`; V4 (user_version 21) deletes pass and secret records and the plain-island discoveries. `POST /v1/discoveries` is gone (410). The prod DB is wiped on deploy, so there is no import of old data.

## World epoch (DB wipe resets everyone)

Migration V3 adds `meta` and `openDb` inserts a random `epoch` once, when the DB is created: it is stable across restarts and new only after a wipe. `GET /v1/time` returns `{now, epoch}` (old clients ignore the extra field). Positions live in each player's browser, so the client keeps the last seen epoch in `localStorage` (`sails:epoch`); when the server's differs it drops the saved position, the cairn stones and queued posts and the profile token (the name stays; settings and plant are kept), then reloads on a fresh random start and says "The sea has been reset. A fresh start." So **wiping the DB now also resets everyone's position on their next online visit**. A browser with no stored epoch and no saved world or cairn data (a fresh visitor) only stores it; one that has a save but never saw an epoch (a pre-epoch player) is reset once, which is how the first epoch deploy resets everyone.

**Wipe procedure:** stop the API container, delete `sails.db*` (`sails.db`, `-wal`, `-shm`) from the data volume, then start it. Do not wipe during a rolling deploy: the old container would still hold or recreate the old file, and the two would disagree on the epoch.

## Removed routes

`/v1/lanterns`, `/v1/bottles`, `/v1/sky`, `/v1/fish` and `/v1/catches` answer a final 410 (old clients drop their queued entries). Their tables (`lanterns`, `sky_finds`, `bottles`, `catches`, `fish_stats`) are dropped by migration D1 (user_version 17), so deploy it only after the S0 release that stopped using them is live.

## Deploy (Coolify)

Two apps from this repo, both Dockerfile build pack, base directory `/`. Path: Cloudflare (proxied) → Traefik → container, port 3000.

Checklist for Mehdi:

- [ ] **API app:** Dockerfile `/Dockerfile`, domain `https://sails-api.meeehdi.dev`, port 3000 (serves `/v1/*`, `/ws`, `/healthz`).
  - [ ] Persistent volume mounted at `/app/data` (owned by user `node`; holds the DB and `backups/`).
  - [ ] Runtime env: `ALLOWED_ORIGINS=https://sails.meeehdi.dev`, `TRUST_PROXY=1`. `PORT=3000` and `DB_PATH=/app/data/sails.db` are baked into the image. Optional: `BACKUP_KEEP`, `BACKUP_DIR`.
  - [ ] Healthcheck on: the image's own `HEALTHCHECK` hits `http://127.0.0.1:3000/healthz` (use `127.0.0.1`, not `localhost`, which may resolve to IPv6). Rolling deploys need it.
  - [ ] Keep Cloudflare proxying on and the origin reachable only through it (see `TRUST_PROXY` above).
- [ ] **Web app:** Dockerfile `/Dockerfile.web`, domain `https://sails.meeehdi.dev`, port 3000.
  - [ ] **Build-time** variable `VITE_SERVER_URL=https://sails-api.meeehdi.dev` (client then uses `https://sails-api.meeehdi.dev/v1/...` and `wss://sails-api.meeehdi.dev/ws`). Changing it needs a rebuild.
  - [ ] **Game assets (decide):** `public/assets` (~70 MB, 106 audio/model files) is git-ignored and `pnpm assets` needs blender, ffmpeg and git-ignored downloads, so a git build has none. Options: (a) `tar -czf assets.tgz -C public/assets .`, host it privately/on R2, set build arg `ASSETS_URL` (implemented in `Dockerfile.web`; build args end up in the build cache and image history, so use a stable private URL, not a signed one, or accept that exposure); (b) commit `public/assets` (adds ~70 MB to git history; consider Git LFS); (c) serve them from R2/CDN and point the catalog URLs there. Without one, the site loads but models/audio 404.
- [ ] **After deploying:** open the site, confirm a `wss://sails-api.meeehdi.dev/ws` connection survives more than 2 minutes (Cloudflare/Traefik idle timeouts; the server pings, the client reconnects if not), and that `GET /healthz` is 200.
- [ ] **Backups:** check `/app/data/backups` fills daily, and set up an off-host copy.
