import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Me } from '../../shared/types.ts';
import { createOrder, getStats, setOrderStatus } from '../src/orders.ts';
import { getProduct, saveProduct } from '../src/shop.ts';
import { makeCtx, orderBody, seedShop } from './helpers.ts';

const me: Me = { id: 42, firstName: 'Анна', lastName: '', username: 'anna', isAdmin: false, demo: false };

test('цена и доставка считаются на сервере, клиентским числам не верим', () => {
  const ctx = makeCtx();
  const { sweater, socks } = seedShop(ctx);
  const order = createOrder(ctx.db, { ...orderBody([{ variantId: sweater.variants[0].id, qty: 1 }, { variantId: socks.variants[0].id, qty: 2 }], { deliveryId: 'post', address: 'Иркутск, Ленина 1' }), price: 1 } as any, me);
  assert.equal(order.itemsTotal, 5000 + 1800);
  assert.equal(order.deliveryPrice, 450);
  assert.equal(order.total, 7250);
  assert.equal(order.status, 'new');
  assert.equal(order.userId, 42);
  assert.equal(order.items.length, 2);
});

test('бесплатная доставка от суммы', () => {
  const ctx = makeCtx();
  const { sweater, socks } = seedShop(ctx);
  const order = createOrder(ctx.db, orderBody([{ variantId: sweater.variants[0].id, qty: 2 }], { deliveryId: 'courier', address: 'Ленина 1' }), me);
  assert.equal(order.deliveryPrice, 0);
  assert.equal(order.total, 10000);
  const small = createOrder(ctx.db, orderBody([{ variantId: socks.variants[0].id, qty: 1 }], { deliveryId: 'courier', address: 'Ленина 1' }), me);
  assert.equal(small.deliveryPrice, 300);
});

test('остатки списываются, лишнего не продать', () => {
  const ctx = makeCtx();
  const { sweater, socks } = seedShop(ctx);
  const s = sweater.variants[0].id;
  createOrder(ctx.db, orderBody([{ variantId: s, qty: 2 }]), me);
  assert.equal(getProduct(ctx.db, sweater.id)!.variants[0].stock, 0);
  assert.throws(() => createOrder(ctx.db, orderBody([{ variantId: s, qty: 1 }]), me), (e: any) => e.status === 409 && /закончился/.test(e.message));
  // Под заказ — без ограничений
  createOrder(ctx.db, orderBody([{ variantId: socks.variants[0].id, qty: 20 }]), me);
  assert.equal(getProduct(ctx.db, socks.id)!.variants[0].stock, null);
});

test('если одной позиции не хватает, заказ не создаётся целиком', () => {
  const ctx = makeCtx();
  const { sweater, socks } = seedShop(ctx);
  assert.throws(() => createOrder(ctx.db, orderBody([{ variantId: socks.variants[0].id, qty: 1 }, { variantId: sweater.variants[0].id, qty: 3 }]), me),
    (e: any) => e.status === 409 && e.details[0].available === 2);
  assert.equal((ctx.db.prepare('SELECT COUNT(*) AS n FROM orders').get() as any).n, 0);
  assert.equal(getProduct(ctx.db, sweater.id)!.variants[0].stock, 2);
});

test('скрытый и удалённый товар не купить', () => {
  const ctx = makeCtx();
  const { sweater } = seedShop(ctx);
  ctx.db.prepare('UPDATE products SET active = 0 WHERE id = ?').run(sweater.id);
  assert.throws(() => createOrder(ctx.db, orderBody([{ variantId: sweater.variants[0].id, qty: 1 }]), me), (e: any) => e.status === 409);
});

test('отмена возвращает товар на склад, восстановление снова списывает', () => {
  const ctx = makeCtx();
  const { sweater } = seedShop(ctx);
  const o = createOrder(ctx.db, orderBody([{ variantId: sweater.variants[0].id, qty: 2 }]), me);
  setOrderStatus(ctx.db, o.id, 'cancelled');
  assert.equal(getProduct(ctx.db, sweater.id)!.variants[0].stock, 2);
  setOrderStatus(ctx.db, o.id, 'new');
  assert.equal(getProduct(ctx.db, sweater.id)!.variants[0].stock, 0);
});

test('нельзя вернуть отменённый заказ, если товар уже раскупили', () => {
  const ctx = makeCtx();
  const { sweater } = seedShop(ctx);
  const v = sweater.variants[0].id;
  const o = createOrder(ctx.db, orderBody([{ variantId: v, qty: 2 }]), me);
  setOrderStatus(ctx.db, o.id, 'cancelled');
  createOrder(ctx.db, orderBody([{ variantId: v, qty: 1 }]), me);
  assert.throws(() => setOrderStatus(ctx.db, o.id, 'new'), (e: any) => e.status === 409);
  assert.equal(getProduct(ctx.db, sweater.id)!.variants[0].stock, 1);
});

