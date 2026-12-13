// Sails server: `node server/main.ts` (Node type stripping). Config comes from env, see README of S21 in the roadmap.
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { scheduleBackups } from './backup.ts';
import { openDb } from './db.ts';
import { pruneBottles } from './bottles.ts';
import { pruneOld } from './lanterns.ts';
import { handler, makeCtx, type LogFn } from './http.ts';
import { attachWs } from './world.ts';

const log: LogFn = (level, msg, extra) =>
  console[level === 'info' ? 'log' : level](JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra }));

const port = Number(process.env.PORT ?? 8787);
const dbPath = process.env.DB_PATH ?? './data/sails.db';
const db = openDb(dbPath);
const ctx = makeCtx(
  db,
  {
    allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    trustProxy: process.env.TRUST_PROXY === '1',
    maxBodyBytes: 4096,
    skyDebug: process.env.SKY_DEBUG === '1',
    fishDebug: process.env.FISH_DEBUG === '1',
  },
  log,
);

if (ctx.config.skyDebug) log('warn', 'SKY_DEBUG is set: star finds skip the twinkle and slot checks (dev only)');
if (ctx.config.fishDebug) log('warn', 'FISH_DEBUG is set: catches skip the conditions check (dev only)');

const PRUNE_MS = 3_600_000;
const prune = setInterval(() => (pruneOld(db, Date.now()), pruneBottles(db, Date.now())), PRUNE_MS);
prune.unref();
pruneOld(db, Date.now());
pruneBottles(db, Date.now());

// BACKUP_DIR=off disables; default is `backups/` next to the DB. Copies stay on the same volume until ops moves them off-host.
const backupDir = process.env.BACKUP_DIR ?? join(dirname(dbPath), 'backups');
if (backupDir !== 'off' && dbPath !== ':memory:')
  scheduleBackups(db, backupDir, Number(process.env.BACKUP_KEEP ?? 7) || 7, log);

const server = createServer(handler(ctx));
const wss = attachWs(server, ctx);
server.listen(port, () => log('info', 'listening', { port }));

let stopping = false;
function shutdown(signal: string): void {
  if (stopping) return;
  stopping = true;
  log('info', 'shutting down', { signal });
  for (const c of wss.clients) c.close(1001, 'server shutting down');
  server.close(() => {
    db.close();
    process.exit(0);
  });
  server.closeIdleConnections();
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
