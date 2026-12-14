import { expect, test, type Page } from '@playwright/test';

// Скрипт Telegram в тестах не нужен (и может быть недоступен) — отдаём пустой
test.beforeEach(async ({ page }) => {
  await page.route('https://telegram.org/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
});

/** Ошибки в консоли браузера — признак поломки, тест должен их ловить */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(m.text());
  });
  return errors;
}

const mainButton = (page: Page) => page.locator('.main-bar .btn');

async function asRole(page: Page, role: 'Покупатель' | 'Продавец') {
  await page.goto('/');
  await page.locator('.demo-switch button', { hasText: role }).click();
}

test('покупатель: каталог → товар → корзина → заказ с промокодом', async ({ page }) => {
  const errors = watchErrors(page);
  await asRole(page, 'Покупатель');
  await expect(page.locator('.shop-head h1')).toHaveText('Петля и лён');

  // Поиск и переход в карточку
  await page.getByPlaceholder('Поиск по каталогу').fill('шопер');
  await expect(page.locator('.card')).toHaveCount(1);
  await page.locator('.card').first().click();
  await expect(page.locator('.product-title')).toHaveText('Шопер с вышивкой');

  await mainButton(page).click();
  await expect(page.locator('.toast', { hasText: 'Добавлено в корзину' })).toBeVisible();
  await page.goto('/#/cart');
  await expect(page.locator('.tab-badge')).toHaveText('1');
  await mainButton(page).click();
  await expect(page).toHaveURL(/#\/checkout/);

  // Пустой телефон — заказ не уходит, ошибка у поля
  await page.locator('.checkout input[type=tel]').fill('');
  await mainButton(page).click();
  await expect(page.locator('.field.has-error .field-error').first()).toBeVisible();

  await page.locator('.checkout input[autocomplete=name]').fill('Тестовая Покупательница');
  await page.locator('.checkout input[type=tel]').fill('9021234567');

  // Неверный и верный промокод
  await page.getByText('У меня есть промокод').click();
  await page.locator('.input-code').fill('НЕТТАКОГО');
  await page.getByRole('button', { name: 'Применить' }).click();
  await expect(page.getByText('Такого промокода нет')).toBeVisible();
  await page.locator('.input-code').fill('лён10');
  await page.getByRole('button', { name: 'Применить' }).click();
  await expect(page.locator('.summary-discount')).toContainText('−180');
  await expect(mainButton(page)).toContainText('1 620');

  await mainButton(page).click();
  await expect(page.locator('.done h1')).toContainText('оформлен');
  const orderNo = (await page.locator('.done h1').innerText()).match(/№(\d+)/)![1];

  await page.getByRole('link', { name: 'Посмотреть заказ' }).click();
  await expect(page.locator('.summary-discount')).toContainText('ЛЁН10');
  await expect(page.locator('.timeline li.is-current')).toContainText('Заказ оформлен');

  // Отмена своего заказа
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Отменить заказ' }).click();
  await expect(page.locator('.timeline-cancelled')).toBeVisible();
  await page.goto('/#/orders');
  await expect(page.locator('.order-card', { hasText: `№${orderNo}` })).toContainText('Отменён');
  expect(errors).toEqual([]);
});

test('избранное: сердечко в карточке и фильтр в каталоге', async ({ page }) => {
  await asRole(page, 'Покупатель');
  await page.locator('.card').nth(1).click();
  const title = await page.locator('.product-title').innerText();
  await page.getByRole('button', { name: 'В избранное' }).click();
  await expect(page.getByRole('button', { name: 'Убрать из избранного' })).toBeVisible();
  await page.goto('/#/');
  await page.locator('.chip', { hasText: 'Избранное' }).click();
  await expect(page.locator('.card')).toHaveCount(1);
  await expect(page.locator('.card-title')).toHaveText(title);
  // Избранное переживает перезагрузку
  await page.reload();
  await expect(page.locator('.chip', { hasText: 'Избранное' })).toContainText('1');
});

test('продавец: заказ → подтверждение, заметка, история', async ({ page }) => {
  const errors = watchErrors(page);
  await asRole(page, 'Продавец');
  await expect(page.locator('.admin-head h1')).toBeVisible();
  await page.locator('.admin-nav a', { hasText: 'Заказы' }).click();
  await page.locator('.chip', { hasText: 'Новые' }).click();
  const first = page.locator('.admin-order').first();
  const no = (await first.locator('b').first().innerText()).replace('№', '');
  await first.click();
  await expect(page.locator('.page-header, header').first()).toContainText(`Заказ №${no}`);

  await page.getByRole('button', { name: 'Подтвердить' }).click();
  await expect(page.locator('.toast', { hasText: 'Статус обновлён' })).toBeVisible();
  await expect(page.locator('.history')).toContainText('Подтверждён');

  await page.getByPlaceholder(/Видна только вам/).fill('Трек 80081234567890');
  await page.getByRole('button', { name: 'Сохранить заметку' }).click();
  await expect(page.locator('.toast', { hasText: 'Заметка сохранена' })).toBeVisible();

  // Поиск по заказам находит заказ по заметке? Нет — по номеру
  await page.goto('/#/admin/orders');
  await page.locator('.chip', { hasText: 'Все' }).click();
  await page.getByPlaceholder('Имя, телефон, № или товар').fill(no);
  await expect(page.locator('.admin-order')).toHaveCount(1);
  await expect(page.locator('.admin-order-note')).toContainText('Трек');
  expect(errors).toEqual([]);
});

test('продавец: новый промокод сразу работает у покупателя', async ({ page }) => {
  await asRole(page, 'Продавец');
  await page.goto('/#/admin/marketing');
  await page.getByRole('button', { name: 'Новый' }).click();
  await page.locator('.promo-form .input-code').fill('E2E15');
  await page.locator('.promo-form input[inputmode=numeric]').first().fill('15');
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page.locator('.promo-row', { hasText: 'E2E15' })).toContainText('−15%');

  // Демо: настройки магазина только для просмотра
  await page.goto('/#/admin/settings');
  await expect(page.getByText('настройки только для просмотра')).toBeVisible();
  await expect(mainButton(page)).toBeDisabled();

  await asRole(page, 'Покупатель');
  await page.getByPlaceholder('Поиск по каталогу').fill('шопер');
  await page.locator('.card').first().click();
  await mainButton(page).click();
  await expect(page.locator('.toast', { hasText: 'Добавлено в корзину' })).toBeVisible();
  await page.goto('/#/checkout');
  await page.getByText('У меня есть промокод').click();
  await page.locator('.input-code').fill('e2e15');
  await page.getByRole('button', { name: 'Применить' }).click();
  await expect(page.locator('.promo-applied')).toContainText('E2E15');
});

