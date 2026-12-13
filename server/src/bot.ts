// Telegram-бот: открывает магазин, присылает продавцу заказы и помогает добавить товар прямо из чата.
import { Bot, GrammyError, InlineKeyboard, InputFile, Keyboard, webhookCallback, type Context } from 'grammy';
import crypto from 'node:crypto';
import type http from 'node:http';
import type { Order, OrderStatus } from '../../shared/types.ts';
import { ORDER_STATUSES, STATUS_LABELS } from '../../shared/types.ts';
import { formatPrice } from '../../shared/money.ts';
import { DEMO_CUSTOMER, isAdmin, setAdmin, upsertUser } from './auth.ts';
import { assertDemoAllowed, canSeeOrder, claimCreated } from './access.ts';
import { RateLimiter } from './ratelimit.ts';
import { AppError, type DB } from './db.ts';
import { onOrderPaid, onPaymentNeedsRefund, onStatusChanged, webAppUrl, type Ctx } from './events.ts';
import { addImage } from './images.ts';
import { PermanentSendError, flushOutbox, esc, sellerOrderMarkup, sellerOrderText, type Markup } from './notify.ts';
import { listOrders, setOrderStatus, getOrder, markPaid, paymentProblem } from './orders.ts';
import { getProduct, getSettings, listCategories, saveProduct } from './shop.ts';

// ---------- Пошаговое добавление товара ----------

export interface AddState {
  step: 'photos' | 'title' | 'price' | 'sizes' | 'category';
  photos: string[];
  title?: string;
  price?: number;
  sizes?: string[];
  lastGroup?: string;
}

function getState(db: DB, chatId: number): AddState | null {
  const row = db.prepare('SELECT state, updated_at FROM bot_state WHERE chat_id = ?').get(chatId) as { state: string; updated_at: number } | undefined;
  if (!row || Date.now() - row.updated_at > 24 * 3600_000) return null;
  return JSON.parse(row.state);
}

function setState(db: DB, chatId: number, state: AddState | null): void {
  if (!state) db.prepare('DELETE FROM bot_state WHERE chat_id = ?').run(chatId);
  else db.prepare('INSERT INTO bot_state (chat_id, state, updated_at) VALUES (?, ?, ?) ON CONFLICT(chat_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at')
    .run(chatId, JSON.stringify(state), Date.now());
}

/** «S, M, L» / «42-44, 46» / «-» → список размеров */
export function parseSizes(text: string): string[] {
  const t = text.trim();
  if (!t || /^(-|—|нет|без размер(а|ов)?)$/i.test(t)) return [];
  return [...new Set(t.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean))].slice(0, 20).map((s) => s.slice(0, 20));
}

export function parsePrice(text: string): number | null {
  const n = Number(text.replace(/[\s ₽рубр.]/gi, '').replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0 || n > 10_000_000) return null;
  return Math.round(n);
}

const ALLOWED_UPDATES = ['message', 'callback_query', 'pre_checkout_query'] as const;

const SELLER_KEYBOARD = new Keyboard().text('➕ Добавить товар').text('📦 Заказы').resized().persistent();

