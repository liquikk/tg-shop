/**
 * Какие фото показать для выбранного цвета. Одно правило и для карточки товара, и для корзины,
 * и для миниатюр в заказах у продавца.
 *
 * Фото привязывает к цвету продавец (images[i] ↔ colors[i]); фото без цвета — общие.
 *  - цвет не выбран — все фото по порядку;
 *  - у цвета есть свои фото — сначала они, потом общие (детали, размерная сетка);
 *  - своих нет — общие фото, а если и их нет — все.
 */
export function photosForColor(images: number[], colors: string[], color: string | null | undefined): number[] {
  if (!color) return images;
  const own = images.filter((_, i) => colors[i] === color);
  const common = images.filter((_, i) => !colors[i]);
  if (own.length) return [...own, ...common];
  return common.length ? common : images;
}
