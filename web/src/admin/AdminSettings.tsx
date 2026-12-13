import { useEffect, useState } from 'react';
import type { Category, DeliveryOption, ShopSettings } from '../../../shared/types.ts';
import { ONLINE_PAYMENT } from '../../../shared/types.ts';
import { api, ApiError } from '../api.ts';
import { useStore } from '../store.tsx';
import { tg } from '../tg.ts';
import { Icon } from '../ui/Icon.tsx';
import { Field, MainButton, Switch } from '../ui/kit.tsx';
import { AdminNav } from './AdminNav.tsx';
import { Admins } from './Admins.tsx';

const ACCENTS = ['#c2603f', '#d4a23a', '#5b8c5a', '#2f7d8c', '#3f5d8a', '#7a5ac8', '#c84a7a', '#2b2b2f'];

type CatRow = Category & { key: string };
let seq = 0;

export function AdminSettings() {
  const { shop, reloadShop, toast, demo, config } = useStore();
  // «Картой онлайн» добавляет сервер, когда подключена оплата, — в настройках его не храним
  const [s, setS] = useState<ShopSettings>(() => ({ ...structuredClone(shop!.settings), payments: shop!.settings.payments.filter((p) => p !== ONLINE_PAYMENT) }));
  const [cats, setCats] = useState<CatRow[]>(() => shop!.categories.map((c) => ({ ...c, key: `c${++seq}` })));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);

  useEffect(() => {
    tg.closingConfirmation(dirty);
    return () => tg.closingConfirmation(false);
  }, [dirty]);

  const set = <K extends keyof ShopSettings>(key: K, v: ShopSettings[K]) => {
    setS((x) => ({ ...x, [key]: v }));
    setDirty(true);
    if (key === 'accent') document.documentElement.style.setProperty('--accent', v as string);
  };
  const setDelivery = (i: number, patch: Partial<DeliveryOption>) => set('deliveries', s.deliveries.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const setCat = (key: string, patch: Partial<Category>) => {
    setCats((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c)));
    setDirty(true);
  };
  const moveCat = (i: number, dir: -1 | 1) => {
    const next = [...cats];
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    setCats(next);
    setDirty(true);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api('/api/admin/settings', { method: 'PUT', body: s });
      await api('/api/admin/categories', { method: 'PUT', body: { categories: cats.filter((c) => c.title.trim()).map(({ id, title, emoji }) => ({ id, title, emoji })) } });
      await reloadShop();
      setDirty(false);
      tg.haptic.success();
      toast('Настройки сохранены');
    } catch (e) {
      tg.haptic.error();
      const err = e as ApiError;
      setError({ field: err.field, message: err.message });
      toast(err.message, { tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const err = (f: string) => (error?.field === f ? error.message : null);

  return (
    <div className="admin">
      <header className="admin-head">
        <div><span className="muted">Кабинет продавца</span><h1>Магазин</h1></div>
      </header>
      <AdminNav active="/admin/settings" />
      {demo ? <div className="alert demo-note">В демо-версии настройки только для просмотра: их видят все посетители.</div> : null}

      <section className="form-section">
        <h2>Витрина</h2>
        <div className="row-logo">
          <Field label="Значок">
            <input className="input input-emoji" value={s.logoEmoji} onChange={(e) => set('logoEmoji', e.target.value)} maxLength={8} />
          </Field>
          <Field label="Название" error={err('name')}>
            <input className="input" value={s.name} onChange={(e) => set('name', e.target.value)} maxLength={60} />
          </Field>
        </div>
        <Field label="Подзаголовок">
          <input className="input" value={s.tagline} onChange={(e) => set('tagline', e.target.value)} maxLength={100} />
        </Field>
        <Field label="О магазине">
          <textarea className="input" rows={4} value={s.description} onChange={(e) => set('description', e.target.value)} maxLength={2000} />
        </Field>
        <div className="field">
          <span className="field-label">Фирменный цвет</span>
          <div className="accents">
            {ACCENTS.map((c) => (
              <button key={c} className={`accent ${s.accent === c ? 'is-active' : ''}`} style={{ background: c }} onClick={() => set('accent', c)} aria-label={c} />
            ))}
            <label className="accent accent-custom" title="Свой цвет">
              <input type="color" value={s.accent} onChange={(e) => set('accent', e.target.value)} />
              <Icon name="plus" size={16} />
            </label>
          </div>
        </div>
      </section>

      <section className="form-section">
        <h2>Категории</h2>
        <div className="cat-list">
          {cats.map((c, i) => (
            <div key={c.key} className="cat-row">
              <input className="input input-sm input-emoji" value={c.emoji} onChange={(e) => setCat(c.key, { emoji: e.target.value })} maxLength={8} placeholder="🏷️" />
              <input className="input input-sm" value={c.title} onChange={(e) => setCat(c.key, { title: e.target.value })} maxLength={40} placeholder="Название" />
              <button className="icon-btn icon-btn-sm" onClick={() => moveCat(i, -1)} disabled={i === 0} aria-label="Выше"><Icon name="up" size={18} /></button>
              <button className="icon-btn icon-btn-sm" onClick={async () => {
                if (c.id && !(await tg.confirm(`Удалить категорию «${c.title}»? Товары останутся без категории.`))) return;
                setCats((cs) => cs.filter((x) => x.key !== c.key));
                setDirty(true);
              }} aria-label="Удалить"><Icon name="trash" size={18} /></button>
            </div>
          ))}
          <button className="link-btn" onClick={() => { setCats((cs) => [...cs, { id: 0, title: '', emoji: '', key: `c${++seq}` }]); setDirty(true); }}>
            <Icon name="plus" size={16} /> Добавить категорию
          </button>
        </div>
      </section>

      <section className="form-section">
        <h2>Доставка</h2>
        {err('deliveries') ? <div className="field-error">{err('deliveries')}</div> : null}
        {s.deliveries.map((d, i) => (
          <div key={i} className="delivery-edit">
            <div className="row-2">
              <Field label="Название"><input className="input" value={d.title} onChange={(e) => setDelivery(i, { title: e.target.value })} maxLength={60} /></Field>
              <Field label="Цена, ₽"><input className="input" inputMode="numeric" value={d.price} onChange={(e) => setDelivery(i, { price: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></Field>
            </div>
            <Field label="Пояснение"><input className="input" value={d.note} onChange={(e) => setDelivery(i, { note: e.target.value })} maxLength={100} placeholder="Например: 1–2 дня" /></Field>
            <div className="switch-row">
              <span>Спрашивать адрес</span>
              <Switch checked={d.needsAddress} onChange={(v) => setDelivery(i, { needsAddress: v })} />
            </div>
            {s.deliveries.length > 1 ? (
              <button className="link-btn text-danger" onClick={() => set('deliveries', s.deliveries.filter((_, j) => j !== i))}>Удалить способ</button>
            ) : null}
          </div>
        ))}
        {s.deliveries.length < 8 ? (
          <button className="link-btn" onClick={() => set('deliveries', [...s.deliveries, { id: `d${Date.now().toString(36)}`, title: '', price: 0, needsAddress: true, note: '' }])}>
            <Icon name="plus" size={16} /> Добавить способ доставки
          </button>
        ) : null}
        <div className="row-2">
          <Field label="Бесплатно от, ₽" hint="Пусто — всегда платно" error={err('freeDeliveryFrom')}>
            <input className="input" inputMode="numeric" value={s.freeDeliveryFrom ?? ''} onChange={(e) => set('freeDeliveryFrom', e.target.value ? Number(e.target.value.replace(/\D/g, '')) : null)} />
          </Field>
          <Field label="Минимальный заказ, ₽" error={err('minOrder')}>
            <input className="input" inputMode="numeric" value={s.minOrder || ''} onChange={(e) => set('minOrder', Number(e.target.value.replace(/\D/g, '')) || 0)} placeholder="0" />
          </Field>
        </div>
      </section>

      <section className="form-section">
        <h2>Оплата</h2>
        <div className={`note ${config.onlinePayment ? 'note-good' : ''}`}>
          <Icon name="card" size={18} />
          <span>
            {config.onlinePayment
              ? <>Оплата картой в Telegram подключена — покупатели видят способ «{ONLINE_PAYMENT}».</>
              : <>Оплата картой не подключена. Получите платёжный токен у @BotFather (раздел Payments) и укажите его в PAYMENT_PROVIDER_TOKEN.</>}
          </span>
        </div>
        {err('payments') ? <div className="field-error">{err('payments')}</div> : null}
        {s.payments.map((p, i) => (
          <div key={i} className="cat-row">
            <input className="input input-sm" value={p} onChange={(e) => set('payments', s.payments.map((x, j) => (j === i ? e.target.value : x)))} maxLength={60} />
            <button className="icon-btn icon-btn-sm" disabled={s.payments.length === 1} onClick={() => set('payments', s.payments.filter((_, j) => j !== i))} aria-label="Удалить"><Icon name="trash" size={18} /></button>
          </div>
        ))}
        {s.payments.length < 6 ? (
          <button className="link-btn" onClick={() => set('payments', [...s.payments, ''])}><Icon name="plus" size={16} /> Добавить способ оплаты</button>
        ) : null}
      </section>

      <section className="form-section">
        <h2>Контакты</h2>
        <Field label="Телефон"><input className="input" type="tel" value={s.phone} onChange={(e) => set('phone', e.target.value)} maxLength={30} /></Field>
        <Field label="Telegram для связи" hint="Имя пользователя без @"><input className="input" value={s.telegram} onChange={(e) => set('telegram', e.target.value)} maxLength={40} /></Field>
        <Field label="Адрес самовывоза"><input className="input" value={s.address} onChange={(e) => set('address', e.target.value)} maxLength={200} /></Field>
        <Field label="Часы работы"><input className="input" value={s.workHours} onChange={(e) => set('workHours', e.target.value)} maxLength={100} /></Field>
      </section>

      <Admins />

      <MainButton text={demo ? 'Только просмотр' : dirty ? 'Сохранить' : 'Сохранено'} onClick={save} loading={saving} disabled={!dirty || demo} />
    </div>
  );
}
