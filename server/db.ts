import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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

/** One thing a player did on the map: `kind` is visit | sight | festival (see src/shared/discoveries.ts). */
export interface VisitRow {
  kind: string;
  key: string;
  at: number;
  /** World-clock hour (0..24) and moon (0..1) at `at`, computed by the server. */
  hour: number;
  moon: number;
}

export interface CairnStoneRow {
  seq: number;
  cairnId: string;
  stoneId: string;
  playerId: string;
  at: number;
}

export interface Db {
  /** Random id of this database, made when it was created; a wiped DB gets a new one (clients reset their position on a change). */
  readonly epoch: string;
  createPlayer(p: Player, tokenHash: string, now: number): void;
  playerByToken(tokenHash: string): Player | null;
  setName(id: string, name: string, now: number): void;
  /** First claim wins; later claims for the same island change nothing. True when this claim was the first. */
  claimDiscovery(islandId: string, playerId: string, at: number): boolean;
  /** Every first discovery, newest first (capped). */
  discoveriesRecent(limit: number): Discovery[];
  /** Records once per (player, kind, key); true when new. */
  addVisit(playerId: string, v: VisitRow): boolean;
  visitOf(playerId: string, kind: string, key: string): VisitRow | null;
  /** The player's own record, oldest first: every visit, festival and poem row (stamps), plus the newest `cap` sightings. */
  visitsOf(playerId: string, cap: number): VisitRow[];
  discoveryOf(islandId: string): Discovery | null;
  /** Charted islands in these cells (`cx,cz,*` ids), with the first discoverer's current name. */
  discoveriesIn(cells: readonly (readonly [number, number])[]): Discovery[];
  cairnStoneById(stoneId: string): CairnStoneRow | null;
  /** The newest stone of a cairn (null for an empty cairn). */
  cairnLast(cairnId: string): CairnStoneRow | null;
  cairnCount(cairnId: string): number;
  /** The newest `limit` stones, oldest first, with the placer's current name. */
  cairnTail(cairnId: string, limit: number): (CairnStoneRow & { name: string })[];
  /** Appends a stone and returns its seq; null when the stone id exists. */
  insertCairnStone(cairnId: string, stoneId: string, playerId: string, at: number): number | null;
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
  // D1: features removed. DROP TABLE of the lanterns, sky finds, bottles, catches and fish stats.
  'DROP TABLE IF EXISTS lanterns; DROP TABLE IF EXISTS sky_finds; DROP TABLE IF EXISTS bottles; DROP TABLE IF EXISTS catches; DROP TABLE IF EXISTS fish_stats',
  // D1: SQLite cannot DROP COLUMN a UNIQUE column, so rebuild players. The column stays, nullable and not unique, so the
  // previous container (rolling deploy) can still INSERT recovery_hash; old recovery hashes are wiped. Drop it in a later deploy.
  `CREATE TABLE players_new (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    recovery_hash TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;
  INSERT INTO players_new (id, name, token_hash, created_at, updated_at)
    SELECT id, name, token_hash, created_at, updated_at FROM players;
  DROP TABLE players;
  ALTER TABLE players_new RENAME TO players`,
  // V1: per-player map record (visited cities, passed islands, sighted lights, hidden spots, festival stamps).
  `CREATE TABLE visits (
    player_id TEXT NOT NULL REFERENCES players(id),
    kind TEXT NOT NULL,
    key TEXT NOT NULL,
    at INTEGER NOT NULL,
    hour REAL NOT NULL,
    moon REAL NOT NULL,
    PRIMARY KEY (player_id, kind, key)
  ) STRICT`,
  // V2: the recent-discoveries chart reads newest first.
  'CREATE INDEX discoveries_at ON discoveries (at)',
  // V3: the world epoch lives in `meta` (the row is inserted by openDb with a random id).
  'CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT',
  // V4: passes and hidden spots are gone; drop their records, and the first discoveries of plain islands (claimed by passes).
  // Only a formation's lobe 0 can be a city, so every other lobe's discovery goes even without a pass row.
  "DELETE FROM discoveries WHERE island_id IN (SELECT key FROM visits WHERE kind = 'pass') OR island_id NOT LIKE '%,0'; DELETE FROM visits WHERE kind IN ('pass', 'secret')",
];

function schemaVersion(db: DatabaseSync): number {
  const v = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  return v === 0 && db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'players'").get() ? 1 : v; // 1: pre-versioning DB
}

