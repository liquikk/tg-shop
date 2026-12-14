import { useMemo, useState } from 'react';
import type { Product } from '../../../shared/types.ts';
import { formatPrice } from '../../../shared/money.ts';
import { api } from '../api.ts';
import { Link, navigate } from '../router.tsx';
import { useStore } from '../store.tsx';
import { tg } from '../tg.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Empty, Img, Loading, Switch } from '../ui/kit.tsx';
import { useApi } from '../ui/useApi.ts';
import { AdminNav } from './AdminNav.tsx';

export function stockSummary(p: Product): { text: string; tone: string } {
  if (p.variants.every((v) => v.stock === null)) return { text: 'под заказ', tone: 'muted' };
  const total = p.variants.reduce((s, v) => s + (v.stock ?? 0), 0);
  const out = p.variants.filter((v) => v.stock === 0).length;
  if (total === 0 && p.variants.every((v) => v.stock !== null)) return { text: 'нет в наличии', tone: 'bad' };
  return { text: `${total} шт.${out ? ` · ${out} вар. нет` : ''}`, tone: out ? 'warn' : 'good' };
}

export function AdminProducts() {
  const { shop, reloadShop, toast, demo } = useStore();
  const { data, error, setData } = useApi<Product[]>('/api/admin/products');
  const [q, setQ] = useState('');
  const list = useMemo(() => (data ?? []).filter((p) => !q || p.title.toLowerCase().includes(q.toLowerCase())), [data, q]);
  const catName = (id: number | null) => shop!.categories.find((c) => c.id === id)?.title ?? 'Без категории';

  const toggle = async (p: Product, active: boolean) => {
    setData((d) => d?.map((x) => (x.id === p.id ? { ...x, active } : x)) ?? null);
    try {
      await api(`/api/admin/products/${p.id}`, { method: 'PUT', body: { ...p, active } });
      toast(active ? 'Товар снова в каталоге' : 'Товар скрыт из каталога');
      reloadShop();
    } catch (e) {
      setData((d) => d?.map((x) => (x.id === p.id ? { ...x, active: !active } : x)) ?? null);
      toast((e as Error).message, { tone: 'error' });
    }
  };

  return (
    <div className="admin">
      <header className="admin-head">
        <div><span className="muted">Кабинет продавца</span><h1>Товары</h1></div>
        <Button size="sm" onClick={() => { tg.haptic.tap(); navigate('/admin/products/new'); }}><Icon name="plus" size={18} /> Добавить</Button>
      </header>
      <AdminNav active="/admin/products" />
      <div className="search">
        <Icon name="search" size={19} />
        <input type="search" placeholder="Найти товар" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {demo ? (
        <div className="alert demo-note">
          Демо-витрина общая для всех посетителей, поэтому новые товары здесь видны только вам — тому же аккаунту Telegram
          (в браузере — только в этом браузере). В настоящем магазине товар сразу появляется у всех.
        </div>
      ) : null}
      <p className="tip"><Icon name="sparkle" size={16} /> Товар можно добавить и из чата: отправьте боту команду /add и фото.</p>
      {error ? <Empty icon="info" title="Не удалось загрузить" text={error} /> : !data ? <Loading /> : !list.length ? (
        <Empty icon="grid" title={q ? 'Ничего не нашлось' : 'Товаров пока нет'} />
      ) : (
        <ul className="admin-products">
          {list.map((p) => {
            const st = stockSummary(p);
            return (
              <li key={p.id} className={p.active ? '' : 'is-hidden'}>
                <Link to={`/admin/products/${p.id}`} className="admin-product">
                  <Img id={p.images[0]} alt="" className="admin-thumb" />
                  <div className="admin-product-info">
                    <b>{p.title}</b>
                    <span className="muted">{catName(p.categoryId)}</span>
                    <span>{formatPrice(p.price)} · <span className={`stock stock-${st.tone}`}>{st.text}</span></span>
                  </div>
                </Link>
                <Switch checked={p.active} onChange={(v) => toggle(p, v)} label="Показывать в каталоге" />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
