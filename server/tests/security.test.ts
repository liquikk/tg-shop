// Проверки по итогам аудита защиты: каждая — конкретная атака, которая не должна пройти.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_CUSTOMER } from '../src/auth.ts';
import { DEMO_LIMITS } from '../src/access.ts';
import { resetDemo } from '../src/demo.ts';
import { clientIp } from '../src/http.ts';
import { createOrder, MAX_OPEN_ORDERS } from '../src/orders.ts';
import { RateLimiter } from '../src/ratelimit.ts';
import { saveProduct } from '../src/shop.ts';
import { customer, makeCtx, orderBody, seedShop, startServer, tma } from './helpers.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

test('демо: посетитель видит кабинет, но не чужие заказы и персональные данные', async () => {
  const ctx = makeCtx({ demo: true });
  resetDemo(ctx.db);
  const s = await startServer(ctx);
  try {
    const { socks } = seedShop(ctx);
    // Настоящий посетитель 500 оформил заказ — его телефон не должен увидеть посетитель 777
    const victim = await s.call('POST', '/api/orders', { auth: tma(500), body: orderBody([{ variantId: socks.variants[0].id, qty: 1 }], { phone: '+79990001122' }) });
    assert.equal(victim.status, 201);

    const list = await s.call('GET', '/api/admin/orders', { auth: tma(777) });
    assert.equal(list.status, 200, 'кабинет в демо открыт');
    assert.ok(list.json.length > 10, 'демо-заказы видны');
    assert.ok(list.json.every((o: any) => o.userId === null || o.userId === DEMO_CUSTOMER.id || o.userId === 777));
    assert.ok(!list.text.includes('9990001122'));
    assert.equal((await s.call('GET', `/api/admin/orders/${victim.json.id}`, { auth: tma(777) })).status, 404);
    assert.equal((await s.call('PATCH', `/api/admin/orders/${victim.json.id}`, { auth: tma(777), body: { status: 'cancelled' } })).status, 404);
    assert.equal((await s.call('PUT', `/api/admin/orders/${victim.json.id}/note`, { auth: tma(777), body: { note: 'x' } })).status, 404);
    // Анонимный «демо-продавец» из браузера тоже не видит чужих
    const anon = await s.call('GET', '/api/admin/orders', { headers: { Authorization: 'demo seller' } });
    assert.ok(!anon.text.includes('9990001122'));

    // Свой заказ в кабинете виден — можно попробовать сменить статус
    const mine = await s.call('POST', '/api/orders', { auth: tma(777), body: orderBody([{ variantId: socks.variants[0].id, qty: 1 }]) });
    assert.equal((await s.call('PATCH', `/api/admin/orders/${mine.json.id}`, { auth: tma(777), body: { status: 'confirmed' } })).status, 200);

    // Выгрузка, настройки (фишинг через реквизиты оплаты), список продавцов — закрыты
    assert.equal((await s.call('GET', '/api/admin/orders.csv', { auth: tma(777) })).status, 403);
    assert.equal((await s.call('POST', '/api/admin/export', { auth: tma(777) })).status, 403);
    assert.equal((await s.call('PUT', '/api/admin/settings', { auth: tma(777), body: { payments: ['Переведите на карту 0000'] } })).status, 403);
    assert.equal((await s.call('PUT', '/api/admin/categories', { auth: tma(777), body: { categories: [] } })).status, 403);
    assert.deepEqual((await s.call('GET', '/api/admin/admins', { auth: tma(777) })).json, []);
    assert.equal((await s.call('DELETE', '/api/admin/admins/500', { auth: tma(777) })).status, 403);

    // Рассылка в демо уходит только самому себе
    const b = await s.call('POST', '/api/admin/broadcast', { auth: tma(777), body: { text: 'Скидки всем!' } });
    assert.equal(b.json.recipients, 1);
    const targets = (ctx.db.prepare('SELECT DISTINCT chat_id FROM outbox WHERE text LIKE ?').all('%Скидки всем%') as any[]).map((r) => r.chat_id);
    assert.deepEqual(targets, [777]);
  } finally {
    await s.close();
  }
});

test('демо: в настоящем магазине посетитель — не продавец', async () => {
  const ctx = makeCtx({ demo: false });
  seedShop(ctx);
  const s = await startServer(ctx);
  try {
    assert.equal((await s.call('GET', '/api/admin/orders', { auth: tma(777) })).status, 403);
    assert.equal((await s.call('GET', '/api/me', { auth: tma(777) })).json.isAdmin, false);
  } finally {
    await s.close();
  }
});

