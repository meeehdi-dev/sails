import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { LANTERN_QUERY_MAX } from '../src/shared/lanterns.ts';

export interface Player {
  id: string;
  name: string;
}

export interface Discovery {
  id: string;
  playerId: string;
  name: string;
  at: number;
}

export interface LanternRow {
  id: string;
  playerId: string;
  x: number;
  z: number;
  heading: number;
  /** Server receipt time, ms. */
  releasedAt: number;
  seed: number;
  /** In-game night (nightOf) of the release: one per player per night. */
  night: number;
}

export interface Db {
  createPlayer(p: Player, tokenHash: string, recoveryHash: string, now: number): void;
  playerByToken(tokenHash: string): Player | null;
  playerByRecovery(recoveryHash: string): Player | null;
  setName(id: string, name: string, now: number): void;
  setToken(id: string, tokenHash: string): void;
  /** First claim wins; later claims for the same island change nothing. */
  claimDiscovery(islandId: string, playerId: string, at: number): void;
  discoveryOf(islandId: string): Discovery | null;
  /** Charted islands in these cells (`cx,cz,*` ids), with the first discoverer's current name. */
  discoveriesIn(cells: readonly (readonly [number, number])[]): Discovery[];
  lanternById(id: string): LanternRow | null;
  /** False when this player already released one this night (or the id exists). */
  insertLantern(l: LanternRow): boolean;
  /** Lanterns released inside the box at/after `since`, newest first, with the releaser's current name. */
  lanternsIn(x0: number, x1: number, z0: number, z1: number, since: number): (LanternRow & { name: string })[];
  /** Deletes lanterns released before `before`; returns how many. */
  pruneLanterns(before: number): number;
  close(): void;
}

/** Ordered schema steps; `PRAGMA user_version` is the number already applied. Append only, never edit. */
const MIGRATIONS: string[] = [
  `CREATE TABLE players (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    recovery_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT`,
  `CREATE TABLE discoveries (
    island_id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL REFERENCES players(id),
    at INTEGER NOT NULL
  ) STRICT`,
  `CREATE TABLE lanterns (
    id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL REFERENCES players(id),
    x REAL NOT NULL,
    z REAL NOT NULL,
    heading REAL NOT NULL,
    released_at INTEGER NOT NULL,
    seed INTEGER NOT NULL,
    night INTEGER NOT NULL,
    UNIQUE (player_id, night)
  ) STRICT`,
  'CREATE INDEX lanterns_released_at ON lanterns (released_at)',
  'CREATE INDEX lanterns_x ON lanterns (x, released_at)',
];

function migrate(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  let v = row.user_version;
  if (v === 0 && db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'players'").get()) v = 1; // pre-versioning DB
  for (; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  if (row.user_version === 0 && v === 1) db.exec('PRAGMA user_version = 1');
}

/** Opens (and migrates) the database; ":memory:" for tests. */
export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  migrate(db);
  const insert = db.prepare(
    'INSERT INTO players (id, name, token_hash, recovery_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const byToken = db.prepare('SELECT id, name FROM players WHERE token_hash = ?');
  const byRecovery = db.prepare('SELECT id, name FROM players WHERE recovery_hash = ?');
  const rename = db.prepare('UPDATE players SET name = ?, updated_at = ? WHERE id = ?');
  const retoken = db.prepare('UPDATE players SET token_hash = ? WHERE id = ?');
  const claim = db.prepare('INSERT OR IGNORE INTO discoveries (island_id, player_id, at) VALUES (?, ?, ?)');
  const SELECT_D =
    'SELECT d.island_id AS id, d.player_id AS playerId, p.name AS name, d.at AS at FROM discoveries d JOIN players p ON p.id = d.player_id';
  const one = db.prepare(`${SELECT_D} WHERE d.island_id = ?`);
  // ids are `cx,cz,n`: every id of a cell lies in [`cx,cz,`, `cx,cz-`) because '-' follows ','
  const inCell = db.prepare(`${SELECT_D} WHERE d.island_id >= ? AND d.island_id < ?`);
  const LSEL =
    'SELECT l.id, l.player_id AS playerId, l.x, l.z, l.heading, l.released_at AS releasedAt, l.seed, l.night';
  const lById = db.prepare(`${LSEL} FROM lanterns l WHERE l.id = ?`);
  const lInsert = db.prepare(
    'INSERT OR IGNORE INTO lanterns (id, player_id, x, z, heading, released_at, seed, night) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const lIn = db.prepare(
    `${LSEL}, p.name AS name FROM lanterns l JOIN players p ON p.id = l.player_id
     WHERE l.x BETWEEN ? AND ? AND l.z BETWEEN ? AND ? AND l.released_at >= ? ORDER BY l.released_at DESC LIMIT ${LANTERN_QUERY_MAX}`,
  );
  const lPrune = db.prepare('DELETE FROM lanterns WHERE released_at < ?');
  return {
    lanternById: (id) => (lById.get(id) as unknown as LanternRow | undefined) ?? null,
    insertLantern: (l) =>
      Number(lInsert.run(l.id, l.playerId, l.x, l.z, l.heading, l.releasedAt, l.seed, l.night).changes) > 0,
    lanternsIn: (x0, x1, z0, z1, since) =>
      lIn.all(x0, x1, z0, z1, since) as unknown as (LanternRow & { name: string })[],
    pruneLanterns: (before) => Number(lPrune.run(before).changes),
    claimDiscovery: (i, p, at) => void claim.run(i, p, at),
    discoveryOf: (i) => (one.get(i) as unknown as Discovery | undefined) ?? null,
    discoveriesIn: (cells) =>
      cells.flatMap(([cx, cz]) => inCell.all(`${cx},${cz},`, `${cx},${cz}-`) as unknown as Discovery[]),
    createPlayer: (p, tokenHash, recoveryHash, now) => void insert.run(p.id, p.name, tokenHash, recoveryHash, now, now),
    playerByToken: (h) => (byToken.get(h) as Player | undefined) ?? null,
    playerByRecovery: (h) => (byRecovery.get(h) as Player | undefined) ?? null,
    setName: (id, name, now) => void rename.run(name, now, id),
    setToken: (id, h) => void retoken.run(h, id),
    close: () => db.close(),
  };
}