test('скрытый товар: покупатель не видит, продавец видит предпросмотр', async ({ page }) => {
  await asRole(page, 'Продавец');
  // В демо товары витрины менять нельзя, а новый товар посетителя скрыт из общего каталога
  await page.goto('/#/admin/products/new');
  await page.getByPlaceholder('Например: Свитер из мериноса').fill('Мой тестовый шарф');
  await page.getByPlaceholder('3490').fill('2500');
  await mainButton(page).click();
  await expect(page.locator('.toast', { hasText: 'Товар добавлен' })).toBeVisible();
  await expect(page).toHaveURL(/products\/\d+/);
  const id = page.url().match(/products\/(\d+)/)![1];
  await page.goto(`/#/p/${id}`);
  await expect(page.locator('.preview-banner')).toContainText('скрыт');

  await asRole(page, 'Покупатель');
  await page.goto(`/#/p/${id}`);
  await expect(page.getByText('Товар не найден')).toBeVisible();
});

test('на широком экране демо открывается в рамке телефона', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.route('https://telegram.org/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  await page.goto('/');
  await expect(page.locator('.layout-demo .phone')).toBeVisible();
  const box = await page.locator('.phone').boundingBox();
  expect(box!.width).toBeLessThan(500);
  await page.close();
});

test('продавец выбирает цвет из палитры, покупатель видит образец цвета', async ({ page }) => {
  await asRole(page, 'Продавец');
  await page.goto('/#/admin/products/new');
  await page.getByPlaceholder('Например: Свитер из мериноса').fill('Шарф с палитрой');
  await page.getByPlaceholder('3490').fill('1900');
  // Два цвета: из палитры и с поправленным названием
  await page.getByRole('button', { name: 'Цвет', exact: true }).click();
  await page.getByRole('button', { name: 'Шалфей' }).click();
  await page.getByRole('button', { name: 'Готово' }).click();
  await page.getByRole('button', { name: 'Цвет', exact: true }).click();
  await page.getByRole('button', { name: 'Пыльная роза' }).click();
  await page.getByPlaceholder('Название цвета для покупателя').fill('Розовый закат');
  await page.getByRole('button', { name: 'Готово' }).click();
  await expect(page.locator('.color-chip', { hasText: 'Розовый закат' })).toBeVisible();
  await page.getByPlaceholder('S, M, L').fill('S, M');
  await page.getByRole('button', { name: 'Создать варианты' }).click();
  await expect(page.locator('.variant-row')).toHaveCount(4);
  await mainButton(page).click();
  await expect(page.locator('.toast', { hasText: 'Товар добавлен' })).toBeVisible();
  await expect(page).toHaveURL(/products\/\d+/);
  const id = page.url().match(/products\/(\d+)/)![1];

  await page.goto(`/#/p/${id}`);
  const swatch = page.getByRole('button', { name: 'Розовый закат' }).locator('span');
  await expect(swatch).toHaveCSS('background-color', 'rgb(217, 165, 160)');
  await page.getByRole('button', { name: 'Розовый закат' }).click();
  await expect(page.locator('.option-label').first()).toContainText('Розовый закат');
});

