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
  /** Часовой пояс магазина: «сегодня» в статистике считается по нему */
  timeZone: string;
  /** Токен платёжного провайдера из BotFather (ЮKassa и др.) — включает оплату картой */
  paymentToken: string;
  /** Короткое имя мини-приложения из BotFather (/newapp) — для ссылок t.me/бот/приложение */
  miniAppName: string;
  /** Сколько прокси стоит перед сервером: адрес клиента берётся из X-Forwarded-For с учётом этого */
  trustProxyHops: number;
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
    timeZone: validTimeZone(env.SHOP_TZ) ?? 'Europe/Moscow',
    paymentToken: (env.PAYMENT_PROVIDER_TOKEN || '').trim(),
    miniAppName: /^[a-z0-9_]{3,30}$/i.test(env.MINI_APP_NAME || '') ? env.MINI_APP_NAME! : '',
    trustProxyHops: Math.max(0, Math.min(5, Number(env.TRUST_PROXY ?? (env.RENDER ? 1 : 0)) || 0)),
  };
}

function validTimeZone(tz: string | undefined): string | null {
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat('ru-RU', { timeZone: tz });
    return tz;
  } catch {
    console.warn(`Неизвестный часовой пояс SHOP_TZ=${tz}, используется Europe/Moscow`);
    return null;
  }
}
