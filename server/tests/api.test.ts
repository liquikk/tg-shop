import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signInitData, verifyInitData } from '../src/auth.ts';
import { BOT_TOKEN, makeCtx, orderBody, seedShop, startServer } from './helpers.ts';

const tma = (id: number, extra: Record<string, string> = {}) =>
  'tma ' + signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id, first_name: 'Анна', username: 'anna' }), ...extra }, BOT_TOKEN);

test('подпись Telegram: настоящая принимается, подделка — нет', () => {
  const now = Math.floor(Date.now() / 1000);
  const good = signInitData({ auth_date: String(now), user: JSON.stringify({ id: 7, first_name: 'A' }), query_id: 'x' }, BOT_TOKEN);
  assert.equal(verifyInitData(good, BOT_TOKEN, 3600)?.id, 7);
  assert.equal(verifyInitData(good, 'другой:токен', 3600), null);
  const tampered = good.replace(encodeURIComponent('"id":7'), encodeURIComponent('"id":8'));
  assert.notEqual(tampered, good);
  assert.equal(verifyInitData(tampered, BOT_TOKEN, 3600), null);
  const old = signInitData({ auth_date: String(now - 7200), user: JSON.stringify({ id: 7, first_name: 'A' }) }, BOT_TOKEN);
  assert.equal(verifyInitData(old, BOT_TOKEN, 3600), null, 'устаревшая подпись');
  assert.equal(verifyInitData('', BOT_TOKEN, 3600), null);
  assert.equal(verifyInitData('hash=zz', BOT_TOKEN, 3600), null);
});

test('каталог открыт всем, заказ — только из Telegram', async () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  const s = await startServer(ctx);
  try {
    const shop = await s.call('GET', '/api/shop');
    assert.equal(shop.status, 200);
    assert.equal(shop.json.products.length, 2);
    const anon = await s.call('POST', '/api/orders', { body: orderBody([{ variantId: socks.variants[0].id, qty: 1 }]) });
    assert.equal(anon.status, 401);
    const ok = await s.call('POST', '/api/orders', { auth: tma(42), body: orderBody([{ variantId: socks.variants[0].id, qty: 1 }]) });
    assert.equal(ok.status, 201);
    assert.equal(ok.json.userId, 42);
    assert.equal(ok.json.username, 'anna');
    const mine = await s.call('GET', '/api/orders/my', { auth: tma(42) });
    assert.equal(mine.json.length, 1);
    const other = await s.call('GET', `/api/orders/my/${ok.json.id}`, { auth: tma(43) });
    assert.equal(other.status, 404, 'чужой заказ не виден');
  } finally {
    await s.close();
  }
});

test('демо-вход работает только в демо-режиме', async () => {
  const ctx = makeCtx({ demo: false });
  seedShop(ctx);
  const s = await startServer(ctx);
  try {
    assert.equal((await s.call('GET', '/api/me', { auth: 'demo seller' })).status, 401);
    assert.equal((await s.call('GET', '/api/admin/stats', { auth: 'demo seller' })).status, 401);
  } finally {
    await s.close();
  }
  const demo = makeCtx({ demo: true });
  seedShop(demo);
  const d = await startServer(demo);
  try {
    assert.equal((await d.call('GET', '/api/me', { auth: 'demo seller' })).json.isAdmin, true);
    assert.equal((await d.call('GET', '/api/me', { auth: 'demo customer' })).json.isAdmin, false);
  } finally {
    await d.close();
  }
});

test('админка закрыта для покупателей', async () => {
  const ctx = makeCtx({ adminIds: [1] });
  const { sweater } = seedShop(ctx);
  const s = await startServer(ctx);
  try {
    for (const [m, p] of [['GET', '/api/admin/orders'], ['GET', '/api/admin/stats'], ['PUT', `/api/admin/products/${sweater.id}`], ['DELETE', `/api/admin/products/${sweater.id}`]] as const) {
      assert.equal((await s.call(m, p, { auth: tma(42), body: m === 'PUT' ? {} : undefined })).status, 403, `${m} ${p}`);
    }
    assert.equal((await s.call('GET', '/api/admin/stats', { auth: tma(1) })).status, 200);
  } finally {
    await s.close();
  }
});