/** Настоящая картинка нужного цвета: редактор уменьшает фото через canvas, пустышка не подойдёт */
async function pngOf(page: Page, color: string): Promise<Buffer> {
  const b64 = await page.evaluate((c) => {
    const cv = document.createElement('canvas');
    cv.width = 40; cv.height = 50;
    const g = cv.getContext('2d')!;
    g.fillStyle = c;
    g.fillRect(0, 0, 40, 50);
    return cv.toDataURL('image/png').split(',')[1];
  }, color);
  return Buffer.from(b64, 'base64');
}

test('фото привязаны к цветам: выбрав цвет, покупатель видит его фото, а не «фото по номеру»', async ({ page }) => {
  const errors = watchErrors(page);
  await asRole(page, 'Продавец');
  await page.goto('/#/admin/products/new');
  await page.getByPlaceholder('Например: Свитер из мериноса').fill('Шарф с фото по цветам');
  await page.getByPlaceholder('3490').fill('1900');
  for (const c of ['Шалфей', 'Графит']) {
    await page.getByRole('button', { name: 'Цвет', exact: true }).click();
    await page.getByRole('button', { name: c }).click();
    await page.getByRole('button', { name: 'Готово' }).click();
  }
  // Цвета сразу дают строки вариантов — «Создать варианты» нужен только для размеров
  await expect(page.locator('.variant-row')).toHaveCount(2);
  await expect(page.locator('.photo-group')).toHaveCount(3);

  // Фото добавляются прямо в группу цвета
  const upload = async (button: string, color: string) => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: button, exact: true }).click();
    await (await chooser).setFiles({ name: `${color}.png`, mimeType: 'image/png', buffer: await pngOf(page, color) });
  };
  await upload('Добавить фото', '#eeeeee');
  await upload('Добавить фото: Графит', '#55555c');
  await upload('Добавить фото: Шалфей', '#a3b18a');
  await expect(page.locator('.photo-cell')).toHaveCount(3);
  await expect(page.locator('.photo-group').nth(0).locator('.photo-cell')).toHaveCount(1);
  await mainButton(page).click();
  await expect(page.locator('.toast', { hasText: 'Товар добавлен' })).toBeVisible();
  await expect(page).toHaveURL(/products\/\d+/);
  const id = page.url().match(/products\/(\d+)/)![1];

  // После сохранения фото по своим группам: шалфей, графит, общие; обложка — первое фото первого цвета
  await expect(page.locator('.photo-cell img')).toHaveCount(3);
  const group = (i: number) => page.locator('.photo-group').nth(i).locator('.photo-cell img');
  const sage = await group(0).getAttribute('src');
  const graphite = await group(1).getAttribute('src');
  const common = await group(2).getAttribute('src');
  expect(new Set([sage, graphite, common]).size).toBe(3);
  await expect(page.locator('.photo-group').nth(0).locator('.photo-main')).toHaveText('Обложка');


  await page.goto(`/#/p/${id}`);
  const slides = page.locator('.gallery-slide img');
  // Сначала выбран шалфей: его фото и общее
  await expect(page.locator('.option-label').first()).toContainText('Шалфей');
  await expect(slides).toHaveCount(2);
  await expect(slides.nth(0)).toHaveAttribute('src', sage!);
  await expect(slides.nth(1)).toHaveAttribute('src', common!);
  // Цвет выбирается кружком, а галерея меняется на фото этого цвета
  await expect(page.locator('.swatch')).toHaveCount(2);
  // Графит: его фото и общее, фото шалфея нет
  await page.getByRole('button', { name: 'Графит' }).click();
  await expect(slides).toHaveCount(2);
  await expect(slides.nth(0)).toHaveAttribute('src', graphite!);
  await expect(slides.nth(1)).toHaveAttribute('src', common!);
  await expect(page.locator(`.gallery-slide img[src="${sage}"]`)).toHaveCount(0);
  expect(errors).toEqual([]);
});
