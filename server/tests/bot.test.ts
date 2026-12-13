// Сценарии бота без сети: запросы к Telegram API перехватываются и записываются.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBot } from '../src/bot.ts';
import { ONLINE_PAYMENT } from '../../shared/types.ts';
import { createOrder, getOrder, setOrderStatus } from '../src/orders.ts';
import { listProducts, saveSettings } from '../src/shop.ts';
import { customer, makeCtx, orderBody, seedShop } from './helpers.ts';

const SELLER = { id: 1, is_bot: false, first_name: 'Мария' };
const BUYER = { id: 42, is_bot: false, first_name: 'Анна' };

async function setup(overrides = {}) {
  const ctx = makeCtx({ adminIds: [SELLER.id], publicUrl: 'https://shop.example', ...overrides });
  const seeded = seedShop(ctx);
  const bot = createBot(ctx);
  const calls: { method: string; payload: any }[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    const result = method === 'getMe'
      ? { id: 999, is_bot: true, first_name: 'Shop', username: 'shop_bot', can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false }
      : method === 'sendMessage' ? { message_id: calls.length, date: 0, chat: { id: (payload as any).chat_id, type: 'private' } } : true;
    return { ok: true, result } as any;
  });
  await bot.init();
  let updateId = 0;
  const chat = (from: typeof SELLER) => ({ id: from.id, type: 'private' as const, first_name: from.first_name });
  const send = (from: typeof SELLER, text: string) => {
    const entities = text.startsWith('/') ? [{ type: 'bot_command' as const, offset: 0, length: text.split(' ')[0].length }] : undefined;
    return bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 0, chat: chat(from), from, text, entities } });
  };
  const press = (from: typeof SELLER, data: string) =>
    bot.handleUpdate({ update_id: ++updateId, callback_query: { id: String(updateId), from, chat_instance: 'x', data, message: { message_id: 1, date: 0, chat: chat(from), text: '...' } as any } });
  const replies = () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.payload.text as string);
  return { ctx, ...seeded, bot, calls, send, press, replies };
}

test('продавец добавляет товар из чата по шагам', async () => {
  const t = await setup();
  await t.send(SELLER, '/add');
  await t.press(SELLER, 'add:nophotos');
  await t.send(SELLER, 'Шапка с ушками');
  await t.send(SELLER, 'дорого');
  assert.match(t.replies().at(-1)!, /Не понял цену/);
  await t.send(SELLER, '2 490 ₽');
  await t.send(SELLER, 'S, M');
  const cats = t.calls.at(-1)!.payload.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);
  assert.ok(cats.includes('add:cat:0'));
  await t.press(SELLER, cats[0]);
  const created = listProducts(t.ctx.db).find((p) => p.title === 'Шапка с ушками');
  assert.ok(created, 'товар создан');
  assert.equal(created.price, 2490);
  assert.deepEqual(created.variants.map((v) => v.size), ['S', 'M']);
  assert.match(t.replies().at(-1)!, /Товар добавлен/);
});

test('покупатель не может добавлять товары и менять статусы', async () => {
  const t = await setup();
  await t.send(BUYER, '/add');
  await t.send(BUYER, 'Шапка');
  assert.equal(listProducts(t.ctx.db).length, 2);
  const o = createOrder(t.ctx.db, orderBody([{ variantId: t.socks.variants[0].id, qty: 1 }]), null);
  await t.press(BUYER, `st:${o.id}:confirmed`);
  assert.equal(getOrder(t.ctx.db, o.id)!.status, 'new');
});

