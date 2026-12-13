import { useEffect, useRef, useState } from 'react';
import type { Order, OrderInput, PromoPublic } from '../../../shared/types.ts';
import { ONLINE_PAYMENT } from '../../../shared/types.ts';
import { deliveryPrice, formatPrice, orderTotals, promoDiscount, promoLabel } from '../../../shared/money.ts';
import { formatPhoneInput, validateOrderInput, type FieldErrors } from '../../../shared/validate.ts';
import { api, ApiError } from '../api.ts';
import { navigate } from '../router.tsx';
import { useStore } from '../store.tsx';
import { variantImage } from '../colors.ts';
import { inTelegram, tg } from '../tg.ts';
import { Icon } from '../ui/Icon.tsx';
import { Empty, Field, Img, MainButton, PageHeader } from '../ui/kit.tsx';
import { PhoneInput } from '../ui/PhoneInput.tsx';
import { usePay } from '../ui/pay.ts';

const PROMO_KEY = 'checkout:promo';

/** Поле промокода: проверяет код на сервере и показывает размер скидки. */
function PromoField({ itemsTotal, promo, onPromo, error }: {
  itemsTotal: number;
  promo: PromoPublic | null;
  onPromo: (p: PromoPublic | null) => void;
  error?: string;
}) {
  const [open, setOpen] = useState(!!promo || !!error);
  const [code, setCode] = useState(promo?.code ?? '');
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const apply = async () => {
    if (!code.trim()) return;
    setChecking(true);
    setErr(null);
    try {
      const p = await api<PromoPublic>('/api/promo/check', { body: { code, itemsTotal } });
      tg.haptic.success();
      onPromo(p);
    } catch (e) {
      tg.haptic.error();
      setErr((e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  if (promo) {
    const discount = promoDiscount(promo, itemsTotal);
    return (
      <div className="promo-applied">
        <Icon name="sparkle" size={18} />
        <span>
          <span className="promo-applied-title"><b>{promo.code}</b> · {promoLabel(promo)}</span>
          <small>{discount ? `Скидка ${formatPrice(discount)}` : `Действует при заказе от ${formatPrice(promo.minTotal)}`}</small>
        </span>
        <button type="button" className="link-btn" onClick={() => { onPromo(null); setCode(''); }}>Убрать</button>
      </div>
    );
  }
  if (!open) {
    return <button type="button" className="link-btn promo-toggle" onClick={() => setOpen(true)}>У меня есть промокод</button>;
  }
  return (
    <Field label="Промокод" error={err ?? error}>
      <div className="input-with-btn">
        <input className="input input-code" value={code} onChange={(e) => { setCode(e.target.value.toUpperCase()); setErr(null); }}
          onKeyDown={(e) => e.key === 'Enter' && apply()} placeholder="Например, ВЕСНА10" maxLength={30} autoCapitalize="characters" autoComplete="off" />
        <button type="button" className="input-btn" onClick={apply} disabled={checking || !code.trim()}>{checking ? '…' : 'Применить'}</button>
      </div>
    </Field>
  );
}

const SAVED_KEY = 'checkout:v1';

interface Form {
  name: string;
  phone: string;
  deliveryId: string;
  address: string;
  comment: string;
  payment: string;
  website: string;
}

export function Checkout() {
  const { shop, lines, cartTotal, me, clearCart, setQty, toast, reloadShop, demo } = useStore();
  const { pay } = usePay();
  const [promo, setPromo] = useState<PromoPublic | null>(() => {
    try { return JSON.parse(sessionStorage.getItem(PROMO_KEY) || 'null'); } catch { return null; }
  });
  useEffect(() => {
    if (promo) sessionStorage.setItem(PROMO_KEY, JSON.stringify(promo));
    else sessionStorage.removeItem(PROMO_KEY);
  }, [promo]);
  const { settings } = shop!;
  const saved = (() => {
    try { return JSON.parse(localStorage.getItem(SAVED_KEY) || '{}'); } catch { return {}; }
  })();
  const tgUser = tg.user();
  const [form, setForm] = useState<Form>({
    name: saved.name || [tgUser?.first_name ?? me?.firstName, tgUser?.last_name ?? me?.lastName].filter(Boolean).join(' '),
    phone: saved.phone ? formatPhoneInput(saved.phone) : '',
    deliveryId: settings.deliveries.some((d) => d.id === saved.deliveryId) ? saved.deliveryId : settings.deliveries[0]?.id ?? '',
    address: saved.address || '',
    comment: '',
    payment: settings.payments.includes(saved.payment) ? saved.payment : settings.payments[0] ?? '',
    website: '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [sending, setSending] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    tg.closingConfirmation(true);
    return () => tg.closingConfirmation(false);
  }, []);

  const input: OrderInput = { ...form, promoCode: promo?.code, items: lines.map((l) => ({ variantId: l.variantId, qty: l.qty })) };
  const check = validateOrderInput(input, settings);
  const liveErrors: FieldErrors = check.ok ? {} : check.errors;
  const shown = (f: keyof FieldErrors) => (touched[f] ? liveErrors[f] ?? errors[f] : errors[f]);

  const delivery = settings.deliveries.find((d) => d.id === form.deliveryId);
  const totals = orderTotals(cartTotal, promo, delivery, settings);
  const dPrice = totals.delivery;
  const total = totals.total;
  const online = form.payment === ONLINE_PAYMENT;

  if (!lines.length) {
    return <><PageHeader title="Оформление" backTo="/cart" /><Empty icon="bag" title="Корзина пуста" /></>;
  }
  const canOrder = inTelegram || demo;

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };
  const blur = (k: string) => setTouched((t) => ({ ...t, [k]: true }));

  const submit = async () => {
    setServerError(null);
    if (!check.ok) {
      setErrors(check.errors);
      setTouched({ name: true, phone: true, address: true, deliveryId: true, payment: true });
      tg.haptic.error();
      setTimeout(() => formRef.current?.querySelector('.has-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
      return;
    }
    setSending(true);
    try {
      const order = await api<Order>('/api/orders', { body: input });
      localStorage.setItem(SAVED_KEY, JSON.stringify({ name: form.name, phone: check.value.phone, deliveryId: form.deliveryId, address: form.address, payment: form.payment }));
      tg.haptic.success();
      tg.closingConfirmation(false);
      clearCart();
      setPromo(null);
      reloadShop();
      navigate(`/done/${order.id}`, { replace: true });
      // Оплата картой: форма Telegram открывается сразу, без лишнего шага
      if (online) await pay(order);
    } catch (e) {
      tg.haptic.error();
      const err = e as ApiError;
      if (err.status === 409 && Array.isArray(err.details)) {
        // Пока клиент выбирал, товар раскупили — подправляем корзину до доступного количества
        for (const p of err.details as { variantId: number; available: number }[]) setQty(p.variantId, p.available);
        await reloadShop();
        toast(err.message, { tone: 'error' });
        navigate('/cart', { replace: true });
        return;
      }
      if (err.field === 'promoCode') {
        // Промокод закончился, пока клиент оформлял, — убираем, сумма пересчитается
        setPromo(null);
        setErrors({ promoCode: err.message });
        toast(err.message, { tone: 'error' });
        return;
      }
      if (err.field && err.details && typeof err.details === 'object') setErrors(err.details);
      setServerError(err.message);
    } finally {
      setSending(false);
    }
  };

  const fillPhone = async () => {
    const phone = await tg.requestPhone();
    if (phone) set('phone', formatPhoneInput(phone));
  };

  return (
    <div className="checkout" ref={formRef}>
      <PageHeader title="Оформление заказа" backTo="/cart" />

      <section className="form-section">
        <h2>Получатель</h2>
        <Field label="Имя" error={shown('name')}>
          <input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} onBlur={() => blur('name')} autoComplete="name" placeholder="Как к вам обращаться" maxLength={60} />
        </Field>
        <Field label="Телефон" error={shown('phone')} hint="Продавец позвонит, если нужно что-то уточнить">
          <div className="input-with-btn">
            <PhoneInput value={form.phone} onChange={(v) => set('phone', v)} onBlur={() => blur('phone')} />
            {tg.canRequestContact ? (
              <button type="button" className="input-btn" onClick={fillPhone}>Из Telegram</button>
            ) : null}
          </div>
        </Field>
      </section>

      <section className="form-section">
        <h2>Получение</h2>
        <div className={`options ${shown('deliveryId') ? 'has-error' : ''}`} role="radiogroup">
          {settings.deliveries.map((d) => {
            const price = deliveryPrice(d, cartTotal - totals.discount, settings);
            return (
              <button key={d.id} type="button" role="radio" aria-checked={form.deliveryId === d.id}
                className={`option-card ${form.deliveryId === d.id ? 'is-active' : ''}`}
                onClick={() => { tg.haptic.select(); set('deliveryId', d.id); }}>
                <span className="radio" />
                <span className="option-card-text">
                  <b>{d.title}</b>
                  {d.note ? <small>{d.note}</small> : null}
                </span>
                <span className="option-card-price">
                  {price === 0 ? 'бесплатно' : formatPrice(price)}
                  {price === 0 && d.price > 0 ? <s>{formatPrice(d.price)}</s> : null}
                </span>
              </button>
            );
          })}
        </div>
        {delivery?.needsAddress ? (
          <Field label="Адрес" error={shown('address')}>
            <textarea className="input" rows={2} value={form.address} onChange={(e) => set('address', e.target.value)} onBlur={() => blur('address')}
              placeholder={delivery.id === 'post' ? 'Город, адрес или пункт СДЭК' : 'Улица, дом, квартира'} maxLength={300} autoComplete="street-address" />
          </Field>
        ) : delivery && settings.address ? (
          <div className="note"><Icon name="pin" size={18} /> {settings.address}</div>
        ) : null}
      </section>

      <section className="form-section">
        <h2>Оплата</h2>
        <div className="options" role="radiogroup">
          {settings.payments.map((p) => (
            <button key={p} type="button" role="radio" aria-checked={form.payment === p} className={`option-card ${form.payment === p ? 'is-active' : ''}`}
              onClick={() => { tg.haptic.select(); set('payment', p); }}>
              <span className="radio" />
              <span className="option-card-text">
                <b>{p}</b>
                {p === ONLINE_PAYMENT ? <small>Сразу после оформления, прямо в Telegram</small> : null}
              </span>
            </button>
          ))}
        </div>
        <Field label="Комментарий к заказу" error={shown('comment')}>
          <textarea className="input" rows={2} value={form.comment} onChange={(e) => set('comment', e.target.value)} placeholder="Необязательно" maxLength={500} />
        </Field>
        {/* Ловушка для спам-ботов: люди это поле не видят */}
        <input className="hp" tabIndex={-1} autoComplete="off" value={form.website} onChange={(e) => set('website', e.target.value)} aria-hidden="true" />
      </section>

      <section className="form-section">
        <h2>Ваш заказ</h2>
        <ul className="mini-lines">
          {lines.map((l) => (
            <li key={l.variantId}>
              <Img id={variantImage(l.product, l.variant?.color)} alt="" className="mini-thumb" />
              <span className="mini-title">{l.product?.title}<small>{[l.variant?.size, l.variant?.color].filter(Boolean).join(' · ')}{l.qty > 1 ? ` · ${l.qty} шт.` : ''}</small></span>
              <span>{formatPrice((l.product?.price ?? 0) * l.qty)}</span>
            </li>
          ))}
        </ul>
        <PromoField itemsTotal={cartTotal} promo={promo} onPromo={setPromo} error={errors.promoCode} />
        <div className="summary">
          <div className="summary-row"><span>Товары</span><span>{formatPrice(cartTotal)}</span></div>
          {totals.discount ? <div className="summary-row summary-discount"><span>Промокод {promo!.code}</span><span>−{formatPrice(totals.discount)}</span></div> : null}
          <div className="summary-row"><span>{delivery?.title ?? 'Доставка'}</span><span>{dPrice ? formatPrice(dPrice) : 'бесплатно'}</span></div>
          <div className="summary-row summary-total"><span>Итого</span><span>{formatPrice(total)}</span></div>
        </div>
        <p className="fineprint">
          {online ? 'После оформления откроется защищённая форма оплаты Telegram. ' : 'Продавец подтвердит заказ и подскажет, как оплатить. '}
          Нажимая кнопку, вы соглашаетесь на обработку имени и телефона для выполнения заказа.
        </p>
      </section>

      {serverError ? <div className="alert alert-error">{serverError}</div> : null}
      {!canOrder ? <div className="alert">Чтобы оформить заказ, откройте магазин через Telegram-бота.</div> : null}

      <MainButton text={`${online ? 'Оплатить' : 'Заказать'} · ${formatPrice(total)}`} onClick={submit} loading={sending} disabled={!canOrder} />
    </div>
  );
}
