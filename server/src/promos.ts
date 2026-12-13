// Промокоды: скидка в процентах или рублях, минимальная сумма, лимит использований, срок, «один раз на покупателя».
import type { PromoCode, PromoPublic } from '../../shared/types.ts';
import { formatPrice } from '../../shared/money.ts';
import { normalizePromo } from '../../shared/validate.ts';
import { AppError, type DB } from './db.ts';

interface PromoRow {
  id: number; code: string; kind: 'percent' | 'fixed'; value: number; min_total: number; max_uses: number | null;
  used: number; once_per_user: number; expires_at: string | null; active: number; created_at: string;
}

function toPromo(r: PromoRow): PromoCode {
  return {
    id: r.id, code: r.code, kind: r.kind, value: r.value, minTotal: r.min_total, maxUses: r.max_uses, used: r.used,
    oncePerUser: !!r.once_per_user, expiresAt: r.expires_at, active: !!r.active, createdAt: r.created_at,
  };
}

export function toPublic(p: PromoCode): PromoPublic {
  return { code: p.code, kind: p.kind, value: p.value, minTotal: p.minTotal };
}

export function listPromos(db: DB): PromoCode[] {
  return (db.prepare('SELECT * FROM promo_codes ORDER BY active DESC, id DESC').all() as unknown as PromoRow[]).map(toPromo);
}

export function savePromo(db: DB, id: number | null, input: any): PromoCode {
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
    const d = new Date(String(input.expiresAt));
    if (Number.isNaN(d.getTime())) throw new AppError(400, 'Неверная дата', 'expiresAt');
    expiresAt = d.toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  const args = [code, kind, value, minTotal, maxUses, input?.oncePerUser ? 1 : 0, expiresAt, input?.active === false ? 0 : 1];
  try {
    if (id === null) {
      const r = db.prepare(`INSERT INTO promo_codes (code, kind, value, min_total, max_uses, once_per_user, expires_at, active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(...args);
      id = Number(r.lastInsertRowid);
    } else {
      const r = db.prepare(`UPDATE promo_codes SET code = ?, kind = ?, value = ?, min_total = ?, max_uses = ?, once_per_user = ?,
        expires_at = ?, active = ? WHERE id = ?`).run(...args, id);
      if (!r.changes) throw new AppError(404, 'Промокод не найден');
    }
  } catch (e) {
    if (String((e as Error).message).includes('UNIQUE')) throw new AppError(409, 'Такой код уже есть', 'code');
    throw e;
  }
  return toPromo(db.prepare('SELECT * FROM promo_codes WHERE id = ?').get(id) as unknown as PromoRow);
}

export function deletePromo(db: DB, id: number): void {
  // Заказы хранят код текстом, поэтому удаление промокода историю не ломает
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
    const usedBefore = db.prepare("SELECT 1 FROM orders WHERE user_id = ? AND promo_code = ? COLLATE NOCASE AND status != 'cancelled' LIMIT 1")
      .get(opts.userId, p.code);
    if (usedBefore) throw new AppError(400, 'Вы уже использовали этот промокод', 'promoCode');
  }
  if (opts.itemsTotal !== undefined && opts.itemsTotal < p.minTotal) {
    throw new AppError(400, `Промокод действует при заказе от ${formatPrice(p.minTotal)}`, 'promoCode');
  }
  return p;
}

/** +1 / −1 к счётчику использований (отмена заказа возвращает использование). */
export function bumpPromoUse(db: DB, code: string | null, delta: 1 | -1): void {
  if (!code) return;
  db.prepare('UPDATE promo_codes SET used = MAX(0, used + ?) WHERE code = ?').run(delta, code);
}
