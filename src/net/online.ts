// Online session: time sync, registration (reusing the profile name), name PATCH, WebSocket and outbox drain.
// Offline is the default and the fallback: every failure just leaves the status 'offline' and retries later, quietly.
// Identity is the stored token: when the server rejects it (401), the next pass registers a new player with the same name.
import { parseEpoch, parsePlayerRes, parseTimeRes, type ServerMsg } from '../shared/protocol.ts';
import { createClient, backoffDelay, type Client, type ClientResult, type ServerConfig } from './client.ts';
import { estimateOffset, saveOffset, type ClockFeed, type TimeSample } from './clocksync.ts';
import { OUTBOX_KEY, type Outbox } from './outbox.ts';
import { PROFILE_KEY, type Profile } from '../profile.ts';
import { createSocket, type GameSocket, type OutMsg } from './socket.ts';

export type NetStatus = 'offline' | 'connecting' | 'online';

export interface OnlineDeps {
  /** null = offline-only mode (`?offline` or no server): nothing is ever requested. */
  config: ServerConfig | null;
  profile: Profile;
  saveProfile(p: Profile): void;
  /** Re-reads the stored profile (another tab may have registered); without it the in-memory profile is trusted. */
  readProfile?(): Profile;
  clock: ClockFeed;
  outbox: Outbox;
  onStatus(s: NetStatus): void;
  /** The server's world epoch, from every successful /v1/time (before registration). */
  onEpoch?(epoch: string): void;
  /** Injected for tests. */
  client?: Client;
  socket?: GameSocket;
  log?: (msg: string) => void;
  /** Tests start the loop themselves with sync(). */
  autoStart?: boolean;
}

export interface Online {
  readonly status: NetStatus;
  /** One full pass now (time, account, socket, outbox); joins a pass already running. Never throws. */
  sync(): Promise<void>;
  /** The profile name changed (or was just chosen): register or PATCH when possible. */
  nameChanged(): void;
  /** An authenticated call (the token goes along when there is one); null while offline or in offline-only mode. */
  api(method: 'GET' | 'POST', path: string, body?: unknown): Promise<ClientResult | null>;
  /** Typed WebSocket API for S24. */
  readonly socket: GameSocket;
  subscribe(fn: (m: ServerMsg) => void): () => void;
  send(m: OutMsg): boolean;
  stop(): void;
}

const SAMPLES = 5;
const RETRY_BASE_MS = 10_000,
  RETRY_CAP_MS = 120_000,
  RESYNC_MS = 10 * 60_000,
  DRAIN_DEBOUNCE_MS = 1000;

