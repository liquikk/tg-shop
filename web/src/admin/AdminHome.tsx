import { useState } from 'react';
import type { Order, Stats } from '../../../shared/types.ts';
import { formatPrice } from '../../../shared/money.ts';
import { Link } from '../router.tsx';
import { useStore } from '../store.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Empty, Loading, Segmented } from '../ui/kit.tsx';
import { useApi } from '../ui/useApi.ts';
import { AdminNav } from './AdminNav.tsx';
import { OrderRow } from './AdminOrders.tsx';

function Bars({ data }: { data: Stats['byDay'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.revenue));
  const shown = hover !== null ? data[hover] : null;
  return (
    <div className="bars-wrap">
      <div className="bars-caption">
        {shown
          ? <><b>{formatPrice(shown.revenue)}</b> · {shown.orders} зак. · {new Date(shown.date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}</>
          : <>Выручка за 14 дней</>}
      </div>
      <div className="bars" onMouseLeave={() => setHover(null)}>
        {data.map((d, i) => (
          <button key={d.date} className={`bar ${hover === i ? 'is-hover' : ''}`} onMouseEnter={() => setHover(i)} onClick={() => setHover(hover === i ? null : i)}
            aria-label={`${d.date}: ${formatPrice(d.revenue)}`}>
            <span style={{ height: `${Math.max(3, (d.revenue / max) * 100)}%` }} />
          </button>
        ))}
      </div>
      <div className="bars-axis">
        <span>{new Date(data[0].date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}</span>
        <span>сегодня</span>
      </div>
    </div>
  );
}

export function AdminHome() {
  const { shop } = useStore();
  const [period, setPeriod] = useState<'today' | 'week' | 'month'>('week');
  const { data: stats, error } = useApi<Stats>('/api/admin/stats');
  const { data: fresh } = useApi<Order[]>('/api/admin/orders?status=new');

  return (
    <div className="admin">
      <header className="admin-head">
        <div>
          <span className="muted">Кабинет продавца</span>
          <h1>{shop!.settings.name}</h1>
        </div>
        <Link to="/" className="icon-btn" aria-label="Открыть витрину"><Icon name="eye" /></Link>
      </header>
      <AdminNav active="/admin" badge={stats?.newOrders} />

      {error ? <Empty icon="info" title="Не удалось загрузить" text={error} /> : !stats ? <Loading /> : (
        <>
          <Segmented value={period} onChange={setPeriod} options={[{ value: 'today', label: 'Сегодня' }, { value: 'week', label: '7 дней' }, { value: 'month', label: '30 дней' }]} />
          <div className="kpis">
            <div className="kpi kpi-main">
              <span>Выручка</span>
              <b>{formatPrice(stats[period].revenue)}</b>
            </div>
            <div className="kpi">
              <span>Заказы</span>
              <b>{stats[period].orders}</b>
            </div>
            <div className="kpi">
              <span>Средний чек</span>
              <b>{formatPrice(stats[period].orders ? Math.round(stats[period].revenue / stats[period].orders) : 0)}</b>
            </div>
          </div>

          <div className="panel"><Bars data={stats.byDay} /></div>

          <section className="panel">
            <div className="panel-head">
              <h2>Новые заказы {stats.newOrders ? <span className="count">{stats.newOrders}</span> : null}</h2>
              <Link to="/admin/orders" className="link-btn">Все заказы</Link>
            </div>
            {fresh?.length ? (
              <ul className="admin-orders">{fresh.slice(0, 5).map((o) => <OrderRow key={o.id} o={o} />)}</ul>
            ) : (
              <p className="muted panel-empty">Новых заказов нет — все обработаны 👌</p>
            )}
          </section>

          {stats.lowStock.length ? (
            <section className="panel">
              <div className="panel-head"><h2>Заканчивается</h2></div>
              <ul className="stock-list">
                {stats.lowStock.map((s, i) => (
                  <li key={i}>
                    <Link to={`/admin/products/${s.productId}`}>
                      <span>{s.title}<small>{[s.size, s.color].filter(Boolean).join(' · ')}</small></span>
                      <span className={`stock ${s.stock === 0 ? 'stock-bad' : 'stock-warn'}`}>{s.stock === 0 ? 'нет' : `${s.stock} шт.`}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {stats.topProducts.length ? (
            <section className="panel">
              <div className="panel-head"><h2>Популярное за 30 дней</h2></div>
              <ol className="top-list">
                {stats.topProducts.map((t) => (
                  <li key={t.productId}>
                    <span className="top-title">{t.title}</span>
                    <span className="muted">{t.qty} шт.</span>
                    <b>{formatPrice(t.revenue)}</b>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
