// Что происходит после действий с заказом: кому и какие сообщения уходят.
import type { Order, OrderStatus } from '../../shared/types.ts';
import type { Config } from './config.ts';
import type { DB } from './db.ts';
import { listAdminIds } from './auth.ts';
import { esc, customerMarkup, customerStatusText, enqueue, sellerOrderMarkup, sellerOrderText } from './notify.ts';
import { getSettings } from './shop.ts';
import { formatPrice } from '../../shared/money.ts';

export interface Ctx {
  db: DB;
  cfg: Config;
  /** Отправка файла в чат (есть, только когда подключён бот) */
  sendDocument?: (chatId: number, name: string, data: Uint8Array, caption?: string) => Promise<void>;
  /** Счёт на оплату заказа (есть, когда подключены бот и PAYMENT_PROVIDER_TOKEN) */
  createInvoiceLink?: (order: Order) => Promise<string>;
  /** Имя бота — для ссылок «поделиться товаром» */
  botUsername?: string;
}

export function webAppUrl(cfg: Config): string | null {
  return cfg.publicUrl.startsWith('https://') ? cfg.publicUrl : null;
}

export function onOrderCreated({ db, cfg }: Ctx, order: Order): void {
  if (!cfg.botToken) return;
  const url = webAppUrl(cfg);
  for (const adminId of listAdminIds(db, cfg)) {
    enqueue(db, adminId, sellerOrderText(order), sellerOrderMarkup(order, url));
  }
  if (order.userId) enqueue(db, order.userId, customerStatusText(order, getSettings(db).name), customerMarkup(order, url));
  // В демо покупатель видит и то, что получил бы продавец, и может сам двигать статусы
  if (cfg.demo && order.userId) {
    enqueue(db, order.userId, `👇 <i>Демо: так этот заказ увидит продавец. Нажмите кнопку — и вам придёт уведомление как покупателю.</i>`);
    enqueue(db, order.userId, sellerOrderText(order), sellerOrderMarkup(order, url));
  }
}

/** by — кто поменял статус: 'seller' или 'customer'. Продавцам при смене из бота сообщение правится на месте. */
export function onStatusChanged({ db, cfg }: Ctx, order: Order, prev: OrderStatus, by: 'seller' | 'customer'): void {
  if (!cfg.botToken || order.status === prev) return;
  const url = webAppUrl(cfg);
  if (by === 'seller' && order.userId) {
    enqueue(db, order.userId, customerStatusText(order, getSettings(db).name), customerMarkup(order, url));
  }
  if (by === 'customer') {
    for (const adminId of listAdminIds(db, cfg)) {
      enqueue(db, adminId, `✖️ Клиент отменил заказ №${order.id}`, sellerOrderMarkup(order, url));
    }
  }
}

/** Платёж, который продавцу нужно вернуть: заказ был отменён или оплачен повторно. */
export function onPaymentNeedsRefund({ db, cfg }: Ctx, order: Order, reason: 'cancelled' | 'duplicate', chargeId: string): void {
  console.warn(`Оплата заказа №${order.id} требует возврата (${reason}), платёж ${chargeId}`);
  if (!cfg.botToken) return;
  const url = webAppUrl(cfg);
  const why = reason === 'cancelled' ? ', но заказ был отменён' : ' повторно — заказ уже был оплачен';
  const text = `⚠️ Заказ №${order.id} оплачен${why}. Верните покупателю ${formatPrice(order.total)} в кабинете платёжного сервиса.\nПлатёж: <code>${esc(chargeId)}</code>`;
  for (const adminId of listAdminIds(db, cfg)) enqueue(db, adminId, text, sellerOrderMarkup(order, url));
  if (order.userId) {
    enqueue(db, order.userId, `Оплата по заказу №${order.id} получена${why}. Продавец вернёт деньги — мы уже сообщили ему.`);
  }
}

export function onOrderPaid({ db, cfg }: Ctx, order: Order): void {
  if (!cfg.botToken) return;
  const url = webAppUrl(cfg);
  const text = `💳 Заказ №${order.id} оплачен онлайн — ${formatPrice(order.total)}`;
  for (const adminId of listAdminIds(db, cfg)) enqueue(db, adminId, text, sellerOrderMarkup(order, url));
  if (order.userId) enqueue(db, order.userId, `✅ Оплата получена! Заказ №${order.id} — ${formatPrice(order.total)}. Спасибо!`, customerMarkup(order, url));
}
