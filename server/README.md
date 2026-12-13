# Sails server

`pnpm server` (or `node server/main.ts`, Node >= 26). Config via env:

| Var               | Default           | Meaning                                                   |
| ----------------- | ----------------- | --------------------------------------------------------- |
| `PORT`            | `8787`            | listen port                                               |
| `DB_PATH`         | `./data/sails.db` | SQLite file (schema versioned with `PRAGMA user_version`) |
| `ALLOWED_ORIGINS` | empty             | comma-separated CORS/WS origins; `*` allows any           |
| `TRUST_PROXY`     | unset             | `1` = take the client IP from `X-Forwarded-For`           |

## Client IP, `TRUST_PROXY` and rate limits

Per-IP rate limits and WebSocket connection caps key on the client IP. Behind a reverse proxy the socket address is the proxy's, so every player would share one bucket.

- **Single Traefik (Coolify) in front:** set `TRUST_PROXY=1`. Traefik appends the real peer to `X-Forwarded-For`, and the server uses the **last** entry (the one our own proxy added; earlier entries are client-supplied and spoofable). The container port must not be reachable except through Traefik, or anyone can forge the header.
- **Cloudflare in front of Traefik:** the last `X-Forwarded-For` entry is then Cloudflare's edge IP, so all players behind one edge share a bucket. The real client is in `CF-Connecting-IP`, which this server does **not** read yet. Before deploying behind Cloudflare, add a `CF_CONNECTING_IP=1` mode to `clientIp()` in `server/http.ts` (and only trust it when the request really comes from Cloudflare, e.g. Traefik `forwardedHeaders.trustedIPs` set to Cloudflare's ranges).
- **No proxy:** leave `TRUST_PROXY` unset.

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
