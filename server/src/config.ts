import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// .env подхватывается, если есть; переменные окружения сервера важнее
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

export interface Config {
  port: number;
  dbPath: string;
  botToken: string;
  publicUrl: string;
  adminPassword: string;
  adminIds: number[];
  demo: boolean;
  webDist: string;
  /** Сколько секунд действительна подпись initData от Telegram */
  initDataMaxAge: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const demo = env.DEMO === '1' || env.DEMO === 'true';
  return {
    port: Number(env.PORT) || 3000,
    dbPath: env.DB_PATH ? path.resolve(ROOT, env.DB_PATH) : path.join(ROOT, 'data', demo ? 'demo.db' : 'shop.db'),
    botToken: (env.BOT_TOKEN || '').trim(),
    publicUrl: (env.PUBLIC_URL || '').trim().replace(/\/+$/, ''),
    adminPassword: (env.ADMIN_PASSWORD || '').trim(),
    adminIds: (env.ADMIN_IDS || '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0),
    demo,
    webDist: path.join(ROOT, 'web', 'dist'),
    initDataMaxAge: 24 * 3600,
  };
}
