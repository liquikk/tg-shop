// Ограничения демо-режима. В демо кабинет продавца открыт посетителям, чтобы его можно было посмотреть,
// но чужие персональные данные они видеть не должны, а настройки и диск — защищены от порчи.
import type { Me, Order } from '../../shared/types.ts';
import { DEMO_CUSTOMER, DEMO_SELLER } from './auth.ts';
import type { Config } from './config.ts';
import { AppError, type DB } from './db.ts';

/** Чьи заказы видит продавец: undefined — все; число — только демо-заказы и свои (демо-режим). */
export function orderScope(cfg: Config, me: Pick<Me, 'id'>): number | undefined {
  return cfg.demo ? me.id : undefined;
}

/** Заказ виден продавцу в демо, если он из демо-данных или его оформил сам посетитель. */
export function canSeeOrder(cfg: Config, me: Pick<Me, 'id'>, order: Pick<Order, 'userId'>): boolean {
  if (!cfg.demo) return true;
  return order.userId === null || order.userId === DEMO_CUSTOMER.id || order.userId === DEMO_SELLER.id || order.userId === me.id;
}

/** SQL-условие видимости заказов для демо (используется в списках). */
export function scopeSql(visibleTo: number | undefined): { sql: string; args: number[] } {
  if (visibleTo === undefined) return { sql: '', args: [] };
  return { sql: '(user_id IS NULL OR user_id IN (?, ?, ?))', args: [DEMO_CUSTOMER.id, DEMO_SELLER.id, visibleTo] };
}

export const DEMO_LIMITS = {
  products: 30,
  images: 80,
  imageBytes: 1024 * 1024,
  promos: 15,
};

export type DemoAction = 'settings' | 'product' | 'image' | 'promo' | 'export' | 'admins' | 'catalogOrder';

/** Бросает понятную ошибку, если действие в демо запрещено или превышен лимит. */
export function assertDemoAllowed(db: DB, cfg: Config, action: DemoAction, opts: { bytes?: number } = {}): void {
  if (!cfg.demo) return;
  const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  switch (action) {
    case 'settings':
      // Название, контакты и способы оплаты видят все посетители — их в демо не меняем (защита от фишинга)
      throw new AppError(403, 'В демо-версии настройки магазина только для просмотра');
    case 'export':
      throw new AppError(403, 'В демо-версии выгрузка отключена');
    case 'admins':
      throw new AppError(403, 'В демо-версии список продавцов не меняется');
    case 'catalogOrder':
      throw new AppError(403, 'В демо-версии порядок товаров в каталоге не меняется');
    case 'product':
      if (count('SELECT COUNT(*) AS n FROM products WHERE deleted = 0') >= DEMO_LIMITS.products) {
        throw new AppError(429, 'В демо-магазине уже много товаров — он очистится в течение нескольких часов');
      }
      return;
    case 'image':
      if ((opts.bytes ?? 0) > DEMO_LIMITS.imageBytes) throw new AppError(413, 'В демо-версии фото — не больше 1 МБ');
      if (count('SELECT COUNT(*) AS n FROM images') >= DEMO_LIMITS.images) {
        throw new AppError(429, 'В демо-магазине уже много фото — он очистится в течение нескольких часов');
      }
      return;
    case 'promo':
      if (count('SELECT COUNT(*) AS n FROM promo_codes') >= DEMO_LIMITS.promos) throw new AppError(429, 'В демо-магазине уже много промокодов');
      return;
  }
}

/**
 * Демо: товары и промокоды из демо-набора видят все посетители, поэтому менять их нельзя
 * (иначе любой мог бы подменить название или описание на «переводите на карту …»).
 * Посетитель меняет только то, что создал сам.
 */
export function assertDemoOwner(db: DB, cfg: Config, me: Pick<Me, 'id'>, what: 'product' | 'promo', id: number): void {
  if (!cfg.demo) return;
  const table = what === 'product' ? 'products' : 'promo_codes';
  const row = db.prepare(`SELECT created_by FROM ${table} WHERE id = ?`).get(id) as { created_by: number | null } | undefined;
  if (!row) return; // «не найдено» скажет сам обработчик
  if (row.created_by !== me.id) {
    throw new AppError(403, what === 'product'
      ? 'В демо-версии можно менять только свои товары — добавьте новый и попробуйте на нём'
      : 'В демо-версии можно менять только свои промокоды — создайте новый');
  }
}

/** Демо: чужие (созданные другими посетителями) товары и промокоды не показываем вовсе. */
export function hiddenFromMe(db: DB, cfg: Config, me: Pick<Me, 'id'>, what: 'product' | 'promo'): Set<number> {
  if (!cfg.demo) return new Set();
  const table = what === 'product' ? 'products' : 'promo_codes';
  return new Set((db.prepare(`SELECT id FROM ${table} WHERE created_by IS NOT NULL AND created_by != ?`).all(me.id) as { id: number }[]).map((r) => r.id));
}

/**
 * Демо: товар, созданный посетителем, остаётся скрытым из общего каталога — его видит только автор
 * (в кабинете и в предпросмотре). Так через демо нельзя разместить объявление для всех.
 */
export function claimCreated(db: DB, cfg: Config, me: Pick<Me, 'id'> | null, what: 'product' | 'promo', id: number): void {
  if (!cfg.demo || !me) return;
  if (what === 'product') db.prepare('UPDATE products SET created_by = ?, active = 0 WHERE id = ?').run(me.id, id);
  else db.prepare('UPDATE promo_codes SET created_by = ? WHERE id = ?').run(me.id, id);
}

export function imageProduct(db: DB, imageId: number): number {
  return (db.prepare('SELECT product_id FROM images WHERE id = ?').get(imageId) as { product_id: number } | undefined)?.product_id ?? 0;
}
