// Уведомления в Telegram. Сообщения сначала пишутся в базу (outbox), а фоновый процесс
// отправляет их с повторами — если Telegram недоступен, уведомления не теряются.
import type { Order, OrderStatus } from '../../shared/types.ts';
import { STATUS_EMOJI, STATUS_FLOW, STATUS_LABELS } from '../../shared/types.ts';
import { formatPrice } from '../../shared/money.ts';
import { displayPhone } from '../../shared/validate.ts';
import type { DB } from './db.ts';

import type { InlineKeyboardButton, InlineKeyboardMarkup } from 'grammy/types';

export type InlineButton = InlineKeyboardButton;
export type Markup = InlineKeyboardMarkup;

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function enqueue(db: DB, chatId: number, text: string, markup?: Markup | null): void {
  const now = Date.now();
  db.prepare('INSERT INTO outbox (chat_id, text, markup, next_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(chatId, text, markup ? JSON.stringify(markup) : null, now, now);
}

export type Sender = (chatId: number, text: string, markup: Markup | null) => Promise<void>;

/** Ошибка, после которой повторять отправку бессмысленно (пользователь заблокировал бота и т. п.). */
export class PermanentSendError extends Error {
  /** Пользователь заблокировал бота или удалил аккаунт — больше ему не пишем */
  blocked: boolean;
  constructor(message: string, blocked = false) {
    super(message);
    this.blocked = blocked;
  }
}

const BACKOFF_SEC = [5, 30, 120, 600, 1800, 3600];

/** Отправляет накопившиеся сообщения. Возвращает число отправленных. */
export async function flushOutbox(db: DB, send: Sender, now = Date.now()): Promise<number> {
  const rows = db.prepare('SELECT * FROM outbox WHERE sent_at IS NULL AND failed = 0 AND next_at <= ? ORDER BY id LIMIT 20')
    .all(now) as { id: number; chat_id: number; text: string; markup: string | null; attempts: number }[];
  let sent = 0;
  for (const r of rows) {
    try {
      await send(r.chat_id, r.text, r.markup ? JSON.parse(r.markup) : null);
      db.prepare('UPDATE outbox SET sent_at = ?, attempts = attempts + 1 WHERE id = ?').run(Date.now(), r.id);
      sent++;
    } catch (e) {
      const attempts = r.attempts + 1;
      const permanent = e instanceof PermanentSendError || attempts >= BACKOFF_SEC.length + 1;
      if (e instanceof PermanentSendError && e.blocked) db.prepare('UPDATE users SET bot_blocked = 1 WHERE tg_id = ?').run(r.chat_id);
      db.prepare('UPDATE outbox SET attempts = ?, next_at = ?, failed = ?, error = ? WHERE id = ?')
        .run(attempts, now + (BACKOFF_SEC[attempts - 1] ?? 3600) * 1000, permanent ? 1 : 0, String((e as Error).message).slice(0, 500), r.id);
    }
  }
  // Старые отправленные сообщения больше не нужны
  db.prepare('DELETE FROM outbox WHERE sent_at IS NOT NULL AND sent_at < ?').run(now - 7 * 86400_000);
  return sent;
}

// ---------- Тексты ----------

function itemLine(it: Order['items'][number]): string {
  const opts = [it.size, it.color].filter(Boolean).join(', ');
  return `• ${esc(it.title)}${opts ? ` (${esc(opts)})` : ''} × ${it.qty} — ${formatPrice(it.price * it.qty)}`;
}

export function sellerOrderText(o: Order): string {
  const lines = [
    `${STATUS_EMOJI[o.status]} <b>Заказ №${o.id}</b> · ${STATUS_LABELS[o.status]}`,
    '',
    ...o.items.map(itemLine),
    '',
    `Товары: ${formatPrice(o.itemsTotal)}`,
    `${esc(o.deliveryTitle)}: ${o.deliveryPrice ? formatPrice(o.deliveryPrice) : 'бесплатно'}`,
    `<b>Итого: ${formatPrice(o.total)}</b>`,
    `Оплата: ${esc(o.payment)}`,
    '',
    `👤 ${esc(o.customerName)}${o.username ? ` (@${esc(o.username)})` : ''}`,
    `📞 ${esc(displayPhone(o.phone))}`,
  ];
  if (o.address) lines.push(`📍 ${esc(o.address)}`);
  if (o.comment) lines.push(`💬 ${esc(o.comment)}`);
  return lines.join('\n');
}

const BUTTON_LABELS: Partial<Record<OrderStatus, string>> = {
  confirmed: '✅ Подтвердить',
  shipped: '🚚 Отправлен',
  done: '🎉 Выполнен',
  cancelled: '✖️ Отменить',
  new: '↩️ Вернуть',
};

export function sellerOrderMarkup(o: Order, webAppUrl: string | null): Markup {
  const next = STATUS_FLOW[o.status].map((s) => ({ text: BUTTON_LABELS[s]!, callback_data: `st:${o.id}:${s}` }));
  const rows: InlineButton[][] = [];
  for (let i = 0; i < next.length; i += 2) rows.push(next.slice(i, i + 2));
  const extra: InlineButton[] = [];
  if (o.username) extra.push({ text: '💬 Написать клиенту', url: `https://t.me/${o.username}` });
  if (webAppUrl) extra.push({ text: '📋 В админке', web_app: { url: `${webAppUrl}/#/admin/orders/${o.id}` } });
  if (extra.length) rows.push(extra);
  return { inline_keyboard: rows };
}

const CUSTOMER_STATUS_TEXT: Record<OrderStatus, string> = {
  new: 'принят. Продавец скоро его подтвердит',
  confirmed: 'подтверждён продавцом',
  shipped: 'отправлен',
  done: 'выполнен. Спасибо за покупку!',
  cancelled: 'отменён',
};

export function customerStatusText(o: Order, shopName: string): string {
  const head = `${STATUS_EMOJI[o.status]} Заказ №${o.id} ${CUSTOMER_STATUS_TEXT[o.status]}`;
  if (o.status === 'new') {
    return [
      `${head}.`,
      '',
      ...o.items.map(itemLine),
      `<b>Итого: ${formatPrice(o.total)}</b>`,
      '',
      `${esc(o.deliveryTitle)} · ${esc(o.payment)}`,
      `Магазин «${esc(shopName)}» свяжется с вами, если что-то нужно уточнить.`,
    ].join('\n');
  }
  return `${head}.`;
}

export function customerMarkup(o: Order, webAppUrl: string | null): Markup | null {
  if (!webAppUrl) return null;
  return { inline_keyboard: [[{ text: '📦 Мои заказы', web_app: { url: `${webAppUrl}/#/orders/${o.id}` } }]] };
}
