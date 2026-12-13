// HTTP API мини-приложения.
import type { Me, OrderStatus } from '../../shared/types.ts';
import { ORDER_STATUSES, STATUS_LABELS } from '../../shared/types.ts';
import { authenticate } from './auth.ts';
import { AppError } from './db.ts';
import { onOrderCreated, onStatusChanged, type Ctx } from './events.ts';
import { Router, type Req } from './http.ts';
import { addImage, deleteImage, getImage, MAX_IMAGE_BYTES, reorderImages } from './images.ts';
import { createOrder, getOrder, getStats, listOrders, setOrderStatus } from './orders.ts';
import { deleteProduct, getProduct, getShopData, listCategories, listProducts, reorderProducts, saveCategories, saveProduct, saveSettings } from './shop.ts';

/** Простое ограничение частоты: не больше limit событий за windowMs на ключ. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private limit: number;
  private windowMs: number;
  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
  }
  take(key: string, now = Date.now()): boolean {
    const list = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (list.length >= this.limit) {
      this.hits.set(key, list);
      return false;
    }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 10_000) this.hits.clear();
    return true;
  }
}

function id(v: string | undefined): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new AppError(404, 'Не найдено');
  return n;
}

export function buildApi(ctx: Ctx): Router {
  const { db, cfg } = ctx;
  const r = new Router();
  // Не больше 5 заказов за 10 минут от одного человека. С одного адреса лимит выше:
  // у мобильных операторов много абонентов выходят в интернет через один IP
  const userLimiter = new RateLimiter(5, 10 * 60_000);
  const ipLimiter = new RateLimiter(30, 10 * 60_000);

  const user = (req: Req): Me => {
    const me = authenticate(db, cfg, req.raw.headers.authorization);
    if (!me) throw new AppError(401, 'Откройте магазин через Telegram');
    return me;
  };
  const admin = (req: Req): Me => {
    const me = user(req);
    if (!me.isAdmin) throw new AppError(403, 'Доступно только продавцу');
    return me;
  };

  // ---------- Публичное ----------

  r.get('/api/health', () => ({ json: { ok: true } }));

  r.get('/api/config', () => ({ json: { demo: cfg.demo, botConnected: !!cfg.botToken } }));

  r.get('/api/shop', () => ({ json: getShopData(db) }));

  r.get('/api/images/:id', (req) => {
    const img = getImage(db, id(req.params.id));
    if (!img) throw new AppError(404, 'Фото не найдено');
    return {
      body: img.data,
      type: img.mime,
      headers: {
        'Cache-Control': 'public, max-age=31536000, immutable',
        // Фото открываются в «песочнице»: даже если внутри окажется что-то лишнее, оно не выполнится
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      },
    };
  });

  // ---------- Покупатель ----------

  r.get('/api/me', (req) => ({ json: user(req) }));

  r.post('/api/orders', async (req) => {
    const me = user(req);
    if (!userLimiter.take(String(me.id)) || !ipLimiter.take(req.ip)) {
      throw new AppError(429, 'Слишком много заказов подряд. Попробуйте через несколько минут');
    }
    const order = createOrder(db, await req.json(), me);
    onOrderCreated(ctx, order);
    return { status: 201, json: order };
  });

  r.get('/api/orders/my', (req) => ({ json: listOrders(db, { userId: user(req).id, limit: 50 }) }));

  r.get('/api/orders/my/:id', (req) => {
    const me = user(req);
    const order = getOrder(db, id(req.params.id));
    if (!order || order.userId !== me.id) throw new AppError(404, 'Заказ не найден');
    return { json: order };
  });

  r.post('/api/orders/my/:id/cancel', (req) => {
    const me = user(req);
    const { order, prev } = setOrderStatus(db, id(req.params.id), 'cancelled', { byCustomer: me.id });
    onStatusChanged(ctx, order, prev, 'customer');
    return { json: order };
  });

  // ---------- Продавец ----------

  r.get('/api/admin/stats', (req) => {
    admin(req);
    return { json: getStats(db, new Date(), cfg.timeZone) };
  });

  r.get('/api/admin/orders', (req) => {
    admin(req);
    return { json: listOrders(db, { status: req.query.get('status') || undefined, limit: 200 }) };
  });

  r.get('/api/admin/orders/:id', (req) => {
    admin(req);
    const order = getOrder(db, id(req.params.id));
    if (!order) throw new AppError(404, 'Заказ не найден');
    return { json: order };
  });

  r.patch('/api/admin/orders/:id', async (req) => {
    admin(req);
    const { status } = await req.json<{ status: OrderStatus }>();
    if (!ORDER_STATUSES.includes(status)) throw new AppError(400, 'Неизвестный статус');
    const res = setOrderStatus(db, id(req.params.id), status);
    onStatusChanged(ctx, res.order, res.prev, 'seller');
    return { json: res.order };
  });

  r.get('/api/admin/products', (req) => {
    admin(req);
    return { json: listProducts(db, { includeInactive: true }) };
  });

  r.post('/api/admin/products', async (req) => {
    admin(req);
    return { status: 201, json: saveProduct(db, null, await req.json()) };
  });

  r.put('/api/admin/products/order', async (req) => {
    admin(req);
    reorderProducts(db, (await req.json()).ids);
  });

  r.get('/api/admin/products/:id', (req) => {
    admin(req);
    const p = getProduct(db, id(req.params.id));
    if (!p) throw new AppError(404, 'Товар не найден');
    return { json: p };
  });

  r.put('/api/admin/products/:id', async (req) => {
    admin(req);
    return { json: saveProduct(db, id(req.params.id), await req.json()) };
  });

  r.delete('/api/admin/products/:id', (req) => {
    admin(req);
    deleteProduct(db, id(req.params.id));
  });

  r.post('/api/admin/products/:id/images', async (req) => {
    admin(req);
    const data = await req.bytes(MAX_IMAGE_BYTES);
    const imageId = addImage(db, id(req.params.id), data);
    return { status: 201, json: { id: imageId } };
  });

  r.put('/api/admin/products/:id/images', async (req) => {
    admin(req);
    reorderImages(db, id(req.params.id), (await req.json()).ids);
    return { json: getProduct(db, id(req.params.id)) };
  });

  r.delete('/api/admin/images/:id', (req) => {
    admin(req);
    deleteImage(db, id(req.params.id));
  });

  r.put('/api/admin/settings', async (req) => {
    admin(req);
    return { json: saveSettings(db, await req.json()) };
  });

  r.put('/api/admin/categories', async (req) => {
    admin(req);
    return { json: saveCategories(db, (await req.json()).categories) };
  });

  r.get('/api/admin/categories', (req) => {
    admin(req);
    return { json: listCategories(db) };
  });

  r.get('/api/admin/orders.csv', (req) => {
    admin(req);
    return {
      body: ordersCsv(db),
      type: 'text/csv; charset=utf-8',
      headers: { 'Content-Disposition': 'attachment; filename="orders.csv"', 'Cache-Control': 'no-store' },
    };
  });

  // В Telegram скачать файл из мини-приложения нельзя, поэтому бот присылает его в чат
  r.post('/api/admin/export', async (req) => {
    const me = admin(req);
    if (!ctx.sendDocument || me.demo) throw new AppError(400, 'Бот не подключён — скачайте файл в браузере');
    const date = new Date().toISOString().slice(0, 10);
    await ctx.sendDocument(me.id, `orders-${date}.csv`, new TextEncoder().encode(ordersCsv(db)), 'Заказы для Excel');
    return { json: { sent: true } };
  });

  return r;
}

export function ordersCsv(db: Ctx['db']): string {
  const rows = listOrders(db, { limit: 500 });
  // Ячейки, начинающиеся с =, +, -, @, Excel считает формулами — экранируем
  const cell = (v: unknown) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const head = ['№', 'Дата', 'Статус', 'Клиент', 'Телефон', 'Получение', 'Адрес', 'Оплата', 'Товары', 'Сумма'];
  const lines = rows.map((o) => [o.id, o.createdAt, STATUS_LABELS[o.status], o.customerName, o.phone, o.deliveryTitle, o.address, o.payment,
    o.items.map((i) => `${i.title} ${[i.size, i.color].filter(Boolean).join('/')} x${i.qty}`).join('; '), o.total].map(cell).join(';'));
  return '\ufeff' + [head.map(cell).join(';'), ...lines].join('\r\n');
}
