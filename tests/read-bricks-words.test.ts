// Курс чтения: на экранах «кирпичики», не «кубики» (Брик — brick, «кирпичик»; Светлана 12.12).
// Запуск записи в try: в старых WebView на Android MediaRecorder или start() бросают ошибку (Эльвира 12.12).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');

test('на экранах курса чтения «кирпичики»: слова «кубик» вне комментариев нет', () => {
  const screen = learn.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
  assert.doesNotMatch(screen, /[Кк]убик/);
  for (const t of ['Дом из кирпичиков', 'Нажмите на кирпичик или слово', 'сравните со своими кирпичиками',
    'Нажимайте кирпичики внизу', 'Сначала поставьте кирпичики', 'Поменяйте кирпичики местами']) assert.ok(learn.includes(t), t);
});

test('запись: ошибка запуска MediaRecorder освобождает микрофон и кнопку', () => {
  assert.match(learn, /try\{mr=new MediaRecorder\(st\);/);
  assert.match(learn, /mr\.start\(\);tk=setInterval\([^\n]*?\}catch\(e\)\{clearInterval\(tk\);st\.getTracks\(\)\.forEach\(t=>t\.stop\(\)\);x\.recing=false;if\(rdHere\(s\)\)lesson\(\);say\(R\.noMic\);return\}/);
});