test('кнопка статуса в уведомлении меняет заказ и сообщает покупателю', async () => {
  const t = await setup();
  const me = { id: BUYER.id, firstName: 'Анна', lastName: '', username: null, isAdmin: false, demo: false };
  const o = createOrder(t.ctx.db, orderBody([{ variantId: t.socks.variants[0].id, qty: 1 }]), me);
  await t.press(SELLER, `st:${o.id}:confirmed`);
  assert.equal(getOrder(t.ctx.db, o.id)!.status, 'confirmed');
  const edit = t.calls.find((c) => c.method === 'editMessageText');
  assert.match(edit!.payload.text, /Подтверждён/);
  const queued = t.ctx.db.prepare('SELECT chat_id, text FROM outbox').all() as any[];
  assert.equal(queued.length, 1);
  assert.equal(queued[0].chat_id, BUYER.id);
  assert.match(queued[0].text, /подтверждён/);
  // Повторное нажатие на устаревшую кнопку не ломает заказ
  await t.press(SELLER, `st:${o.id}:confirmed`);
  await t.press(SELLER, `st:${o.id}:new`);
  assert.equal(getOrder(t.ctx.db, o.id)!.status, 'confirmed');
  assert.ok(t.calls.some((c) => c.method === 'answerCallbackQuery' && c.payload.show_alert));
});

test('вход продавца по паролю', async () => {
  const t = await setup({ adminIds: [] });
  await t.send(BUYER, '/admin неверный');
  assert.match(t.replies().at(-1)!, /Неверный пароль/);
  await t.send(BUYER, '/admin secret');
  assert.match(t.replies().at(-1)!, /Теперь вы продавец/);
  assert.ok(t.calls.some((c) => c.method === 'deleteMessage'), 'сообщение с паролем удаляется');
  await t.send(BUYER, '/add');
  assert.match(t.replies().at(-1)!, /Пришлите 1–8 фото/);
});

test('пароль продавца: только в личке и не больше 5 попыток в час', async () => {
  const t = await setup({ adminIds: [] });
  const group = { id: -100, type: 'group' as const, title: 'Чат' };
  await t.bot.handleUpdate({ update_id: 900, message: { message_id: 900, date: 0, chat: group, from: BUYER, text: '/admin secret', entities: [{ type: 'bot_command', offset: 0, length: 6 }] } });
  assert.ok(t.calls.some((c) => c.method === 'deleteMessage'), 'пароль из группы удаляется');
  assert.equal(t.replies().length, 0, 'в группе бот не отвечает и не выдаёт права');
  for (let i = 0; i < 5; i++) await t.send(BUYER, `/admin попытка${i}`);
  await t.send(BUYER, '/admin secret');
  assert.match(t.replies().at(-1)!, /Слишком много попыток/);
  await t.send(BUYER, '/add');
  assert.doesNotMatch(t.replies().at(-1)!, /фото/);
});

test('/start: эмодзи из настроек экранируется, ссылка на товар открывает карточку', async () => {
  const t = await setup();
  saveSettings(t.ctx.db, { name: 'Тест', logoEmoji: '<b>' });
  await t.send(BUYER, '/start');
  assert.match(t.replies().at(-1)!, /^&lt;b&gt; <b>Тест<\/b>/);
  await t.send(BUYER, `/start p${t.socks.id}`);
  const msg = t.calls.filter((c) => c.method === 'sendMessage').at(-1)!.payload;
  assert.match(msg.text, /Носки/);
  assert.equal(msg.reply_markup.inline_keyboard[0][0].web_app.url, `https://shop.example/#/p/${t.socks.id}`);
});

