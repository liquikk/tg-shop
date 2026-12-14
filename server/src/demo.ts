// Демо-магазин «Петля и лён»: вымышленные товары, иллюстрации и заказы для показа.
import type { OrderStatus } from '../../shared/types.ts';
import { DEMO_CUSTOMER } from './auth.ts';
import { tx, type DB } from './db.ts';
import { artSvg, type ArtKind } from './art.ts';
import { insertImage } from './images.ts';
import { saveCategories, saveProduct, saveSettings } from './shop.ts';
import { savePromo } from './promos.ts';

const COLORS: Record<string, string> = {
  'Молочный': '#ece3d3', 'Шалфей': '#9cae8f', 'Горчичный': '#d4a23a', 'Терракота': '#c2603f', 'Графит': '#55555c',
  'Пыльная роза': '#d9a5a0', 'Синий': '#3f5d8a', 'Натуральный': '#d8cbb3', 'Белый': '#f4f1ea', 'Олива': '#7d7f4a',
};
const BGS = ['#f3e9dc', '#e6ece4', '#efe4e1', '#e4e8ef', '#f1ecd9'];

interface DemoProduct {
  title: string; cat: number; price: number; oldPrice?: number; badge?: string; kind: ArtKind; accent: string;
  sizes: string[]; colors: string[]; stock: (size: string, color: string, i: number) => number | null; description: string;
}

const PRODUCTS: DemoProduct[] = [
  {
    title: 'Свитер оверсайз «Облако»', cat: 0, price: 6900, oldPrice: 7900, badge: '−13%', kind: 'sweater', accent: '#c2603f',
    sizes: ['S–M', 'L–XL'], colors: ['Молочный', 'Шалфей', 'Горчичный'], stock: (_s, _c, i) => [3, 1, 2, 0, 4, 2][i],
    description: 'Свободный свитер из мягкой шерсти мериноса с альпакой. Не колется, хорошо держит форму.\n\nСостав: 70% меринос, 30% альпака.\nУход: ручная стирка при 30°, сушить разложенным.',
  },
  {
    title: 'Кардиган «Уют» на пуговицах', cat: 0, price: 8400, badge: 'Хит', kind: 'cardigan', accent: '#e8d9b8',
    sizes: ['S', 'M', 'L'], colors: ['Терракота', 'Графит'], stock: (_s, _c, i) => [1, 2, 2, 0, 1, 3][i],
    description: 'Удлинённый кардиган с карманами и деревянными пуговицами. Вяжем вручную, каждый немного уникален.\n\nСостав: 100% шерсть.',
  },
  {
    title: 'Шапка-бини с помпоном', cat: 1, price: 1900, badge: 'Хит', kind: 'beanie', accent: '#ece3d3',
    sizes: [], colors: ['Горчичный', 'Графит', 'Пыльная роза'], stock: (_s, _c, i) => [5, 2, 0][i],
    description: 'Тёплая шапка двойной вязки с отворотом и большим помпоном. Подходит на обхват головы 54–58 см.',
  },
  {
    title: 'Шарф в полоску', cat: 1, price: 2700, kind: 'scarf', accent: '#ece3d3',
    sizes: [], colors: ['Синий', 'Терракота'], stock: () => 4,
    description: 'Длинный шарф с кистями, 180 × 30 см. Можно носить в два оборота.',
  },
  {
    title: 'Варежки с узором', cat: 1, price: 1600, kind: 'mittens', accent: '#ece3d3',
    sizes: ['S', 'M'], colors: ['Терракота', 'Олива'], stock: (_s, _c, i) => [2, 3, 1, 2][i],
    description: 'Двойные варежки с жаккардовым узором — не продуваются даже в −25°.',
  },
  {
    title: 'Шерстяные носки', cat: 1, price: 900, kind: 'socks', accent: '#c2603f',
    sizes: ['36–38', '39–41', '42–44'], colors: ['Молочный', 'Графит'], stock: () => null,
    description: 'Вяжем под заказ за 3–5 дней. Плотные, с усиленной пяткой.',
  },
  {
    title: 'Льняная рубашка', cat: 2, price: 4900, badge: 'Новинка', kind: 'shirt', accent: '#3f5d8a',
    sizes: ['S', 'M', 'L', 'XL'], colors: ['Натуральный', 'Белый', 'Синий'], stock: (_s, _c, i) => (i % 5 === 0 ? 0 : 2),
    description: 'Рубашка свободного кроя из умягчённого льна. Не нужно гладить — лён красиво мнётся.\n\nСостав: 100% лён.',
  },
  {
    title: 'Платье миди из льна', cat: 2, price: 6200, oldPrice: 7400, badge: '−16%', kind: 'dress', accent: '#c2603f',
    sizes: ['XS', 'S', 'M', 'L'], colors: ['Натуральный', 'Пыльная роза'], stock: (_s, _c, i) => [1, 2, 2, 1, 0, 1, 1, 2][i],
    description: 'Платье с поясом и карманами в боковых швах. Длина — 115 см.',
  },
  {
    title: 'Шопер с вышивкой', cat: 3, price: 1800, badge: 'Новинка', kind: 'tote', accent: '#7d7f4a',
    sizes: [], colors: ['Натуральный'], stock: () => 7,
    description: 'Плотный льняной шопер с ручной вышивкой. Влезает ноутбук 15″.',
  },
  {
    title: 'Плед из мериноса', cat: 4, price: 11500, kind: 'blanket', accent: '#c2603f',
    sizes: ['130×170', '150×200'], colors: ['Молочный', 'Шалфей'], stock: () => null,
    description: 'Крупная клетка, мягкая шерсть мериноса. Изготовление под заказ — 10–14 дней.',
  },
  {
    title: 'Льняной фартук', cat: 4, price: 2300, kind: 'apron', accent: '#c2603f',
    sizes: [], colors: ['Натуральный', 'Графит'], stock: () => 5,
    description: 'Фартук с большим карманом и длинными завязками. Для кухни, мастерской и сада.',
  },
];

