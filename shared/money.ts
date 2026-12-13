import type { DeliveryOption, PromoPublic, ShopSettings } from './types.ts';

const NBSP = ' ';

/** 12490 → «12 490 ₽» */
export function formatPrice(value: number): string {
  const s = Math.round(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return `${s}${NBSP}₽`;
}

/** Стоимость доставки с учётом бесплатной доставки от суммы. */
export function deliveryPrice(option: DeliveryOption | undefined, itemsTotal: number, settings: Pick<ShopSettings, 'freeDeliveryFrom'>): number {
  if (!option) return 0;
  if (option.price > 0 && settings.freeDeliveryFrom != null && settings.freeDeliveryFrom > 0 && itemsTotal >= settings.freeDeliveryFrom) {
    return 0;
  }
  return option.price;
}

/** «1 товар», «2 товара», «5 товаров» */
export function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export function discountPercent(price: number, oldPrice: number | null): number | null {
  if (!oldPrice || oldPrice <= price) return null;
  return Math.round((1 - price / oldPrice) * 100);
}

/** Скидка по промокоду на товары (доставка не уменьшается). 0 — если сумма меньше минимальной. */
export function promoDiscount(promo: PromoPublic | null | undefined, itemsTotal: number): number {
  if (!promo || itemsTotal <= 0 || itemsTotal < promo.minTotal) return 0;
  const raw = promo.kind === 'percent' ? Math.floor((itemsTotal * promo.value) / 100) : promo.value;
  return Math.max(0, Math.min(itemsTotal, raw));
}

/** Итог заказа: товары − скидка + доставка. Бесплатная доставка считается от суммы после скидки. */
export function orderTotals(itemsTotal: number, promo: PromoPublic | null | undefined, delivery: DeliveryOption | undefined, settings: Pick<ShopSettings, 'freeDeliveryFrom'>) {
  const discount = promoDiscount(promo, itemsTotal);
  const dPrice = deliveryPrice(delivery, itemsTotal - discount, settings);
  return { itemsTotal, discount, delivery: dPrice, total: itemsTotal - discount + dPrice };
}

export function promoLabel(p: Pick<PromoPublic, 'kind' | 'value'>): string {
  return p.kind === 'percent' ? `−${p.value}%` : `−${formatPrice(p.value)}`;
}
