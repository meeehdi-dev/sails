// Shared setup for the HTTP + WebSocket tests: an in-memory server on a random port, and a few request helpers.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before } from 'node:test';
import { findIsland } from '../src/shared/discoveries.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import { openDb } from './db.ts';
import { handler, makeCtx, type Ctx } from './http.ts';
import { attachWs } from './world.ts';

export async function startTestServer(now: () => number) {
  const ctx: Ctx = makeCtx(
    openDb(':memory:'),
    { allowedOrigins: [], trustProxy: false, maxBodyBytes: 256 },
    () => {},
    now,
  );
  const server = createServer(handler(ctx));
  const wss = attachWs(server, ctx, { maxPerIp: 50 });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const call = (path: string, init: RequestInit = {}, token = '') =>
    fetch(base + path, { ...init, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return {
    ctx,
    url: `ws://127.0.0.1:${port}/ws`,
    call,
    register: async (name: string) =>
      (await (await call('/v1/players', { method: 'POST', body: JSON.stringify({ name }) })).json()) as {
        id: string;
        token: string;
      },
    stop(): void {
      for (const c of wss.clients) c.terminate();
      wss.close();
      server.closeAllConnections();
      server.close();
      ctx.db.close();
    },
  };
}

type Kit = Awaited<ReturnType<typeof startTestServer>>;

/** Inside a `describe`: starts the server before the tests, stops it after, and returns the helpers (`kit()` is valid in tests). */
export function useServer(clock: { now: number }) {
  let t: Kit;
  const ids = new Map<string, string>();
  before(async () => void (t = await startTestServer(() => clock.now)));
  after(() => t.stop());
  return {
    kit: (): Kit => t,
    fresh: (): number => (clock.now += 3_600_000),
    call: (...a: Parameters<Kit['call']>) => t.call(...a),
    register: async (n: string) => {
      const p = await t.register(n);
      ids.set(p.token, p.id);
      return p;
    },
    /** Posts a visit. Every record needs a fresh nearby position, so the player is first placed at the island (`at: null` leaves it). */
    visit: (kind: unknown, key: unknown, token?: string, at?: { x: number; z: number } | null) => {
      const isle = findIsland(key, WORLD_SEED);
      const id = token ? ids.get(token) : undefined;
      const pos = at === undefined ? isle : at;
      if (id && pos) t.ctx.positions.set(id, { x: pos.x, z: pos.z, at: clock.now });
      return t.call('/v1/visits', { method: 'POST', body: JSON.stringify({ kind, key }) }, token);
    },
  };
}
