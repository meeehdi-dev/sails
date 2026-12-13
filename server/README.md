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
- **In-memory state is per process:** WebSocket presence/positions and all rate limiters reset on restart, and during a rolling deploy two processes briefly each hold half the players. Clients reconnect with backoff and re-authenticate on their own.
- **Backups:** at boot (if today's UTC snapshot is missing) and every 24 h, `VACUUM INTO <BACKUP_DIR>/sails-YYYYMMDD.db`; the newest `BACKUP_KEEP` are kept. Failures are logged (`backup failed`), never fatal. Coolify does not back up volumes, and these copies live on the **same volume**, so they only cover corruption or bad writes, not loss of the volume or host. Copy them off-host.

## Dev: Vite proxy and WebSocket origin

`pnpm dev` proxies `/v1` and `/ws` to 8787 (`vite.config.ts`). The `/ws` proxy sets `changeOrigin` and `rewriteWsOrigin`, so `Origin` and `Host` both name the server and the handshake passes the server's same-origin rule (a WebSocket whose `Origin` host equals its `Host` is allowed even when `ALLOWED_ORIGINS` is empty). `ALLOWED_ORIGINS` stays empty in dev. WebSocket close codes: `4401` bad token (the client must re-authenticate), `4408` auth timeout (the client just reconnects).

## Lanterns

`POST /v1/lanterns` (once per player per in-game night, night only, at an existing dock; the body's `night` must match the receipt night) and `GET /v1/lanterns?cells=` (unexpired, 7 days, bounded). Expired rows are pruned at boot and hourly by `server/main.ts`.

## Cairns

Every city island with a dock has one cairn (`:id` is the island id, URL-encoded; anything else is 404 on GET, 422 on POST).

- `GET /v1/cairns/:id` (token optional): `{ total, stones }`. `total` counts every stone ever placed (the founding stone excluded); `stones` is the newest 500, oldest first, each `{ id, by, at, you }` with `by` the placer's current name, `at` rounded to the day and `you` true for your own. The client draws all `total` stones and shows the older ones unnamed.
- `POST /v1/cairns/:id/stones {id}` (token): the id is client-made (`[A-Za-z0-9_-]{8,40}`). Returns `{ seq }`; `seq` is global and autoincrement, and the stack order is `seq` order.
- **Rule:** nobody places two stones in a row on one cairn (another player's stone in between is enough). Retrying the same id by the same player returns the same `seq` with 200.
- **Rate limit:** burst 5, then one per 20 s, per player (every POST counts, refused ones too); 429 with `Retry-After`.
- **409 meanings:** `Not twice in a row` (you placed the last stone: the client drops its stone and says so) or `Id taken` (the stone id belongs to someone else or another cairn: dropped silently). 422: bad id or unknown cairn (dropped silently).
- **Atomicity:** the "last stone" check and the insert are two statements, safe because the server is a single process and `node:sqlite` calls are synchronous (no `await` between them). Running several processes needs a transaction or a conditional insert first.

## Shared constellations

One sky for everyone. The current constellation `k` is the lowest one without all its stars; a found star shines in every player's sky, and when the last star is found the next constellation begins (no deadline).

- `GET /v1/sky` (token optional): `{ k, found: [{ k, i, by, at, you }], completed: [{ k, name, at, mine }] }`. `found` lists the current constellation's stars (`at` rounded to the day); `completed` lists finished ones, oldest first, with the completion day and how many stars you found (`mine`).
- `POST /v1/sky/stars {k, i, at?}` (token): `{ completed }`. Accepted only for the current `k`, `0 <= i < starCount(k)`, an unfound star. First wins; the finder retrying gets 200.
- **Plausibility:** the star must be the one `twinkleAt` picks (global found mask, shared weather: night and clear sky) at the receipt time, give or take 6 s (`TWINKLE_SLACK_S`). `at` (client find time, at most 7 days back) is used instead of the receipt time so a find made offline and posted later is judged when it happened. Otherwise 422.
- **Rate limit:** burst 5, then one per 20 s, per player (every POST counts); 429 with `Retry-After`.
- **Status codes:** 409 `Already found` (someone else was first: the client keeps the star shining, now under their name, no error shown), 422 (bad `k`/`i`, not the current constellation, not twinkling: dropped).
- **`SKY_DEBUG=1` (dev only):** skips the twinkle, slot and `at`-order checks (bounds, current-k and first-wins still apply). Needed for `?debug&twinkle`, which makes a star twinkle at any hour and weather. Never set it in production.
- **Slots:** one find per 300 s twinkle slot per constellation, for everyone; the twinkle is judged against the found mask as of the slot start (clients do the same), so a find mid-window never changes which star twinkles. `at` must be at most 1 h old and, if older than 10 s, not earlier than the newest stored find. The client sends world time (`Date.now()` plus the clock offset); sessions with `?hour`/`?moon`/`?festival` don't post. `SKY_DEBUG=1` skips the twinkle, slot and `at`-order checks and logs a warning at boot.
- **Single process:** like cairns, the checks and the insert are separate synchronous statements (safe: one process, no `await` between them; `PRIMARY KEY (k, i)` still arbitrates a race). Several processes need one transaction.

## Player bottles

A bottle carries 1 to 3 preset phrase ids (`src/shared/phrases.ts`), so no free text ever reaches the server. Each one is found once.

- `POST /v1/bottles {id, phrases, x, z}` (token): `id` is client-made (`p` + 8-30 of `[a-z0-9]`). Phrases must be known and distinct; the spot must be open water (`clearOfIslands` on the shared world gen, so not on or beside land). Retrying the same id by the same player is 200.
- `GET /v1/bottles?cells=` (token): unfound, unexpired (30 days) bottles of other players in those cells, newest first, at most 50: `{ id, phrases, x, z, by, at }` (`by` is the sender's current name, `at` the day).
- `POST /v1/bottles/:id/found` (token): the first finder wins and the bottle leaves every list. The finder retrying gets 200. 409 `Already found`; 410 unknown or expired (the client drops both); 422 your own bottle. The sender gets nothing back, except `GET /v1/bottles/mine` → `{ thrown, found }` for a quiet "your bottles were found N times" note.
- **Limits:** at most 3 throws per player per rolling 24 h (refused with 409 `Three bottles a day`, final, so a queued throw is dropped rather than retried); burst 5 then one per 60 s on throws and burst 10 then one per 10 s on finds (429 with `Retry-After`). Expired rows are pruned at boot and hourly by `server/main.ts`.
- **Client gating:** throws, fetches and claims run only on the world seed, with saving on, and without `?city`, `?hour`, `?moon`, debug teleports (`?x`, `?z`, `?secret`) or dev seeds. Fetches are at most one per 30 s, failures included. Offline throws and claims wait in the outbox. `?debug&bottlethrow` / `?debug&bottleremote` lift the teleport rule for two-profile tests.
- **Single process:** the claim is one conditional `UPDATE ... WHERE found_by IS NULL`, so it is atomic even with several processes.
- **No proximity check:** a throw or a claim does not have to be near the spot (the server keeps no boat position for it); the daily cap, the rate limits, the open-water rule and first-finder-wins are the only limits. `GET /v1/bottles/mine` also returns `left`, the throws left in the rolling 24 h, so the client can show the cap before a throw is refused.

## Fish: first catch and global counts

- `POST /v1/catches {id, species, size, at?}` (token): `id` is client-made (`[A-Za-z0-9_-]{8,40}`), `species` a known species id (`src/fishing/species.ts`), `size` an integer within the species' cm range. Returns `{ first, count }`: `first` is whether this catch holds the species' first-catch credit, `count` all landed fish of the species. Every landed fish counts, kept or released. Retrying the same id by the same player returns the same `first` but the **current** `count` (it may have grown since).
- `GET /v1/fish` (token optional): `{ fish: [{ id, count, first?, you }] }` for species with catches. `first` is `{ by, at }` (the first catcher's current name, the day) and is absent until someone earned the credit; `you` is true when you hold it. No player ids on the wire.
- **Plausibility:** burst 3, then one per 20 s, per player (every POST counts); 429 with `Retry-After`. `at` (client world time, at most 7 days back) is used instead of receipt time. For **conditional and legend** species the shared state at `at` must allow the species (hour, weather, moon, festival, judged with 30 s slack; any water or theme it allows counts, location is not checked) and `at` must be at most 1 h old; otherwise 422. Common species skip both.
- **Anti-farming (prestige):** the catch always counts, but the **first-catch credit** of a conditional or legend species needs a live WebSocket position (`ctx.positions`, at most 10 min old), and a player earns it for at most one legend per rolling 2 h (judged at `at`). Otherwise the species stays without a first (a later qualifying catch can take it). Commons award the credit freely.
- **Status codes:** 409 `Id taken` (the id belongs to someone else), 422 (unknown species, bad id/size/time, not biting then): the client drops these silently.
- **`FISH_DEBUG=1` (dev only):** skips the conditions check, the live-position rule and the legend cap (everything else applies). Needed to test legends on a headless profile; logs a warning at boot. Never set it in production.
- **Client gating:** posting runs only on the world seed, with saving on, and without `?hour`, `?moon`, `?festival`, `?weather`, `?city` or debug teleports (`?x`, `?z`, `?secret`). Fish that are not saved locally (`?debug&fish`, `?debug&catch`) are not posted either. The log refetches while open until a fetch succeeds (at most one try per 30 s, failures included).
- **Single process:** the catch row and the species aggregate are written in one transaction.

## Deploy (Coolify)

Two apps from this repo, both Dockerfile build pack, base directory `/`. Path: Cloudflare (proxied) → Traefik → container, port 3000.

Checklist for Mehdi:

- [ ] **API app:** Dockerfile `/Dockerfile`, domain `https://sails-api.meeehdi.dev`, port 3000 (serves `/v1/*`, `/ws`, `/healthz`).
  - [ ] Persistent volume mounted at `/app/data` (owned by user `node`; holds the DB and `backups/`).
  - [ ] Runtime env: `ALLOWED_ORIGINS=https://sails.meeehdi.dev`, `TRUST_PROXY=1`. `PORT=3000` and `DB_PATH=/app/data/sails.db` are baked into the image. Optional: `BACKUP_KEEP`, `BACKUP_DIR`.
  - [ ] `SKY_DEBUG` and `FISH_DEBUG` stay **unset**.
  - [ ] Healthcheck on: the image's own `HEALTHCHECK` hits `http://127.0.0.1:3000/healthz` (use `127.0.0.1`, not `localhost`, which may resolve to IPv6). Rolling deploys need it.
  - [ ] Keep Cloudflare proxying on and the origin reachable only through it (see `TRUST_PROXY` above).
- [ ] **Web app:** Dockerfile `/Dockerfile.web`, domain `https://sails.meeehdi.dev`, port 3000.
  - [ ] **Build-time** variable `VITE_SERVER_URL=https://sails-api.meeehdi.dev` (client then uses `https://sails-api.meeehdi.dev/v1/...` and `wss://sails-api.meeehdi.dev/ws`). Changing it needs a rebuild.
  - [ ] **Game assets (decide):** `public/assets` (~70 MB, 106 audio/model files) is git-ignored and `pnpm assets` needs blender, ffmpeg and git-ignored downloads, so a git build has none. Options: (a) `tar -czf assets.tgz -C public/assets .`, host it privately/on R2, set build arg `ASSETS_URL` (implemented in `Dockerfile.web`; build args end up in the build cache and image history, so use a stable private URL, not a signed one, or accept that exposure); (b) commit `public/assets` (adds ~70 MB to git history; consider Git LFS); (c) serve them from R2/CDN and point the catalog URLs there. Without one, the site loads but models/audio 404.
- [ ] **After deploying:** open the site, confirm a `wss://sails-api.meeehdi.dev/ws` connection survives more than 2 minutes (Cloudflare/Traefik idle timeouts; the server pings, the client reconnects if not), and that `GET /healthz` is 200.
- [ ] **Backups:** check `/app/data/backups` fills daily, and set up an off-host copy.
