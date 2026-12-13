import { useEffect } from 'react';
import type { Order } from '../../../shared/types.ts';
import { ONLINE_PAYMENT } from '../../../shared/types.ts';
import { formatPrice } from '../../../shared/money.ts';
import { Link } from '../router.tsx';
import { useStore } from '../store.tsx';
import { inTelegram } from '../tg.ts';
import { Button, useBackButton } from '../ui/kit.tsx';
import { usePay } from '../ui/pay.ts';
import { useApi } from '../ui/useApi.ts';

export function OrderDone({ id }: { id: number }) {
  const { shop, botConnected } = useStore();
  const { data: order, reload } = useApi<Order>(`/api/orders/my/${id}`);
  const { pay, paying } = usePay(() => { reload(true); setTimeout(() => reload(true), 2500); });
  useBackButton(undefined);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  const waitsPayment = order && order.payment === ONLINE_PAYMENT && !order.paidAt && order.status !== 'cancelled';
  return (
    <div className="done">
      <div className="done-check">
        <svg viewBox="0 0 52 52" aria-hidden="true">
          <circle cx="26" cy="26" r="24" />
          <path d="M15 27l7 7 15-15" />
        </svg>
      </div>
      <h1>Заказ №{id} оформлен!</h1>
      <p>
        {order?.paidAt ? 'Оплата получена. ' : ''}
        «{shop!.settings.name}» уже получил заказ и скоро его подтвердит.
        {inTelegram && botConnected ? ' Статус заказа придёт сообщением от бота.' : ''}
      </p>
      {shop!.settings.workHours ? <p className="muted">{shop!.settings.workHours}</p> : null}
      <div className="done-actions">
        {waitsPayment ? <Button block onClick={() => pay(order)} loading={paying}>Оплатить {formatPrice(order.total)}</Button> : null}
        <Link to={`/orders/${id}`} replace className={`btn ${waitsPayment ? 'btn-secondary' : 'btn-primary'} btn-block`}>Посмотреть заказ</Link>
        <Link to="/" replace className="btn btn-secondary btn-block">Вернуться в каталог</Link>
      </div>
    </div>
  );
}
