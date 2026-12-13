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

export interface CairnStoneRow {
  seq: number;
  cairnId: string;
  stoneId: string;
  playerId: string;
  at: number;
}

export interface SkyFindRow {
  k: number;
  i: number;
  playerId: string;
  at: number;
}

export interface BottleRow {
  id: string;
  playerId: string;
  /** JSON array of phrase ids. */
  phrases: string;
  x: number;
  z: number;
  createdAt: number;
  foundBy: string | null;
  foundAt: number | null;
}

export interface CatchStat {
  species: string;
  count: number;
  /** The first-catch credit; null until someone earns it (catches without a live position or over the legend cap still count). */
  firstPlayerId: string | null;
  firstId: string | null;
  firstAt: number | null;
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
  cairnStoneById(stoneId: string): CairnStoneRow | null;
  /** The newest stone of a cairn (null for an empty cairn). */
  cairnLast(cairnId: string): CairnStoneRow | null;
  cairnCount(cairnId: string): number;
  /** The newest `limit` stones, oldest first, with the placer's current name. */
  cairnTail(cairnId: string, limit: number): (CairnStoneRow & { name: string })[];
  /** Appends a stone and returns its seq; null when the stone id exists. */
  insertCairnStone(cairnId: string, stoneId: string, playerId: string, at: number): number | null;
  skyFind(k: number, i: number): SkyFindRow | null;
  /** First wins: false when the star is already found. */
  skyInsert(k: number, i: number, playerId: string, at: number): boolean;
  /** Found stars of one constellation with the finder's current name, oldest first. */
  skyFinds(k: number): (SkyFindRow & { name: string })[];
  /** Per constellation with finds: how many stars, and the latest find. */
  skyTotals(): { k: number; n: number; last: number }[];
  /** How many stars this player found, per constellation. */
  skyMine(playerId: string): { k: number; n: number }[];
  bottleById(id: string): BottleRow | null;
  /** False when the id exists. */
  insertBottle(b: BottleRow): boolean;
  /** How many bottles this player threw at/after `since`. */
  bottlesThrownSince(playerId: string, since: number): number;
  /** Unfound bottles inside the box thrown at/after `since`, not by `me`, newest first, with the sender's current name. */
  bottlesIn(
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    since: number,
    me: string,
    limit: number,
  ): (BottleRow & { name: string })[];
  /** First finder wins: true when `playerId` (not the sender) just claimed an unfound, unexpired bottle. */
  claimBottle(id: string, playerId: string, now: number, since: number): boolean;
  /** How many bottles this player threw, and how many of those were found. */
  bottlesMine(playerId: string): { thrown: number; found: number };
  /** Deletes bottles thrown before `before`; returns how many. */
  pruneBottles(before: number): number;
  /** The player and species of a catch id, or null. */
  catchById(id: string): { playerId: string; species: string } | null;
  /** Stores a catch and bumps its species' aggregate in one transaction (`award`: it may take the first-catch credit if free); false when the id exists. */
  insertCatch(c: { id: string; species: string; playerId: string; at: number; size: number; award: boolean }): boolean;
  /** Species of this player's catches at/after `at`. */
  catchSpeciesSince(playerId: string, at: number): string[];
  catchStat(species: string): CatchStat | null;
  /** Every species with catches, with the first catcher's current name. */
  catchStats(): (CatchStat & { name: string | null })[];
  /** Consistent copy of the whole database to a new file (`VACUUM INTO`; the file must not exist). */
  snapshot(file: string): void;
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
  `CREATE TABLE cairn_stones (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    cairn_id TEXT NOT NULL,
    stone_id TEXT NOT NULL UNIQUE,
    player_id TEXT NOT NULL REFERENCES players(id),
    at INTEGER NOT NULL
  ) STRICT`,
  'CREATE INDEX cairn_stones_cairn ON cairn_stones (cairn_id, seq)',
  `CREATE TABLE sky_finds (
    k INTEGER NOT NULL,
    i INTEGER NOT NULL,
    player_id TEXT NOT NULL REFERENCES players(id),
    at INTEGER NOT NULL,
    PRIMARY KEY (k, i)
  ) STRICT`,
  `CREATE TABLE bottles (
    id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL REFERENCES players(id),
    phrases TEXT NOT NULL,
    x REAL NOT NULL,
    z REAL NOT NULL,
    created_at INTEGER NOT NULL,
    found_by TEXT REFERENCES players(id),
    found_at INTEGER
  ) STRICT`,
  'CREATE INDEX bottles_player ON bottles (player_id, created_at)',
  'CREATE INDEX bottles_x ON bottles (x, created_at)',
  `CREATE TABLE catches (
    id TEXT PRIMARY KEY,
    species TEXT NOT NULL,
    player_id TEXT NOT NULL REFERENCES players(id),
    at INTEGER NOT NULL,
    size INTEGER NOT NULL
  ) STRICT`,
  'CREATE INDEX catches_species ON catches (species, at)',
  `CREATE TABLE fish_stats (
    species TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    first_player_id TEXT REFERENCES players(id),
    first_id TEXT,
    first_at INTEGER
  ) STRICT`,
  'CREATE INDEX catches_player ON catches (player_id, at)',
];

