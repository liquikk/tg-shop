// Заказы: создание с проверкой цен и остатков, смена статусов, статистика.
import type { Me, Order, OrderInput, OrderItem, OrderStatus, Stats } from '../../shared/types.ts';
import { ORDER_STATUSES, STATUS_FLOW } from '../../shared/types.ts';
import { deliveryPrice, formatPrice } from '../../shared/money.ts';
import { validateOrderInput } from '../../shared/validate.ts';
import { AppError, nowIso, tx, type DB } from './db.ts';
import { getSettings } from './shop.ts';

interface OrderRow {
  id: number; user_id: number | null; username: string | null; customer_name: string; phone: string;
  delivery_id: string; delivery_title: string; delivery_price: number; address: string; comment: string;
  payment: string; items_total: number; total: number; status: OrderStatus; created_at: string; updated_at: string;
}

function hydrate(db: DB, rows: OrderRow[]): Order[] {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const items = db.prepare(`SELECT oi.* FROM order_items oi WHERE order_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).all(...ids) as any[];
  const imageFor = itemImageResolver(db, [...new Set(items.map((i) => i.product_id).filter(Boolean))]);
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
    total: r.total,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    items: items.filter((i) => i.order_id === r.id).map((i): OrderItem => ({
      productId: i.product_id, variantId: i.variant_id, title: i.title, size: i.size, color: i.color,
      price: i.price, qty: i.qty, imageId: imageFor(i.product_id, i.color),
    })),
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

export function listOrders(db: DB, opts: { userId?: number; status?: string; limit?: number } = {}): Order[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (opts.userId !== undefined) { where.push('user_id = ?'); args.push(opts.userId); }
  if (opts.status === 'active') where.push("status IN ('new','confirmed','shipped')");
  else if (opts.status && (ORDER_STATUSES as string[]).includes(opts.status)) { where.push('status = ?'); args.push(opts.status); }
  const sql = `SELECT * FROM orders ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`;
  args.push(Math.min(opts.limit ?? 100, 500));
  return hydrate(db, db.prepare(sql).all(...args) as unknown as OrderRow[]);
}

export function createOrder(db: DB, input: Partial<OrderInput>, user: Me | null): Order {
  if (input.website) throw new AppError(400, 'Заказ не принят');
  const settings = getSettings(db);
  const check = validateOrderInput(input, settings);
  if (!check.ok) {
    const [field, message] = Object.entries(check.errors)[0];
    throw new AppError(400, message!, field, check.errors);
  }
  const v = check.value;
  const delivery = settings.deliveries.find((d) => d.id === v.deliveryId)!;

  return tx(db, () => {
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

    const itemsTotal = lines.reduce((s, l) => s + l.price * l.qty, 0);
    if (settings.minOrder > 0 && itemsTotal < settings.minOrder) {
      throw new AppError(400, `Минимальная сумма заказа — ${formatPrice(settings.minOrder)}`, 'items');
    }
    const dPrice = deliveryPrice(delivery, itemsTotal, settings);
    const now = nowIso();
    const r = db.prepare(`INSERT INTO orders (user_id, username, customer_name, phone, delivery_id, delivery_title, delivery_price,
      address, comment, payment, items_total, total, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`)
      .run(user?.id ?? null, user?.username ?? null, v.name, v.phone, delivery.id, delivery.title, dPrice,
        v.address, v.comment, v.payment, itemsTotal, itemsTotal + dPrice, now, now);
    const orderId = Number(r.lastInsertRowid);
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
    }
    if (order.status === status) return { order, prev: order.status };
    if (!STATUS_FLOW[order.status].includes(status)) {
      throw new AppError(409, 'Так изменить статус нельзя');
    }
    if (status === 'cancelled') {
      for (const it of order.items) {
        if (it.variantId) db.prepare('UPDATE variants SET stock = stock + ? WHERE id = ? AND stock IS NOT NULL').run(it.qty, it.variantId);
      }
    }
    if (order.status === 'cancelled') {
      for (const it of order.items) {
        if (!it.variantId) continue;
        const v = db.prepare('SELECT stock FROM variants WHERE id = ?').get(it.variantId) as { stock: number | null } | undefined;
        if (v && v.stock !== null && v.stock < it.qty) throw new AppError(409, `Не хватает товара «${it.title}», чтобы вернуть заказ`);
        db.prepare('UPDATE variants SET stock = stock - ? WHERE id = ? AND stock IS NOT NULL').run(it.qty, it.variantId);
      }
    }
    db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), id);
    return { order: getOrder(db, id)!, prev: order.status };
  });
}

/** Смещение часового пояса от UTC в минутах на момент date (Иркутск → 480). */
export function tzOffsetMinutes(timeZone: string, date: Date): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(date).map((p) => [p.type, p.value]));
  const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return Math.round((local - Math.floor(date.getTime() / 60000) * 60000) / 60000);
}

export function getStats(db: DB, now = new Date(), timeZone = 'Europe/Moscow'): Stats {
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
  const agg = (since: string) => db.prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(total), 0) AS revenue FROM orders
    WHERE status != 'cancelled' AND created_at >= ?`).get(since) as { orders: number; revenue: number };
  const month = agg(day(29));
  const byDayRows = db.prepare(`SELECT date(created_at, ? || ' minutes') AS date, COUNT(*) AS orders, SUM(total) AS revenue FROM orders
    WHERE status != 'cancelled' AND created_at >= ? GROUP BY date`).all(String(offset >= 0 ? `+${offset}` : offset), day(13)) as { date: string; orders: number; revenue: number }[];
  const byDay = Array.from({ length: 14 }, (_, i) => {
    const date = localDate(13 - i);
    const r = byDayRows.find((x) => x.date === date);
    return { date, orders: r?.orders ?? 0, revenue: r?.revenue ?? 0 };
  });
  const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  return {
    newOrders: count("SELECT COUNT(*) AS n FROM orders WHERE status = 'new'"),
    activeOrders: count("SELECT COUNT(*) AS n FROM orders WHERE status IN ('new','confirmed','shipped')"),
    today: agg(day(0)),
    week: agg(day(6)),
    month,
    avgCheck: month.orders ? Math.round(month.revenue / month.orders) : 0,
    lowStock: db.prepare(`SELECT p.id AS productId, p.title, v.size, v.color, v.stock FROM variants v JOIN products p ON p.id = v.product_id
      WHERE v.deleted = 0 AND p.deleted = 0 AND p.active = 1 AND v.stock IS NOT NULL AND v.stock <= 2 ORDER BY v.stock, p.title LIMIT 10`)
      .all() as any,
    topProducts: db.prepare(`SELECT oi.product_id AS productId, oi.title, SUM(oi.qty) AS qty, SUM(oi.qty * oi.price) AS revenue
      FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.status != 'cancelled' AND o.created_at >= ?
      GROUP BY oi.product_id ORDER BY qty DESC, revenue DESC LIMIT 5`).all(day(29)) as any,
    byDay,
  };
}
