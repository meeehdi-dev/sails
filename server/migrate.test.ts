import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate, openDb } from './db.ts';

/** Rows in every table; the schema comes from the real first 15 migrations (the previous prod release). */
const PROD_ROWS = `
  INSERT INTO players VALUES ('p1', 'ada', 't1', 'r1', 1, 1), ('p2', 'bo', 't2', 'r2', 2, 2);
  INSERT INTO discoveries VALUES ('0,0,0', 'p1', 5);
  INSERT INTO lanterns VALUES ('l1', 'p1', 0, 0, 0, 1, 1, 1);
  INSERT INTO cairn_stones (cairn_id, stone_id, player_id, at) VALUES ('c', 's1', 'p2', 6);
  INSERT INTO sky_finds VALUES (1, 1, 'p1', 7);
  INSERT INTO bottles (id, player_id, phrases, x, z, created_at, found_by) VALUES ('b1', 'p1', '[]', 0, 0, 1, 'p2');
  INSERT INTO catches VALUES ('f1', 'cod', 'p1', 8, 40);
  INSERT INTO fish_stats VALUES ('cod', 1, 'p1', 'f1', 8);`;

describe('D1 migration', () => {
  it('upgrades a prod-version database, keeping data', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'sails-mig-')), 'x.db');
    const raw = new DatabaseSync(path);
    migrate(raw, 15);
    raw.exec(PROD_ROWS);
    assert.equal((raw.prepare('SELECT count(*) AS n FROM catches').get() as { n: number }).n, 1);
    assert.equal((raw.prepare('SELECT count(*) AS n FROM fish_stats').get() as { n: number }).n, 1);
    const stale = new DatabaseSync(path); // a second connection with a statement prepared before the migration
    const stmt = stale.prepare('SELECT id, name FROM players WHERE token_hash = ?');
    assert.equal(stmt.get('t1')?.name, 'ada');
    raw.close();

    const db = openDb(path);
    assert.deepEqual({ ...db.playerByToken('t2') }, { id: 'p2', name: 'bo' });
    assert.equal(db.discoveryOf('0,0,0')?.name, 'ada');
    assert.equal(db.cairnCount('c'), 1);
    db.createPlayer({ id: 'p3', name: 'cy' }, 't3', 3);
    assert.deepEqual({ ...db.playerByToken('t3') }, { id: 'p3', name: 'cy' });
    db.close();

    assert.equal(stmt.get('t3')?.name, 'cy'); // re-prepares transparently after the schema change
    stale.close();

    const chk = new DatabaseSync(path);
    const names = (chk.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
      (r) => r.name,
    );
    for (const gone of ['lanterns', 'sky_finds', 'bottles', 'catches', 'fish_stats', 'players_new'])
      assert.ok(!names.includes(gone), gone);
    assert.equal((chk.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 21);
    assert.equal(chk.prepare('PRAGMA foreign_key_check').all().length, 0);
    // the previous container's insert (with recovery_hash) still works during a rolling deploy
    chk.exec(
      "INSERT INTO players (id, name, token_hash, recovery_hash, created_at, updated_at) VALUES ('p4','d','t4','rx',1,1)",
    );
    chk.close();
  });
});

describe('V4 migration', () => {
  it('drops pass and secret records and plain-island discoveries, and sister-lobe discoveries without a pass row, keeping the rest', () => {
    const raw = new DatabaseSync(':memory:');
    migrate(raw, 20);
    raw.exec(`
      INSERT INTO players (id, name, token_hash, created_at, updated_at) VALUES ('p1', 'ada', 't1', 1, 1);
      INSERT INTO discoveries VALUES ('0,0,0', 'p1', 5), ('0,0,2', 'p1', 5), ('1,1,0', 'p1', 5), ('2,2,3', 'p1', 5);
      INSERT INTO visits VALUES ('p1', 'visit', '0,0,1', 1, 1, 0), ('p1', 'pass', '0,0,2', 1, 1, 0),
        ('p1', 'secret', '3,3', 1, 1, 0), ('p1', 'sight', '1,1,1', 1, 1, 0), ('p1', 'festival', 'celtic:1,1,1', 1, 1, 0);
      INSERT INTO cairn_stones (cairn_id, stone_id, player_id, at) VALUES ('c', 's1', 'p1', 6), ('c', 's2', 'p1', 7);`);
    migrate(raw);
    const col = (sql: string): string[] => (raw.prepare(sql).all() as { v: string }[]).map((r) => r.v);
    assert.deepEqual(col('SELECT kind AS v FROM visits ORDER BY kind'), ['festival', 'sight', 'visit']);
    assert.deepEqual(col('SELECT island_id AS v FROM discoveries ORDER BY island_id'), ['0,0,0', '1,1,0']);
    assert.deepEqual(col('SELECT stone_id AS v FROM cairn_stones ORDER BY seq'), ['s1', 's2']);
    raw.close();
  });
});

describe('world epoch', () => {
  it('is stable across reopen and new after a wipe', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sails-epoch-'));
    const path = join(dir, 'x.db');
    const a = openDb(path);
    const epoch = a.epoch;
    assert.match(epoch, /^[0-9a-f]{16}$/);
    a.close();
    const b = openDb(path);
    assert.equal(b.epoch, epoch);
    b.close();
    rmSync(path);
    rmSync(path + '-wal', { force: true });
    rmSync(path + '-shm', { force: true });
    const c = openDb(path);
    assert.notEqual(c.epoch, epoch);
    c.close();
  });
});
