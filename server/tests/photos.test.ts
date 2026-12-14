import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resetDemo } from '../src/demo.ts';
import { makeCtx, orderBody, seedShop, startServer, tma } from './helpers.ts';

const png = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, n]);

test('новое фото никогда не получает id удалённого или прежнего — иначе браузер покажет старое фото из кеша', async () => {
  const ctx = makeCtx({ adminIds: [1] });
  const { sweater } = seedShop(ctx);
  const s = await startServer(ctx);
  try {
    const up = async (n: number) => (await s.call('POST', `/api/admin/products/${sweater.id}/images`, { auth: tma(1), raw: png(n), type: 'image/png' })).json.id as number;
    const seen = new Set<number>();
    for (let i = 0; i < 8; i++) {
      // Загрузить и сразу удалить: раньше следующее фото получало тот же id
      const id = await up(i);
      assert.ok(!seen.has(id), `id ${id} повторился`);
      seen.add(id);
      const img = await s.call('GET', `/api/images/${id}`);
      assert.equal(img.headers.get('cache-control'), 'public, max-age=31536000, immutable');
      assert.equal((await s.call('DELETE', `/api/admin/images/${id}`, { auth: tma(1) })).status, 204);
    }
  } finally {
    await s.close();
  }

  // Демо пересоздаёт базу при каждом перезапуске — id фото тоже должны быть новыми
  const demo = makeCtx({ demo: true });
  resetDemo(demo.db);
  const before = new Set((demo.db.prepare('SELECT id FROM images').all() as { id: number }[]).map((r) => r.id));
  resetDemo(demo.db);
  const after = (demo.db.prepare('SELECT id FROM images').all() as { id: number }[]).map((r) => r.id);
  assert.equal(after.filter((id) => before.has(id)).length, 0);
});

test('фото привязываются к цветам: загрузка, сохранение товара, удаление цвета, миниатюра в заказе', async () => {
  const ctx = makeCtx({ adminIds: [1] });
  const { sweater } = seedShop(ctx);
  const s = await startServer(ctx);
  const admin = { auth: tma(1) };
  try {
    const p = (await s.call('POST', '/api/admin/products', { ...admin, body: {
      title: 'Шарф', price: 2000, active: true, variants: [{ size: '', color: 'Синий', stock: 5 }, { size: '', color: 'Красный', stock: 5 }],
    } })).json;
    const up = async (n: number, color?: string) =>
      (await s.call('POST', `/api/admin/products/${p.id}/images${color !== undefined ? `?color=${encodeURIComponent(color)}` : ''}`, { ...admin, raw: png(n), type: 'image/png' })).json.id as number;
    const red = await up(1, 'Красный');
    const common = await up(2);
    const blue = await up(3, 'Синий');
    const unknown = await up(4, 'Зелёный'); // такого цвета у товара нет — фото общее

    let got = (await s.call('GET', `/api/admin/products/${p.id}`, admin)).json;
    assert.deepEqual(got.images, [red, common, blue, unknown]);
    assert.deepEqual(got.imageColors, ['Красный', '', 'Синий', '']);
    // Покупатель тоже получает цвета фото
    assert.deepEqual((await s.call('GET', '/api/shop')).json.products.find((x: any) => x.id === p.id).imageColors, ['Красный', '', 'Синий', '']);

    // Сохранение товара: новый порядок и цвета; чужое фото (другого товара) не меняется
    const foreign = (await s.call('POST', `/api/admin/products/${sweater.id}/images`, { ...admin, raw: png(9), type: 'image/png' })).json.id;
    got = (await s.call('PUT', `/api/admin/products/${p.id}`, { ...admin, body: {
      ...p, variants: got.variants,
      photos: [{ id: blue, color: 'Синий' }, { id: unknown, color: 'Синий' }, { id: red, color: 'Красный' }, { id: common, color: '' }, { id: foreign, color: 'Синий' }],
    } })).json;
    assert.deepEqual(got.images, [blue, unknown, red, common]);
    assert.deepEqual(got.imageColors, ['Синий', 'Синий', 'Красный', '']);
    const sw = (await s.call('GET', `/api/admin/products/${sweater.id}`, admin)).json;
    assert.deepEqual(sw.images, [foreign]);
    assert.deepEqual(sw.imageColors, ['']);

    // Миниатюра в заказе — фото выбранного цвета
    const redVariant = got.variants.find((v: any) => v.color === 'Красный');
    const order = await s.call('POST', '/api/orders', { auth: tma(10), body: orderBody([{ variantId: redVariant.id, qty: 1 }]) });
    assert.equal(order.status, 201);
    assert.equal(order.json.items[0].imageId, red);

    // Цвет убрали из товара — его фото становятся общими, а не пропадают
    got = (await s.call('PUT', `/api/admin/products/${p.id}`, { ...admin, body: { ...p, variants: got.variants.filter((v: any) => v.color !== 'Синий') } })).json;
    assert.deepEqual(got.images, [blue, unknown, red, common]);
    assert.deepEqual(got.imageColors, ['', '', 'Красный', '']);
  } finally {
    await s.close();
  }
});

test('демо-товары: фото каждого цвета привязаны к своему цвету', () => {
  const ctx = makeCtx({ demo: true });
  resetDemo(ctx.db);
  const rows = ctx.db.prepare(`SELECT p.title, i.color FROM images i JOIN products p ON p.id = i.product_id`).all() as { title: string; color: string }[];
  assert.ok(rows.length > 0);
  const multi = ctx.db.prepare(`SELECT product_id FROM variants WHERE color <> '' GROUP BY product_id HAVING COUNT(DISTINCT color) > 1`).all();
  assert.ok(multi.length > 0);
  assert.ok(rows.some((r) => r.color), 'у многоцветных товаров фото с цветом');
});
