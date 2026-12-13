import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface Player {
  id: string;
  name: string;
}

export interface Db {
  createPlayer(p: Player, tokenHash: string, recoveryHash: string, now: number): void;
  playerByToken(tokenHash: string): Player | null;
  playerByRecovery(recoveryHash: string): Player | null;
  setName(id: string, name: string, now: number): void;
  setToken(id: string, tokenHash: string): void;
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
  return {
    createPlayer: (p, tokenHash, recoveryHash, now) => void insert.run(p.id, p.name, tokenHash, recoveryHash, now, now),
    playerByToken: (h) => (byToken.get(h) as Player | undefined) ?? null,
    playerByRecovery: (h) => (byRecovery.get(h) as Player | undefined) ?? null,
    setName: (id, name, now) => void rename.run(name, now, id),
    setToken: (id, h) => void retoken.run(h, id),
    close: () => db.close(),
  };
}
