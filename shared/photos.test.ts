import { test } from 'node:test';
import assert from 'node:assert/strict';
import { photosForColor } from './photos.ts';

test('фото по цвету: сначала фото цвета, потом общие; чужие цвета не показываются', () => {
  const images = [1, 2, 3, 4, 5];
  const colors = ['Синий', '', 'Красный', 'Синий', ''];
  assert.deepEqual(photosForColor(images, colors, ''), [1, 2, 3, 4, 5], 'цвет не выбран — все фото');
  assert.deepEqual(photosForColor(images, colors, 'Синий'), [1, 4, 2, 5]);
  assert.deepEqual(photosForColor(images, colors, 'Красный'), [3, 2, 5]);
  assert.deepEqual(photosForColor(images, colors, 'Зелёный'), [2, 5], 'у цвета нет своих фото — общие');
  assert.deepEqual(photosForColor([7, 8], ['Синий', 'Красный'], 'Зелёный'), [7, 8], 'нет ни своих, ни общих — все');
  assert.deepEqual(photosForColor([7, 8], [], 'Синий'), [7, 8], 'фото не привязаны — порядок продавца, без угадывания по номеру');
});
