// Настройки магазина, категории и товары.
import type { Category, DeliveryOption, Product, ProductInput, ShopData, ShopSettings, Variant } from '../../shared/types.ts';
import { ONLINE_PAYMENT } from '../../shared/types.ts';
import { AppError, tx, type DB } from './db.ts';
import { photoColor } from './images.ts';

export const DEFAULT_SETTINGS: ShopSettings = {
  name: 'Мой магазин',
  tagline: 'Сделано с любовью',
  description: '',
  logoEmoji: '🛍️',
  accent: '#c2603f',
  phone: '',
  telegram: '',
  address: '',
  workHours: '',
  deliveries: [
    { id: 'pickup', title: 'Самовывоз', price: 0, needsAddress: false, note: '' },
    { id: 'courier', title: 'Курьер по городу', price: 300, needsAddress: true, note: '1–2 дня' },
    { id: 'post', title: 'СДЭК / Почта России', price: 450, needsAddress: true, note: 'по всей России, 3–7 дней' },
  ],
  payments: ['Перевод по номеру телефона', 'Наличными при получении'],
  freeDeliveryFrom: null,
  minOrder: 0,
};

export function getSettings(db: DB): ShopSettings {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('shop') as { value: string } | undefined;
  if (!row) return structuredClone(DEFAULT_SETTINGS);
  return { ...structuredClone(DEFAULT_SETTINGS), ...JSON.parse(row.value) };
}

const HEX = /^#[0-9a-f]{6}$/i;

function text(v: unknown, max: number, field: string, required = false): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (required && !s) throw new AppError(400, 'Заполните поле', field);
  if (s.length > max) throw new AppError(400, `Не длиннее ${max} символов`, field);
  return s;
}

function money(v: unknown, field: string, allowNull = false): number | null {
  if (allowNull && (v === null || v === undefined || v === '')) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 10_000_000) throw new AppError(400, 'Укажите сумму целым числом', field);
  return n;
}

export function saveSettings(db: DB, input: Partial<ShopSettings>): ShopSettings {
  const cur = getSettings(db);
  const next: ShopSettings = {
    name: input.name !== undefined ? text(input.name, 60, 'name', true) : cur.name,
    tagline: input.tagline !== undefined ? text(input.tagline, 100, 'tagline') : cur.tagline,
    description: input.description !== undefined ? text(input.description, 2000, 'description') : cur.description,
    logoEmoji: input.logoEmoji !== undefined ? text(input.logoEmoji, 8, 'logoEmoji') : cur.logoEmoji,
    accent: input.accent !== undefined ? (HEX.test(String(input.accent)) ? String(input.accent).toLowerCase() : cur.accent) : cur.accent,
    phone: input.phone !== undefined ? text(input.phone, 30, 'phone') : cur.phone,
    telegram: input.telegram !== undefined ? text(input.telegram, 40, 'telegram').replace(/^@/, '') : cur.telegram,
    address: input.address !== undefined ? text(input.address, 200, 'address') : cur.address,
    workHours: input.workHours !== undefined ? text(input.workHours, 100, 'workHours') : cur.workHours,
    deliveries: input.deliveries !== undefined ? parseDeliveries(input.deliveries) : cur.deliveries,
    payments: input.payments !== undefined ? parsePayments(input.payments) : cur.payments,
    freeDeliveryFrom: input.freeDeliveryFrom !== undefined ? money(input.freeDeliveryFrom, 'freeDeliveryFrom', true) : cur.freeDeliveryFrom,
    minOrder: input.minOrder !== undefined ? money(input.minOrder, 'minOrder')! : cur.minOrder,
  };
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run('shop', JSON.stringify(next));
  return next;
}

function parseDeliveries(v: unknown): DeliveryOption[] {
  if (!Array.isArray(v) || v.length === 0) throw new AppError(400, 'Нужен хотя бы один способ получения', 'deliveries');
  if (v.length > 8) throw new AppError(400, 'Не больше 8 способов получения', 'deliveries');
  const ids = new Set<string>();
  return v.map((d: any, i) => {
    let id = typeof d?.id === 'string' && /^[a-z0-9_-]{1,32}$/i.test(d.id) ? d.id : `d${i + 1}`;
    while (ids.has(id)) id += 'x';
    ids.add(id);
    return {
      id,
      title: text(d?.title, 60, 'deliveries', true),
      price: money(d?.price ?? 0, 'deliveries')!,
      needsAddress: Boolean(d?.needsAddress),
      note: text(d?.note, 100, 'deliveries'),
    };
  });
}

