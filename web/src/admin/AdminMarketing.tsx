import { useState } from 'react';
import type { PromoCode, PromoKind } from '../../../shared/types.ts';
import { formatPrice, plural, promoLabel } from '../../../shared/money.ts';
import { api, ApiError } from '../api.ts';
import { useStore } from '../store.tsx';
import { tg } from '../tg.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Empty, Field, Loading, Segmented, Switch } from '../ui/kit.tsx';
import { formatDate } from '../ui/order.tsx';
import { useApi } from '../ui/useApi.ts';
import { AdminNav } from './AdminNav.tsx';

export function AdminMarketing() {
  return (
    <div className="admin">
      <header className="admin-head">
        <div><span className="muted">Кабинет продавца</span><h1>Акции</h1></div>
      </header>
      <AdminNav active="/admin/marketing" />
      <Promos />
      <Broadcast />
    </div>
  );
}

// ---------- Промокоды ----------

/** Переключатель с подписью: что он делает, видно сразу, а не только экранному диктору */
function SwitchRow({ title, hint, checked, disabled, onChange }: { title: string; hint: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={`switch-row ${disabled ? 'is-disabled' : ''}`} onClick={(e) => { e.preventDefault(); if (!disabled) onChange(!checked); }}>
      <span><b>{title}</b><small className="muted">{hint}</small></span>
      <Switch checked={checked} onChange={(v) => !disabled && onChange(v)} label={title} />
    </label>
  );
}

interface PromoForm {
  code: string;
  kind: PromoKind;
  value: string;
  minTotal: string;
  maxUses: string;
  expiresAt: string;
  oncePerUser: boolean;
  firstOrder: boolean;
  active: boolean;
}

const EMPTY: PromoForm = { code: '', kind: 'percent', value: '10', minTotal: '', maxUses: '', expiresAt: '', oncePerUser: false, firstOrder: false, active: true };

function toForm(p: PromoCode): PromoForm {
  return {
    code: p.code, kind: p.kind, value: String(p.value), minTotal: p.minTotal ? String(p.minTotal) : '',
    maxUses: p.maxUses ? String(p.maxUses) : '', expiresAt: p.expiresAt ? p.expiresAt.slice(0, 10) : '', oncePerUser: p.oncePerUser, firstOrder: p.firstOrder, active: p.active,
  };
}

function promoState(p: PromoCode): { text: string; tone: string } {
  if (!p.active) return { text: 'Выключен', tone: 'muted' };
  if (p.expiresAt && p.expiresAt < new Date().toISOString()) return { text: 'Истёк', tone: 'muted' };
  if (p.maxUses !== null && p.used >= p.maxUses) return { text: 'Исчерпан', tone: 'muted' };
  return { text: 'Действует', tone: 'good' };
}

