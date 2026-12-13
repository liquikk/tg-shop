import { useState } from 'react';
import type { Order } from '../../../shared/types.ts';
import { formatPrice, plural } from '../../../shared/money.ts';
import { displayPhone } from '../../../shared/validate.ts';
import { api } from '../api.ts';
import { Link } from '../router.tsx';
import { useStore } from '../store.tsx';
import { inTelegram, tg } from '../tg.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Empty, Img, Loading, PageHeader } from '../ui/kit.tsx';
import { formatDate, OrderItems, OrderTotals, PaidPill, StatusPill, Timeline } from '../ui/order.tsx';
import { ONLINE_PAYMENT } from '../../../shared/types.ts';
import { usePay } from '../ui/pay.ts';
import { useApi } from '../ui/useApi.ts';

export function MyOrders() {
  const { me, demo } = useStore();
  const { data, error, loading } = useApi<Order[]>(me ? '/api/orders/my' : null, [me?.id]);

  if (!inTelegram && !demo) {
    return <><PageHeader title="Мои заказы" /><Empty icon="box" title="Откройте магазин в Telegram" text="Заказы привязаны к вашему аккаунту Telegram" /></>;
  }
  if (loading || (!me && !error)) return <><PageHeader title="Мои заказы" /><Loading /></>;
  if (error) return <><PageHeader title="Мои заказы" /><Empty icon="info" title="Не удалось загрузить" text={error} /></>;
  if (!data?.length) {
    return (
      <>
        <PageHeader title="Мои заказы" />
        <Empty icon="box" title="Заказов пока нет" text="Здесь появятся ваши заказы и их статусы" action={<Link to="/" replace className="btn btn-primary">В каталог</Link>} />
      </>
    );
  }
  return (
    <div>
      <PageHeader title="Мои заказы" />
      <ul className="order-list">
        {data.map((o) => {
          const count = o.items.reduce((s, i) => s + i.qty, 0);
          return (
            <li key={o.id}>
              <Link to={`/orders/${o.id}`} className="order-card" onClick={() => tg.haptic.tap()}>
                <div className="order-card-head">
                  <b>Заказ №{o.id}</b>
                  <span className="pills">{o.paidAt ? <PaidPill /> : null}<StatusPill status={o.status} /></span>
                </div>
                <div className="order-card-thumbs">
                  {o.items.slice(0, 4).map((it, i) => <Img key={i} id={it.imageId} alt="" className="mini-thumb" />)}
                  {o.items.length > 4 ? <span className="more">+{o.items.length - 4}</span> : null}
                </div>
                <div className="order-card-foot">
                  <span className="muted">{formatDate(o.createdAt)} · {count} {plural(count, 'товар', 'товара', 'товаров')}</span>
                  <b>{formatPrice(o.total)}</b>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function MyOrder({ id }: { id: number }) {
  const { shop, toast, reloadShop } = useStore();
  const { data: order, error, loading, setData, reload } = useApi<Order>(`/api/orders/my/${id}`);
  const [busy, setBusy] = useState(false);
  // Отметка об оплате приходит от Telegram на сервер чуть позже, чем закрывается форма
  const { pay, paying } = usePay(() => { reload(true); setTimeout(() => reload(true), 2500); });
  const s = shop!.settings;

  if (loading) return <><PageHeader title={`Заказ №${id}`} backTo="/orders" /><Loading /></>;
  if (error || !order) return <><PageHeader title={`Заказ №${id}`} backTo="/orders" /><Empty icon="box" title="Заказ не найден" text={error ?? undefined} /></>;

  const cancel = async () => {
    if (!(await tg.confirm('Отменить заказ?'))) return;
    setBusy(true);
    try {
      setData(await api<Order>(`/api/orders/my/${id}/cancel`, { method: 'POST' }));
      tg.haptic.success();
      toast('Заказ отменён');
      reloadShop();
    } catch (e) {
      tg.haptic.error();
      toast((e as Error).message, { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="order-page">
      <PageHeader title={`Заказ №${order.id}`} sub={formatDate(order.createdAt)} backTo="/orders" right={<StatusPill status={order.status} />} />
      {order.payment === ONLINE_PAYMENT && !order.paidAt && order.status !== 'cancelled' ? (
        <div className="pay-banner">
          <span><b>Ждёт оплаты</b><small>Оплатите картой — продавец сразу увидит оплату</small></span>
          <Button onClick={() => pay(order)} loading={paying}>Оплатить {formatPrice(order.total)}</Button>
        </div>
      ) : null}
      {order.paidAt ? <div className="paid-banner"><Icon name="check" size={18} /> Оплачено {formatDate(order.paidAt)}</div> : null}
      <section className="form-section"><Timeline order={order} /></section>
      <section className="form-section">
        <h2>Товары</h2>
        <OrderItems order={order} />
        <OrderTotals order={order} />
      </section>
      <section className="form-section">
        <h2>Получение и оплата</h2>
        <dl className="props">
          <dt>Получатель</dt><dd>{order.customerName}, {displayPhone(order.phone)}</dd>
          <dt>Способ</dt><dd>{order.deliveryTitle}</dd>
          {order.address ? <><dt>Адрес</dt><dd>{order.address}</dd></> : null}
          <dt>Оплата</dt><dd>{order.payment}</dd>
          {order.comment ? <><dt>Комментарий</dt><dd>{order.comment}</dd></> : null}
        </dl>
      </section>
      <section className="form-section contact-row">
        {s.telegram ? (
          <Button variant="secondary" onClick={() => tg.openLink(`https://t.me/${s.telegram}`)}><Icon name="send" size={18} /> Написать продавцу</Button>
        ) : null}
        {s.phone ? <a className="btn btn-secondary" href={`tel:${s.phone.replace(/[^\d+]/g, '')}`}><Icon name="phone" size={18} /> Позвонить</a> : null}
      </section>
      {order.status === 'new' && !order.paidAt ? (
        <div className="danger-zone">
          <Button variant="ghost" className="text-danger" onClick={cancel} loading={busy}>Отменить заказ</Button>
        </div>
      ) : null}
    </div>
  );
}
