import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOrder } from '../src/orders.ts';
import { enqueue, flushOutbox, PermanentSendError, sellerOrderMarkup, sellerOrderText } from '../src/notify.ts';
import { parsePrice, parseSizes } from '../src/bot.ts';
import { makeCtx, orderBody, seedShop } from './helpers.ts';

test('очередь: при сбое сообщение отправляется повторно', async () => {
  const { db } = makeCtx();
  enqueue(db, 1, 'привет');
  let calls = 0;
  const flaky = async () => {
    calls++;
    if (calls === 1) throw new Error('сеть упала');
  };
  assert.equal(await flushOutbox(db, flaky), 0);
  const row = db.prepare('SELECT attempts, next_at FROM outbox').get() as any;
  assert.equal(row.attempts, 1);
  assert.equal(await flushOutbox(db, flaky), 0, 'до времени повтора не отправляет');
  assert.equal(await flushOutbox(db, flaky, row.next_at + 1), 1);
  assert.equal(calls, 2);
});

test('очередь: если бот заблокирован, не повторяем', async () => {
  const { db } = makeCtx();
  enqueue(db, 1, 'привет');
  await flushOutbox(db, async () => { throw new PermanentSendError('bot was blocked'); });
  assert.equal((db.prepare('SELECT failed FROM outbox').get() as any).failed, 1);
});

test('сообщение продавцу: экранирование и кнопки статусов', () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  const o = createOrder(ctx.db, orderBody([{ variantId: socks.variants[0].id, qty: 2 }], { comment: '<b>срочно</b> & быстро' }), null);
  const text = sellerOrderText(o);
  assert.match(text, /Заказ №1/);
  assert.match(text, /&lt;b&gt;срочно&lt;\/b&gt; &amp; быстро/);
  assert.match(text, /\+7 \(902\) 123-45-67/);
  const kb = sellerOrderMarkup(o, 'https://shop.example');
  const data = kb.inline_keyboard.flat().map((b: any) => b.callback_data).filter(Boolean);
  assert.deepEqual(data, [`st:${o.id}:confirmed`, `st:${o.id}:cancelled`]);
});

test('бот понимает цену и размеры в свободной форме', () => {
  assert.equal(parsePrice('3490'), 3490);
  assert.equal(parsePrice('3 490 ₽'), 3490);
  assert.equal(parsePrice('3490 руб.'), 3490);
  assert.equal(parsePrice('бесплатно'), null);
  assert.equal(parsePrice('0'), null);
  assert.deepEqual(parseSizes('S, M, L'), ['S', 'M', 'L']);
  assert.deepEqual(parseSizes('42-44; 46'), ['42-44', '46']);
  assert.deepEqual(parseSizes('-'), []);
  assert.deepEqual(parseSizes('без размера'), []);
});
