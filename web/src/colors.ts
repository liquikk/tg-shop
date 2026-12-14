// Цвет кружка-образца по названию цвета. Неизвестные названия показываются нейтральным кружком.
const MAP: Record<string, string> = {
  'белый': '#f7f5f0', 'молочный': '#ece3d3', 'бежевый': '#dccbb0', 'натуральный': '#d8cbb3', 'кремовый': '#f1e6cf', 'песочный': '#d9c29b',
  'чёрный': '#232326', 'черный': '#232326', 'графит': '#55555c', 'серый': '#9a9aa0', 'меланж': '#b8b5b0',
  'красный': '#c8342f', 'бордовый': '#7a1f2b', 'терракота': '#c2603f', 'кирпичный': '#a8513a', 'оранжевый': '#e07b2e', 'горчичный': '#d4a23a', 'жёлтый': '#e9c443', 'желтый': '#e9c443',
  'зелёный': '#4d7a4f', 'зеленый': '#4d7a4f', 'шалфей': '#9cae8f', 'олива': '#7d7f4a', 'оливковый': '#7d7f4a', 'мятный': '#a8d5c2', 'хаки': '#8a8458',
  'синий': '#3f5d8a', 'голубой': '#8fb4d9', 'тёмно-синий': '#253a5e', 'бирюзовый': '#3fa39c',
  'розовый': '#e9a6b6', 'пыльная роза': '#d9a5a0', 'пудровый': '#e8c8c0', 'фиолетовый': '#6e4f8f', 'лавандовый': '#b8a6d6', 'сиреневый': '#b49ac9',
  'коричневый': '#6b4a35', 'шоколад': '#4e3427', 'карамель': '#b9773d', 'капучино': '#a68670',
};

export function colorHex(name: string, hex?: string | null): string | null {
  return hex || MAP[name.trim().toLowerCase()] || null;
}

/** Палитра для выбора цвета в редакторе товара: самые частые цвета одежды и аксессуаров */
export const PALETTE: { name: string; hex: string }[] = [
  'Белый', 'Молочный', 'Бежевый', 'Песочный', 'Меланж', 'Серый', 'Графит', 'Чёрный',
  'Красный', 'Бордовый', 'Терракота', 'Оранжевый', 'Горчичный', 'Жёлтый', 'Карамель', 'Коричневый',
  'Шалфей', 'Мятный', 'Оливковый', 'Зелёный', 'Голубой', 'Синий', 'Тёмно-синий', 'Бирюзовый',
  'Пудровый', 'Розовый', 'Пыльная роза', 'Лавандовый', 'Сиреневый', 'Фиолетовый', 'Хаки', 'Капучино',
].map((name) => ({ name, hex: MAP[name.toLowerCase()] }));

/** Ближайший цвет палитры — чтобы предложить название для своего цвета */
export function nearestName(hex: string): string {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [r, g, b] = rgb(hex);
  let best = PALETTE[0];
  let bestD = Infinity;
  for (const c of PALETTE) {
    const [r2, g2, b2] = rgb(c.hex);
    const d = (r - r2) ** 2 * 0.3 + (g - g2) ** 2 * 0.59 + (b - b2) ** 2 * 0.11;
    if (d < bestD) { bestD = d; best = c; }
  }
  return best.name;
}

/**
 * Фото для выбранного варианта: если фото столько же, сколько цветов,
 * считаем, что они идут в том же порядке (так продавцы обычно и загружают).
 */
export function variantImage(p: { images: number[]; variants: { color: string }[] } | null | undefined, color: string | undefined): number | null {
  if (!p || !p.images.length) return null;
  const colors = [...new Set(p.variants.map((v) => v.color).filter(Boolean))];
  const i = color ? colors.indexOf(color) : -1;
  return p.images.length === colors.length && i >= 0 ? p.images[i] : p.images[0];
}