test('статусы меняются только по порядку', () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  const o = createOrder(ctx.db, orderBody([{ variantId: socks.variants[0].id, qty: 1 }]), me);
  assert.throws(() => setOrderStatus(ctx.db, o.id, 'done'), (e: any) => e.status === 409);
  setOrderStatus(ctx.db, o.id, 'confirmed');
  setOrderStatus(ctx.db, o.id, 'shipped');
  setOrderStatus(ctx.db, o.id, 'done');
  assert.throws(() => setOrderStatus(ctx.db, o.id, 'cancelled'), (e: any) => e.status === 409);
});

test('покупатель отменяет только свой новый заказ', () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  const o = createOrder(ctx.db, orderBody([{ variantId: socks.variants[0].id, qty: 1 }]), me);
  assert.throws(() => setOrderStatus(ctx.db, o.id, 'cancelled', { byCustomer: 999 }), (e: any) => e.status === 404);
  setOrderStatus(ctx.db, o.id, 'confirmed');
  assert.throws(() => setOrderStatus(ctx.db, o.id, 'cancelled', { byCustomer: 42 }), (e: any) => e.status === 409);
  const o2 = createOrder(ctx.db, orderBody([{ variantId: socks.variants[0].id, qty: 1 }]), me);
  assert.equal(setOrderStatus(ctx.db, o2.id, 'cancelled', { byCustomer: 42 }).order.status, 'cancelled');
});

test('минимальная сумма заказа', () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  ctx.db.prepare("UPDATE settings SET value = json_set(value, '$.minOrder', 2000) WHERE key = 'shop'").run();
  assert.throws(() => createOrder(ctx.db, orderBody([{ variantId: socks.variants[0].id, qty: 1 }]), me), /Минимальная сумма/);
});

test('статистика не учитывает отменённые заказы', () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  createOrder(ctx.db, orderBody([{ variantId: socks.variants[0].id, qty: 2 }]), me);
  const o = createOrder(ctx.db, orderBody([{ variantId: socks.variants[0].id, qty: 1 }]), me);
  setOrderStatus(ctx.db, o.id, 'cancelled');
  const st = getStats(ctx.db);
  assert.equal(st.today.orders, 1);
  assert.equal(st.today.revenue, 1800);
  assert.equal(st.newOrders, 1);
  assert.equal(st.byDay.length, 14);
  assert.equal(st.byDay[13].revenue, 1800);
  assert.equal(st.topProducts[0].title, 'Носки');
});

test('«сегодня» в статистике считается по часовому поясу магазина', async () => {
  const { tzOffsetMinutes } = await import('../src/orders.ts');
  assert.equal(tzOffsetMinutes('Asia/Irkutsk', new Date('2026-06-01T12:00:00Z')), 480);
  assert.equal(tzOffsetMinutes('Europe/Moscow', new Date('2026-06-01T12:00:00Z')), 180);
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  const o = createOrder(ctx.db, orderBody([{ variantId: socks.variants[0].id, qty: 1 }]), me);
  // Заказ в 23:30 UTC 31 мая — это уже 1 июня по Иркутску
  ctx.db.prepare("UPDATE orders SET created_at = '2026-05-31T23:30:00Z' WHERE id = ?").run(o.id);
  const now = new Date('2026-06-01T03:00:00Z');
  assert.equal(getStats(ctx.db, now, 'Asia/Irkutsk').today.orders, 1);
  assert.equal(getStats(ctx.db, now, 'Asia/Irkutsk').byDay[13].date, '2026-06-01');
  assert.equal(getStats(ctx.db, now, 'UTC').today.orders, 0);
});

test('цвет варианта: код из палитры сохраняется, неверный — отбрасывается', () => {
  const ctx = makeCtx();
  const p = saveProduct(ctx.db, null, {
    title: 'Шарф', price: 1000, categoryId: null, active: true, oldPrice: null, badge: null, description: '',
    variants: [
      { size: '', color: 'Пыльная роза', hex: '#D9A5A0', stock: 1 },
      { size: '', color: 'Свой', hex: 'red;background:url(x)', stock: 1 },
      { size: 'M', color: '', hex: '#000000', stock: 1 },
    ],
  });
  assert.deepEqual(p.variants.map((v) => v.hex), ['#d9a5a0', null, null]);
});
