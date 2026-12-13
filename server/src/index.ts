import { buildApi } from './api.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import type { Ctx } from './events.ts';
import { createServer } from './http.ts';
import { resetDemo, seedDefaults } from './demo.ts';
import { backupDaily } from './backup.ts';

const cfg = loadConfig();
const db = openDb(cfg.dbPath);
const ctx: Ctx = { db, cfg };

if (cfg.demo) {
  resetDemo(db);
  // Демо сбрасывается каждые 6 часов, чтобы посетители всегда видели аккуратный магазин
  setInterval(() => resetDemo(db), 6 * 3600_000).unref();
} else {
  seedDefaults(db);
  backupDaily(db, cfg.dbPath);
}

let webhook: Parameters<typeof createServer>[0]['raw'];
let stopBot: (() => Promise<void>) | undefined;
if (cfg.botToken) {
  const { startBot } = await import('./bot.ts');
  const bot = await startBot(ctx);
  webhook = bot.webhook;
  ctx.sendDocument = bot.sendDocument;
  ctx.botUsername = bot.botUsername;
  if (cfg.paymentToken) ctx.createInvoiceLink = bot.createInvoiceLink;
  stopBot = bot.stop;
} else {
  console.log('BOT_TOKEN не задан: магазин работает без бота и уведомлений');
}

const server = createServer({
  router: buildApi(ctx),
  staticDir: cfg.webDist,
  trustProxyHops: cfg.trustProxyHops,
  raw: webhook,
});

server.listen(cfg.port, () => {
  console.log(`Магазин: http://localhost:${cfg.port}${cfg.demo ? ' (демо-режим)' : ''}`);
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    server.close();
    await stopBot?.().catch(() => {});
    db.close();
    process.exit(0);
  });
}
