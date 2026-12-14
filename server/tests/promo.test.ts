import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOrder, setOrderStatus } from '../src/orders.ts';
import { listPromos, resolvePromo, savePromo } from '../src/promos.ts';
import { customer, makeCtx, orderBody, seedShop, startServer, tma } from './helpers.ts';

test('промокод: проверка при сохранении', () => {
  const { db } = makeCtx();
  assert.throws(() => savePromo(db, null, { code: 'a', kind: 'percent', value: 10 }), /Код/);
  assert.throws(() => savePromo(db, null, { code: 'ok10', kind: 'percent', value: 95 }), /90%/);
  assert.throws(() => savePromo(db, null, { code: 'ok10', kind: 'fixed', value: -5 }), /больше нуля/);
  const p = savePromo(db, null, { code: ' весна10 ', kind: 'percent', value: 10 });
  assert.equal(p.code, 'ВЕСНА10', 'код хранится заглавными');
  assert.throws(() => savePromo(db, null, { code: 'Весна10', kind: 'fixed', value: 100 }), (e: any) => e.status === 409);
  assert.equal(listPromos(db).length, 1);
});

test('промокод: скидка считается на сервере, доставка — от суммы со скидкой', () => {
  const ctx = makeCtx();
  const { sweater } = seedShop(ctx); // бесплатная доставка от 10 000
  savePromo(ctx.db, null, { code: 'MINUS10', kind: 'percent', value: 10 });
  const o = createOrder(ctx.db, orderBody([{ variantId: sweater.variants[0].id, qty: 2 }], { deliveryId: 'courier', address: 'Ленина 1', promoCode: 'minus10' }), customer(5));
  assert.equal(o.itemsTotal, 10000);
  assert.equal(o.discount, 1000);
  assert.equal(o.promoCode, 'MINUS10');
  assert.equal(o.deliveryPrice, 300, 'после скидки сумма меньше порога бесплатной доставки');
  assert.equal(o.total, 9000 + 300);
});

test('промокод: фиксированная скидка не больше суммы товаров', () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  savePromo(ctx.db, null, { code: 'GIFT', kind: 'fixed', value: 5000 });
  const o = createOrder(ctx.db, orderBody([{ variantId: socks.variants[0].id, qty: 1 }], { promoCode: 'GIFT' }), customer(5));
  assert.equal(o.discount, 900);
  assert.equal(o.total, 0);
});

test('промокод: лимиты, срок, минимальная сумма, один раз на покупателя', () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  const item = (qty = 1) => [{ variantId: socks.variants[0].id, qty }];
  savePromo(ctx.db, null, { code: 'TWICE', kind: 'fixed', value: 100, maxUses: 2 });
  savePromo(ctx.db, null, { code: 'OLD', kind: 'fixed', value: 100, expiresAt: '2020-01-01' });
  savePromo(ctx.db, null, { code: 'BIG', kind: 'fixed', value: 100, minTotal: 2000 });
  savePromo(ctx.db, null, { code: 'ONCE', kind: 'fixed', value: 100, oncePerUser: true });
  savePromo(ctx.db, null, { code: 'OFF', kind: 'fixed', value: 100, active: false });

  const a = createOrder(ctx.db, orderBody(item(), { promoCode: 'TWICE' }), customer(1));
  createOrder(ctx.db, orderBody(item(), { promoCode: 'TWICE' }), customer(2));
  assert.throws(() => createOrder(ctx.db, orderBody(item(), { promoCode: 'TWICE' }), customer(3)), /больше не действует/);
  // Отмена заказа возвращает использование
  setOrderStatus(ctx.db, a.id, 'cancelled');
  createOrder(ctx.db, orderBody(item(), { promoCode: 'TWICE' }), customer(3));

  assert.throws(() => createOrder(ctx.db, orderBody(item(), { promoCode: 'OLD' }), customer(1)), /Срок действия/);
  assert.throws(() => createOrder(ctx.db, orderBody(item(), { promoCode: 'BIG' }), customer(1)), /от 2/);
  createOrder(ctx.db, orderBody(item(3), { promoCode: 'BIG' }), customer(1));
  createOrder(ctx.db, orderBody(item(), { promoCode: 'ONCE' }), customer(7));
  assert.throws(() => createOrder(ctx.db, orderBody(item(), { promoCode: 'ONCE' }), customer(7)), /уже использовали/);
  assert.throws(() => createOrder(ctx.db, orderBody(item(), { promoCode: 'OFF' }), customer(1)), /нет/);
  assert.throws(() => createOrder(ctx.db, orderBody(item(), { promoCode: 'НЕТ ТАКОГО' }), customer(1)), /нет/);
  assert.throws(() => resolvePromo(ctx.db, 'TWICE'), /больше не действует/);
});

