// WebSocket connection manager: first-message auth, heartbeat, reconnect with backoff. No game features yet (S24).
import { parseServerMsg, type ClientMsg, type ServerMsg } from '../shared/protocol.ts';
import { backoffDelay } from './client.ts';

export type SocketState = 'closed' | 'connecting' | 'open';
/** Everything a caller may send; `auth` and `ping` are the manager's own. */
export type OutMsg = Exclude<ClientMsg, { t: 'auth' } | { t: 'ping' }>;

export interface SocketDeps {
  url: string;
  getToken(): string | null;
  WebSocketImpl?: typeof WebSocket;
  setTimeoutImpl?: typeof setTimeout;
  clearTimeoutImpl?: typeof clearTimeout;
  random?: () => number;
  heartbeatMs?: number;
  /** Close and reconnect when no pong came this long after a ping. */
  pongTimeoutMs?: number;
  onState?(s: SocketState): void;
  /** The server closed with 4401: the token is no good. The manager stops; call connect() again with a fresh one. */
  onUnauthorized?(): void;
}

export interface GameSocket {
  /** Starts (or restarts) the connection and keeps it alive until close(). */
  connect(): void;
  close(): void;
  readonly state: SocketState;
  /** Receives every valid server message after welcome (the manager eats welcome and pong). Returns the unsubscribe. */
  subscribe(fn: (m: ServerMsg) => void): () => void;
  /** False (and dropped) when not open. */
  send(m: OutMsg): boolean;
}

export function createSocket(d: SocketDeps): GameSocket {
  const WS = d.WebSocketImpl ?? WebSocket;
  const st = d.setTimeoutImpl ?? setTimeout;
  const ct = d.clearTimeoutImpl ?? clearTimeout;
  const random = d.random ?? Math.random;
  const heartbeatMs = d.heartbeatMs ?? 20_000,
    pongTimeoutMs = d.pongTimeoutMs ?? 10_000;
  const subs = new Set<(m: ServerMsg) => void>();
  let ws: WebSocket | null = null;
  let state: SocketState = 'closed';
  let wanted = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hb: ReturnType<typeof setTimeout> | undefined;
  let pingN = 0;

  const setState = (s: SocketState): void => {
    if (s === state) return;
    state = s;
    d.onState?.(s);
  };
  const stopTimers = (): void => {
    ct(timer);
    ct(hb);
  };
  const raw = (m: ClientMsg): void => ws?.send(JSON.stringify(m));

  function beat(): void {
    raw({ t: 'ping', n: ++pingN });
    const mine = ws;
    hb = st(() => {
      if (ws === mine) mine?.close(); // no pong: the close handler schedules a reconnect
    }, pongTimeoutMs);
  }

  function open(): void {
    const token = d.getToken();
    if (!wanted || !token) return setState('closed');
    setState('connecting');
    let sock: WebSocket;
    try {
      sock = new WS(d.url);
    } catch {
      return retry();
    }
    ws = sock;
    sock.onopen = () => raw({ t: 'auth', token });
    sock.onmessage = (ev) => {
      const m = parseServerMsg(ev.data);
      if (!m) return;
      if (m.t === 'welcome') {
        attempt = 0;
        setState('open');
        hb = st(beat, heartbeatMs);
      } else if (m.t === 'pong') {
        ct(hb);
        hb = st(beat, heartbeatMs);
      } else for (const fn of subs) fn(m);
    };
    sock.onclose = (ev) => {
      if (ws !== sock) return;
      ws = null;
      stopTimers();
      // 4401 = the token is no good (4408, an auth timeout, is just a reconnect)
      if (ev.code === 4401) {
        wanted = false;
        setState('closed');
        d.onUnauthorized?.();
      } else retry();
    };
  }

  function retry(): void {
    setState('connecting');
    if (!wanted) return;
    timer = st(open, backoffDelay(attempt++, 1000, 30_000, random()));
  }

  return {
    connect() {
      wanted = true;
      if (ws) return;
      ct(timer);
      attempt = 0;
      open();
    },
    close() {
      wanted = false;
      stopTimers();
      const s = ws;
      ws = null;
      s?.close();
      setState('closed');
    },
    get state() {
      return state;
    },
    subscribe(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    send(m) {
      if (state !== 'open' || !ws) return false;
      raw(m);
      return true;
    },
  };
}
