import type { Order, OrderEvent, OrderStatus } from '../../../shared/types.ts';
import { STATUS_LABELS } from '../../../shared/types.ts';
import { formatPrice } from '../../../shared/money.ts';
import { Img } from './kit.tsx';

export function StatusPill({ status }: { status: OrderStatus }) {
  return <span className={`status status-${status}`}>{STATUS_LABELS[status]}</span>;
}

export function PaidPill() {
  return <span className="status status-paid">Оплачен</span>;
}

export function formatDate(iso: string, withTime = true): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400_000);
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  let day: string;
  if (d.toDateString() === today.toDateString()) day = 'Сегодня';
  else if (d.toDateString() === yesterday.toDateString()) day = 'Вчера';
  else day = d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  return withTime ? `${day}, ${time}` : day;
}

const STEPS: OrderStatus[] = ['new', 'confirmed', 'shipped', 'done'];
const STEP_TEXT: Record<OrderStatus, string> = {
  new: 'Заказ оформлен',
  confirmed: 'Продавец подтвердил',
  shipped: 'Отправлен',
  done: 'Получен',
  cancelled: 'Отменён',
};

function eventTime(events: OrderEvent[], kind: OrderEvent['kind']): string | null {
  // Статус мог меняться несколько раз — показываем последнее время
  const e = [...events].reverse().find((x) => x.kind === kind);
  return e ? formatDate(e.createdAt) : null;
}

/** Шаги заказа со временем каждого шага (из истории). */
export function Timeline({ order }: { order: Order }) {
  const events = order.events ?? [];
  if (order.status === 'cancelled') {
    const at = eventTime(events, 'cancelled');
    return <div className="timeline-cancelled">Заказ отменён{at ? <small>{at}</small> : null}</div>;
  }
  const at = STEPS.indexOf(order.status);
  return (
    <ol className="timeline">
      {STEPS.map((s, i) => {
        const time = i <= at ? eventTime(events, s) ?? (s === 'new' ? formatDate(order.createdAt) : null) : null;
        return (
          <li key={s} className={i < at ? 'is-done' : i === at ? 'is-current' : ''}>
            <span className="timeline-dot" />
            <span className="timeline-text">
              {STEP_TEXT[s]}
              {time ? <small>{time}</small> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const EVENT_TEXT: Record<OrderEvent['kind'], string> = {
  new: 'Оформлен',
  confirmed: 'Подтверждён',
  shipped: 'Отправлен',
  done: 'Выполнен',
  cancelled: 'Отменён',
  paid: 'Оплачен онлайн',
};
const ACTOR: Record<OrderEvent['actor'], string> = { customer: 'клиент', seller: 'продавец', system: 'система' };

/** Полная история для продавца: кто и когда менял заказ. */
export function History({ events }: { events: OrderEvent[] }) {
  if (!events.length) return null;
  return (
    <ul className="history">
      {[...events].reverse().map((e, i) => (
        <li key={i}>
          <span className={`history-dot history-${e.kind}`} />
          <span><b>{EVENT_TEXT[e.kind]}</b> · {ACTOR[e.actor]}</span>
          <time dateTime={e.createdAt}>{formatDate(e.createdAt)}</time>
        </li>
      ))}
    </ul>
  );
}

export function OrderItems({ order }: { order: Order }) {
  return (
    <ul className="mini-lines">
      {order.items.map((it, i) => (
        <li key={i}>
          <Img id={it.imageId} alt="" className="mini-thumb" />
          <span className="mini-title">
            {it.title}
            <small>{[it.size, it.color].filter(Boolean).join(' · ')}{it.qty > 1 ? ` · ${it.qty} шт.` : ''}</small>
          </span>
          <span>{formatPrice(it.price * it.qty)}</span>
        </li>
      ))}
    </ul>
  );
}

export function OrderTotals({ order }: { order: Order }) {
  return (
    <div className="summary">
      <div className="summary-row"><span>Товары</span><span>{formatPrice(order.itemsTotal)}</span></div>
      {order.discount ? (
        <div className="summary-row summary-discount"><span>Промокод {order.promoCode}</span><span>−{formatPrice(order.discount)}</span></div>
      ) : null}
      <div className="summary-row"><span>{order.deliveryTitle}</span><span>{order.deliveryPrice ? formatPrice(order.deliveryPrice) : 'бесплатно'}</span></div>
      <div className="summary-row summary-total"><span>Итого</span><span>{formatPrice(order.total)}</span></div>
    </div>
  );
}