test('промокод: проверка в корзине и управление в админке', async () => {
  const ctx = makeCtx({ adminIds: [1] });
  seedShop(ctx);
  const s = await startServer(ctx);
  try {
    const created = await s.call('POST', '/api/admin/promos', { auth: tma(1), body: { code: 'HELLO', kind: 'percent', value: 15, minTotal: 1000 } });
    assert.equal(created.status, 201);
    assert.equal((await s.call('POST', '/api/admin/promos', { auth: tma(2), body: { code: 'HACK', kind: 'percent', value: 90 } })).status, 403);

    const ok = await s.call('POST', '/api/promo/check', { auth: tma(2), body: { code: 'hello', itemsTotal: 5000 } });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json, { code: 'HELLO', kind: 'percent', value: 15, minTotal: 1000 });
    const low = await s.call('POST', '/api/promo/check', { auth: tma(2), body: { code: 'hello', itemsTotal: 500 } });
    assert.equal(low.status, 400);
    assert.equal(low.json.field, 'promoCode');
    assert.equal((await s.call('POST', '/api/promo/check', { body: { code: 'hello' } })).status, 401);

    // Перебор кодов ограничен
    const codes = [];
    for (let i = 0; i < 20; i++) codes.push((await s.call('POST', '/api/promo/check', { auth: tma(3), body: { code: `TRY${i}` } })).status);
    assert.equal(codes.at(-1), 429);

    const upd = await s.call('PUT', `/api/admin/promos/${created.json.id}`, { auth: tma(1), body: { ...created.json, active: false } });
    assert.equal(upd.json.active, false);
    assert.equal((await s.call('DELETE', `/api/admin/promos/${created.json.id}`, { auth: tma(1) })).status, 204);
    assert.equal((await s.call('GET', '/api/admin/promos', { auth: tma(1) })).json.length, 0);
  } finally {
    await s.close();
  }
});

test('оплата картой: заказ меньше минимальной суммы платёжки не принимается', () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  savePromo(ctx.db, null, { code: 'FREE', kind: 'fixed', value: 900 });
  const body = orderBody([{ variantId: socks.variants[0].id, qty: 1 }], { promoCode: 'FREE', payment: 'Картой онлайн' });
  assert.throws(() => createOrder(ctx.db, body, customer(1), { onlinePayment: true }), /от 100/);
  assert.equal(createOrder(ctx.db, { ...body, payment: 'Перевод по номеру телефона' }, customer(1), { onlinePayment: true }).total, 0);
});

test('промокод: восстановление отменённого заказа не обходит лимиты', () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  const item = [{ variantId: socks.variants[0].id, qty: 1 }];
  savePromo(ctx.db, null, { code: 'ONE', kind: 'fixed', value: 100, maxUses: 1 });
  const a = createOrder(ctx.db, orderBody(item, { promoCode: 'ONE' }), customer(1));
  setOrderStatus(ctx.db, a.id, 'cancelled');
  createOrder(ctx.db, orderBody(item, { promoCode: 'ONE' }), customer(2));
  assert.throws(() => setOrderStatus(ctx.db, a.id, 'new'), /израсходован/);
  assert.equal(listPromos(ctx.db)[0].used, 1);

  savePromo(ctx.db, null, { code: 'ONCE', kind: 'fixed', value: 100, oncePerUser: true });
  const b = createOrder(ctx.db, orderBody(item, { promoCode: 'ONCE' }), customer(3));
  setOrderStatus(ctx.db, b.id, 'cancelled');
  const c = createOrder(ctx.db, orderBody(item, { promoCode: 'ONCE' }), customer(3));
  assert.throws(() => setOrderStatus(ctx.db, b.id, 'new'), new RegExp(`№${c.id}`));
});