export function createBot(ctx: Ctx) {
  const { db, cfg } = ctx;
  const bot = new Bot(cfg.botToken);
  const url = webAppUrl(cfg);

  // Настоящий продавец. В демо-магазине любой посетитель — «продавец в песочнице»: видит только демо-заказы и свои
  const realSeller = (c: Context) => !!c.from && isAdmin(db, cfg, c.from.id);
  const seller = (c: Context) => !!c.from && (realSeller(c) || (cfg.demo && c.from.id !== DEMO_CUSTOMER.id));
  const visibleTo = (c: Context) => (realSeller(c) ? undefined : c.from!.id);
  // Подбор пароля: не больше 5 попыток в час с одного аккаунта
  const adminLimiter = new RateLimiter(5, 3600_000);
  const shopButton = (text = '🛍 Открыть магазин') => (url ? new InlineKeyboard().webApp(text, url) : undefined);

  bot.use(async (c, next) => {
    if (c.from && !c.from.is_bot) upsertUser(db, c.from);
    await next();
  });

  bot.command('start', async (c) => {
    const s = getSettings(db);
    // Ссылка на товар: t.me/бот?start=p12 → кнопка сразу на карточку
    const deep = /^p(\d{1,9})$/.exec((c.match || '').trim());
    const product = deep ? getProduct(db, Number(deep[1])) : null;
    if (product && product.active && url) {
      await c.reply(`${esc(s.logoEmoji)} <b>${esc(product.title)}</b> — ${formatPrice(product.price)}`, {
        parse_mode: 'HTML',
        reply_markup: new InlineKeyboard().webApp('👀 Посмотреть товар', `${url}/#/p/${product.id}`).row().webApp('🛍 Весь каталог', url),
      });
      return;
    }
    const lines = [`${esc(s.logoEmoji)} <b>${esc(s.name)}</b>`, s.tagline ? esc(s.tagline) : '', '', 'Каталог, корзина и заказ — в один тап, прямо в Telegram.'];
    if (!url) lines.push('', '<i>Магазин ещё не опубликован: продавцу нужно указать PUBLIC_URL.</i>');
    await c.reply(lines.filter((l, i) => l || i > 1).join('\n'), { parse_mode: 'HTML', reply_markup: shopButton() });
    if (seller(c)) {
      await c.reply('Вы продавец этого магазина. Новые заказы будут приходить сюда.\n\n/add — добавить товар\n/orders — активные заказы', { reply_markup: SELLER_KEYBOARD });
    }
  });

  bot.command('admin', async (c) => {
    const pass = (c.match || '').trim();
    await c.deleteMessage().catch(() => {}); // пароль не остаётся в чате
    // Только в личке с ботом: в группе пароль увидели бы другие
    if (c.chat.type !== 'private') return;
    if (!adminLimiter.take(String(c.from!.id))) {
      await c.reply('Слишком много попыток. Попробуйте через час.');
      return;
    }
    if (!cfg.adminPassword || !pass || !safeEqual(pass, cfg.adminPassword)) {
      console.warn(`Бот: неверный пароль продавца от ${c.from!.id}`);
      await c.reply('Неверный пароль.');
      return;
    }
    setAdmin(db, c.from!);
    console.log(`Бот: новый продавец ${c.from!.id} (@${c.from!.username ?? '—'})`);
    await c.reply('Готово! Теперь вы продавец: заказы будут приходить в этот чат.\n\n/add — добавить товар\n/orders — активные заказы', { reply_markup: SELLER_KEYBOARD });
  });

  bot.command('help', (c) =>
    c.reply(seller(c)
      ? '/add — добавить товар\n/orders — активные заказы\n/cancel — прервать добавление товара\n\nОстатки, описание и настройки удобнее менять в приложении.'
      : 'Нажмите кнопку «Магазин» внизу, чтобы открыть каталог.', { reply_markup: shopButton() }),
  );

  // ----- Заказы -----

  const showOrders = async (c: Context) => {
    if (!seller(c)) return;
    const orders = listOrders(db, { status: 'active', limit: 20, visibleTo: visibleTo(c) });
    if (!orders.length) {
      await c.reply('Активных заказов нет 🌿', { reply_markup: url ? new InlineKeyboard().webApp('📋 Все заказы', `${url}/#/admin/orders`) : undefined });
      return;
    }
    for (const o of orders.slice().reverse()) {
      await c.reply(sellerOrderText(o), { parse_mode: 'HTML', reply_markup: sellerOrderMarkup(o, url) });
    }
  };
  bot.command('orders', showOrders);
  bot.hears('📦 Заказы', showOrders);

  bot.callbackQuery(/^st:(\d+):(\w+)$/, async (c) => {
    if (!seller(c)) return c.answerCallbackQuery({ text: 'Доступно только продавцу' });
    const orderId = Number(c.match[1]);
    const status = c.match[2] as OrderStatus;
    if (!ORDER_STATUSES.includes(status)) return c.answerCallbackQuery();
    const current = getOrder(db, orderId);
    if (!current || (!realSeller(c) && !canSeeOrder(cfg, c.from, current))) return c.answerCallbackQuery({ text: 'Заказ не найден' });
    try {
      const { order, prev } = setOrderStatus(db, orderId, status);
      onStatusChanged(ctx, order, prev, 'seller');
      await c.editMessageText(sellerOrderText(order), { parse_mode: 'HTML', reply_markup: sellerOrderMarkup(order, url) }).catch(() => {});
      await c.answerCallbackQuery({ text: `Заказ №${order.id}: ${STATUS_LABELS[order.status]}` });
    } catch (e) {
      const order = getOrder(db, orderId);
      if (order) await c.editMessageText(sellerOrderText(order), { parse_mode: 'HTML', reply_markup: sellerOrderMarkup(order, url) }).catch(() => {});
      await c.answerCallbackQuery({ text: e instanceof AppError ? e.message : 'Не получилось', show_alert: true });
    }
  });

  // ----- Добавление товара -----

  const startAdd = async (c: Context) => {
    if (!seller(c)) return;
    setState(db, c.chat!.id, { step: 'photos', photos: [] });
    await c.reply('Пришлите 1–8 фото товара (можно альбомом). Когда закончите, нажмите «Готово».\n\n/cancel — передумали',
      { reply_markup: new InlineKeyboard().text('Готово ✅', 'add:photos').text('Без фото', 'add:nophotos') });
  };
  bot.command('add', startAdd);
  bot.hears('➕ Добавить товар', startAdd);

  bot.command('cancel', async (c) => {
    setState(db, c.chat.id, null);
    await c.reply('Хорошо, отменил.', seller(c) ? { reply_markup: SELLER_KEYBOARD } : {});
  });

  bot.on('message:photo', async (c) => {
    if (!seller(c)) return;
    let st = getState(db, c.chat.id);
    if (st && st.step !== 'photos') {
      await c.reply('Сейчас я жду текст. Ответьте на вопрос выше или нажмите /cancel.');
      return;
    }
    // Продавец просто прислал фото — сразу начинаем добавлять товар
    if (!st) st = { step: 'photos', photos: [] };
    if (st.photos.length >= 8) return;
    // Самое большое фото, но не больше 1280 px — этого хватает для каталога
    const sizes = c.message.photo;
    const best = [...sizes].reverse().find((p) => Math.max(p.width, p.height) <= 1280) ?? sizes[sizes.length - 1];
    st.photos.push(best.file_id);
    const group = c.message.media_group_id;
    const announce = !group || group !== st.lastGroup;
    st.lastGroup = group;
    setState(db, c.chat.id, st);
    if (announce) {
      const text = st.photos.length === 1 && !group
        ? 'Добавляем новый товар 📦 Фото получено — пришлите ещё или нажмите «Готово».'
        : group ? 'Фото получены. Можно добавить ещё или нажать «Готово».' : `Фото ${st.photos.length} добавлено.`;
      await c.reply(text,
        { reply_markup: new InlineKeyboard().text('Готово ✅', 'add:photos') });
    }
  });

  bot.callbackQuery(/^add:(photos|nophotos)$/, async (c) => {
    await c.answerCallbackQuery();
    if (!seller(c)) return;
    const st = getState(db, c.chat!.id);
    if (!st || st.step !== 'photos') return;
    if (c.match[1] === 'photos' && !st.photos.length) {
      await c.reply('Сначала пришлите хотя бы одно фото или нажмите «Без фото».');
      return;
    }
    if (c.match[1] === 'nophotos') st.photos = [];
    st.step = 'title';
    setState(db, c.chat!.id, st);
    await c.reply(`${st.photos.length ? `Фото: ${st.photos.length}. ` : ''}Как называется товар?`);
  });

  bot.callbackQuery('add:nosizes', async (c) => {
    await c.answerCallbackQuery();
    const st = getState(db, c.chat!.id);
    if (!st || st.step !== 'sizes' || !seller(c)) return;
    st.sizes = [];
    await askCategory(c, st);
  });

  const askCategory = async (c: Context, st: AddState) => {
    const cats = listCategories(db);
    if (!cats.length) return finishAdd(c, st, null);
    st.step = 'category';
    setState(db, c.chat!.id, st);
    const kb = new InlineKeyboard();
    cats.forEach((cat, i) => {
      kb.text(`${cat.emoji} ${cat.title}`.trim(), `add:cat:${cat.id}`);
      if (i % 2 === 1) kb.row();
    });
    kb.row().text('Без категории', 'add:cat:0');
    await c.reply('В какую категорию?', { reply_markup: kb });
  };

  bot.callbackQuery(/^add:cat:(\d+)$/, async (c) => {
    await c.answerCallbackQuery();
    const st = getState(db, c.chat!.id);
    if (!st || st.step !== 'category' || !seller(c)) return;
    await c.editMessageReplyMarkup().catch(() => {});
    await finishAdd(c, st, Number(c.match[1]) || null);
  });

  const finishAdd = async (c: Context, st: AddState, categoryId: number | null) => {
    setState(db, c.chat!.id, null);
    if (!realSeller(c)) {
      try {
        assertDemoAllowed(db, cfg, 'product');
      } catch (e) {
        await c.reply((e as Error).message);
        return;
      }
    }
    const product = saveProduct(db, null, {
      title: st.title!,
      description: '',
      price: st.price!,
      oldPrice: null,
      categoryId,
      badge: 'Новинка',
      active: true,
      variants: (st.sizes || []).map((size) => ({ size, color: '', stock: null })),
    });
    // Демо: товар посетителя виден только ему (в каталог для всех не попадает)
    if (!realSeller(c)) claimCreated(db, cfg, c.from!, 'product', product.id);
    const demoHidden = !realSeller(c) && cfg.demo;
    let failed = 0;
    for (const fileId of st.photos) {
      try {
        const file = await c.api.getFile(fileId);
        const res = await fetch(`https://api.telegram.org/file/bot${cfg.botToken}/${file.file_path}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = new Uint8Array(await res.arrayBuffer());
        if (!realSeller(c)) assertDemoAllowed(db, cfg, 'image', { bytes: data.length });
        addImage(db, product.id, data);
      } catch (e) {
        failed++;
        console.error('Фото не загрузилось:', (e as Error).message);
      }
    }
    const sizes = st.sizes?.length ? `\nРазмеры: ${st.sizes.join(', ')}` : '';
    const kb = url
      ? new InlineKeyboard().webApp('✏️ Описание и остатки', `${url}/#/admin/products/${product.id}`).row().webApp('👀 Посмотреть в магазине', `${url}/#/p/${product.id}`)
      : undefined;
    await c.reply(
      `✅ Товар добавлен в магазин!\n\n<b>${esc(product.title)}</b> — ${formatPrice(product.price)}${esc(sizes)}` +
        (failed ? `\n\n⚠️ Не загрузилось фото: ${failed}. Добавьте их в приложении.` : '') +
        (demoHidden ? '\n\n<i>Демо: товар видите только вы — в общий каталог он не попадает.</i>' : '\n\nОписание, цвета и остатки можно дописать в приложении.'),
      { parse_mode: 'HTML', reply_markup: kb },
    );
  };

  bot.on('message:text', async (c) => {
    const st = seller(c) ? getState(db, c.chat.id) : null;
    const text = c.message.text.trim();
    if (!st) {
      if (!text.startsWith('/')) await c.reply('Магазин открывается кнопкой ниже 👇', { reply_markup: shopButton() });
      return;
    }
    if (st.step === 'photos') {
      await c.reply('Пришлите фото или нажмите «Готово» / «Без фото» выше.');
    } else if (st.step === 'title') {
      if (text.length < 2 || text.length > 80) return void (await c.reply('Название — от 2 до 80 символов. Попробуйте ещё раз.'));
      st.title = text;
      st.step = 'price';
      setState(db, c.chat.id, st);
      await c.reply('Цена в рублях? Например: 3490');
    } else if (st.step === 'price') {
      const price = parsePrice(text);
      if (!price) return void (await c.reply('Не понял цену. Напишите число, например 3490.'));
      st.price = price;
      st.step = 'sizes';
      setState(db, c.chat.id, st);
      await c.reply('Какие размеры? Напишите через запятую, например: S, M, L\n\nЕсли размеров нет — нажмите кнопку.',
        { reply_markup: new InlineKeyboard().text('Без размеров', 'add:nosizes') });
    } else if (st.step === 'sizes') {
      st.sizes = parseSizes(text);
      await askCategory(c, st);
    } else if (st.step === 'category') {
      await c.reply('Выберите категорию кнопкой выше.');
    }
  });

  // ----- Онлайн-оплата (Telegram Payments) -----

  bot.on('pre_checkout_query', async (c) => {
    const q = c.preCheckoutQuery;
    const m = /^order:(\d+)$/.exec(q.invoice_payload);
    const problem = m ? paymentProblem(db, Number(m[1]), q.total_amount, q.currency) : 'Неизвестный платёж';
    await c.answerPreCheckoutQuery(!problem, problem ? { error_message: problem } : undefined);
  });

  bot.on('message:successful_payment', async (c) => {
    const p = c.message.successful_payment;
    const m = /^order:(\d+)$/.exec(p.invoice_payload);
    if (!m) return;
    const res = markPaid(db, Number(m[1]), p.telegram_payment_charge_id);
    if (res.kind === 'paid') onOrderPaid(ctx, res.order);
    else if (res.kind === 'cancelled' || res.kind === 'duplicate') onPaymentNeedsRefund(ctx, res.order, res.kind, p.telegram_payment_charge_id);
    else if (res.kind === 'unknown') console.error(`Оплата без заказа: ${p.invoice_payload}, платёж ${p.telegram_payment_charge_id}`);
  });

  bot.catch((err) => console.error('Ошибка бота:', err.error));

  return bot;
}

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** Запускает бота: webhook, если есть https-адрес, иначе long polling. Возвращает обработчик webhook для http-сервера. */
export async function startBot(ctx: Ctx): Promise<{
  webhook: ((req: http.IncomingMessage, res: http.ServerResponse, pathname: string) => boolean) | undefined;
  sendDocument: (chatId: number, name: string, data: Uint8Array, caption?: string) => Promise<void>;
  botUsername?: string;
  createInvoiceLink: (order: Order) => Promise<string>;
  stop: () => Promise<void>;
}> {
  const { db, cfg } = ctx;
  const bot = createBot(ctx);
  const url = webAppUrl(cfg);

  await bot.init().catch(logTg);
  await bot.api.setMyCommands([{ command: 'start', description: 'Открыть магазин' }, { command: 'help', description: 'Помощь' }]).catch(logTg);
  if (url) {
    await bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: 'Магазин', web_app: { url } } }).catch(logTg);
  }

  // Отправка накопившихся уведомлений
  const send = async (chatId: number, text: string, markup: Markup | null) => {
    try {
      await bot.api.sendMessage(chatId, text, { parse_mode: 'HTML', reply_markup: markup ?? undefined, link_preview_options: { is_disabled: true } });
    } catch (e) {
      if (e instanceof GrammyError && [400, 403].includes(e.error_code)) throw new PermanentSendError(e.description, e.error_code === 403);
      throw e;
    }
  };
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await flushOutbox(db, send); } catch (e) { console.error(e); } finally { busy = false; }
  }, 2000);

  let webhook: ((req: http.IncomingMessage, res: http.ServerResponse, pathname: string) => boolean) | undefined;
  if (url) {
    const secret = crypto.createHash('sha256').update(`webhook:${cfg.botToken}`).digest('hex').slice(0, 32);
    const hookPath = `/tg/${secret}`;
    const handle = webhookCallback(bot, 'http', { secretToken: secret });
    webhook = (req, res, pathname) => {
      if (pathname !== hookPath || req.method !== 'POST') return false;
      handle(req, res).catch((e: unknown) => { console.error(e); res.statusCode = 500; res.end(); });
      return true;
    };
    await bot.api.setWebhook(`${url}${hookPath}`, { secret_token: secret, allowed_updates: ALLOWED_UPDATES }).catch(logTg);
    console.log('Бот: webhook', `${url}/tg/…`);
  } else {
    await bot.api.deleteWebhook().catch(logTg);
    bot.start({ allowed_updates: ALLOWED_UPDATES, onStart: (me) => console.log(`Бот @${me.username}: long polling`) }).catch(logTg);
  }

  return {
    webhook,
    sendDocument: async (chatId, name, data, caption) => {
      await bot.api.sendDocument(chatId, new InputFile(data, name), { caption });
    },
    botUsername: bot.isInited() ? bot.botInfo.username : undefined,
    createInvoiceLink: (order) => createInvoice(bot, cfg.paymentToken, getSettings(db).name, order),
    stop: async () => {
      clearInterval(timer);
      if (bot.isRunning()) await bot.stop();
    },
  };
}

function logTg(e: unknown) {
  console.error('Telegram:', e instanceof Error ? e.message : e);
}

/** Ссылка на счёт для WebApp.openInvoice. Цены в копейках; payload связывает платёж с заказом. */
export function createInvoice(bot: Bot, providerToken: string, shopName: string, order: Order): Promise<string> {
  const items = order.items.map((i) => `${i.title}${i.qty > 1 ? ` ×${i.qty}` : ''}`).join(', ');
  return bot.api.createInvoiceLink(
    `Заказ №${order.id}`.slice(0, 32),
    `${shopName}: ${items}`.slice(0, 255),
    `order:${order.id}`,
    providerToken,
    'RUB',
    [{ label: `Заказ №${order.id}`, amount: order.total * 100 }],
  );
}