function parsePayments(v: unknown): string[] {
  if (!Array.isArray(v)) throw new AppError(400, 'Неверный список', 'payments');
  // «Картой онлайн» сервер добавляет сам, когда подключена оплата, — вручную его не сохраняем
  const list = [...new Set(v.map((s) => text(s, 60, 'payments')).filter((p) => p && p !== ONLINE_PAYMENT))];
  if (!list.length) throw new AppError(400, 'Нужен хотя бы один способ оплаты', 'payments');
  if (list.length > 6) throw new AppError(400, 'Не больше 6 способов оплаты', 'payments');
  return list;
}

// ---------- Категории ----------

export function listCategories(db: DB): Category[] {
  return db.prepare('SELECT id, title, emoji FROM categories ORDER BY sort, id').all() as unknown as Category[];
}

export function saveCategories(db: DB, input: unknown): Category[] {
  if (!Array.isArray(input) || input.length > 30) throw new AppError(400, 'Неверный список категорий', 'categories');
  return tx(db, () => {
    const existing = new Set(listCategories(db).map((c) => c.id));
    const keep = new Set<number>();
    input.forEach((c: any, i) => {
      const title = text(c?.title, 40, 'categories', true);
      const emoji = text(c?.emoji, 8, 'categories');
      const id = Number(c?.id);
      if (Number.isInteger(id) && existing.has(id)) {
        db.prepare('UPDATE categories SET title = ?, emoji = ?, sort = ? WHERE id = ?').run(title, emoji, i, id);
        keep.add(id);
      } else {
        const r = db.prepare('INSERT INTO categories (title, emoji, sort) VALUES (?, ?, ?)').run(title, emoji, i);
        keep.add(Number(r.lastInsertRowid));
      }
    });
    for (const id of existing) if (!keep.has(id)) db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    return listCategories(db);
  });
}

// ---------- Товары ----------

interface ProductRow {
  id: number; title: string; description: string; category_id: number | null; price: number;
  old_price: number | null; badge: string | null; active: number; created_at: string;
}

function hydrate(db: DB, rows: ProductRow[]): Product[] {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const marks = ids.map(() => '?').join(',');
  const variants = db.prepare(`SELECT id, product_id, size, color, hex, stock FROM variants WHERE deleted = 0 AND product_id IN (${marks}) ORDER BY sort, id`)
    .all(...ids) as unknown as (Variant & { product_id: number })[];
  const images = db.prepare(`SELECT id, product_id, color FROM images WHERE product_id IN (${marks}) ORDER BY sort, id`)
    .all(...ids) as unknown as { id: number; product_id: number; color: string }[];
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    description: r.description,
    categoryId: r.category_id,
    price: r.price,
    oldPrice: r.old_price,
    badge: r.badge,
    active: !!r.active,
    createdAt: r.created_at,
    images: images.filter((i) => i.product_id === r.id).map((i) => i.id),
    imageColors: images.filter((i) => i.product_id === r.id).map((i) => i.color),
    variants: variants.filter((v) => v.product_id === r.id).map(({ id, size, color, hex, stock }) => ({ id, size, color, hex: hex ?? null, stock })),
  }));
}

export function listProducts(db: DB, opts: { includeInactive?: boolean } = {}): Product[] {
  const rows = db.prepare(`SELECT * FROM products WHERE deleted = 0 ${opts.includeInactive ? '' : 'AND active = 1'} ORDER BY sort, id DESC`)
    .all() as unknown as ProductRow[];
  return hydrate(db, rows);
}

export function getProduct(db: DB, id: number): Product | null {
  const row = db.prepare('SELECT * FROM products WHERE id = ? AND deleted = 0').get(id) as ProductRow | undefined;
  return row ? hydrate(db, [row])[0] : null;
}

export function getShopData(db: DB): ShopData {
  return { settings: getSettings(db), categories: listCategories(db), products: listProducts(db) };
}