const NAMES = ['Ольга', 'Мария', 'Екатерина', 'Дарья', 'Ирина', 'Наталья', 'Алексей', 'Светлана', 'Юлия', 'Анастасия', 'Павел', 'Ксения', 'Татьяна', 'Елена', 'Виктория'];

/** Детерминированный генератор случайных чисел, чтобы демо выглядело одинаково после сброса. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export function seedDemo(db: DB, now = new Date()): void {
  saveSettings(db, {
    name: 'Петля и лён',
    tagline: 'Вязаные вещи и лён ручной работы',
    description: 'Маленькая мастерская: вяжем из мериноса и альпаки, шьём из русского льна. Каждая вещь делается вручную и проверяется перед отправкой.',
    logoEmoji: '🧶',
    accent: '#c2603f',
    phone: '+7 (900) 000-00-00',
    telegram: '',
    address: 'Иркутск, ул. Примерная, 1 (самовывоз по договорённости)',
    workHours: 'Отвечаем с 10:00 до 20:00',
    freeDeliveryFrom: 7000,
    minOrder: 0,
  });
  const cats = saveCategories(db, [
    { title: 'Свитеры', emoji: '🧶' }, { title: 'Шапки и шарфы', emoji: '🧣' }, { title: 'Лён', emoji: '🌾' },
    { title: 'Аксессуары', emoji: '👜' }, { title: 'Для дома', emoji: '🏡' },
  ]);

  const products = [...PRODUCTS].reverse().map((p) => {
    const variants: { size: string; color: string; hex: string | null; stock: number | null }[] = [];
    let i = 0;
    for (const color of p.colors.length > 1 ? p.colors : ['']) {
      for (const size of p.sizes.length ? p.sizes : ['']) variants.push({ size, color, hex: color ? COLORS[color] ?? null : null, stock: p.stock(size, color, i++) });
    }
    const saved = saveProduct(db, null, {
      title: p.title, description: p.description, categoryId: cats[p.cat].id, price: p.price, oldPrice: p.oldPrice ?? null,
      badge: p.badge ?? null, active: true, variants,
    });
    p.colors.forEach((color, ci) => {
      const svg = artSvg(p.kind, COLORS[color], BGS[(ci + p.cat) % BGS.length], p.accent);
      // Фото привязаны к цвету: выбрав цвет, покупатель увидит именно его
      insertImage(db, { productId: saved.id, sort: ci, mime: 'image/svg+xml', data: new TextEncoder().encode(svg), color: p.colors.length > 1 ? color : '' });
    });
    return saved;
  });

  // Заказы за последний месяц — чтобы в админке были статистика и история
  const rand = rng(42);
  const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
  tx(db, () => {
    for (let n = 0; n < 46; n++) {
      const daysAgo = n < 3 ? 0 : Math.floor(rand() * 28) + 1;
      const created = new Date(now.getTime() - daysAgo * 86400_000 - (n < 3 ? (n + 1) * 25 * 60_000 : Math.floor(rand() * 10) * 3600_000));
      const lines = Array.from({ length: 1 + Math.floor(rand() * 2.2) }, () => {
        const p = pick(products);
        const v = pick(p.variants);
        return { p, v, qty: rand() < 0.85 ? 1 : 2 };
      });
      const itemsTotal = lines.reduce((s, l) => s + l.p.price * l.qty, 0);
      const delivery = pick([['pickup', 'Самовывоз', 0], ['courier', 'Курьер по городу', 300], ['post', 'СДЭК / Почта России', 450]] as const);
      const dPrice = itemsTotal >= 7000 ? 0 : delivery[2];
      let status: OrderStatus = daysAgo > 6 ? (rand() < 0.1 ? 'cancelled' : 'done') : daysAgo > 2 ? pick(['done', 'shipped', 'shipped', 'cancelled']) : pick(['new', 'confirmed', 'new']);
      const isMine = n === 5 || n === 20;
      if (n === 5) status = 'shipped';
      const iso = created.toISOString().replace(/\.\d{3}Z$/, 'Z');
      const r = db.prepare(`INSERT INTO orders (user_id, username, customer_name, phone, delivery_id, delivery_title, delivery_price, address, comment,
        payment, items_total, total, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        isMine ? DEMO_CUSTOMER.id : null, isMine ? DEMO_CUSTOMER.username! : null, isMine ? 'Анна' : pick(NAMES),
        `+79${String(100000000 + Math.floor(rand() * 899999999)).slice(0, 9)}`, delivery[0], delivery[1], dPrice,
        delivery[0] === 'pickup' ? '' : pick(['ул. Ленина, 12, кв. 5', 'мкр. Солнечный, 34-18', 'ул. Карла Маркса, 7', 'Москва, ул. Тверская, 20, кв. 101', 'Новосибирск, Красный пр-т, 55']),
        rand() < 0.3 ? pick(['Подарок, упакуйте, пожалуйста 🎁', 'Позвоните за час до доставки', 'Можно после 18:00?']) : '',
        pick(['Перевод по номеру телефона', 'Наличными при получении']), itemsTotal, itemsTotal + dPrice, status, iso, iso);
      // История: путь заказа до текущего статуса, с правдоподобными промежутками
      const path: OrderStatus[] = status === 'cancelled' ? ['new', 'cancelled']
        : ['new', 'confirmed', 'shipped', 'done'].slice(0, ['new', 'confirmed', 'shipped', 'done'].indexOf(status) + 1) as OrderStatus[];
      let at = created.getTime();
      path.forEach((kind, i) => {
        if (i > 0) at = Math.min(now.getTime() - 60_000, at + (i === 1 ? 20 + Math.floor(rand() * 90) : 600 + Math.floor(rand() * 1800)) * 60_000);
        db.prepare('INSERT INTO order_events (order_id, kind, actor, created_at) VALUES (?, ?, ?, ?)')
          .run(Number(r.lastInsertRowid), kind, i === 0 ? 'customer' : 'seller', new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z'));
      });
      if (n === 1) db.prepare('UPDATE orders SET seller_note = ? WHERE id = ?').run('Постоянная покупательница, положить открытку', Number(r.lastInsertRowid));
      for (const l of lines) {
        db.prepare('INSERT INTO order_items (order_id, product_id, variant_id, title, size, color, price, qty) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(Number(r.lastInsertRowid), l.p.id, l.v.id, l.p.title, l.v.size, l.v.color, l.p.price, l.qty);
      }
    }
  });
  savePromo(db, null, { code: 'ЛЁН10', kind: 'percent', value: 10 });
  // Приветственный код: только на первый заказ
  savePromo(db, null, { code: 'ПРИВЕТ', kind: 'fixed', value: 300, minTotal: 3000, oncePerUser: true, firstOrder: true });
}

const TABLES = ['order_events', 'order_items', 'orders', 'promo_codes', 'broadcasts', 'images', 'variants', 'products', 'categories', 'settings', 'outbox', 'bot_state', 'users'];

/** Полный сброс демо-данных. */
export function resetDemo(db: DB): void {
  tx(db, () => {
    for (const t of TABLES) db.exec(`DELETE FROM ${t}`);
  });
  seedDemo(db);
}

/** Начальные настройки нового настоящего магазина. */
export function seedDefaults(db: DB): void {
  const has = db.prepare("SELECT 1 FROM settings WHERE key = 'shop'").get();
  if (has) return;
  saveSettings(db, {});
  saveCategories(db, [{ title: 'Новинки', emoji: '✨' }, { title: 'Одежда', emoji: '👕' }, { title: 'Аксессуары', emoji: '👜' }]);
}
