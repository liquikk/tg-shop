// HTTP API мини-приложения.
import type { Me, Order, OrderStatus } from '../../shared/types.ts';
import { ONLINE_PAYMENT, ORDER_STATUSES, STATUS_LABELS } from '../../shared/types.ts';
import { assertDemoAllowed, assertDemoOwner, canSeeOrder, claimCreated, hiddenFromMe, imageProduct, orderScope } from './access.ts';
import { authenticate, DEMO_CUSTOMER, listAdmins, revokeAdmin } from './auth.ts';
import { broadcastInfo, sendBroadcast } from './broadcast.ts';
import { AppError } from './db.ts';
import { onOrderCreated, onStatusChanged, type Ctx } from './events.ts';
import { Router, type Req } from './http.ts';
import { addImage, deleteImage, getImage, MAX_IMAGE_BYTES, reorderImages } from './images.ts';
import { availablePayments, createOrder, getOrder, getStats, listOrders, setOrderStatus, setSellerNote } from './orders.ts';
import { deletePromo, listPromos, resolvePromo, savePromo, toPublic } from './promos.ts';
import { RateLimiter } from './ratelimit.ts';
import { deleteProduct, getProduct, getShopData, listCategories, listProducts, reorderProducts, saveCategories, saveProduct, saveSettings } from './shop.ts';

export { RateLimiter };

function id(v: string | undefined): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0 || n > 2 ** 31) throw new AppError(404, 'Не найдено');
  return n;
}

/** Заказ глазами покупателя: без внутренней заметки продавца. */
export function forCustomer(o: Order): Order {
  const { sellerNote: _note, ...rest } = o;
  return rest;
}

