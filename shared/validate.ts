// Правила проверки данных заказа. Один и тот же код работает в браузере и на сервере,
// поэтому правила не могут разойтись.
import type { OrderInput, ShopSettings } from './types.ts';

export type FieldErrors = Partial<Record<'name' | 'phone' | 'deliveryId' | 'address' | 'comment' | 'payment' | 'items' | 'promoCode', string>>;

/** Цифры номера без кода страны. «+7 902…», «8 902…», «7902…» → «902…». */
export function localDigits(raw: string): string {
  let d = (raw || '').replace(/\D/g, '');
  // Кодов на 7 в России нет, значит 7 — код страны. 8 в начале — междугородний префикс,
  // кроме случая, когда это уже 10-значный номер с кодом на 8 (например 812…).
  if (d[0] === '7' || (d[0] === '8' && d.length !== 10)) d = d.slice(1);
  return d;
}

/** Приводит российский номер к виду +79021234567. Возвращает null, если номер неверный. */
export function normalizePhone(raw: string): string | null {
  return phoneError(raw) ? null : `+7${localDigits(raw)}`;
}

/** Понятная ошибка для поля телефона или null, если номер в порядке. */
export function phoneError(raw: string): string | null {
  if (!(raw || '').replace(/\D/g, '')) return 'Укажите номер телефона';
  const d = localDigits(raw);
  if (d.length < 10) return 'Не хватает цифр';
  if (d.length > 10) return 'Слишком много цифр';
  if (!/^[3489]/.test(d)) return 'Такого кода нет в России';
  return null;
}

/** Маска ввода: «+7 (902) 123-45-67», можно вызывать на каждое нажатие. */
export function formatPhoneInput(raw: string): string {
  if (!(raw || '').replace(/\D/g, '')) return '';
  const d = localDigits(raw).slice(0, 10);
  let out = '+7';
  if (d.length > 0) out += ` (${d.slice(0, 3)}`;
  if (d.length >= 3) out += ')';
  if (d.length > 3) out += ` ${d.slice(3, 6)}`;
  if (d.length > 6) out += `-${d.slice(6, 8)}`;
  if (d.length > 8) out += `-${d.slice(8, 10)}`;
  return out;
}

export function displayPhone(normalized: string): string {
  return formatPhoneInput(normalized);
}

export function nameError(raw: string): string | null {
  const s = (raw || '').trim();
  if (!s) return 'Как к вам обращаться?';
  if (s.length < 2) return 'Слишком короткое имя';
  if (s.length > 60) return 'Слишком длинное имя';
  if (/[<>{}\[\]\\/@#$%^*=_|~`]/.test(s) || /\d{3,}/.test(s)) return 'Имя содержит лишние символы';
  return null;
}

export const LIMITS = {
  address: 300,
  comment: 500,
  maxLines: 30,
  maxQty: 20,
} as const;

export interface ValidOrder {
  items: { variantId: number; qty: number }[];
  name: string;
  phone: string;
  deliveryId: string;
  address: string;
  comment: string;
  payment: string;
  promoCode: string | null;
}

/** Промокод: латиница, кириллица, цифры, дефис; регистр не важен. */
export function normalizePromo(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (!s) return null;
  return /^[A-ZА-ЯЁ0-9_-]{2,30}$/.test(s) ? s : '';
}

/** Проверка формы заказа. Наличие и цены товаров проверяет сервер отдельно. */
export function validateOrderInput(input: Partial<OrderInput>, settings: Pick<ShopSettings, 'deliveries' | 'payments'>):
  { ok: true; value: ValidOrder } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

  const name = str(input.name).replace(/\s+/g, ' ');
  const ne = nameError(name);
  if (ne) errors.name = ne;

  const phoneRaw = str(input.phone);
  const pe = phoneError(phoneRaw);
  const phone = pe ? null : normalizePhone(phoneRaw);
  if (pe || !phone) errors.phone = pe || 'Проверьте номер';

  const deliveryId = str(input.deliveryId);
  const delivery = settings.deliveries.find((d) => d.id === deliveryId);
  if (!delivery) errors.deliveryId = 'Выберите способ получения';

  const address = str(input.address);
  if (delivery?.needsAddress && address.length < 5) errors.address = 'Укажите адрес доставки';
  if (address.length > LIMITS.address) errors.address = `Не длиннее ${LIMITS.address} символов`;

  const comment = str(input.comment);
  if (comment.length > LIMITS.comment) errors.comment = `Не длиннее ${LIMITS.comment} символов`;

  const payment = str(input.payment);
  if (!settings.payments.includes(payment)) errors.payment = 'Выберите способ оплаты';

  const promoCode = normalizePromo(input.promoCode);
  if (promoCode === '') errors.promoCode = 'Такого промокода нет';

  const merged = new Map<number, number>();
  const rawItems = Array.isArray(input.items) ? input.items : [];
  for (const it of rawItems) {
    const id = Number(it?.variantId);
    const qty = Number(it?.qty);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(qty) || qty <= 0) {
      errors.items = 'В корзине есть неверная позиция';
      continue;
    }
    merged.set(id, (merged.get(id) || 0) + qty);
  }
  if (merged.size === 0 && !errors.items) errors.items = 'Корзина пуста';
  if (merged.size > LIMITS.maxLines) errors.items = 'Слишком много позиций в заказе';
  for (const qty of merged.values()) {
    if (qty > LIMITS.maxQty) errors.items = `Не больше ${LIMITS.maxQty} шт. одного товара`;
  }

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      items: [...merged].map(([variantId, qty]) => ({ variantId, qty })),
      name,
      phone: phone!,
      deliveryId,
      address: delivery?.needsAddress ? address : '',
      comment,
      payment,
      promoCode: promoCode || null,
    },
  };
}