test('демо: диск не забить товарами и фото', async () => {
  const ctx = makeCtx({ demo: true });
  seedShop(ctx);
  const s = await startServer(ctx);
  const auth = { headers: { Authorization: 'demo seller' } };
  try {
    const body = { title: 'Спам', price: 100, variants: [] };
    let last = 0;
    for (let i = 0; i < DEMO_LIMITS.products; i++) last = (await s.call('POST', '/api/admin/products', { ...auth, body })).status;
    assert.equal(last, 429, 'лимит товаров');
    const pid = (await s.call('GET', '/api/admin/products', auth)).json[0].id;
    const big = new Uint8Array(DEMO_LIMITS.imageBytes + 10);
    big.set(PNG);
    assert.equal((await s.call('POST', `/api/admin/products/${pid}/images`, { ...auth, raw: big, type: 'image/png' })).status, 413);
    ctx.db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${DEMO_LIMITS.images})
      INSERT INTO images (product_id, sort, mime, data) SELECT ${pid}, i, 'image/png', x'00' FROM n`);
    assert.equal((await s.call('POST', `/api/admin/products/${pid}/images`, { ...auth, raw: PNG, type: 'image/png' })).status, 429);
  } finally {
    await s.close();
  }
});

test('демо: частота изменений в кабинете ограничена', async () => {
  const ctx = makeCtx({ demo: true });
  const { socks } = seedShop(ctx);
  const s = await startServer(ctx);
  try {
    const own = (await s.call('POST', '/api/admin/products', { auth: tma(900), body: { ...socks, title: 'Мои носки' } })).json;
    const codes = new Set<number>();
    for (let i = 0; i < 61; i++) codes.add((await s.call('PUT', `/api/admin/products/${own.id}`, { auth: tma(900), body: { ...own, title: `Носки ${i}` } })).status);
    assert.ok(codes.has(200) && codes.has(429));
  } finally {
    await s.close();
  }
});

test('склад не «забронировать» заказами: лимит открытых заказов и штук', () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  const item = (qty: number) => [{ variantId: socks.variants[0].id, qty }];
  for (let i = 0; i < MAX_OPEN_ORDERS; i++) createOrder(ctx.db, orderBody(item(1)), customer(5));
  assert.throws(() => createOrder(ctx.db, orderBody(item(1)), customer(5)), (e: any) => e.status === 429);
  createOrder(ctx.db, orderBody(item(1)), customer(6)); // другого покупателя это не касается
  const yarn = saveProduct(ctx.db, null, {
    title: 'Пряжа', price: 100, categoryId: null, active: true, oldPrice: null, badge: null, description: '',
    variants: ['Белый', 'Серый', 'Синий'].map((color) => ({ size: '', color, stock: null })),
  });
  const many = yarn.variants.map((v) => ({ variantId: v.id, qty: 20 }));
  assert.throws(() => createOrder(ctx.db, orderBody(many), customer(7)), /не больше 50/);
});

test('покупатель не видит чужие заказы и заметки продавца', async () => {
  const ctx = makeCtx({ adminIds: [1] });
  const { socks } = seedShop(ctx);
  const s = await startServer(ctx);
  try {
    const o = await s.call('POST', '/api/orders', { auth: tma(10), body: orderBody([{ variantId: socks.variants[0].id, qty: 1 }]) });
    assert.equal((await s.call('PUT', `/api/admin/orders/${o.json.id}/note`, { auth: tma(1), body: { note: 'Капризная, звонить только вечером' } })).status, 200);
    assert.equal((await s.call('GET', `/api/admin/orders/${o.json.id}`, { auth: tma(1) })).json.sellerNote, 'Капризная, звонить только вечером');
    const own = await s.call('GET', `/api/orders/my/${o.json.id}`, { auth: tma(10) });
    assert.equal(own.status, 200);
    assert.ok(!('sellerNote' in own.json));
    assert.ok(!(await s.call('GET', '/api/orders/my', { auth: tma(10) })).text.includes('Капризная'));
    assert.equal((await s.call('GET', `/api/orders/my/${o.json.id}`, { auth: tma(11) })).status, 404);
    assert.equal((await s.call('POST', `/api/orders/my/${o.json.id}/cancel`, { auth: tma(11) })).status, 404);
    assert.equal((await s.call('PUT', `/api/admin/orders/${o.json.id}/note`, { auth: tma(10), body: { note: 'x' } })).status, 403);
    // История заказа записывается
    await s.call('PATCH', `/api/admin/orders/${o.json.id}`, { auth: tma(1), body: { status: 'confirmed' } });
    const events = (await s.call('GET', `/api/orders/my/${o.json.id}`, { auth: tma(10) })).json.events;
    assert.deepEqual(events.map((e: any) => [e.kind, e.actor]), [['new', 'customer'], ['confirmed', 'seller']]);
  } finally {
    await s.close();
  }
});

test('кривые запросы: битый адрес, огромное тело, странные id', async () => {
  const ctx = makeCtx({ adminIds: [1] });
  seedShop(ctx);
  const s = await startServer(ctx);
  try {
    assert.equal((await fetch(s.base + '/api/images/%E0%A4%A')).status, 400);
    assert.equal((await fetch(s.base + '/%E0')).status, 400);
    assert.equal((await s.call('GET', '/api/images/1e3')).status, 404);
    assert.equal((await s.call('GET', '/api/admin/orders/99999999999999999999', { auth: tma(1) })).status, 404);
    const huge = await s.call('POST', '/api/orders', { auth: tma(3), body: { items: [], comment: 'x'.repeat(300 * 1024) } });
    assert.equal(huge.status, 413);
    const nested = await s.call('PUT', '/api/admin/settings', { auth: tma(1), body: { name: { $gt: '' }, payments: 'not-array' } });
    assert.equal(nested.status, 400);
  } finally {
    await s.close();
  }
});

test('адрес клиента за прокси нельзя подделать', () => {
  // Клиент прислал «1.1.1.1», прокси Render дописал настоящий адрес
  assert.equal(clientIp(['1.1.1.1', '5.6.7.8'], 1, '10.0.0.1'), '5.6.7.8');
  assert.equal(clientIp(['1.1.1.1', '5.6.7.8', '10.0.0.2'], 2, '10.0.0.1'), '5.6.7.8');
  assert.equal(clientIp(['1.1.1.1'], 0, '10.0.0.1'), '10.0.0.1', 'без прокси заголовок игнорируется');
});

test('лимитер: переполнение не сбрасывает лимит атакующему', () => {
  const rl = new RateLimiter(2, 60_000, 100);
  assert.ok(rl.take('attacker', 0));
  assert.ok(rl.take('attacker', 1));
  for (let i = 0; i < 50; i++) rl.take(`x${i}`, 2);
  assert.equal(rl.take('attacker', 3), false);
  for (let i = 0; i < 500; i++) rl.take(`y${i}`, 4);
  assert.ok(rl.size <= 100);
});

test('демо: общий каталог и промокоды не изменить, свои товары видны только автору', async () => {
  const ctx = makeCtx({ demo: true });
  resetDemo(ctx.db);
  const s = await startServer(ctx);
  try {
    const shop = (await s.call('GET', '/api/shop')).json;
    const seeded = shop.products[0];
    const scam = { ...seeded, title: 'Оплата только переводом на карту 0000', description: 'пишите @scammer' };
    assert.equal((await s.call('PUT', `/api/admin/products/${seeded.id}`, { auth: tma(777), body: scam })).status, 403);
    assert.equal((await s.call('DELETE', `/api/admin/products/${seeded.id}`, { auth: tma(777) })).status, 403);
    assert.equal((await s.call('DELETE', `/api/admin/images/${seeded.images[0]}`, { auth: tma(777) })).status, 403);
    assert.equal((await s.call('PUT', '/api/admin/products/order', { auth: tma(777), body: { ids: [] } })).status, 403);
    const promos = (await s.call('GET', '/api/admin/promos', { auth: tma(777) })).json;
    assert.equal((await s.call('PUT', `/api/admin/promos/${promos[0].id}`, { auth: tma(777), body: { ...promos[0], value: 90 } })).status, 403);
    assert.equal((await s.call('DELETE', `/api/admin/promos/${promos[0].id}`, { auth: tma(777) })).status, 403);

    // Свой товар: создаётся скрытым, в общий каталог не попадает, другой посетитель его не видит и не меняет
    const mine = await s.call('POST', '/api/admin/products', { auth: tma(777), body: { ...scam, id: undefined, active: true } });
    assert.equal(mine.status, 201);
    assert.equal(mine.json.active, false);
    const edited = await s.call('PUT', `/api/admin/products/${mine.json.id}`, { auth: tma(777), body: { ...mine.json, active: true } });
    assert.equal(edited.json.active, false);
    assert.ok(!(await s.call('GET', '/api/shop')).text.includes('scammer'));
    assert.equal((await s.call('GET', `/api/admin/products/${mine.json.id}`, { auth: tma(777) })).status, 200, 'автор видит предпросмотр');
    assert.equal((await s.call('GET', `/api/admin/products/${mine.json.id}`, { auth: tma(888) })).status, 404);
    assert.ok(!(await s.call('GET', '/api/admin/products', { auth: tma(888) })).text.includes('scammer'));
    assert.equal((await s.call('PUT', `/api/admin/products/${mine.json.id}`, { auth: tma(888), body: mine.json })).status, 403);

    const promo = await s.call('POST', '/api/admin/promos', { auth: tma(777), body: { code: 'MY777', kind: 'percent', value: 5 } });
    assert.equal((await s.call('PUT', `/api/admin/promos/${promo.json.id}`, { auth: tma(777), body: { ...promo.json, value: 7 } })).status, 200);
    assert.ok(!(await s.call('GET', '/api/admin/promos', { auth: tma(888) })).text.includes('MY777'));
  } finally {
    await s.close();
  }
});

test('демо: чужие рассылки и статистика по чужим заказам не видны', async () => {
  const ctx = makeCtx({ demo: true });
  resetDemo(ctx.db);
  const { socks } = seedShop(ctx);
  const s = await startServer(ctx);
  try {
    await s.call('POST', '/api/admin/broadcast', { auth: tma(500), body: { text: 'Мой телефон +79990001122' } });
    const info = await s.call('GET', '/api/admin/broadcast', { auth: tma(777) });
    assert.ok(!info.text.includes('9990001122'));
    assert.equal((await s.call('GET', '/api/admin/broadcast', { auth: tma(500) })).json.history.length, 1);

    const before = (await s.call('GET', '/api/admin/stats', { auth: tma(777) })).json;
    await s.call('POST', '/api/orders', { auth: tma(500), body: orderBody([{ variantId: socks.variants[0].id, qty: 3 }]) });
    const after = (await s.call('GET', '/api/admin/stats', { auth: tma(777) })).json;
    assert.deepEqual(after.today, before.today);
    assert.equal(after.newOrders, before.newOrders);
    await s.call('POST', '/api/orders', { auth: tma(777), body: orderBody([{ variantId: socks.variants[0].id, qty: 1 }]) });
    assert.equal((await s.call('GET', '/api/admin/stats', { auth: tma(777) })).json.newOrders, before.newOrders + 1, 'свои заказы считаются');
  } finally {
    await s.close();
  }
});

test('демо в браузере: у каждого браузера свой посетитель, чужие имя и телефон не видны', async () => {
  const ctx = makeCtx({ demo: true });
  resetDemo(ctx.db);
  const { socks } = seedShop(ctx);
  const s = await startServer(ctx);
  const as = (role: string, token: string) => ({ headers: { Authorization: `demo ${role} ${token}` } });
  try {
    const order = await s.call('POST', '/api/orders', { ...as('customer', 'browseraaaaaaaa1'), body: orderBody([{ variantId: socks.variants[0].id, qty: 1 }], { phone: '+79995554433' }) });
    assert.equal(order.status, 201);
    // Тот же браузер в роли продавца видит свой заказ, другой браузер — нет
    assert.ok((await s.call('GET', '/api/admin/orders', as('seller', 'browseraaaaaaaa1'))).text.includes('9995554433'));
    assert.ok(!(await s.call('GET', '/api/admin/orders', as('seller', 'browserbbbbbbbb2'))).text.includes('9995554433'));
    assert.equal((await s.call('GET', `/api/orders/my/${order.json.id}`, as('customer', 'browserbbbbbbbb2'))).status, 404);
    // Подготовленные демо-заказы видны в «Моих заказах» каждому браузеру
    const mine = (await s.call('GET', '/api/orders/my', as('customer', 'browserbbbbbbbb2'))).json;
    assert.ok(mine.length >= 1 && mine.every((o: any) => o.userId === DEMO_CUSTOMER.id));
    // Свой товар одного браузера не виден в кабинете другого
    const p = await s.call('POST', '/api/admin/products', { ...as('seller', 'browseraaaaaaaa1'), body: { title: 'Мой шарф', price: 100, variants: [] } });
    assert.equal((await s.call('GET', `/api/admin/products/${p.json.id}`, as('seller', 'browserbbbbbbbb2'))).status, 404);
    assert.equal((await s.call('GET', `/api/admin/products/${p.json.id}`, as('seller', 'browseraaaaaaaa1'))).status, 200);
    // Покупатель в браузере — не продавец
    assert.equal((await s.call('GET', '/api/admin/orders', as('customer', 'browseraaaaaaaa1'))).status, 403);
  } finally {
    await s.close();
  }
});
