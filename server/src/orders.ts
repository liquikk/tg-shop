// Заказы: создание с проверкой цен и остатков, смена статусов, статистика.
import type { Me, Order, OrderEvent, OrderEventKind, OrderInput, OrderItem, OrderStatus, ShopSettings, Stats } from '../../shared/types.ts';
import { ONLINE_PAYMENT, ORDER_STATUSES, STATUS_FLOW } from '../../shared/types.ts';
import { formatPrice, orderTotals } from '../../shared/money.ts';
import { validateOrderInput } from '../../shared/validate.ts';
import { AppError, nowIso, tx, type DB } from './db.ts';
import { assertPromoRestorable, bumpPromoUse, resolvePromo, toPublic } from './promos.ts';
import { scopeSql } from './access.ts';
import { getSettings } from './shop.ts';

export const MAX_OPEN_ORDERS = 3;
/** Меньше этой суммы платёжные системы счёт не принимают */
export const MIN_ONLINE_PAYMENT = 100;
/** Не больше стольких единиц товара в одном заказе */
export const MAX_ORDER_UNITS = 50;

/** Способы оплаты, доступные покупателю: из настроек и «Картой онлайн», если подключена оплата. */
export function availablePayments(settings: ShopSettings, onlinePayment: boolean): string[] {
  const list = settings.payments.filter((p) => p !== ONLINE_PAYMENT);
  return onlinePayment ? [ONLINE_PAYMENT, ...list] : list;
}

export function addEvent(db: DB, orderId: number, kind: OrderEventKind, actor: OrderEvent['actor']): void {
  db.prepare('INSERT INTO order_events (order_id, kind, actor, created_at) VALUES (?, ?, ?, ?)').run(orderId, kind, actor, nowIso());
}

interface OrderRow {
  id: number; user_id: number | null; username: string | null; customer_name: string; phone: string;
  delivery_id: string; delivery_title: string; delivery_price: number; address: string; comment: string;
  payment: string; items_total: number; total: number; status: OrderStatus; created_at: string; updated_at: string;
  discount: number; promo_code: string | null; seller_note: string; paid_at: string | null;
}