function parseProduct(db: DB, input: Partial<ProductInput>): ProductInput {
  const title = text(input.title, 80, 'title', true);
  const description = text(input.description, 3000, 'description');
  const price = money(input.price, 'price')!;
  if (price <= 0) throw new AppError(400, 'Цена должна быть больше нуля', 'price');
  const oldPrice = money(input.oldPrice, 'oldPrice', true);
  if (oldPrice !== null && oldPrice <= price) throw new AppError(400, 'Старая цена должна быть больше новой', 'oldPrice');
  let categoryId: number | null = input.categoryId == null ? null : Number(input.categoryId);
  if (categoryId !== null && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) categoryId = null;
  const badge = text(input.badge ?? '', 20, 'badge') || null;
  const rawVariants = Array.isArray(input.variants) ? input.variants : [];
  if (rawVariants.length > 60) throw new AppError(400, 'Слишком много вариантов', 'variants');
  const seen = new Set<string>();
  const variants = rawVariants.map((v: any) => {
    const size = text(v?.size, 20, 'variants');
    const color = text(v?.color, 30, 'variants');
    const key = `${size.toLowerCase()}|${color.toLowerCase()}`;
    if (seen.has(key)) throw new AppError(400, `Вариант «${[size, color].filter(Boolean).join(', ') || 'без размера'}» повторяется`, 'variants');
    seen.add(key);
    let stock: number | null = null;
    if (v?.stock !== null && v?.stock !== undefined && v?.stock !== '') {
      stock = Number(v.stock);
      if (!Number.isInteger(stock) || stock < 0 || stock > 100000) throw new AppError(400, 'Остаток — целое число от 0', 'variants');
    }
    const id = Number(v?.id);
    // Код цвета нужен только вместе с названием: «синий» покупатель прочитает, «#3f5d8a» — нет
    const hex = color && typeof v?.hex === 'string' && /^#[0-9a-f]{6}$/i.test(v.hex) ? v.hex.toLowerCase() : null;
    return { id: Number.isInteger(id) && id > 0 ? id : undefined, size, color, hex, stock };
  });
  if (!variants.length) variants.push({ id: undefined, size: '', color: '', hex: null, stock: null });
  return { title, description, price, oldPrice, categoryId, badge, active: input.active !== false, variants };
}

export function saveProduct(db: DB, id: number | null, input: Partial<ProductInput>): Product {
  const p = parseProduct(db, input);
  return tx(db, () => {
    let productId = id;
    if (productId === null) {
      const r = db.prepare(`INSERT INTO products (title, description, category_id, price, old_price, badge, active, sort)
        VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MIN(sort), 0) - 1 FROM products))`)
        .run(p.title, p.description, p.categoryId, p.price, p.oldPrice, p.badge, p.active ? 1 : 0);
      productId = Number(r.lastInsertRowid);
    } else {
      const r = db.prepare(`UPDATE products SET title = ?, description = ?, category_id = ?, price = ?, old_price = ?, badge = ?, active = ?
        WHERE id = ? AND deleted = 0`).run(p.title, p.description, p.categoryId, p.price, p.oldPrice, p.badge, p.active ? 1 : 0, productId);
      if (!r.changes) throw new AppError(404, 'Товар не найден');
    }
    const existing = new Set((db.prepare('SELECT id FROM variants WHERE product_id = ? AND deleted = 0').all(productId) as { id: number }[]).map((r) => r.id));
    const keep = new Set<number>();
    p.variants.forEach((v, i) => {
      if (v.id && existing.has(v.id)) {
        db.prepare('UPDATE variants SET size = ?, color = ?, hex = ?, stock = ?, sort = ? WHERE id = ?').run(v.size, v.color, v.hex ?? null, v.stock, i, v.id);
        keep.add(v.id);
      } else {
        db.prepare('INSERT INTO variants (product_id, size, color, hex, stock, sort) VALUES (?, ?, ?, ?, ?, ?)').run(productId, v.size, v.color, v.hex ?? null, v.stock, i);
      }
    });
    // Удалённые варианты помечаются, а не стираются: на них ссылаются старые заказы
    for (const vid of existing) if (!keep.has(vid)) db.prepare('UPDATE variants SET deleted = 1 WHERE id = ?').run(vid);
    // Порядок и цвета фото. Чужие фото не трогаются: условие product_id
    if (Array.isArray(input.photos)) {
      input.photos.slice(0, 20).forEach((ph: any, i) => {
        db.prepare('UPDATE images SET sort = ?, color = ? WHERE id = ? AND product_id = ?').run(i, photoColor(db, productId!, ph?.color), Number(ph?.id) || 0, productId);
      });
    }
    // Цвет убрали или переименовали — его фото становятся общими, а не пропадают
    db.prepare(`UPDATE images SET color = '' WHERE product_id = ? AND color <> ''
      AND color NOT IN (SELECT color FROM variants WHERE product_id = ? AND deleted = 0)`).run(productId, productId);
    return getProduct(db, productId!)!;
  });
}

export function deleteProduct(db: DB, id: number): void {
  const r = db.prepare('UPDATE products SET deleted = 1, active = 0 WHERE id = ? AND deleted = 0').run(id);
  if (!r.changes) throw new AppError(404, 'Товар не найден');
}

export function reorderProducts(db: DB, ids: unknown): void {
  if (!Array.isArray(ids)) throw new AppError(400, 'Неверный порядок');
  tx(db, () => ids.forEach((id, i) => db.prepare('UPDATE products SET sort = ? WHERE id = ?').run(i, Number(id))));
}