export function createOnline(d: OnlineDeps): Online {
  const client = d.client ?? (d.config ? createClient({ config: d.config }) : null);
  const log = d.log ?? ((m: string) => console.info(`[net] ${m}`));
  const p = d.profile;
  let status: NetStatus = d.config ? 'connecting' : 'offline';
  let httpOk = false;
  let loggedOffline = false;
  let failures = 0;
  let current: Promise<void> | null = null;
  let again = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let drainTimer: ReturnType<typeof setTimeout> | undefined;
  /** Serializes everything that changes the identity (register, re-auth, rename). */
  let lock: Promise<unknown> = Promise.resolve();
  /** The name the server holds for this token, to know when a PATCH is due. */
  let serverName: string | null = null;

  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const r = lock.then(fn, fn);
    lock = r.catch(() => {});
    return r;
  };
  const save = (): void => d.saveProfile(p);
  const refresh = (): void => {
    if (d.readProfile) Object.assign(p, d.readProfile());
  };

  /** Another tab may have registered since this token was rejected: only clear it if it is still the stored one. */
  const dropToken = (rejected: string | null): void => {
    refresh();
    if (p.token !== rejected) return;
    p.token = null;
    save();
  };

  const compute = (): NetStatus =>
    !d.config
      ? 'offline'
      : !httpOk
        ? current
          ? 'connecting'
          : 'offline'
        : p.token && socket.state !== 'open'
          ? 'connecting'
          : 'online';
  const update = (): void => {
    const s = compute();
    if (s === status) return;
    status = s;
    d.onStatus(s);
  };

  const socket =
    d.socket ??
    createSocket({
      url: d.config?.ws ?? '',
      getToken: () => p.token,
      onState: () => update(),
      onUnauthorized() {
        const rejected = p.token;
        dropToken(rejected); // the next pass registers again under the same name
        schedule(0);
      },
    });

  async function syncTime(c: Client): Promise<boolean> {
    const samples: TimeSample[] = [];
    for (let i = 0; i < SAMPLES; i++) {
      const t0 = Date.now();
      const r = await c.request('GET', '/v1/time', { retries: 0 });
      const t1 = Date.now();
      if (!r.ok) {
        if (i === 0) return false; // unreachable: don't wait for four more timeouts
        continue;
      }
      const server = parseTimeRes(r.data);
      if (server !== null) samples.push({ t0, t1, server });
      const epoch = parseEpoch(r.data);
      if (epoch !== null && i === 0) d.onEpoch?.(epoch);
    }
    const off = estimateOffset(samples);
    if (off === null) return false;
    d.clock.setTarget(off);
    saveOffset(off);
    return true;
  }

  /** Registers, re-authenticates or renames. Throws on transient failures (the pass then goes offline and retries). */
  async function syncAccount(c: Client): Promise<void> {
    refresh();
    if (!p.name) return;
    for (let guard = 0; guard < 3; guard++) {
      if (!p.token) {
        const r = await c.request('POST', '/v1/players', { body: { name: p.name } });
        const res = r.ok ? parsePlayerRes(r.data) : null;
        if (!res?.token) throw new Error(r.ok ? 'bad register response' : `register ${r.status} ${r.error}`);
        p.playerId = res.id;
        p.token = res.token;
        serverName = res.name;
        save();
        log('registered');
      }
      if (serverName === p.name) return;
      const token = p.token;
      const r = await c.request('PATCH', '/v1/players/me', { token, body: { name: p.name } });
      if (r.ok) serverName = parsePlayerRes(r.data)?.name ?? p.name;
      else if (r.status === 401) {
        dropToken(token);
        continue; // register again and try the rename again
      } else if (r.status === 422) serverName = p.name; // the server refuses this name for good: don't loop
      else throw new Error(`rename ${r.status}`);
      return;
    }
    throw new Error('could not authenticate');
  }

  async function pass(): Promise<void> {
    if (!d.config || !client) return;
    try {
      if (!(await syncTime(client))) throw new Error('server unreachable');
      await exclusive(() => syncAccount(client));
      httpOk = true;
      loggedOffline = false;
      failures = 0;
      if (p.token) socket.connect();
      update();
      await d.outbox.drain();
      schedule(RESYNC_MS * (0.8 + 0.4 * Math.random())); // jitter: tabs and players don't resync in lockstep
    } catch (e) {
      httpOk = false;
      socket.close();
      if (!loggedOffline) log(`offline (${e instanceof Error ? e.message : String(e)}); will keep retrying quietly`);
      loggedOffline = true;
      schedule(backoffDelay(failures++, RETRY_BASE_MS, RETRY_CAP_MS, Math.random()));
    }
  }

  function sync(): Promise<void> {
    if (!d.config || stopped) return Promise.resolve();
    if (current) {
      again = true;
      return current;
    }
    clearTimeout(timer);
    current = pass().finally(() => {
      current = null;
      update();
      if (again) {
        again = false;
        schedule(0);
      }
    });
    update();
    return current;
  }

  function schedule(ms: number): void {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(() => void sync(), ms);
  }

  const onStorage = (e: StorageEvent): void => {
    if (e.key === PROFILE_KEY) {
      refresh();
      if (status !== 'online') schedule(0);
    } else if (e.key === OUTBOX_KEY) d.outbox.reload();
  };
  const onOnline = (): void => {
    if (status !== 'online') schedule(0);
  };
  const onVisible = (): void => {
    if (!document.hidden && status === 'offline') schedule(0);
  };
  const dom = d.config !== null && typeof document !== 'undefined';
  if (dom) {
    addEventListener('storage', onStorage);
    addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
  }
  if (d.config) {
    d.outbox.onEnqueue(() => {
      if (!httpOk) return;
      clearTimeout(drainTimer);
      drainTimer = setTimeout(() => void d.outbox.drain(), DRAIN_DEBOUNCE_MS);
    });
    if (d.autoStart !== false) schedule(0);
  }

  return {
    get status() {
      return status;
    },
    sync,
    nameChanged() {
      if (d.config) schedule(0);
    },
    api: (method, path, body) =>
      !client || !httpOk
        ? Promise.resolve(null)
        : client.request(method, path, { token: p.token, ...(body !== undefined ? { body } : {}) }),
    socket,
    subscribe: (fn) => socket.subscribe(fn),
    send: (m) => socket.send(m),
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(drainTimer);
      socket.close();
      if (dom) {
        removeEventListener('storage', onStorage);
        removeEventListener('online', onOnline);
        document.removeEventListener('visibilitychange', onVisible);
      }
    },
  };
}
