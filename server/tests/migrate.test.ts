import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, migrate } from '../src/db.ts';

test('миграции: база первой версии обновляется без потери данных', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATIONS[0]);
  db.exec("INSERT INTO orders (customer_name, phone, delivery_id, delivery_title, delivery_price, payment, items_total, total) VALUES ('Анна', '+79021234567', 'pickup', 'Самовывоз', 0, 'Нал', 100, 100)");
  migrate(db);
  const v = (db.prepare('PRAGMA user_version').get() as any).user_version;
  assert.equal(v, MIGRATIONS.length);
  const row = db.prepare('SELECT customer_name, discount, seller_note, paid_at FROM orders').get() as any;
  assert.deepEqual({ ...row }, { customer_name: 'Анна', discount: 0, seller_note: '', paid_at: null });
  // Повторный запуск ничего не ломает
  migrate(db);
  assert.equal((db.prepare('PRAGMA user_version').get() as any).user_version, MIGRATIONS.length);
});
