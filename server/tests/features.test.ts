import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ONLINE_PAYMENT } from '../../shared/types.ts';
import { setAdmin, upsertUser } from '../src/auth.ts';
import { enqueue, flushOutbox, PermanentSendError } from '../src/notify.ts';
import { makeCtx, orderBody, seedShop, startServer, tma } from './helpers.ts';

test('оплата картой: способ появляется только при подключённой оплате, счёт — только на свой заказ', async () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  const s = await startServer(ctx);
  const item = [{ variantId: socks.variants[0].id, qty: 1 }];
  try {
    assert.ok(!(await s.call('GET', '/api/shop')).json.settings.payments.includes(ONLINE_PAYMENT));
    const rejected = await s.call('POST', '/api/orders', { auth: tma(10), body: orderBody(item, { payment: ONLINE_PAYMENT }) });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.json.field, 'payment');

    const invoices: number[] = [];
    ctx.createInvoiceLink = async (o) => { invoices.push(o.total); return `https://t.me/$invoice-${o.id}`; };
    assert.equal((await s.call('GET', '/api/config')).json.onlinePayment, true);
    assert.equal((await s.call('GET', '/api/shop')).json.settings.payments[0], ONLINE_PAYMENT);
    const o = await s.call('POST', '/api/orders', { auth: tma(10), body: orderBody(item, { payment: ONLINE_PAYMENT }) });
    assert.equal(o.status, 201);
    const inv = await s.call('POST', `/api/orders/my/${o.json.id}/invoice`, { auth: tma(10) });
    assert.equal(inv.json.url, `https://t.me/$invoice-${o.json.id}`);
    assert.deepEqual(invoices, [o.json.total]);
    assert.equal((await s.call('POST', `/api/orders/my/${o.json.id}/invoice`, { auth: tma(11) })).status, 404);

    const cash = await s.call('POST', '/api/orders', { auth: tma(10), body: orderBody(item) });
    assert.equal((await s.call('POST', `/api/orders/my/${cash.json.id}/invoice`, { auth: tma(10) })).status, 400);
    ctx.db.prepare('UPDATE orders SET paid_at = ? WHERE id = ?').run('2026-01-01T00:00:00Z', o.json.id);
    assert.equal((await s.call('POST', `/api/orders/my/${o.json.id}/invoice`, { auth: tma(10) })).status, 409);
    const cancel = await s.call('POST', `/api/orders/my/${o.json.id}/cancel`, { auth: tma(10) });
    assert.equal(cancel.status, 409, 'оплаченный заказ отменяет продавец');
  } finally {
    await s.close();
  }
});

test('рассылка: всем покупателям, кроме продавцов и заблокировавших бота, не чаще раза в 10 минут', async () => {
  const ctx = makeCtx({ adminIds: [1], publicUrl: 'https://shop.example' });
  const { socks } = seedShop(ctx);
  for (const id of [20, 21, 22]) upsertUser(ctx.db, { id, first_name: 'Покупатель' });
  setAdmin(ctx.db, { id: 30, first_name: 'Помощник' });
  ctx.db.prepare('UPDATE users SET bot_blocked = 1 WHERE tg_id = 22').run();
  const s = await startServer(ctx);
  try {
    assert.equal((await s.call('POST', '/api/admin/broadcast', { auth: tma(20), body: { text: 'Спам от покупателя' } })).status, 403);
    assert.equal((await s.call('POST', '/api/admin/broadcast', { auth: tma(1), body: { text: 'ой' } })).status, 400);
    const info = await s.call('GET', '/api/admin/broadcast', { auth: tma(1) });
    assert.equal(info.json.recipients, 2);
    const sent = await s.call('POST', '/api/admin/broadcast', { auth: tma(1), body: { text: 'Новая коллекция <уже> здесь', productId: socks.id } });
    assert.equal(sent.json.recipients, 2);
    const rows = ctx.db.prepare('SELECT chat_id, text, markup FROM outbox ORDER BY chat_id').all() as any[];
    assert.deepEqual(rows.map((r) => r.chat_id), [20, 21]);
    assert.match(rows[0].text, /&lt;уже&gt;/);
    assert.match(rows[0].markup, new RegExp(`#/p/${socks.id}`));
    assert.equal((await s.call('POST', '/api/admin/broadcast', { auth: tma(1), body: { text: 'Ещё одна рассылка' } })).status, 429);
  } finally {
    await s.close();
  }
});

test('если покупатель заблокировал бота, он выпадает из рассылок', async () => {
  const { db } = makeCtx();
  upsertUser(db, { id: 5, first_name: 'А' });
  enqueue(db, 5, 'привет');
  await flushOutbox(db, async () => { throw new PermanentSendError('Forbidden: bot was blocked by the user', true); });
  assert.equal((db.prepare('SELECT bot_blocked FROM users WHERE tg_id = 5').get() as any).bot_blocked, 1);
});

test('продавцы: список и снятие прав, кроме заданных в настройках сервера', async () => {
  const ctx = makeCtx({ adminIds: [1] });
  seedShop(ctx);
  upsertUser(ctx.db, { id: 1, first_name: 'Мария' });
  setAdmin(ctx.db, { id: 30, first_name: 'Помощник', username: 'helper' });
  const s = await startServer(ctx);
  try {
    const list = await s.call('GET', '/api/admin/admins', { auth: tma(1) });
    assert.deepEqual(list.json.map((a: any) => [a.id, a.source]), [[1, 'env'], [30, 'bot']]);
    assert.equal((await s.call('DELETE', '/api/admin/admins/1', { auth: tma(30) })).status, 400);
    assert.equal((await s.call('DELETE', '/api/admin/admins/30', { auth: tma(30) })).status, 400, 'себя убрать нельзя');
    assert.equal((await s.call('DELETE', '/api/admin/admins/30', { auth: tma(1) })).status, 204);
    assert.equal((await s.call('GET', '/api/admin/orders', { auth: tma(30) })).status, 403);
  } finally {
    await s.close();
  }
});
