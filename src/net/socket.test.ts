import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSocket, type SocketState } from './socket.ts';

class FakeWS {
  static all: FakeWS[] = [];
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeWS.all.push(this);
  }
  send(s: string): void {
    this.sent.push(s);
  }
  close(): void {
    this.closed = true;
  }
  recv(m: object): void {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}
const last = (): FakeWS => FakeWS.all.at(-1)!;
const TOKEN = 'a'.repeat(43);

function setup(token: string | null = TOKEN) {
  FakeWS.all = [];
  let now = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let seq = 0;
  const states: SocketState[] = [];
  let unauth = 0;
  const s = createSocket({
    url: 'ws://x/ws',
    getToken: () => token,
    WebSocketImpl: FakeWS as unknown as typeof WebSocket,
    setTimeoutImpl: ((fn: () => void, ms: number) => (
      timers.push({ at: now + ms, fn, id: ++seq }),
      seq
    )) as unknown as typeof setTimeout,
    clearTimeoutImpl: ((id: number) =>
      void timers.splice(0, timers.length, ...timers.filter((t) => t.id !== id))) as unknown as typeof clearTimeout,
    random: () => 1,
    heartbeatMs: 1000,
    pongTimeoutMs: 500,
    onState: (x) => states.push(x),
    onUnauthorized: () => unauth++,
  });
  const advance = (ms: number): void => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift();
      now = t.at;
      t.fn();
    }
    now = end;
  };
  return { s, states, advance, unauth: () => unauth };
}

test('auth is the first message; open only after welcome; unrelated messages reach subscribers', () => {
  const { s, states } = setup();
  const got: string[] = [];
  s.subscribe((m) => got.push(m.t));
  s.connect();
  assert.equal(s.state, 'connecting');
  assert.equal(s.send({} as never), false);
  last().onopen!();
  assert.deepEqual(
    last().sent.map((x) => JSON.parse(x)),
    [{ t: 'auth', token: TOKEN }],
  );
  last().recv({ t: 'welcome', id: 'p', name: 'Ada', now: 1 });
  assert.equal(s.state, 'open');
  last().recv({ t: 'error', reason: 'x' });
  last().recv({ t: 'bogus' });
  assert.deepEqual(got, ['error']);
  assert.deepEqual(states, ['connecting', 'open']);
});

test('heartbeat pings; a missing pong closes; reconnect backs off and resets after welcome', () => {
  const { s, advance } = setup();
  s.connect();
  last().onopen!();
  last().recv({ t: 'welcome', id: 'p', name: 'Ada', now: 1 });
  advance(1000);
  assert.deepEqual(JSON.parse(last().sent.at(-1)!), { t: 'ping', n: 1 });
  last().recv({ t: 'pong', n: 1, now: 2 });
  advance(1000);
  assert.equal(JSON.parse(last().sent.at(-1)!).n, 2);
  const first = last();
  advance(500); // no pong
  assert.equal(first.closed, true);
  first.onclose!({ code: 1006 });
  assert.equal(FakeWS.all.length, 1);
  advance(999);
  assert.equal(FakeWS.all.length, 1);
  advance(1); // attempt 0: 1000 ms with random = 1
  assert.equal(FakeWS.all.length, 2);
  last().onclose!({ code: 1006 }); // never welcomed: attempt 1 = 2000 ms
  advance(1999);
  assert.equal(FakeWS.all.length, 2);
  advance(1);
  assert.equal(FakeWS.all.length, 3);
});

test('4401 stops and reports; 4408 just reconnects', () => {
  const a = setup();
  a.s.connect();
  last().onopen!();
  last().onclose!({ code: 4401 });
  assert.equal(a.unauth(), 1);
  assert.equal(a.s.state, 'closed');
  a.advance(60_000);
  assert.equal(FakeWS.all.length, 1);
  const b = setup();
  b.s.connect();
  last().onclose!({ code: 4408 });
  b.advance(1000);
  assert.equal(FakeWS.all.length, 2);
  assert.equal(b.unauth(), 0);
});

test('no token: stays closed; close() stops reconnecting', () => {
  const a = setup(null);
  a.s.connect();
  assert.equal(a.s.state, 'closed');
  assert.equal(FakeWS.all.length, 0);
  const b = setup();
  b.s.connect();
  b.s.close();
  b.advance(100_000);
  assert.equal(FakeWS.all.length, 1);
  assert.equal(b.s.state, 'closed');
});