function schemaVersion(db: DatabaseSync): number {
  const v = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  return v === 0 && db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'players'").get() ? 1 : v; // 1: pre-versioning DB
}

/** Immediate transaction + re-check, so two processes starting on one file (rolling deploy) cannot apply a step twice. */
function migrate(db: DatabaseSync): void {
  if (schemaVersion(db) >= MIGRATIONS.length) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (let v = schemaVersion(db); v < MIGRATIONS.length; v++) db.exec(MIGRATIONS[v]!);
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/** Opens (and migrates) the database; ":memory:" for tests. */
export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 5000');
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
  const CSEL = 'SELECT c.seq, c.cairn_id AS cairnId, c.stone_id AS stoneId, c.player_id AS playerId, c.at';
  const cById = db.prepare(`${CSEL} FROM cairn_stones c WHERE c.stone_id = ?`);
  const cLast = db.prepare(`${CSEL} FROM cairn_stones c WHERE c.cairn_id = ? ORDER BY c.seq DESC LIMIT 1`);
  const cCount = db.prepare('SELECT COUNT(*) AS n FROM cairn_stones WHERE cairn_id = ?');
  const cTail = db.prepare(
    `${CSEL}, p.name AS name FROM cairn_stones c JOIN players p ON p.id = c.player_id
     WHERE c.cairn_id = ? ORDER BY c.seq DESC LIMIT ?`,
  );
  const cInsert = db.prepare(
    'INSERT OR IGNORE INTO cairn_stones (cairn_id, stone_id, player_id, at) VALUES (?, ?, ?, ?)',
  );
  const SSEL = 'SELECT s.k, s.i, s.player_id AS playerId, s.at';
  const sOne = db.prepare(`${SSEL} FROM sky_finds s WHERE s.k = ? AND s.i = ?`);
  const sInsert = db.prepare('INSERT OR IGNORE INTO sky_finds (k, i, player_id, at) VALUES (?, ?, ?, ?)');
  const sIn = db.prepare(
    `${SSEL}, p.name AS name FROM sky_finds s JOIN players p ON p.id = s.player_id WHERE s.k = ? ORDER BY s.at, s.i`,
  );
  const sTotals = db.prepare('SELECT k, COUNT(*) AS n, MAX(at) AS last FROM sky_finds GROUP BY k ORDER BY k');
  const sMine = db.prepare('SELECT k, COUNT(*) AS n FROM sky_finds WHERE player_id = ? GROUP BY k');
  const BSEL =
    'SELECT b.id, b.player_id AS playerId, b.phrases, b.x, b.z, b.created_at AS createdAt, b.found_by AS foundBy, b.found_at AS foundAt';
  const bById = db.prepare(`${BSEL} FROM bottles b WHERE b.id = ?`);
  const bInsert = db.prepare(
    'INSERT OR IGNORE INTO bottles (id, player_id, phrases, x, z, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const bSince = db.prepare('SELECT COUNT(*) AS n FROM bottles WHERE player_id = ? AND created_at >= ?');
  const bIn = db.prepare(
    `${BSEL}, p.name AS name FROM bottles b JOIN players p ON p.id = b.player_id
     WHERE b.x BETWEEN ? AND ? AND b.z BETWEEN ? AND ? AND b.created_at >= ? AND b.found_by IS NULL AND b.player_id != ?
     ORDER BY b.created_at DESC LIMIT ?`,
  );
  const bClaim = db.prepare(
    'UPDATE bottles SET found_by = ?, found_at = ? WHERE id = ? AND found_by IS NULL AND player_id != ? AND created_at >= ?',
  );
  const bMine = db.prepare('SELECT COUNT(*) AS thrown, COUNT(found_by) AS found FROM bottles WHERE player_id = ?');
  const bPrune = db.prepare('DELETE FROM bottles WHERE created_at < ?');
  const FSEL =
    'SELECT f.species, f.count, f.first_player_id AS firstPlayerId, f.first_id AS firstId, f.first_at AS firstAt';
  const fById = db.prepare('SELECT player_id AS playerId, species FROM catches WHERE id = ?');
  const fInsert = db.prepare('INSERT OR IGNORE INTO catches (id, species, player_id, at, size) VALUES (?, ?, ?, ?, ?)');
  const fUpsert = db.prepare(
    `INSERT INTO fish_stats (species, count, first_player_id, first_id, first_at) VALUES (?, 1, ?, ?, ?)
     ON CONFLICT (species) DO UPDATE SET count = count + 1,
       first_player_id = COALESCE(first_player_id, excluded.first_player_id),
       first_id = COALESCE(first_id, excluded.first_id),
       first_at = COALESCE(first_at, excluded.first_at)`,
  );
  const fSince = db.prepare('SELECT species FROM catches WHERE player_id = ? AND at >= ?');
  const fOne = db.prepare(`${FSEL} FROM fish_stats f WHERE f.species = ?`);
  const fAll = db.prepare(
    `${FSEL}, p.name AS name FROM fish_stats f LEFT JOIN players p ON p.id = f.first_player_id ORDER BY f.species`,
  );
  return {
    catchById: (id) => (fById.get(id) as unknown as { playerId: string; species: string } | undefined) ?? null,
    insertCatch(c) {
      db.exec('BEGIN');
      try {
        const fresh = Number(fInsert.run(c.id, c.species, c.playerId, c.at, c.size).changes) > 0;
        if (fresh) fUpsert.run(c.species, c.award ? c.playerId : null, c.award ? c.id : null, c.award ? c.at : null);
        db.exec('COMMIT');
        return fresh;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    catchSpeciesSince: (p, at) => (fSince.all(p, at) as unknown as { species: string }[]).map((r) => r.species),
    catchStat: (s) => (fOne.get(s) as unknown as CatchStat | undefined) ?? null,
    catchStats: () => fAll.all() as unknown as (CatchStat & { name: string | null })[],
    bottleById: (id) => (bById.get(id) as unknown as BottleRow | undefined) ?? null,
    insertBottle: (b) => Number(bInsert.run(b.id, b.playerId, b.phrases, b.x, b.z, b.createdAt).changes) > 0,
    bottlesThrownSince: (p, since) => Number((bSince.get(p, since) as { n: number | bigint }).n),
    bottlesIn: (x0, x1, z0, z1, since, me, limit) =>
      bIn.all(x0, x1, z0, z1, since, me, limit) as unknown as (BottleRow & { name: string })[],
    claimBottle: (id, p, now, since) => Number(bClaim.run(p, now, id, p, since).changes) > 0,
    bottlesMine: (p) => {
      const r = bMine.get(p) as { thrown: number | bigint; found: number | bigint };
      return { thrown: Number(r.thrown), found: Number(r.found) };
    },
    pruneBottles: (before) => Number(bPrune.run(before).changes),
    skyFind: (k, i) => (sOne.get(k, i) as unknown as SkyFindRow | undefined) ?? null,
    skyInsert: (k, i, p, at) => Number(sInsert.run(k, i, p, at).changes) > 0,
    skyFinds: (k) => sIn.all(k) as unknown as (SkyFindRow & { name: string })[],
    skyTotals: () => sTotals.all() as unknown as { k: number; n: number; last: number }[],
    skyMine: (p) => sMine.all(p) as unknown as { k: number; n: number }[],
    cairnStoneById: (id) => (cById.get(id) as unknown as CairnStoneRow | undefined) ?? null,
    cairnLast: (c) => (cLast.get(c) as unknown as CairnStoneRow | undefined) ?? null,
    cairnCount: (c) => Number((cCount.get(c) as { n: number | bigint }).n),
    cairnTail: (c, limit) => (cTail.all(c, limit) as unknown as (CairnStoneRow & { name: string })[]).reverse(),
    insertCairnStone: (c, s, p, at) => {
      const r = cInsert.run(c, s, p, at);
      return Number(r.changes) > 0 ? Number(r.lastInsertRowid) : null;
    },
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
    snapshot: (file) => void db.prepare('VACUUM INTO ?').run(file),
    close: () => db.close(),
  };
}
