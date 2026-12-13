import type { Order, OrderStatus } from '../../../shared/types.ts';
import { STATUS_LABELS } from '../../../shared/types.ts';
import { formatPrice } from '../../../shared/money.ts';
import { Img } from './kit.tsx';

export function StatusPill({ status }: { status: OrderStatus }) {
  return <span className={`status status-${status}`}>{STATUS_LABELS[status]}</span>;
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

export function Timeline({ order }: { order: Order }) {
  if (order.status === 'cancelled') {
    return <div className="timeline-cancelled">Заказ отменён</div>;
  }
  const at = STEPS.indexOf(order.status);
  return (
    <ol className="timeline">
      {STEPS.map((s, i) => (
        <li key={s} className={i < at ? 'is-done' : i === at ? 'is-current' : ''}>
          <span className="timeline-dot" />
          <span>{STEP_TEXT[s]}</span>
        </li>
      ))}
    </ol>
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
      <div className="summary-row"><span>{order.deliveryTitle}</span><span>{order.deliveryPrice ? formatPrice(order.deliveryPrice) : 'бесплатно'}</span></div>
      <div className="summary-row summary-total"><span>Итого</span><span>{formatPrice(order.total)}</span></div>
    </div>
  );
}