test('промокод: переименование не сбивает счётчик использований', () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  const item = [{ variantId: socks.variants[0].id, qty: 1 }];
  const p = savePromo(ctx.db, null, { code: 'OLD', kind: 'fixed', value: 100 });
  const o = createOrder(ctx.db, orderBody(item, { promoCode: 'OLD' }), customer(1));
  savePromo(ctx.db, p.id, { ...p, code: 'NEW' });
  const other = savePromo(ctx.db, null, { code: 'OLD', kind: 'fixed', value: 100, oncePerUser: true });
  setOrderStatus(ctx.db, o.id, 'cancelled');
  const byCode = Object.fromEntries(listPromos(ctx.db).map((x) => [x.code, x.used]));
  assert.deepEqual(byCode, { NEW: 0, OLD: 0 });
  // Старый заказ не считается использованием нового промокода с тем же кодом
  setOrderStatus(ctx.db, o.id, 'new');
  createOrder(ctx.db, orderBody(item, { promoCode: 'OLD' }), customer(1));
  assert.equal(listPromos(ctx.db).find((x) => x.id === other.id)!.used, 1);
});

test('промокод: «действует до» — конец дня по времени магазина', () => {
  const { db } = makeCtx();
  const msk = savePromo(db, null, { code: 'MSK', kind: 'fixed', value: 1, expiresAt: '2026-12-31' }, { timeZone: 'Europe/Moscow' });
  assert.equal(msk.expiresAt, '2026-12-31T20:59:59Z');
  const irk = savePromo(db, null, { code: 'IRK', kind: 'fixed', value: 1, expiresAt: '2026-12-31' }, { timeZone: 'Asia/Irkutsk' });
  assert.equal(irk.expiresAt, '2026-12-31T15:59:59Z');
});

test('приветственный промокод: только на первый заказ; отменённые заказы не считаются', async () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  const item = [{ variantId: socks.variants[0].id, qty: 1 }];
  const welcome = savePromo(ctx.db, null, { code: 'WELCOME', kind: 'percent', value: 10, firstOrder: true });
  assert.equal(welcome.firstOrder, true);

  // Новый покупатель — код работает
  const first = createOrder(ctx.db, orderBody(item, { promoCode: 'welcome' }), customer(1));
  assert.equal(first.discount, 90);
  // Второй заказ того же покупателя — уже нет, даже если первый был без кода
  assert.throws(() => createOrder(ctx.db, orderBody(item, { promoCode: 'WELCOME' }), customer(1)), /только на первый заказ/);
  createOrder(ctx.db, orderBody(item), customer(2));
  assert.throws(() => createOrder(ctx.db, orderBody(item, { promoCode: 'WELCOME' }), customer(2)), /только на первый заказ/);

  // Отменил единственный заказ — снова «новый» покупатель
  const c3 = createOrder(ctx.db, orderBody(item), customer(3));
  setOrderStatus(ctx.db, c3.id, 'cancelled');
  const again = createOrder(ctx.db, orderBody(item, { promoCode: 'WELCOME' }), customer(3));
  assert.equal(again.discount, 90);

  // Вернуть отменённый первый заказ со скидкой нельзя, если после него появился другой
  setOrderStatus(ctx.db, first.id, 'cancelled');
  createOrder(ctx.db, orderBody(item), customer(1));
  setOrderStatus(ctx.db, first.id, 'new'); // первый заказ всё ещё самый ранний — можно
  const d = createOrder(ctx.db, orderBody(item), customer(4));
  setOrderStatus(ctx.db, d.id, 'cancelled');
  const e = createOrder(ctx.db, orderBody(item, { promoCode: 'WELCOME' }), customer(4));
  setOrderStatus(ctx.db, e.id, 'cancelled');
  setOrderStatus(ctx.db, d.id, 'new');
  assert.throws(() => setOrderStatus(ctx.db, e.id, 'new'), new RegExp(`№${d.id}`));

  // Проверка кода в корзине говорит то же самое
  const s = await startServer(ctx);
  try {
    const check = await s.call('POST', '/api/promo/check', { auth: tma(2), body: { code: 'WELCOME', itemsTotal: 900 } });
    assert.equal(check.status, 400);
    assert.match(check.json.error, /первый заказ/);
    assert.equal((await s.call('POST', '/api/promo/check', { auth: tma(99), body: { code: 'WELCOME', itemsTotal: 900 } })).status, 200);
  } finally {
    await s.close();
  }
});