test('продавец меняет товар, статус заказа и настройки', async () => {
  const ctx = makeCtx({ adminIds: [1] });
  const { sweater, socks } = seedShop(ctx);
  const s = await startServer(ctx);
  const admin = tma(1);
  try {
    const order = (await s.call('POST', '/api/orders', { auth: tma(42), body: orderBody([{ variantId: socks.variants[0].id, qty: 1 }]) })).json;
    const upd = await s.call('PATCH', `/api/admin/orders/${order.id}`, { auth: admin, body: { status: 'confirmed' } });
    assert.equal(upd.json.status, 'confirmed');
    // Уведомления продавцу и покупателю легли в очередь
    const queued = ctx.db.prepare('SELECT chat_id FROM outbox ORDER BY id').all().map((r: any) => r.chat_id);
    assert.deepEqual(queued, [1, 42, 42]);

    const edited = await s.call('PUT', `/api/admin/products/${sweater.id}`, {
      auth: admin,
      body: { title: 'Свитер 2', price: 5500, oldPrice: null, categoryId: null, badge: 'Хит', active: true, description: 'Тёплый',
        variants: [{ id: sweater.variants[0].id, size: 'S', color: 'Белый', stock: 5 }, { size: 'L', color: 'Белый', stock: 1 }] },
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.json.price, 5500);
    assert.deepEqual(edited.json.variants.map((v: any) => [v.size, v.stock]), [['S', 5], ['L', 1]]);
    assert.equal(edited.json.variants[0].id, sweater.variants[0].id, 'id варианта сохраняется');

    const dup = await s.call('PUT', `/api/admin/products/${sweater.id}`, {
      auth: admin, body: { title: 'X', price: 100, variants: [{ size: 'S', color: '' }, { size: 's', color: '' }] },
    });
    assert.equal(dup.status, 400);

    const settings = await s.call('PUT', '/api/admin/settings', { auth: admin, body: { name: 'Новое имя', accent: 'red', payments: ['Карта'] } });
    assert.equal(settings.json.name, 'Новое имя');
    assert.equal(settings.json.accent, '#c2603f', 'неверный цвет игнорируется');
    assert.deepEqual(settings.json.payments, ['Карта']);

    const del = await s.call('DELETE', `/api/admin/products/${sweater.id}`, { auth: admin });
    assert.equal(del.status, 204);
    assert.equal((await s.call('GET', '/api/shop')).json.products.length, 1);
  } finally {
    await s.close();
  }
});

test('фото: проверка по содержимому файла', async () => {
  const ctx = makeCtx({ adminIds: [1] });
  const { sweater } = seedShop(ctx);
  const s = await startServer(ctx);
  try {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);
    const ok = await s.call('POST', `/api/admin/products/${sweater.id}/images`, { auth: tma(1), raw: png, type: 'image/png' });
    assert.equal(ok.status, 201);
    const img = await s.call('GET', `/api/images/${ok.json.id}`);
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.match(img.headers.get('content-security-policy') || '', /sandbox/);
    const html = new TextEncoder().encode('<html><script>alert(1)</script></html>');
    const bad = await s.call('POST', `/api/admin/products/${sweater.id}/images`, { auth: tma(1), raw: html, type: 'image/png' });
    assert.equal(bad.status, 415);
  } finally {
    await s.close();
  }
});

test('защита: ловушка для ботов, чужой сайт, частота заказов', async () => {
  const ctx = makeCtx();
  const { socks } = seedShop(ctx);
  const s = await startServer(ctx);
  const item = [{ variantId: socks.variants[0].id, qty: 1 }];
  try {
    assert.equal((await s.call('POST', '/api/orders', { auth: tma(50), body: orderBody(item, { website: 'http://spam' }) })).status, 400);
    assert.equal((await s.call('POST', '/api/orders', { auth: tma(50), body: orderBody(item), headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    const codes = [];
    for (let i = 0; i < 6; i++) {
      codes.push((await s.call('POST', '/api/orders', { auth: tma(51), body: orderBody(item) })).status);
      ctx.db.prepare("UPDATE orders SET status = 'confirmed'").run(); // лимит открытых заказов проверяется отдельно
    }
    assert.deepEqual(codes, [201, 201, 201, 201, 201, 429]);
    const form = await s.call('POST', '/api/orders', { auth: tma(52), raw: new TextEncoder().encode('name=x'), type: 'text/plain' });
    assert.equal(form.status, 415);
  } finally {
    await s.close();
  }
});

test('выгрузка CSV экранирует формулы', async () => {
  const ctx = makeCtx({ adminIds: [1] });
  const { socks } = seedShop(ctx);
  const s = await startServer(ctx);
  try {
    await s.call('POST', '/api/orders', { auth: tma(42), body: orderBody([{ variantId: socks.variants[0].id, qty: 1 }], { comment: '=HYPERLINK("x")', address: '' }) });
    ctx.db.prepare("UPDATE orders SET customer_name = '=cmd|calc'").run();
    const csv = await s.call('GET', '/api/admin/orders.csv', { auth: tma(1) });
    assert.equal(csv.status, 200);
    assert.match(csv.text, /"'=cmd\|calc"/);
    assert.doesNotMatch(csv.text, /;"=cmd/);
  } finally {
    await s.close();
  }
});