/** Immediate transaction + re-check, so two processes starting on one file (rolling deploy) cannot apply a step twice. */
export function migrate(db: DatabaseSync, target = MIGRATIONS.length): void {
  if (schemaVersion(db) >= target) return;
  // Table rebuilds need foreign keys off, and that pragma is a no-op inside a transaction.
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (let v = schemaVersion(db); v < target; v++) db.exec(MIGRATIONS[v]!);
    if (db.prepare('PRAGMA foreign_key_check').all().length > 0) throw new Error('migration broke foreign keys');
    db.exec(`PRAGMA user_version = ${target}`);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

/** Opens (and migrates) the database; ":memory:" for tests. */
export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA journal_mode = WAL');
  migrate(db);
  db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('epoch', ?)").run(randomBytes(8).toString('hex'));
  const epoch = (db.prepare("SELECT value FROM meta WHERE key = 'epoch'").get() as { value: string }).value;
  const insert = db.prepare(
    'INSERT INTO players (id, name, token_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  );
  const byToken = db.prepare('SELECT id, name FROM players WHERE token_hash = ?');
  const rename = db.prepare('UPDATE players SET name = ?, updated_at = ? WHERE id = ?');
  const claim = db.prepare('INSERT OR IGNORE INTO discoveries (island_id, player_id, at) VALUES (?, ?, ?)');
  const addV = db.prepare(
    'INSERT OR IGNORE INTO visits (player_id, kind, key, at, hour, moon) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const VCOLS = 'SELECT kind, key, at, hour, moon, rowid AS r FROM visits WHERE player_id = ?';
  const visitsQ = db.prepare(
    `SELECT kind, key, at, hour, moon FROM (
       ${VCOLS} AND kind IN ('visit', 'festival', 'poem')
       UNION ALL SELECT * FROM (${VCOLS} AND kind = 'sight' ORDER BY at DESC, rowid DESC LIMIT ?)
     ) ORDER BY at, r`,
  );
  const visitQ = db.prepare(
    'SELECT kind, key, at, hour, moon FROM visits WHERE player_id = ? AND kind = ? AND key = ?',
  );
  const SELECT_D =
    'SELECT d.island_id AS id, d.player_id AS playerId, p.name AS name, d.at AS at FROM discoveries d JOIN players p ON p.id = d.player_id';
  const one = db.prepare(`${SELECT_D} WHERE d.island_id = ?`);
  // ids are `cx,cz,n`: every id of a cell lies in [`cx,cz,`, `cx,cz-`) because '-' follows ','
  const inCell = db.prepare(`${SELECT_D} WHERE d.island_id >= ? AND d.island_id < ?`);
  const recent = db.prepare(`${SELECT_D} ORDER BY d.at DESC LIMIT ?`);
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
  return {
    epoch,
    cairnStoneById: (id) => (cById.get(id) as unknown as CairnStoneRow | undefined) ?? null,
    cairnLast: (c) => (cLast.get(c) as unknown as CairnStoneRow | undefined) ?? null,
    cairnCount: (c) => Number((cCount.get(c) as { n: number | bigint }).n),
    cairnTail: (c, limit) => (cTail.all(c, limit) as unknown as (CairnStoneRow & { name: string })[]).reverse(),
    insertCairnStone: (c, s, p, at) => {
      const r = cInsert.run(c, s, p, at);
      return Number(r.changes) > 0 ? Number(r.lastInsertRowid) : null;
    },
    claimDiscovery: (i, p, at) => Number(claim.run(i, p, at).changes) > 0,
    discoveriesRecent: (limit) => recent.all(limit) as unknown as Discovery[],
    addVisit: (p, v) => Number(addV.run(p, v.kind, v.key, v.at, v.hour, v.moon).changes) > 0,
    visitOf: (p, k, key) => (visitQ.get(p, k, key) as unknown as VisitRow | undefined) ?? null,
    visitsOf: (p, cap) => visitsQ.all(p, p, cap) as unknown as VisitRow[],
    discoveryOf: (i) => (one.get(i) as unknown as Discovery | undefined) ?? null,
    discoveriesIn: (cells) =>
      cells.flatMap(([cx, cz]) => inCell.all(`${cx},${cz},`, `${cx},${cz}-`) as unknown as Discovery[]),
    createPlayer: (p, tokenHash, now) => void insert.run(p.id, p.name, tokenHash, now, now),
    playerByToken: (h) => (byToken.get(h) as Player | undefined) ?? null,
    setName: (id, name, now) => void rename.run(name, now, id),
    snapshot: (file) => void db.prepare('VACUUM INTO ?').run(file),
    close: () => db.close(),
  };
}
