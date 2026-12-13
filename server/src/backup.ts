// Резервная копия базы раз в сутки, хранятся 14 последних.
import fs from 'node:fs';
import path from 'node:path';
import type { DB } from './db.ts';

export function backupNow(db: DB, dbPath: string, keep = 14): string {
  const dir = path.join(path.dirname(dbPath), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `shop-${new Date().toISOString().slice(0, 10)}.db`);
  if (fs.existsSync(file)) fs.rmSync(file);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const old = fs.readdirSync(dir).filter((f) => /^shop-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse().slice(keep);
  for (const f of old) fs.rmSync(path.join(dir, f));
  return file;
}

export function backupDaily(db: DB, dbPath: string): void {
  if (dbPath === ':memory:') return;
  const run = () => {
    try { backupNow(db, dbPath); } catch (e) { console.error('Резервная копия не сделана:', (e as Error).message); }
  };
  setTimeout(run, 60_000).unref();
  setInterval(run, 24 * 3600_000).unref();
}
