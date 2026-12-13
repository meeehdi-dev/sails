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
