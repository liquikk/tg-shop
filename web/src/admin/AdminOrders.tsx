import { useEffect, useMemo, useState } from 'react';
import type { Order, OrderStatus } from '../../../shared/types.ts';
import { STATUS_FLOW } from '../../../shared/types.ts';
import { formatPrice, plural } from '../../../shared/money.ts';
import { displayPhone } from '../../../shared/validate.ts';
import { api, apiBlob } from '../api.ts';
import { Link } from '../router.tsx';
import { useStore } from '../store.tsx';
import { inTelegram, tg } from '../tg.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Empty, Loading, PageHeader } from '../ui/kit.tsx';
import { formatDate, History, OrderItems, OrderTotals, PaidPill, StatusPill } from '../ui/order.tsx';
import { localDigits } from '../../../shared/validate.ts';
import { useApi } from '../ui/useApi.ts';
import { AdminNav } from './AdminNav.tsx';

export function OrderRow({ o }: { o: Order }) {
  const count = o.items.reduce((s, i) => s + i.qty, 0);
  return (
    <li>
      <Link to={`/admin/orders/${o.id}`} className="admin-order" onClick={() => tg.haptic.tap()}>
        <div className="admin-order-main">
          <div className="admin-order-top">
            <b>№{o.id}</b>
            <span className="muted">{formatDate(o.createdAt)}</span>
          </div>
          <div className="admin-order-who">{o.customerName} · {o.deliveryTitle}</div>
          <div className="muted admin-order-items">{o.items.map((i) => i.title).join(', ')}</div>
          {o.sellerNote ? <div className="admin-order-note"><Icon name="edit" size={13} /> {o.sellerNote}</div> : null}
        </div>
        <div className="admin-order-side">
          <b>{formatPrice(o.total)}</b>
          <small className="muted">{count} {plural(count, 'товар', 'товара', 'товаров')}</small>
          <span className="pills">{o.paidAt ? <PaidPill /> : null}<StatusPill status={o.status} /></span>
        </div>
      </Link>
    </li>
  );
}

const FILTERS: { value: string; label: string }[] = [
  { value: 'active', label: 'В работе' },
  { value: 'new', label: 'Новые' },
  { value: 'done', label: 'Выполнены' },
  { value: 'cancelled', label: 'Отменены' },
  { value: '', label: 'Все' },
];

