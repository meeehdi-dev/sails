import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { backupName, backupNow } from './backup.ts';
import { openDb } from './db.ts';

describe('backup', () => {
  it('writes a restorable snapshot, is idempotent per day, keeps the newest N', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sails-bk-'));
    const src = join(dir, 'live.db');
    const db = openDb(src);
    db.createPlayer({ id: 'p1', name: 'Ann' }, 'th', 'rh', 1);
    const bk = join(dir, 'backups');
    for (const d of ['20200101', '20200102', '20200103']) {
      backupNow(db, bk, 3, Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6)), () => {});
    }
    const now = Date.UTC(2020, 0, 4);
    const logs: string[] = [];
    backupNow(db, bk, 3, now, (_l, m) => logs.push(m));
    backupNow(db, bk, 3, now, (_l, m) => logs.push(m));
    assert.deepEqual(readdirSync(bk).sort(), ['sails-20200102.db', 'sails-20200103.db', 'sails-20200104.db']);
    assert.deepEqual(logs, ['backup written']);
    const copy = new DatabaseSync(join(bk, backupName(now)));
    assert.equal((copy.prepare('SELECT name FROM players').get() as { name: string }).name, 'Ann');
    copy.close();
    db.close();
  });
  it('never throws on failure', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sails-bk-'));
    writeFileSync(join(dir, 'file'), '');
    const logs: string[] = [];
    backupNow(openDb(':memory:'), join(dir, 'file', 'x'), 7, 0, (l) => logs.push(l));
    assert.deepEqual(logs, ['error']);
    assert.ok(existsSync(dir));
  });
});

describe('migrations', () => {
  it('a second process opening the same file is a no-op', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'sails-mg-')), 'a.db');
    const a = openDb(f);
    a.createPlayer({ id: 'p1', name: 'Ann' }, 'th', 'rh', 1);
    const b = openDb(f);
    assert.equal(b.playerByToken('th')?.name, 'Ann');
    a.close();
    b.close();
  });
});