export function buildApi(ctx: Ctx): Router {
  const { db, cfg } = ctx;
  const r = new Router();
  const minutes = (n: number) => n * 60_000;
  // Не больше 5 заказов за 10 минут от одного человека. С одного адреса лимит выше:
  // у мобильных операторов много абонентов выходят в интернет через один IP
  const userLimiter = new RateLimiter(5, minutes(10));
  const ipLimiter = new RateLimiter(30, minutes(10));
  // Подбор промокодов перебором
  const promoLimiter = new RateLimiter(20, minutes(10));
  // В демо кабинет продавца открыт всем — ограничиваем частоту изменений
  const demoWriteLimiter = new RateLimiter(60, minutes(10));
  const onlinePayment = () => !!ctx.createInvoiceLink;

  const user = (req: Req): Me => {
    const me = authenticate(db, cfg, req.raw.headers.authorization);
    if (!me) throw new AppError(401, 'Откройте магазин через Telegram');
    return me;
  };
  const admin = (req: Req): Me => {
    const me = user(req);
    if (!me.isAdmin) throw new AppError(403, 'Доступно только продавцу');
    if (cfg.demo && req.method !== 'GET' && !demoWriteLimiter.take(`${me.id}:${req.ip}`)) {
      throw new AppError(429, 'Слишком много изменений подряд. Подождите несколько минут');
    }
    return me;
  };
  const adminOrder = (req: Req, me: Me): Order => {
    const order = getOrder(db, id(req.params.id));
    if (!order || !canSeeOrder(cfg, me, order)) throw new AppError(404, 'Заказ не найден');
    return order;
  };

  // ---------- Публичное ----------

  r.get('/api/health', () => ({ json: { ok: true } }));

  r.get('/api/config', () => ({
    json: {
      demo: cfg.demo,
      botConnected: !!cfg.botToken,
      onlinePayment: onlinePayment(),
      botUsername: ctx.botUsername ?? null,
      miniAppName: cfg.miniAppName || null,
    },
  }));

  r.get('/api/shop', () => {
    const data = getShopData(db);
    return { json: { ...data, settings: { ...data.settings, payments: availablePayments(data.settings, onlinePayment()) } } };
  });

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

  r.post('/api/promo/check', async (req) => {
    const me = user(req);
    if (!promoLimiter.take(String(me.id)) || !promoLimiter.take(`ip:${req.ip}`)) {
      throw new AppError(429, 'Слишком много попыток. Попробуйте позже', 'promoCode');
    }
    const body = await req.json<{ code?: unknown; itemsTotal?: unknown }>();
    const itemsTotal = Number(body.itemsTotal);
    const promo = resolvePromo(db, String(body.code ?? ''), {
      userId: me.id,
      itemsTotal: Number.isFinite(itemsTotal) && itemsTotal >= 0 ? itemsTotal : undefined,
    });
    return { json: toPublic(promo) };
  });

  r.post('/api/orders', async (req) => {
    const me = user(req);
    if (!userLimiter.take(String(me.id)) || !ipLimiter.take(req.ip)) {
      throw new AppError(429, 'Слишком много заказов подряд. Попробуйте через несколько минут');
    }
    const order = createOrder(db, await req.json(), me, { onlinePayment: onlinePayment() });
    onOrderCreated(ctx, order);
    return { status: 201, json: forCustomer(order) };
  });

  // В демо в браузере к своим заказам добавляются заранее подготовленные — чтобы было что посмотреть
  const showsDemoOrders = (me: Me) => cfg.demo && me.demo && me.id !== DEMO_CUSTOMER.id;
  r.get('/api/orders/my', (req) => {
    const me = user(req);
    const own = listOrders(db, { userId: me.id, limit: 50 });
    const extra = showsDemoOrders(me) ? listOrders(db, { userId: DEMO_CUSTOMER.id, limit: 10 }) : [];
    return { json: [...own, ...extra].map(forCustomer) };
  });

  const myOrder = (req: Req): { me: Me; order: Order } => {
    const me = user(req);
    const order = getOrder(db, id(req.params.id));
    if (!order || (order.userId !== me.id && !(showsDemoOrders(me) && order.userId === DEMO_CUSTOMER.id))) throw new AppError(404, 'Заказ не найден');
    return { me, order };
  };

  r.get('/api/orders/my/:id', (req) => ({ json: forCustomer(myOrder(req).order) }));

  r.post('/api/orders/my/:id/cancel', (req) => {
    const me = user(req);
    const { order, prev } = setOrderStatus(db, id(req.params.id), 'cancelled', { byCustomer: me.id });
    onStatusChanged(ctx, order, prev, 'customer');
    return { json: forCustomer(order) };
  });

  // Счёт для оплаты картой внутри Telegram (WebApp.openInvoice)
  r.post('/api/orders/my/:id/invoice', async (req) => {
    const { order } = myOrder(req);
    if (!ctx.createInvoiceLink) throw new AppError(400, 'Онлайн-оплата не подключена');
    if (order.payment !== ONLINE_PAYMENT) throw new AppError(400, 'Этот заказ оплачивается при получении');
    if (order.paidAt) throw new AppError(409, 'Заказ уже оплачен');
    if (order.status === 'cancelled') throw new AppError(409, 'Заказ отменён');
    try {
      return { json: { url: await ctx.createInvoiceLink(order) } };
    } catch (e) {
      console.error('Счёт не создан:', (e as Error).message);
      throw new AppError(502, 'Не получилось создать счёт. Попробуйте позже или напишите продавцу');
    }
  });

  // ---------- Продавец ----------

  r.get('/api/admin/stats', (req) => {
    const me = admin(req);
    return { json: getStats(db, new Date(), cfg.timeZone, orderScope(cfg, me)) };
  });

  r.get('/api/admin/orders', (req) => {
    const me = admin(req);
    return { json: listOrders(db, { status: req.query.get('status') || undefined, limit: 200, visibleTo: orderScope(cfg, me) }) };
  });

  r.get('/api/admin/orders/:id', (req) => ({ json: adminOrder(req, admin(req)) }));

  r.patch('/api/admin/orders/:id', async (req) => {
    const order = adminOrder(req, admin(req));
    const { status } = await req.json<{ status: OrderStatus }>();
    if (!ORDER_STATUSES.includes(status)) throw new AppError(400, 'Неизвестный статус');
    const res = setOrderStatus(db, order.id, status);
    onStatusChanged(ctx, res.order, res.prev, 'seller');
    return { json: res.order };
  });

  r.put('/api/admin/orders/:id/note', async (req) => {
    const order = adminOrder(req, admin(req));
    return { json: setSellerNote(db, order.id, (await req.json()).note) };
  });

  r.get('/api/admin/products', (req) => {
    const me = admin(req);
    const hidden = hiddenFromMe(db, cfg, me, 'product');
    return { json: listProducts(db, { includeInactive: true }).filter((p) => !hidden.has(p.id)) };
  });

  r.post('/api/admin/products', async (req) => {
    const me = admin(req);
    assertDemoAllowed(db, cfg, 'product');
    const p = saveProduct(db, null, await req.json());
    claimCreated(db, cfg, me, 'product', p.id);
    return { status: 201, json: getProduct(db, p.id) };
  });

  r.put('/api/admin/products/order', async (req) => {
    admin(req);
    assertDemoAllowed(db, cfg, 'catalogOrder');
    reorderProducts(db, (await req.json()).ids);
  });

  r.get('/api/admin/products/:id', (req) => {
    const me = admin(req);
    const p = getProduct(db, id(req.params.id));
    if (!p || hiddenFromMe(db, cfg, me, 'product').has(p.id)) throw new AppError(404, 'Товар не найден');
    return { json: p };
  });

  r.put('/api/admin/products/:id', async (req) => {
    const me = admin(req);
    const pid = id(req.params.id);
    assertDemoOwner(db, cfg, me, 'product', pid);
    const body = await req.json();
    // В демо свой товар остаётся скрытым из общего каталога
    return { json: saveProduct(db, pid, cfg.demo ? { ...body, active: false } : body) };
  });

  r.delete('/api/admin/products/:id', (req) => {
    const me = admin(req);
    assertDemoOwner(db, cfg, me, 'product', id(req.params.id));
    deleteProduct(db, id(req.params.id));
  });

  r.post('/api/admin/products/:id/images', async (req) => {
    const me = admin(req);
    assertDemoOwner(db, cfg, me, 'product', id(req.params.id));
    assertDemoAllowed(db, cfg, 'image');
    const data = await req.bytes(MAX_IMAGE_BYTES);
    assertDemoAllowed(db, cfg, 'image', { bytes: data.length });
    const imageId = addImage(db, id(req.params.id), data, { color: req.query.get('color') ?? '' });
    return { status: 201, json: { id: imageId } };
  });

  r.put('/api/admin/products/:id/images', async (req) => {
    const me = admin(req);
    assertDemoOwner(db, cfg, me, 'product', id(req.params.id));
    reorderImages(db, id(req.params.id), (await req.json()).ids);
    return { json: getProduct(db, id(req.params.id)) };
  });

  r.delete('/api/admin/images/:id', (req) => {
    const me = admin(req);
    assertDemoOwner(db, cfg, me, 'product', imageProduct(db, id(req.params.id)));
    deleteImage(db, id(req.params.id));
  });

  r.put('/api/admin/settings', async (req) => {
    admin(req);
    assertDemoAllowed(db, cfg, 'settings');
    return { json: saveSettings(db, await req.json()) };
  });

  r.put('/api/admin/categories', async (req) => {
    admin(req);
    assertDemoAllowed(db, cfg, 'settings');
    return { json: saveCategories(db, (await req.json()).categories) };
  });

  r.get('/api/admin/categories', (req) => {
    admin(req);
    return { json: listCategories(db) };
  });

  // ----- Промокоды -----

  r.get('/api/admin/promos', (req) => {
    const me = admin(req);
    const hidden = hiddenFromMe(db, cfg, me, 'promo');
    return { json: listPromos(db).filter((p) => !hidden.has(p.id)) };
  });

  r.post('/api/admin/promos', async (req) => {
    const me = admin(req);
    assertDemoAllowed(db, cfg, 'promo');
    return { status: 201, json: savePromo(db, null, await req.json(), { timeZone: cfg.timeZone, createdBy: cfg.demo ? me.id : null }) };
  });

  r.put('/api/admin/promos/:id', async (req) => {
    const me = admin(req);
    assertDemoOwner(db, cfg, me, 'promo', id(req.params.id));
    return { json: savePromo(db, id(req.params.id), await req.json(), { timeZone: cfg.timeZone }) };
  });

  r.delete('/api/admin/promos/:id', (req) => {
    const me = admin(req);
    assertDemoOwner(db, cfg, me, 'promo', id(req.params.id));
    deletePromo(db, id(req.params.id));
  });

  // ----- Рассылка -----

  r.get('/api/admin/broadcast', (req) => ({ json: broadcastInfo(db, cfg, admin(req)) }));

  r.post('/api/admin/broadcast', async (req) => {
    const me = admin(req);
    return { json: sendBroadcast(ctx, me, await req.json()) };
  });

  // ----- Продавцы -----

  r.get('/api/admin/admins', (req) => {
    admin(req);
    // В демо список не показываем: там были бы реальные посетители
    return { json: cfg.demo ? [] : listAdmins(db, cfg) };
  });

  r.delete('/api/admin/admins/:id', (req) => {
    const me = admin(req);
    assertDemoAllowed(db, cfg, 'admins');
    const target = id(req.params.id);
    if (target === me.id) throw new AppError(400, 'Нельзя убрать самого себя');
    revokeAdmin(db, cfg, target);
  });

  // ----- Выгрузка -----

  r.get('/api/admin/orders.csv', (req) => {
    admin(req);
    assertDemoAllowed(db, cfg, 'export');
    return {
      body: ordersCsv(db),
      type: 'text/csv; charset=utf-8',
      headers: { 'Content-Disposition': 'attachment; filename="orders.csv"', 'Cache-Control': 'no-store' },
    };
  });

  // В Telegram скачать файл из мини-приложения нельзя, поэтому бот присылает его в чат
  r.post('/api/admin/export', async (req) => {
    const me = admin(req);
    assertDemoAllowed(db, cfg, 'export');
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
  const head = ['№', 'Дата', 'Статус', 'Клиент', 'Телефон', 'Получение', 'Адрес', 'Оплата', 'Оплачен', 'Товары', 'Промокод', 'Скидка', 'Сумма', 'Заметка'];
  const lines = rows.map((o) => [o.id, o.createdAt, STATUS_LABELS[o.status], o.customerName, o.phone, o.deliveryTitle, o.address, o.payment, o.paidAt ? 'да' : '',
    o.items.map((i) => `${i.title} ${[i.size, i.color].filter(Boolean).join('/')} x${i.qty}`).join('; '), o.promoCode ?? '', o.discount || '', o.total, o.sellerNote ?? ''].map(cell).join(';'));
  return '\ufeff' + [head.map(cell).join(';'), ...lines].join('\r\n');
}