function hydrate(db: DB, rows: OrderRow[]): Order[] {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const items = db.prepare(`SELECT oi.* FROM order_items oi WHERE order_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).all(...ids) as any[];
  const imageFor = itemImageResolver(db, [...new Set(items.map((i) => i.product_id).filter(Boolean))]);
  const events = db.prepare(`SELECT order_id, kind, actor, created_at FROM order_events WHERE order_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`)
    .all(...ids) as { order_id: number; kind: OrderEventKind; actor: OrderEvent['actor']; created_at: string }[];
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    username: r.username,
    customerName: r.customer_name,
    phone: r.phone,
    deliveryId: r.delivery_id,
    deliveryTitle: r.delivery_title,
    deliveryPrice: r.delivery_price,
    address: r.address,
    comment: r.comment,
    payment: r.payment,
    itemsTotal: r.items_total,
    discount: r.discount,
    promoCode: r.promo_code,
    total: r.total,
    status: r.status,
    paidAt: r.paid_at,
    sellerNote: r.seller_note,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    items: items.filter((i) => i.order_id === r.id).map((i): OrderItem => ({
      productId: i.product_id, variantId: i.variant_id, title: i.title, size: i.size, color: i.color,
      price: i.price, qty: i.qty, imageId: imageFor(i.product_id, i.color),
    })),
    events: events.filter((e) => e.order_id === r.id).map((e) => ({ kind: e.kind, actor: e.actor, createdAt: e.created_at })),
  }));
}

/** Фото позиции заказа: того же цвета, если фото загружены по цветам (как в карточке товара). */
function itemImageResolver(db: DB, productIds: number[]) {
  if (!productIds.length) return () => null;
  const marks = productIds.map(() => '?').join(',');
  const images = db.prepare(`SELECT id, product_id FROM images WHERE product_id IN (${marks}) ORDER BY sort, id`).all(...productIds) as { id: number; product_id: number }[];
  const variants = db.prepare(`SELECT product_id, color FROM variants WHERE deleted = 0 AND product_id IN (${marks}) ORDER BY sort, id`).all(...productIds) as { product_id: number; color: string }[];
  return (productId: number | null, color: string): number | null => {
    if (!productId) return null;
    const imgs = images.filter((i) => i.product_id === productId).map((i) => i.id);
    if (!imgs.length) return null;
    const colors = [...new Set(variants.filter((v) => v.product_id === productId).map((v) => v.color).filter(Boolean))];
    const idx = colors.indexOf(color);
    return imgs.length === colors.length && idx >= 0 ? imgs[idx] : imgs[0];
  };
}

export function getOrder(db: DB, id: number): Order | null {
  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as OrderRow | undefined;
  return row ? hydrate(db, [row])[0] : null;
}

export function listOrders(db: DB, opts: { userId?: number; status?: string; limit?: number; visibleTo?: number } = {}): Order[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  const scope = scopeSql(opts.visibleTo);
  if (scope.sql) { where.push(scope.sql); args.push(...scope.args); }
  if (opts.userId !== undefined) { where.push('user_id = ?'); args.push(opts.userId); }
  if (opts.status === 'active') where.push("status IN ('new','confirmed','shipped')");
  else if (opts.status && (ORDER_STATUSES as string[]).includes(opts.status)) { where.push('status = ?'); args.push(opts.status); }
  const sql = `SELECT * FROM orders ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, id DESC LIMIT ?`;
  args.push(Math.min(opts.limit ?? 100, 500));
  return hydrate(db, db.prepare(sql).all(...args) as unknown as OrderRow[]);
}

export function createOrder(db: DB, input: Partial<OrderInput>, user: Me | null, opts: { onlinePayment?: boolean } = {}): Order {
  if (input.website) throw new AppError(400, 'Заказ не принят');
  const settings = getSettings(db);
  const check = validateOrderInput(input, { deliveries: settings.deliveries, payments: availablePayments(settings, !!opts.onlinePayment) });
  if (!check.ok) {
    const [field, message] = Object.entries(check.errors)[0];
    throw new AppError(400, message!, field, check.errors);
  }
  const v = check.value;
  const delivery = settings.deliveries.find((d) => d.id === v.deliveryId)!;

  return tx(db, () => {
    // Защита от «бронирования» всего склада: у одного покупателя не больше MAX_OPEN_ORDERS необработанных заказов
    if (user) {
      const open = (db.prepare("SELECT COUNT(*) AS n FROM orders WHERE user_id = ? AND status = 'new'").get(user.id) as { n: number }).n;
      if (open >= MAX_OPEN_ORDERS) {
        throw new AppError(429, 'У вас уже несколько заказов ждут подтверждения. Дождитесь ответа продавца или отмените лишние');
      }
    }
    const lines: { productId: number; variantId: number; title: string; size: string; color: string; price: number; qty: number }[] = [];
    const problems: { variantId: number; message: string; available: number }[] = [];
    for (const it of v.items) {
      const row = db.prepare(`SELECT v.id, v.size, v.color, v.stock, v.deleted AS vdel, p.id AS pid, p.title, p.price, p.active, p.deleted AS pdel
        FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?`).get(it.variantId) as any;
      if (!row || row.vdel || row.pdel || !row.active) {
        problems.push({ variantId: it.variantId, message: 'Товар больше не продаётся', available: 0 });
        continue;
      }
      if (row.stock !== null && row.stock < it.qty) {
        const label = [row.title, row.size, row.color].filter(Boolean).join(', ');
        problems.push({
          variantId: it.variantId,
          message: row.stock === 0 ? `«${label}» закончился` : `«${label}»: осталось только ${row.stock} шт.`,
          available: row.stock,
        });
        continue;
      }
      lines.push({ productId: row.pid, variantId: row.id, title: row.title, size: row.size, color: row.color, price: row.price, qty: it.qty });
    }
    if (problems.length) throw new AppError(409, problems[0].message, 'items', problems);
    if (lines.reduce((s, l) => s + l.qty, 0) > MAX_ORDER_UNITS) {
      throw new AppError(400, `В одном заказе — не больше ${MAX_ORDER_UNITS} шт. Для оптового заказа напишите продавцу`, 'items');
    }

    const itemsTotal = lines.reduce((s, l) => s + l.price * l.qty, 0);
    if (settings.minOrder > 0 && itemsTotal < settings.minOrder) {
      throw new AppError(400, `Минимальная сумма заказа — ${formatPrice(settings.minOrder)}`, 'items');
    }
    // Промокод проверяется внутри транзакции: лимит использований не превысить одновременными заказами
    const promo = v.promoCode ? resolvePromo(db, v.promoCode, { itemsTotal, userId: user?.id }) : null;
    const t = orderTotals(itemsTotal, promo ? toPublic(promo) : null, delivery, settings);
    if (v.payment === ONLINE_PAYMENT && t.total < MIN_ONLINE_PAYMENT) {
      throw new AppError(400, `Картой можно оплатить заказ от ${formatPrice(MIN_ONLINE_PAYMENT)} — выберите другой способ`, 'payment');
    }
    const now = nowIso();
    const r = db.prepare(`INSERT INTO orders (user_id, username, customer_name, phone, delivery_id, delivery_title, delivery_price,
      address, comment, payment, items_total, discount, promo_code, promo_id, total, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`)
      .run(user?.id ?? null, user?.username ?? null, v.name, v.phone, delivery.id, delivery.title, t.delivery,
        v.address, v.comment, v.payment, itemsTotal, t.discount, promo?.code ?? null, promo?.id ?? null, t.total, now, now);
    const orderId = Number(r.lastInsertRowid);
    bumpPromoUse(db, promo?.id ?? null, 1);
    addEvent(db, orderId, 'new', 'customer');
    for (const l of lines) {
      db.prepare('INSERT INTO order_items (order_id, product_id, variant_id, title, size, color, price, qty) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(orderId, l.productId, l.variantId, l.title, l.size, l.color, l.price, l.qty);
      db.prepare('UPDATE variants SET stock = stock - ? WHERE id = ? AND stock IS NOT NULL').run(l.qty, l.variantId);
    }
    return getOrder(db, orderId)!;
  });
}

/** Меняет статус. Отмена возвращает товар на склад, восстановление снова списывает. */
export function setOrderStatus(db: DB, id: number, status: OrderStatus, opts: { byCustomer?: number } = {}): { order: Order; prev: OrderStatus } {
  return tx(db, () => {
    const order = getOrder(db, id);
    if (!order) throw new AppError(404, 'Заказ не найден');
    if (opts.byCustomer !== undefined) {
      if (order.userId !== opts.byCustomer) throw new AppError(404, 'Заказ не найден');
      if (status !== 'cancelled' || order.status !== 'new') {
        throw new AppError(409, 'Этот заказ уже принят в работу — напишите продавцу, чтобы его отменить');
      }
      if (order.paidAt) throw new AppError(409, 'Заказ уже оплачен — напишите продавцу, чтобы его отменить и вернуть деньги');
    }
    if (order.status === status) return { order, prev: order.status };
    if (!STATUS_FLOW[order.status].includes(status)) {
      throw new AppError(409, 'Так изменить статус нельзя');
    }
    if (status === 'cancelled') {
      for (const it of order.items) {
        if (it.variantId) db.prepare('UPDATE variants SET stock = stock + ? WHERE id = ? AND stock IS NOT NULL').run(it.qty, it.variantId);
      }
      bumpPromoUse(db, promoIdOf(db, id), -1);
    }
    if (order.status === 'cancelled') {
      assertPromoRestorable(db, id);
      for (const it of order.items) {
        if (!it.variantId) continue;
        const v = db.prepare('SELECT stock FROM variants WHERE id = ?').get(it.variantId) as { stock: number | null } | undefined;
        if (v && v.stock !== null && v.stock < it.qty) throw new AppError(409, `Не хватает товара «${it.title}», чтобы вернуть заказ`);
        db.prepare('UPDATE variants SET stock = stock - ? WHERE id = ? AND stock IS NOT NULL').run(it.qty, it.variantId);
      }
      bumpPromoUse(db, promoIdOf(db, id), 1);
    }
    db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), id);
    addEvent(db, id, status, opts.byCustomer !== undefined ? 'customer' : 'seller');
    return { order: getOrder(db, id)!, prev: order.status };
  });
}

function promoIdOf(db: DB, orderId: number): number | null {
  return (db.prepare('SELECT promo_id FROM orders WHERE id = ?').get(orderId) as { promo_id: number | null } | undefined)?.promo_id ?? null;
}

/** Смещение часового пояса от UTC в минутах на момент date (Иркутск → 480). */
export function tzOffsetMinutes(timeZone: string, date: Date): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(date).map((p) => [p.type, p.value]));
  const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return Math.round((local - Math.floor(date.getTime() / 60000) * 60000) / 60000);
}

export function setSellerNote(db: DB, id: number, note: unknown): Order {
  const text = typeof note === 'string' ? note.trim() : '';
  if (text.length > 1000) throw new AppError(400, 'Заметка — не длиннее 1000 символов', 'sellerNote');
  if (!db.prepare('UPDATE orders SET seller_note = ? WHERE id = ?').run(text, id).changes) throw new AppError(404, 'Заказ не найден');
  return getOrder(db, id)!;
}

/**
 * Проверка перед онлайн-оплатой: заказ существует, не отменён, не оплачен и сумма совпадает.
 * Возвращает текст ошибки для покупателя или null, если можно платить.
 */
export function paymentProblem(db: DB, orderId: number, amountKopecks: number, currency: string): string | null {
  const o = getOrder(db, orderId);
  if (!o) return 'Заказ не найден';
  if (o.status === 'cancelled') return 'Заказ отменён';
  if (o.paidAt) return 'Заказ уже оплачен';
  if (currency !== 'RUB' || amountKopecks !== o.total * 100) return 'Сумма заказа изменилась — откройте магазин заново';
  return null;
}

export type PaidResult =
  | { kind: 'paid'; order: Order }
  /** Деньги пришли за заказ, отменённый между проверкой и списанием, — нужен возврат */
  | { kind: 'cancelled'; order: Order }
  /** Вторая оплата того же заказа (например, две формы оплаты открыты одновременно) — нужен возврат */
  | { kind: 'duplicate'; order: Order }
  /** Telegram прислал то же уведомление ещё раз — ничего не делаем */
  | { kind: 'repeat' }
  | { kind: 'unknown' };

/** Отмечает оплату. Каждый настоящий платёж фиксируется, даже если заказ уже оплачен или отменён. */
export function markPaid(db: DB, orderId: number, chargeId: string): PaidResult {
  return tx(db, () => {
    const row = db.prepare('SELECT paid_at, payment_charge_id, status FROM orders WHERE id = ?').get(orderId) as
      { paid_at: string | null; payment_charge_id: string | null; status: OrderStatus } | undefined;
    if (!row) return { kind: 'unknown' };
    const charges = (row.payment_charge_id ?? '').split(',').filter(Boolean);
    if (charges.includes(chargeId)) return { kind: 'repeat' };
    const now = nowIso();
    db.prepare('UPDATE orders SET paid_at = COALESCE(paid_at, ?), payment_charge_id = ?, updated_at = ? WHERE id = ?')
      .run(now, [...charges, chargeId].join(','), now, orderId);
    addEvent(db, orderId, 'paid', 'customer');
    const order = getOrder(db, orderId)!;
    if (row.paid_at) return { kind: 'duplicate', order };
    if (row.status === 'cancelled') return { kind: 'cancelled', order };
    return { kind: 'paid', order };
  });
}

/** visibleTo — в демо считаем только демо-заказы и свои (см. access.ts) */
export function getStats(db: DB, now = new Date(), timeZone = 'Europe/Moscow', visibleTo?: number): Stats {
  const sc = scopeSql(visibleTo);
  const and = sc.sql ? ` AND ${sc.sql.replace(/user_id/g, 'o.user_id')}` : '';
  const sa = sc.args;
  const offset = tzOffsetMinutes(timeZone, now);
  // Начало дня (offset дней назад) по времени магазина, в UTC
  const day = (daysAgo: number) => {
    const local = new Date(now.getTime() + offset * 60000);
    local.setUTCHours(0, 0, 0, 0);
    local.setUTCDate(local.getUTCDate() - daysAgo);
    return new Date(local.getTime() - offset * 60000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  };
  const localDate = (daysAgo: number) => {
    const local = new Date(now.getTime() + offset * 60000);
    local.setUTCDate(local.getUTCDate() - daysAgo);
    return local.toISOString().slice(0, 10);
  };
  const agg = (since: string) => db.prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(total), 0) AS revenue FROM orders o
    WHERE status != 'cancelled' AND created_at >= ?${and}`).get(since, ...sa) as { orders: number; revenue: number };
  const month = agg(day(29));
  const byDayRows = db.prepare(`SELECT date(created_at, ? || ' minutes') AS date, COUNT(*) AS orders, SUM(total) AS revenue FROM orders o
    WHERE status != 'cancelled' AND created_at >= ?${and} GROUP BY date`).all(String(offset >= 0 ? `+${offset}` : offset), day(13), ...sa) as { date: string; orders: number; revenue: number }[];
  const byDay = Array.from({ length: 14 }, (_, i) => {
    const date = localDate(13 - i);
    const r = byDayRows.find((x) => x.date === date);
    return { date, orders: r?.orders ?? 0, revenue: r?.revenue ?? 0 };
  });
  const count = (sql: string) => (db.prepare(sql + and).get(...sa) as { n: number }).n;
  return {
    newOrders: count("SELECT COUNT(*) AS n FROM orders o WHERE status = 'new'"),
    activeOrders: count("SELECT COUNT(*) AS n FROM orders o WHERE status IN ('new','confirmed','shipped')"),
    today: agg(day(0)),
    week: agg(day(6)),
    month,
    avgCheck: month.orders ? Math.round(month.revenue / month.orders) : 0,
    lowStock: db.prepare(`SELECT p.id AS productId, p.title, v.size, v.color, v.stock FROM variants v JOIN products p ON p.id = v.product_id
      WHERE v.deleted = 0 AND p.deleted = 0 AND p.active = 1 AND v.stock IS NOT NULL AND v.stock <= 2 ORDER BY v.stock, p.title LIMIT 10`)
      .all() as any,
    topProducts: db.prepare(`SELECT oi.product_id AS productId, oi.title, SUM(oi.qty) AS qty, SUM(oi.qty * oi.price) AS revenue
      FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.status != 'cancelled' AND o.created_at >= ?${and}
      GROUP BY oi.product_id ORDER BY qty DESC, revenue DESC LIMIT 5`).all(day(29), ...sa) as any,
    byDay,
  };
}
