import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatPhoneInput, nameError, normalizePhone, phoneError, validateOrderInput } from './validate.ts';
import { deliveryPrice, formatPrice, plural } from './money.ts';

test('телефон: разные способы записи приводятся к одному виду', () => {
  for (const raw of ['89021234567', '+7 902 123-45-67', '+7 (902) 123-45-67', '9021234567', '7 902 1234567']) {
    assert.equal(normalizePhone(raw), '+79021234567', raw);
  }
  assert.equal(normalizePhone('8123456789'), '+78123456789'); // Петербург без восьмёрки
});

test('телефон: понятные ошибки', () => {
  assert.equal(phoneError(''), 'Укажите номер телефона');
  assert.equal(phoneError('+7 902 123'), 'Не хватает цифр');
  assert.equal(phoneError('+7 902 123 45 67 8'), 'Слишком много цифр');
  assert.equal(phoneError('+7 (123) 456-78-90'), 'Такого кода нет в России');
  assert.equal(phoneError('+7 (902) 123-45-67'), null);
});

test('телефон: маска ввода', () => {
  assert.equal(formatPhoneInput('8'), '+7');
  assert.equal(formatPhoneInput('89'), '+7 (9');
  assert.equal(formatPhoneInput('8902123'), '+7 (902) 123');
  assert.equal(formatPhoneInput('89021234567'), '+7 (902) 123-45-67');
  assert.equal(formatPhoneInput('+7 (902) 123-45-67999'), '+7 (902) 123-45-67');
});

test('имя', () => {
  assert.equal(nameError('Анна'), null);
  assert.equal(nameError('Анна-Мария Иванова'), null);
  assert.ok(nameError(''));
  assert.ok(nameError('А'));
  assert.ok(nameError('<script>'));
  assert.ok(nameError('Вася 89021234567'));
});

const settings = {
  deliveries: [
    { id: 'pickup', title: 'Самовывоз', price: 0, needsAddress: false, note: '' },
    { id: 'post', title: 'Почта', price: 400, needsAddress: true, note: '' },
  ],
  payments: ['Наличные'],
};

test('заказ: проверка формы и объединение одинаковых позиций', () => {
  const r = validateOrderInput({
    name: '  Анна  ', phone: '8 902 123 45 67', deliveryId: 'pickup', address: 'не нужен', comment: '', payment: 'Наличные',
    items: [{ variantId: 1, qty: 1 }, { variantId: 1, qty: 2 }, { variantId: 2, qty: 1 }],
  }, settings);
  assert.ok(r.ok);
  assert.deepEqual(r.value.items, [{ variantId: 1, qty: 3 }, { variantId: 2, qty: 1 }]);
  assert.equal(r.value.name, 'Анна');
  assert.equal(r.value.phone, '+79021234567');
  assert.equal(r.value.address, '', 'адрес для самовывоза не сохраняется');
});

test('заказ: ошибки по полям', () => {
  const r = validateOrderInput({ name: '', phone: '123', deliveryId: 'post', address: '', payment: 'Биткоин', items: [] }, settings);
  assert.ok(!r.ok);
  assert.deepEqual(Object.keys(r.errors).sort(), ['address', 'items', 'name', 'payment', 'phone']);
  const bad = validateOrderInput({ name: 'Анна', phone: '89021234567', deliveryId: 'pickup', payment: 'Наличные', items: [{ variantId: 1, qty: 50 }] }, settings);
  assert.ok(!bad.ok && bad.errors.items);
  const neg = validateOrderInput({ name: 'Анна', phone: '89021234567', deliveryId: 'pickup', payment: 'Наличные', items: [{ variantId: 1, qty: -1 }] }, settings);
  assert.ok(!neg.ok && neg.errors.items);
});

test('деньги', () => {
  assert.equal(formatPrice(12490), '12 490 ₽');
  assert.equal(plural(1, 'товар', 'товара', 'товаров'), 'товар');
  assert.equal(plural(3, 'товар', 'товара', 'товаров'), 'товара');
  assert.equal(plural(11, 'товар', 'товара', 'товаров'), 'товаров');
  assert.equal(plural(22, 'товар', 'товара', 'товаров'), 'товара');
  const post = settings.deliveries[1];
  assert.equal(deliveryPrice(post, 5000, { freeDeliveryFrom: 7000 }), 400);
  assert.equal(deliveryPrice(post, 7000, { freeDeliveryFrom: 7000 }), 0);
  assert.equal(deliveryPrice(post, 9000, { freeDeliveryFrom: null }), 400);
});
