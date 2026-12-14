// Проверка пользователя мини-приложения по подписи Telegram.
// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
import crypto from 'node:crypto';
import type { AdminUser, Me } from '../../shared/types.ts';
import type { Config } from './config.ts';
import { AppError, nowIso, type DB } from './db.ts';

export interface TgUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
}

export function verifyInitData(initData: string, botToken: string, maxAgeSec: number, now = Date.now()): TgUser | null {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete('hash');
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = crypto.createHmac('sha256', secret).update(dataCheckString).digest();
  if (!crypto.timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return null;
  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || now / 1000 - authDate > maxAgeSec) return null;
  try {
    const user = JSON.parse(params.get('user') || 'null');
    if (!user || !Number.isInteger(user.id)) return null;
    return user as TgUser;
  } catch {
    return null;
  }
}

/** Подписывает initData так же, как Telegram. Нужно для тестов. */
export function signInitData(fields: Record<string, string>, botToken: string): string {
  const params = new URLSearchParams(fields);
  const dcs = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  params.set('hash', crypto.createHmac('sha256', secret).update(dcs).digest('hex'));
  return params.toString();
}

export const DEMO_CUSTOMER: TgUser = { id: 1001, first_name: 'Анна', last_name: 'Демо', username: 'demo_customer' };
export const DEMO_SELLER: TgUser = { id: 1002, first_name: 'Мария', last_name: 'Продавец', username: 'demo_seller' };

/** Числовой id анонимного посетителя демо по метке браузера — за пределами id Telegram */
export function browserVisitorId(token: string): number {
  const h = crypto.createHash('sha256').update(token).digest();
  return 8_000_000_000_000_000 + (h.readUInt32BE(0) % 1_000_000) * 1_000_000 + (h.readUInt32BE(4) % 1_000_000);
}

export function upsertUser(db: DB, u: TgUser): void {
  db.prepare(`INSERT INTO users (tg_id, first_name, last_name, username, last_seen) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(tg_id) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name,
      username = excluded.username, last_seen = excluded.last_seen`)
    .run(u.id, u.first_name || '', u.last_name || '', u.username || null, nowIso());
}

export function isAdmin(db: DB, cfg: Config, tgId: number): boolean {
  if (cfg.adminIds.includes(tgId)) return true;
  if (tgId === DEMO_SELLER.id) return cfg.demo;
  const row = db.prepare('SELECT is_admin FROM users WHERE tg_id = ?').get(tgId) as { is_admin: number } | undefined;
  return !!row?.is_admin;
}

export function setAdmin(db: DB, u: TgUser): void {
  upsertUser(db, u);
  db.prepare('UPDATE users SET is_admin = 1 WHERE tg_id = ?').run(u.id);
}

export function listAdminIds(db: DB, cfg: Config): number[] {
  const ids = (db.prepare('SELECT tg_id FROM users WHERE is_admin = 1').all() as { tg_id: number }[]).map((r) => r.tg_id);
  return [...new Set([...cfg.adminIds, ...ids])];
}

/**
 * Определяет пользователя по заголовку Authorization:
 *  - «tma <initData>» — мини-приложение внутри Telegram;
 *  - «demo customer|seller» — только в демо-режиме, для просмотра в обычном браузере.
 */
export function authenticate(db: DB, cfg: Config, header: string | undefined): Me | null {
  if (!header) return null;
  const [scheme, ...rest] = header.split(' ');
  const value = rest.join(' ');
  let user: TgUser | null = null;
  let demo = false;
  if (scheme === 'tma') {
    user = verifyInitData(value, cfg.botToken, cfg.initDataMaxAge);
  } else if (scheme === 'demo' && cfg.demo) {
    // «demo <роль> <метка браузера>»: у каждого браузера свой анонимный посетитель,
    // иначе имя и телефон, введённые одним посетителем, увидели бы другие
    const [role, token] = value.split(' ');
    const base = role === 'seller' ? DEMO_SELLER : DEMO_CUSTOMER;
    user = token && /^[a-z0-9]{12,40}$/.test(token) ? { ...base, id: browserVisitorId(token), username: undefined } : base;
    demo = true;
    if (user.id !== base.id) {
      upsertUser(db, user);
      const me = { id: user.id, firstName: user.first_name, lastName: user.last_name || '', username: null, isAdmin: role === 'seller', demo };
      return me;
    }
  }
  if (!user) return null;
  upsertUser(db, user);
  return {
    id: user.id,
    firstName: user.first_name || '',
    lastName: user.last_name || '',
    username: user.username || null,
    // В демо-магазине кабинет продавца открыт всем, чтобы его можно было посмотреть, но в «песочнице»:
    // чужие заказы, настройки и рассылки скрыты (см. access.ts), а данные сбрасываются по расписанию
    isAdmin: isAdmin(db, cfg, user.id) || (cfg.demo && user.id !== DEMO_CUSTOMER.id),
    demo,
  };
}

export function listAdmins(db: DB, cfg: Config): AdminUser[] {
  const rows = db.prepare('SELECT tg_id, first_name, last_name, username, is_admin FROM users').all() as
    { tg_id: number; first_name: string; last_name: string; username: string | null; is_admin: number }[];
  const byId = new Map(rows.map((r) => [r.tg_id, r]));
  const out: AdminUser[] = [];
  for (const id of cfg.adminIds) {
    const u = byId.get(id);
    out.push({ id, name: u ? [u.first_name, u.last_name].filter(Boolean).join(' ') : `ID ${id}`, username: u?.username ?? null, source: 'env' });
  }
  for (const u of rows) {
    if (u.is_admin && !cfg.adminIds.includes(u.tg_id)) {
      out.push({ id: u.tg_id, name: [u.first_name, u.last_name].filter(Boolean).join(' ') || `ID ${u.tg_id}`, username: u.username, source: 'bot' });
    }
  }
  return out;
}

export function revokeAdmin(db: DB, cfg: Config, id: number): void {
  if (cfg.adminIds.includes(id)) throw new AppError(400, 'Этот продавец задан в настройках сервера (ADMIN_IDS) — уберите его там');
  if (!db.prepare('UPDATE users SET is_admin = 0 WHERE tg_id = ? AND is_admin = 1').run(id).changes) throw new AppError(404, 'Продавец не найден');
}
