// Фото товаров хранятся прямо в базе: так их не потерять при переезде, и они попадают в резервные копии.
import { AppError, tx, type DB } from './db.ts';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGES_PER_PRODUCT = 10;

/** Тип файла определяется по содержимому, а не по имени или заголовку запроса. */
export function sniffImage(buf: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  const ascii = (a: number, b: number) => String.fromCharCode(...buf.subarray(a, b));
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export function addImage(db: DB, productId: number, data: Uint8Array, opts: { trusted?: boolean; mime?: string } = {}): number {
  if (data.length > MAX_IMAGE_BYTES) throw new AppError(413, 'Фото больше 5 МБ');
  const mime = opts.trusted && opts.mime ? opts.mime : sniffImage(data);
  if (!mime) throw new AppError(415, 'Нужно фото в формате JPG, PNG или WebP');
  return tx(db, () => {
    if (!db.prepare('SELECT 1 FROM products WHERE id = ? AND deleted = 0').get(productId)) throw new AppError(404, 'Товар не найден');
    const { n, maxSort } = db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(sort), -1) AS maxSort FROM images WHERE product_id = ?')
      .get(productId) as { n: number; maxSort: number };
    if (n >= MAX_IMAGES_PER_PRODUCT) throw new AppError(400, `Не больше ${MAX_IMAGES_PER_PRODUCT} фото у товара`);
    const r = db.prepare('INSERT INTO images (product_id, sort, mime, data) VALUES (?, ?, ?, ?)').run(productId, maxSort + 1, mime, data);
    return Number(r.lastInsertRowid);
  });
}

export function getImage(db: DB, id: number): { mime: string; data: Uint8Array } | null {
  return (db.prepare('SELECT mime, data FROM images WHERE id = ?').get(id) as { mime: string; data: Uint8Array } | undefined) ?? null;
}

export function deleteImage(db: DB, id: number): void {
  const r = db.prepare('DELETE FROM images WHERE id = ?').run(id);
  if (!r.changes) throw new AppError(404, 'Фото не найдено');
}

export function reorderImages(db: DB, productId: number, ids: unknown): void {
  if (!Array.isArray(ids)) throw new AppError(400, 'Неверный порядок');
  tx(db, () => ids.forEach((id, i) => db.prepare('UPDATE images SET sort = ? WHERE id = ? AND product_id = ?').run(i, Number(id), productId)));
}
