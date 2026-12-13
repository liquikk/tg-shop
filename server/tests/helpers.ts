import type { AddressInfo } from 'node:net';
import { buildApi } from '../src/api.ts';
import { signInitData } from '../src/auth.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import type { Ctx } from '../src/events.ts';
import { createServer } from '../src/http.ts';
import { saveCategories, saveProduct, saveSettings } from '../src/shop.ts';

export const BOT_TOKEN = '123456:TEST-token';

export function makeCtx(overrides: Partial<Config> = {}): Ctx {
  const cfg = { ...loadConfig({}), dbPath: ':memory:', botToken: BOT_TOKEN, adminPassword: 'secret', ...overrides };
  return { db: openDb(':memory:'), cfg };
}

/** Магазин с двумя товарами: свитер с остатками и носки под заказ. */
export function seedShop(ctx: Ctx) {
  saveSettings(ctx.db, { name: 'Тест', freeDeliveryFrom: 10000 });
  const [cat] = saveCategories(ctx.db, [{ title: 'Одежда', emoji: '' }]);
  const sweater = saveProduct(ctx.db, null, {
    title: 'Свитер', price: 5000, categoryId: cat.id, active: true, oldPrice: null, badge: null, description: '',
    variants: [{ size: 'S', color: 'Белый', stock: 2 }, { size: 'M', color: 'Белый', stock: 0 }],
  });
  const socks = saveProduct(ctx.db, null, {
    title: 'Носки', price: 900, categoryId: null, active: true, oldPrice: null, badge: null, description: '',
    variants: [{ size: '', color: '', stock: null }],
  });
  return { sweater, socks };
}

export async function startServer(ctx: Ctx) {
  const server = createServer({ router: buildApi(ctx), staticDir: null, trustProxyHops: 0 });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, opts: { auth?: string; body?: unknown; raw?: Uint8Array; type?: string; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { ...(opts.headers || {}) };
    if (opts.auth) headers.Authorization = opts.auth;
    let body: Uint8Array | string | undefined;
    if (opts.raw) { body = opts.raw; headers['Content-Type'] = opts.type || 'application/octet-stream'; }
    else if (opts.body !== undefined) { body = JSON.stringify(opts.body); headers['Content-Type'] = 'application/json'; }
    const res = await fetch(base + path, { method, headers, body });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* не JSON */ }
    return { status: res.status, json, text, headers: res.headers };
  };
  return { base, call, close: () => new Promise<void>((r) => server.close(() => r())) };
}

export const orderBody = (items: { variantId: number; qty: number }[], extra: Record<string, unknown> = {}) => ({
  items, name: 'Анна', phone: '+7 902 123-45-67', deliveryId: 'pickup', address: '', comment: '', payment: 'Перевод по номеру телефона', ...extra,
});

/** Заголовок авторизации как у настоящего мини-приложения */
export const tma = (id: number, extra: Record<string, string> = {}) =>
  'tma ' + signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id, first_name: 'Анна', username: `u${id}` }), ...extra }, BOT_TOKEN);

export const customer = (id: number) => ({ id, firstName: 'Анна', lastName: '', username: null, isAdmin: false, demo: false });