test('онлайн-оплата: проверка перед списанием и отметка об оплате', async () => {
  const t = await setup();
  const o = createOrder(t.ctx.db, orderBody([{ variantId: t.socks.variants[0].id, qty: 1 }], { payment: ONLINE_PAYMENT }), customer(BUYER.id), { onlinePayment: true });
  const preCheckout = (amount: number, payload = `order:${o.id}`) => t.bot.handleUpdate({
    update_id: Math.floor(Math.random() * 1e6),
    pre_checkout_query: { id: 'q', from: BUYER, currency: 'RUB', total_amount: amount, invoice_payload: payload },
  });
  await preCheckout(o.total * 100 - 100);
  assert.deepEqual(t.calls.at(-1)!.payload, { pre_checkout_query_id: 'q', ok: false, error_message: 'Сумма заказа изменилась — откройте магазин заново' });
  await preCheckout(o.total * 100, 'order:999');
  assert.equal(t.calls.at(-1)!.payload.ok, false);
  await preCheckout(o.total * 100);
  assert.equal(t.calls.at(-1)!.payload.ok, true);

  const paid = () => t.bot.handleUpdate({
    update_id: Math.floor(Math.random() * 1e6),
    message: {
      message_id: 5, date: 0, chat: { id: BUYER.id, type: 'private', first_name: 'Анна' }, from: BUYER,
      successful_payment: { currency: 'RUB', total_amount: o.total * 100, invoice_payload: `order:${o.id}`, telegram_payment_charge_id: 'tg1', provider_payment_charge_id: 'p1' },
    },
  });
  await paid();
  await paid(); // Telegram может прислать повторно — второй раз ничего не меняется
  const after = getOrder(t.ctx.db, o.id)!;
  assert.ok(after.paidAt);
  assert.equal(after.events.filter((e) => e.kind === 'paid').length, 1);
  const outbox = (t.ctx.db.prepare("SELECT chat_id FROM outbox WHERE text LIKE '%оплачен онлайн%'").all() as any[]).map((r) => r.chat_id);
  assert.deepEqual(outbox, [SELLER.id]);
  // Оплаченный заказ покупатель уже не отменит сам
  assert.throws(() => setOrderStatus(t.ctx.db, o.id, 'cancelled', { byCustomer: BUYER.id }));
  await preCheckout(o.total * 100);
  assert.equal(t.calls.at(-1)!.payload.error_message, 'Заказ уже оплачен');
});

test('демо-бот: посетитель — продавец в песочнице, чужие заказы не видит', async () => {
  const t = await setup({ demo: true, adminIds: [] });
  const stranger = createOrder(t.ctx.db, orderBody([{ variantId: t.socks.variants[0].id, qty: 1 }], { name: 'Чужой Человек' }), customer(500));
  const mine = createOrder(t.ctx.db, orderBody([{ variantId: t.socks.variants[0].id, qty: 1 }]), customer(BUYER.id));
  await t.send(BUYER, '/orders');
  const texts = t.replies().join('\n');
  assert.ok(!texts.includes('Чужой Человек'));
  assert.match(texts, new RegExp(`№${mine.id}`));
  await t.press(BUYER, `st:${stranger.id}:cancelled`);
  assert.equal(getOrder(t.ctx.db, stranger.id)!.status, 'new');
  await t.press(BUYER, `st:${mine.id}:confirmed`);
  assert.equal(getOrder(t.ctx.db, mine.id)!.status, 'confirmed');
});

test('оплата за отменённый заказ и повторная оплата: продавец получает просьбу вернуть деньги', async () => {
  const t = await setup();
  const o = createOrder(t.ctx.db, orderBody([{ variantId: t.socks.variants[0].id, qty: 1 }], { payment: ONLINE_PAYMENT }), customer(BUYER.id), { onlinePayment: true });
  const pay = (charge: string) => t.bot.handleUpdate({
    update_id: Math.floor(Math.random() * 1e6),
    message: {
      message_id: 5, date: 0, chat: { id: BUYER.id, type: 'private', first_name: 'Анна' }, from: BUYER,
      successful_payment: { currency: 'RUB', total_amount: o.total * 100, invoice_payload: `order:${o.id}`, telegram_payment_charge_id: charge, provider_payment_charge_id: 'p' },
    },
  });
  // Покупатель отменил заказ, пока форма оплаты была открыта
  setOrderStatus(t.ctx.db, o.id, 'cancelled', { byCustomer: BUYER.id });
  await pay('ch1');
  await pay('ch1'); // то же уведомление ещё раз — без последствий
  await pay('ch2'); // вторая оплата
  const seller = (t.ctx.db.prepare('SELECT text FROM outbox WHERE chat_id = ?').all(SELLER.id) as any[]).map((r) => r.text).join('\n');
  assert.match(seller, /оплачен, но заказ был отменён[\s\S]*ch1/);
  assert.match(seller, /оплачен повторно[\s\S]*ch2/);
  const after = getOrder(t.ctx.db, o.id)!;
  assert.ok(after.paidAt);
  assert.equal(after.events.filter((e) => e.kind === 'paid').length, 2);
  assert.equal((t.ctx.db.prepare('SELECT payment_charge_id AS c FROM orders WHERE id = ?').get(o.id) as any).c, 'ch1,ch2');
});