export function AdminOrders() {
  const { toast, demo } = useStore();
  const [filter, setFilter] = useState('active');
  const { data, error, loading } = useApi<Order[]>(`/api/admin/orders${filter ? `?status=${filter}` : ''}`, [filter]);
  const [exporting, setExporting] = useState(false);
  const [q, setQ] = useState('');
  // Поиск по номеру, имени, телефону и товарам — среди загруженных заказов
  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query || !data) return data;
    const digits = query.replace(/\D/g, '');
    return data.filter((o) => String(o.id) === query.replace(/^№/, '')
      || o.customerName.toLowerCase().includes(query)
      || (digits.length >= 3 && localDigits(o.phone).includes(digits.replace(/^[78](?=\d{10})/, '')))
      || (o.username ?? '').toLowerCase().includes(query.replace(/^@/, ''))
      || o.items.some((i) => i.title.toLowerCase().includes(query)));
  }, [data, q]);

  const exportCsv = async () => {
    setExporting(true);
    try {
      if (inTelegram && !demo) {
        await api('/api/admin/export', { method: 'POST' });
        toast('Файл отправлен в чат с ботом');
      } else {
        const blob = await apiBlob('/api/admin/orders.csv');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `orders-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(a.href);
      }
    } catch (e) {
      toast((e as Error).message, { tone: 'error' });
    } finally {
      setExporting(false);
    }
  };

  const total = (list ?? []).filter((o) => o.status !== 'cancelled').reduce((s, o) => s + o.total, 0);

  return (
    <div className="admin">
      <header className="admin-head">
        <div><span className="muted">Кабинет продавца</span><h1>Заказы</h1></div>
        <button className="icon-btn" onClick={exportCsv} disabled={exporting} aria-label="Выгрузить в Excel" title="Выгрузить в Excel"><Icon name="download" /></button>
      </header>
      <AdminNav active="/admin/orders" />
      <div className="chips-scroll">
        <div className="chips">
          {FILTERS.map((f) => (
            <button key={f.value} className={`chip ${filter === f.value ? 'is-active' : ''}`} onClick={() => { tg.haptic.select(); setFilter(f.value); }}>{f.label}</button>
          ))}
        </div>
      </div>
      <div className="search search-compact">
        <Icon name="search" size={18} />
        <input type="search" placeholder="Имя, телефон, № или товар" value={q} onChange={(e) => setQ(e.target.value)} />
        {q ? <button onClick={() => setQ('')} aria-label="Очистить"><Icon name="x" size={16} /></button> : null}
      </div>
      {loading && !data ? <Loading /> : error ? <Empty icon="info" title="Не удалось загрузить" text={error} /> : !list?.length ? (
        <Empty icon={q ? 'search' : 'box'} title={q ? 'Ничего не нашлось' : 'Заказов нет'} text={!q && filter === 'active' ? 'Все заказы обработаны' : undefined} />
      ) : (
        <>
          <div className="list-summary muted">{list.length} {plural(list.length, 'заказ', 'заказа', 'заказов')} на {formatPrice(total)}</div>
          <ul className="admin-orders">{list.map((o) => <OrderRow key={o.id} o={o} />)}</ul>
        </>
      )}
    </div>
  );
}

const ACTION: Record<OrderStatus, { label: string; variant: 'primary' | 'secondary' | 'danger' | 'ghost'; icon: string }> = {
  confirmed: { label: 'Подтвердить', variant: 'primary', icon: 'check' },
  shipped: { label: 'Отправлен', variant: 'primary', icon: 'truck' },
  done: { label: 'Выполнен', variant: 'secondary', icon: 'check' },
  cancelled: { label: 'Отменить', variant: 'ghost', icon: 'x' },
  new: { label: 'Вернуть в работу', variant: 'secondary', icon: 'left' },
};

export function AdminOrder({ id }: { id: number }) {
  const { toast, reloadShop } = useStore();
  const { data: order, error, loading, setData } = useApi<Order>(`/api/admin/orders/${id}`);
  const [busy, setBusy] = useState<OrderStatus | null>(null);

  if (loading) return <><PageHeader title={`Заказ №${id}`} backTo="/admin/orders" /><Loading /></>;
  if (error || !order) return <><PageHeader title={`Заказ №${id}`} backTo="/admin/orders" /><Empty icon="box" title="Заказ не найден" text={error ?? undefined} /></>;

  const change = async (status: OrderStatus) => {
    if (status === 'cancelled' && !(await tg.confirm(`Отменить заказ №${order.id}? Товары вернутся на склад.`))) return;
    setBusy(status);
    try {
      const updated = await api<Order>(`/api/admin/orders/${order.id}`, { method: 'PATCH', body: { status } });
      setData(updated);
      tg.haptic.success();
      toast(status === 'cancelled' ? 'Заказ отменён' : 'Статус обновлён — клиент получит уведомление');
      reloadShop();
    } catch (e) {
      tg.haptic.error();
      toast((e as Error).message, { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const phone = order.phone.replace(/[^\d+]/g, '');
  return (
    <div className="order-page">
      <PageHeader title={`Заказ №${order.id}`} sub={formatDate(order.createdAt)} backTo="/admin/orders"
        right={<span className="pills">{order.paidAt ? <PaidPill /> : null}<StatusPill status={order.status} /></span>} />
      {order.paidAt ? <div className="paid-banner"><Icon name="check" size={18} /> Оплачен картой {formatDate(order.paidAt)}</div> : null}

      <section className="form-section">
        <h2>Клиент</h2>
        <div className="client-card">
          <div className="client-avatar">{order.customerName.slice(0, 1).toUpperCase()}</div>
          <div>
            <b>{order.customerName}</b>
            <div className="muted">{displayPhone(order.phone)}{order.username ? ` · @${order.username}` : ''}</div>
          </div>
        </div>
        <div className="contact-row">
          <a className="btn btn-secondary" href={`tel:${phone}`}><Icon name="phone" size={18} /> Позвонить</a>
          {order.username ? (
            <Button variant="secondary" onClick={() => tg.openLink(`https://t.me/${order.username}`)}><Icon name="send" size={18} /> Написать</Button>
          ) : null}
        </div>
      </section>

      <section className="form-section">
        <h2>Товары</h2>
        <OrderItems order={order} />
        <OrderTotals order={order} />
      </section>

      <section className="form-section">
        <h2>Получение</h2>
        <dl className="props">
          <dt>Способ</dt><dd>{order.deliveryTitle}</dd>
          {order.address ? <><dt>Адрес</dt><dd>{order.address}</dd></> : null}
          <dt>Оплата</dt><dd>{order.payment}{order.paidAt ? ' · оплачен' : ''}</dd>
          {order.comment ? <><dt>Комментарий</dt><dd className="comment">{order.comment}</dd></> : null}
        </dl>
      </section>

      <NoteEditor order={order} onSaved={setData} />

      <section className="form-section">
        <h2>Статус</h2>
        <div className="status-actions">
          {STATUS_FLOW[order.status].map((s) => (
            <Button key={s} variant={ACTION[s].variant} className={s === 'cancelled' ? 'text-danger' : ''} loading={busy === s} disabled={!!busy} onClick={() => change(s)}>
              <Icon name={ACTION[s].icon} size={18} /> {ACTION[s].label}
            </Button>
          ))}
        </div>
        <History events={order.events ?? []} />
      </section>
    </div>
  );
}

/** Заметка продавца: видна только в кабинете, покупатель её не получает. */
function NoteEditor({ order, onSaved }: { order: Order; onSaved: (o: Order) => void }) {
  const { toast } = useStore();
  const [note, setNote] = useState(order.sellerNote ?? '');
  const [saving, setSaving] = useState(false);
  useEffect(() => setNote(order.sellerNote ?? ''), [order.sellerNote]);
  const dirty = note.trim() !== (order.sellerNote ?? '');
  const save = async () => {
    setSaving(true);
    try {
      onSaved(await api<Order>(`/api/admin/orders/${order.id}/note`, { method: 'PUT', body: { note } }));
      tg.haptic.success();
      toast('Заметка сохранена');
    } catch (e) {
      toast((e as Error).message, { tone: 'error' });
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="form-section">
      <h2>Заметка</h2>
      <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000}
        placeholder="Видна только вам: трек-номер, договорённости с клиентом…" />
      {dirty ? <Button variant="secondary" size="sm" onClick={save} loading={saving}>Сохранить заметку</Button> : null}
    </section>
  );
}
