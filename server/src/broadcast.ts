// Рассылка покупателям: сообщение уходит через очередь, по 10 в секунду — в пределах лимитов Telegram.
import type { Me } from '../../shared/types.ts';
import { listAdminIds } from './auth.ts';
import { AppError, type DB } from './db.ts';
import { webAppUrl, type Ctx } from './events.ts';
import { enqueue, esc, type Markup } from './notify.ts';
import { getProduct, getSettings } from './shop.ts';

export const BROADCAST_COOLDOWN_MIN = 10;

/** Кому уйдёт рассылка: все, кто открывал магазин или писал боту, кроме продавцов и заблокировавших бота. */
export function broadcastRecipients(db: DB, cfg: Ctx['cfg'], me: Pick<Me, 'id'>): number[] {
  if (cfg.demo) return [me.id]; // в демо — только себе, посмотреть, как выглядит
  const admins = new Set(listAdminIds(db, cfg));
  return (db.prepare('SELECT tg_id FROM users WHERE bot_blocked = 0 ORDER BY tg_id').all() as { tg_id: number }[])
    .map((r) => r.tg_id)
    .filter((id) => !admins.has(id));
}

export function sendBroadcast(ctx: Ctx, me: Pick<Me, 'id'>, input: { text?: unknown; productId?: unknown }): { recipients: number } {
  const { db, cfg } = ctx;
  if (!cfg.botToken) throw new AppError(400, 'Бот не подключён — рассылка недоступна');
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (text.length < 5) throw new AppError(400, 'Напишите текст рассылки', 'text');
  if (text.length > 1000) throw new AppError(400, 'Текст — не длиннее 1000 символов', 'text');
  const product = input.productId ? getProduct(db, Number(input.productId)) : null;
  if (input.productId && !product) throw new AppError(400, 'Товар не найден', 'productId');

  if (!cfg.demo) {
    const last = db.prepare('SELECT created_at FROM broadcasts ORDER BY id DESC LIMIT 1').get() as { created_at: string } | undefined;
    if (last && Date.now() - Date.parse(last.created_at) < BROADCAST_COOLDOWN_MIN * 60_000) {
      throw new AppError(429, `Следующую рассылку можно отправить через ${BROADCAST_COOLDOWN_MIN} минут после предыдущей`);
    }
  }
  const recipients = broadcastRecipients(db, cfg, me);
  const url = webAppUrl(cfg);
  const markup: Markup | null = url
    ? { inline_keyboard: [[product
      ? { text: `🛍 ${product.title}`.slice(0, 60), web_app: { url: `${url}/#/p/${product.id}` } }
      : { text: '🛍 Открыть магазин', web_app: { url } }]] }
    : null;
  const message = `<b>${esc(getSettings(db).name)}</b>\n\n${esc(text)}`;
  for (const id of recipients) enqueue(db, id, message, markup);
  db.prepare('INSERT INTO broadcasts (text, recipients, created_by) VALUES (?, ?, ?)').run(text, recipients.length, me.id);
  return { recipients: recipients.length };
}

export function broadcastInfo(db: DB, cfg: Ctx['cfg'], me: Pick<Me, 'id'>) {
  // В демо — только свои рассылки: тексты других посетителей не показываем
  const last = cfg.demo
    ? db.prepare('SELECT text, recipients, created_at AS createdAt FROM broadcasts WHERE created_by = ? ORDER BY id DESC LIMIT 5').all(me.id)
    : db.prepare('SELECT text, recipients, created_at AS createdAt FROM broadcasts ORDER BY id DESC LIMIT 5').all();
  return { recipients: broadcastRecipients(db, cfg, me).length, history: last, demo: cfg.demo };
}
