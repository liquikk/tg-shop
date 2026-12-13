// Что происходит после действий с заказом: кому и какие сообщения уходят.
import type { Order, OrderStatus } from '../../shared/types.ts';
import type { Config } from './config.ts';
import type { DB } from './db.ts';
import { listAdminIds } from './auth.ts';
import { customerMarkup, customerStatusText, enqueue, sellerOrderMarkup, sellerOrderText } from './notify.ts';
import { getSettings } from './shop.ts';

export interface Ctx {
  db: DB;
  cfg: Config;
  /** Отправка файла в чат (есть, только когда подключён бот) */
  sendDocument?: (chatId: number, name: string, data: Uint8Array, caption?: string) => Promise<void>;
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
