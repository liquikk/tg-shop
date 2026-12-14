// Промокоды: скидка в процентах или рублях, минимальная сумма, лимит использований, срок,
// «один раз на покупателя» и «только на первый заказ».
import type { PromoCode, PromoPublic } from '../../shared/types.ts';
import { formatPrice } from '../../shared/money.ts';
import { normalizePromo } from '../../shared/validate.ts';
import { AppError, type DB } from './db.ts';
import { tzOffsetMinutes } from './orders.ts';

interface PromoRow {
  id: number; code: string; kind: 'percent' | 'fixed'; value: number; min_total: number; max_uses: number | null;
  used: number; once_per_user: number; first_order: number; expires_at: string | null; active: number; created_at: string;
}

function toPromo(r: PromoRow): PromoCode {
  return {
    id: r.id, code: r.code, kind: r.kind, value: r.value, minTotal: r.min_total, maxUses: r.max_uses, used: r.used,
    oncePerUser: !!r.once_per_user, firstOrder: !!r.first_order, expiresAt: r.expires_at, active: !!r.active, createdAt: r.created_at,
  };
}

export function toPublic(p: PromoCode): PromoPublic {
  return { code: p.code, kind: p.kind, value: p.value, minTotal: p.minTotal };
}

export function listPromos(db: DB): PromoCode[] {
  return (db.prepare('SELECT * FROM promo_codes ORDER BY active DESC, id DESC').all() as unknown as PromoRow[]).map(toPromo);
}

