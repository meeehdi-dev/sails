import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './db.ts';
import type { LogFn } from './http.ts';

const NAME = /^sails-\d{8}\.db$/;
const DAY_MS = 86_400_000;

/** Snapshot file for the UTC day of `now`. */
export const backupName = (now: number): string =>
  `sails-${new Date(now).toISOString().slice(0, 10).replaceAll('-', '')}.db`;

/** Writes today's snapshot if missing, then keeps the newest `keep`. Never throws. */
export function backupNow(db: Db, dir: string, keep: number, now: number, log: LogFn): void {
  try {
    mkdirSync(dir, { recursive: true });
    const today = backupName(now);
    if (!readdirSync(dir).includes(today)) {
      try {
        db.snapshot(join(dir, today));
      } catch (e) {
        rmSync(join(dir, today), { force: true }); // a partial file would pass the exists-check tomorrow
        throw e;
      }
      log('info', 'backup written', { file: today });
    }
    for (const f of readdirSync(dir)
      .filter((n) => NAME.test(n))
      .sort()
      .slice(0, -Math.max(1, keep)))
      rmSync(join(dir, f));
  } catch (e) {
    log('error', 'backup failed', { error: String(e) });
  }
}

/** Boot snapshot, then every 24 h (unref'd). Returns the timer. */
export function scheduleBackups(db: Db, dir: string, keep: number, log: LogFn): NodeJS.Timeout {
  backupNow(db, dir, keep, Date.now(), log);
  const t = setInterval(() => backupNow(db, dir, keep, Date.now(), log), DAY_MS);
  t.unref();
  return t;
}