function Promos() {
  const { toast } = useStore();
  const { data, loading, error, reload } = useApi<PromoCode[]>('/api/admin/promos');
  const [editing, setEditing] = useState<{ id: number | null; form: PromoForm } | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<{ field?: string; message: string } | null>(null);

  const set = <K extends keyof PromoForm>(k: K, v: PromoForm[K]) => setEditing((e) => e && { ...e, form: { ...e.form, [k]: v } });

  const save = async () => {
    if (!editing) return;
    const f = editing.form;
    setSaving(true);
    setErr(null);
    try {
      const body = {
        code: f.code, kind: f.kind, value: Number(f.value), minTotal: Number(f.minTotal) || 0,
        maxUses: f.maxUses ? Number(f.maxUses) : null,
        // Сервер считает «до конца этого дня» по часовому поясу магазина
        expiresAt: f.expiresAt || null,
        oncePerUser: f.oncePerUser || f.firstOrder, firstOrder: f.firstOrder, active: f.active,
      };
      if (editing.id) await api(`/api/admin/promos/${editing.id}`, { method: 'PUT', body });
      else await api('/api/admin/promos', { body });
      tg.haptic.success();
      toast(editing.id ? 'Промокод сохранён' : 'Промокод создан');
      setEditing(null);
      reload(true);
    } catch (e) {
      tg.haptic.error();
      const x = e as ApiError;
      setErr({ field: x.field, message: x.message });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (p: PromoCode) => {
    if (!(await tg.confirm(`Удалить промокод ${p.code}? В оформленных заказах он останется.`))) return;
    try {
      await api(`/api/admin/promos/${p.id}`, { method: 'DELETE' });
      setEditing(null);
      reload(true);
    } catch (e) {
      toast((e as Error).message, { tone: 'error' });
    }
  };

  const fe = (f: string) => (err?.field === f ? err.message : null);

  return (
    <section className="panel">
      <div className="panel-head">
        <h2><Icon name="tag" size={20} /> Промокоды</h2>
        {!editing ? <button className="link-btn" onClick={() => { setErr(null); setEditing({ id: null, form: EMPTY }); }}><Icon name="plus" size={16} /> Новый</button> : null}
      </div>

      {editing ? (
        <div className="promo-form">
          <Field label="Код" error={fe('code')} hint="Покупатель вводит его при оформлении">
            <input className="input input-code" value={editing.form.code} onChange={(e) => set('code', e.target.value.toUpperCase().replace(/\s/g, ''))}
              placeholder="ВЕСНА10" maxLength={30} autoCapitalize="characters" autoFocus={!editing.id} />
          </Field>
          <div className="row-2">
            <Field label="Скидка" error={fe('value')}>
              <input className="input" inputMode="numeric" value={editing.form.value} onChange={(e) => set('value', e.target.value.replace(/\D/g, ''))} />
            </Field>
            <Field label="&nbsp;">
              <Segmented value={editing.form.kind} onChange={(v) => set('kind', v)} options={[{ value: 'percent', label: '%' }, { value: 'fixed', label: '₽' }]} />
            </Field>
          </div>
          <div className="row-2">
            <Field label="Заказ от, ₽" error={fe('minTotal')} hint="Пусто — на любую сумму">
              <input className="input" inputMode="numeric" value={editing.form.minTotal} onChange={(e) => set('minTotal', e.target.value.replace(/\D/g, ''))} placeholder="любой" />
            </Field>
            <Field label="Всего использований" error={fe('maxUses')} hint="На всех покупателей вместе">
              <input className="input" inputMode="numeric" value={editing.form.maxUses} onChange={(e) => set('maxUses', e.target.value.replace(/\D/g, ''))} placeholder="без лимита" />
            </Field>
          </div>
          <Field label="Действует до" error={fe('expiresAt')} hint="Пусто — бессрочно">
            <input className="input" type="date" value={editing.form.expiresAt} onChange={(e) => set('expiresAt', e.target.value)} />
          </Field>
          <div className="promo-switches">
            <SwitchRow title="Только на первый заказ" hint="Приветственный код: работает, если у покупателя ещё не было заказов"
              checked={editing.form.firstOrder} onChange={(v) => set('firstOrder', v)} />
            <SwitchRow title="Один раз на покупателя" hint={editing.form.firstOrder ? 'Первый заказ бывает один — значит, и код один раз' : 'Выключено — один покупатель может применять код в каждом заказе'}
              checked={editing.form.oncePerUser || editing.form.firstOrder} disabled={editing.form.firstOrder} onChange={(v) => set('oncePerUser', v)} />
            <SwitchRow title="Включён" hint="Выключенный код покупатели не смогут применить"
              checked={editing.form.active} onChange={(v) => set('active', v)} />
          </div>
          {err && !err.field ? <div className="alert alert-error">{err.message}</div> : null}
          <div className="form-actions">
            <Button onClick={save} loading={saving}>{editing.id ? 'Сохранить' : 'Создать'}</Button>
            <Button variant="ghost" onClick={() => setEditing(null)}>Отмена</Button>
            {editing.id ? (
              <button className="icon-btn icon-btn-sm text-danger" onClick={() => remove(data!.find((p) => p.id === editing.id)!)} aria-label="Удалить"><Icon name="trash" size={18} /></button>
            ) : null}
          </div>
        </div>
      ) : loading && !data ? <Loading /> : error ? <div className="muted">{error}</div> : !data?.length ? (
        <p className="muted">Промокодов пока нет. Создайте, например, скидку для подписчиков канала.</p>
      ) : (
        <ul className="promo-list">
          {data.map((p) => {
            const st = promoState(p);
            return (
              <li key={p.id}>
                <button className="promo-row" onClick={() => { setErr(null); setEditing({ id: p.id, form: toForm(p) }); }}>
                  <span className="promo-code">{p.code}</span>
                  <span className="promo-info">
                    <b>{promoLabel(p)}</b>
                    <small className="muted">
                      {[p.minTotal ? `от ${formatPrice(p.minTotal)}` : '', p.expiresAt ? `до ${formatDate(p.expiresAt, false)}` : '', p.firstOrder ? 'на первый заказ' : p.oncePerUser ? '1 раз на клиента' : '']
                        .filter(Boolean).join(' · ') || 'без ограничений'}
                    </small>
                  </span>
                  <span className="promo-side">
                    <span className={`stock stock-${st.tone}`}>{st.text}</span>
                    <small className="muted">{p.used}{p.maxUses ? ` из ${p.maxUses}` : ''} {plural(p.used, 'заказ', 'заказа', 'заказов')}</small>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------- Рассылка ----------

interface BroadcastInfo {
  recipients: number;
  demo: boolean;
  history: { text: string; recipients: number; createdAt: string }[];
}

function Broadcast() {
  const { toast, shop, botConnected } = useStore();
  const { data, reload } = useApi<BroadcastInfo>('/api/admin/broadcast');
  const [text, setText] = useState('');
  const [productId, setProductId] = useState('');
  const [sending, setSending] = useState(false);

  const send = async () => {
    if (!data) return;
    const who = data.demo ? 'только вам (демо-режим)' : `${data.recipients} ${plural(data.recipients, 'покупателю', 'покупателям', 'покупателям')}`;
    if (!(await tg.confirm(`Отправить сообщение ${who}?`))) return;
    setSending(true);
    try {
      const r = await api<{ recipients: number }>('/api/admin/broadcast', { body: { text, productId: productId ? Number(productId) : null } });
      tg.haptic.success();
      toast(`Рассылка поставлена в очередь: ${r.recipients} ${plural(r.recipients, 'получатель', 'получателя', 'получателей')}`);
      setText('');
      reload(true);
    } catch (e) {
      tg.haptic.error();
      toast((e as Error).message, { tone: 'error' });
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="panel">
      <div className="panel-head"><h2><Icon name="megaphone" size={20} /> Рассылка</h2></div>
      {!botConnected ? (
        <Empty icon="send" title="Бот не подключён" text="Рассылка уходит сообщениями от бота — укажите BOT_TOKEN на сервере." />
      ) : (
        <>
          <p className="muted small">
            {data?.demo
              ? 'В демо-версии сообщение придёт только вам — так вы увидите, как его получат покупатели.'
              : `Получат ${data?.recipients ?? '…'} ${plural(data?.recipients ?? 0, 'покупатель', 'покупателя', 'покупателей')}, которые открывали магазин или писали боту.`}
          </p>
          <Field label="Сообщение">
            <textarea className="input" rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000}
              placeholder="Новая коллекция свитеров уже в магазине! Для подписчиков — скидка 10% по промокоду ЛЁН10" />
          </Field>
          <Field label="Кнопка ведёт на" hint="Под сообщением будет кнопка, открывающая магазин">
            <select className="input" value={productId} onChange={(e) => setProductId(e.target.value)}>
              <option value="">Каталог</option>
              {shop!.products.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
          </Field>
          <Button onClick={send} loading={sending} disabled={text.trim().length < 5} block>
            <Icon name="send" size={18} /> Отправить
          </Button>
          {data?.history.length ? (
            <ul className="broadcast-history">
              {data.history.map((h, i) => (
                <li key={i}>
                  <span>{h.text}</span>
                  <small className="muted">{formatDate(h.createdAt)} · {h.recipients} {plural(h.recipients, 'получатель', 'получателя', 'получателей')}</small>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}