/** timeZone — часовой пояс магазина: дата «до 31.12» значит до конца этого дня по времени магазина */
export function savePromo(db: DB, id: number | null, input: any, opts: { timeZone?: string; createdBy?: number | null } = {}): PromoCode {
  const code = normalizePromo(input?.code);
  if (!code) throw new AppError(400, 'Код — от 2 до 30 букв или цифр, без пробелов', 'code');
  const kind = input?.kind === 'fixed' ? 'fixed' : 'percent';
  const value = Number(input?.value);
  if (!Number.isInteger(value) || value <= 0) throw new AppError(400, 'Размер скидки — целое число больше нуля', 'value');
  if (kind === 'percent' && value > 90) throw new AppError(400, 'Скидка не больше 90%', 'value');
  if (kind === 'fixed' && value > 1_000_000) throw new AppError(400, 'Слишком большая скидка', 'value');
  const minTotal = Number(input?.minTotal ?? 0);
  if (!Number.isInteger(minTotal) || minTotal < 0) throw new AppError(400, 'Минимальная сумма — целое число', 'minTotal');
  let maxUses: number | null = null;
  if (input?.maxUses !== null && input?.maxUses !== undefined && input?.maxUses !== '') {
    maxUses = Number(input.maxUses);
    if (!Number.isInteger(maxUses) || maxUses <= 0) throw new AppError(400, 'Лимит — целое число больше нуля', 'maxUses');
  }
  let expiresAt: string | null = null;
  if (input?.expiresAt) {
    const raw = String(input.expiresAt);
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    let d: Date;
    if (day) {
      const endUtc = Date.UTC(+day[1], +day[2] - 1, +day[3], 23, 59, 59);
      d = new Date(endUtc - tzOffsetMinutes(opts.timeZone ?? 'Europe/Moscow', new Date(endUtc)) * 60_000);
    } else {
      d = new Date(raw);
    }
    if (Number.isNaN(d.getTime())) throw new AppError(400, 'Неверная дата', 'expiresAt');
    expiresAt = d.toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  const args = [code, kind, value, minTotal, maxUses, input?.oncePerUser ? 1 : 0, input?.firstOrder ? 1 : 0, expiresAt, input?.active === false ? 0 : 1];
  try {
    if (id === null) {
      const r = db.prepare(`INSERT INTO promo_codes (code, kind, value, min_total, max_uses, once_per_user, first_order, expires_at, active, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...args, opts.createdBy ?? null);
      id = Number(r.lastInsertRowid);
    } else {
      const r = db.prepare(`UPDATE promo_codes SET code = ?, kind = ?, value = ?, min_total = ?, max_uses = ?, once_per_user = ?,
        first_order = ?, expires_at = ?, active = ? WHERE id = ?`).run(...args, id);
      if (!r.changes) throw new AppError(404, 'Промокод не найден');
    }
  } catch (e) {
    if (String((e as Error).message).includes('UNIQUE')) throw new AppError(409, 'Такой код уже есть', 'code');
    throw e;
  }
  return toPromo(db.prepare('SELECT * FROM promo_codes WHERE id = ?').get(id) as unknown as PromoRow);
}

export function deletePromo(db: DB, id: number): void {
  // Заказы хранят код текстом, поэтому удаление промокода историю не ломает (promo_id просто никуда не ведёт)
  if (!db.prepare('DELETE FROM promo_codes WHERE id = ?').run(id).changes) throw new AppError(404, 'Промокод не найден');
}

/**
 * Находит действующий промокод. itemsTotal — если передан, проверяется минимальная сумма.
 * Ошибки — понятным текстом для поля «Промокод».
 */
export function resolvePromo(db: DB, rawCode: string, opts: { itemsTotal?: number; userId?: number | null; now?: Date } = {}): PromoCode {
  const code = normalizePromo(rawCode);
  const row = code ? (db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(code) as PromoRow | undefined) : undefined;
  if (!row || !row.active) throw new AppError(400, 'Такого промокода нет', 'promoCode');
  const p = toPromo(row);
  const now = (opts.now ?? new Date()).toISOString();
  if (p.expiresAt && p.expiresAt < now) throw new AppError(400, 'Срок действия промокода закончился', 'promoCode');
  if (p.maxUses !== null && p.used >= p.maxUses) throw new AppError(400, 'Промокод больше не действует', 'promoCode');
  if (p.oncePerUser && opts.userId) {
    const usedBefore = db.prepare("SELECT 1 FROM orders WHERE user_id = ? AND promo_id = ? AND status != 'cancelled' LIMIT 1")
      .get(opts.userId, p.id);
    if (usedBefore) throw new AppError(400, 'Вы уже использовали этот промокод', 'promoCode');
  }
  if (p.firstOrder && opts.userId) {
    const ordered = db.prepare("SELECT 1 FROM orders WHERE user_id = ? AND status != 'cancelled' LIMIT 1").get(opts.userId);
    if (ordered) throw new AppError(400, 'Этот промокод — только на первый заказ', 'promoCode');
  }
  if (opts.itemsTotal !== undefined && opts.itemsTotal < p.minTotal) {
    throw new AppError(400, `Промокод действует при заказе от ${formatPrice(p.minTotal)}`, 'promoCode');
  }
  return p;
}

/** +1 / −1 к счётчику использований (отмена заказа возвращает использование). */
export function bumpPromoUse(db: DB, promoId: number | null, delta: 1 | -1): void {
  if (!promoId) return;
  db.prepare('UPDATE promo_codes SET used = MAX(0, used + ?) WHERE id = ?').run(delta, promoId);
}

/**
 * Можно ли вернуть в работу отменённый заказ с промокодом: лимит и «один раз на покупателя»
 * могли исчерпаться, пока заказ был отменён. Срок не проверяем — заказ оформлен, пока код действовал.
 */
export function assertPromoRestorable(db: DB, orderId: number): void {
  const o = db.prepare('SELECT promo_id, user_id FROM orders WHERE id = ?').get(orderId) as { promo_id: number | null; user_id: number | null } | undefined;
  if (!o?.promo_id) return;
  const row = db.prepare('SELECT * FROM promo_codes WHERE id = ?').get(o.promo_id) as PromoRow | undefined;
  if (!row) return;
  const p = toPromo(row);
  if (p.maxUses !== null && p.used >= p.maxUses) {
    throw new AppError(409, `Промокод ${p.code} уже израсходован — вернуть заказ со скидкой нельзя. Оформите новый заказ`);
  }
  if (p.oncePerUser && o.user_id) {
    const other = db.prepare("SELECT id FROM orders WHERE user_id = ? AND promo_id = ? AND status != 'cancelled' AND id != ? LIMIT 1")
      .get(o.user_id, p.id, orderId) as { id: number } | undefined;
    if (other) throw new AppError(409, `Покупатель уже использовал промокод ${p.code} в заказе №${other.id} — вернуть этот заказ нельзя`);
  }
  if (p.firstOrder && o.user_id) {
    // Заказ перестал быть первым, если пока он был отменён, покупатель оформил другой
    const earlier = db.prepare(`SELECT o2.id FROM orders o2, orders o1 WHERE o1.id = ? AND o2.user_id = o1.user_id AND o2.id != o1.id
      AND o2.status != 'cancelled' AND (o2.created_at < o1.created_at OR (o2.created_at = o1.created_at AND o2.id < o1.id)) LIMIT 1`)
      .get(orderId) as { id: number } | undefined;
    if (earlier) throw new AppError(409, `Промокод ${p.code} — только на первый заказ, а у покупателя уже есть заказ №${earlier.id}. Вернуть этот заказ со скидкой нельзя`);
  }
}
