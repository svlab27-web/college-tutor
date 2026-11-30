// Фильтр личных данных (#65) — чистая функция, без базы.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileDict, iinValid, luhnValid, piiReason, redactPii } from '../api/_lib/pii';

const dict = compileDict({
  names: ['Сейтжанова Айгерим Маратовна', 'Иванов Петр', 'Әлиев Нұрлан', 'Ким Вера', 'Королёв Илья'],
  groups: ['ИС-21', 'ПО 22к'],
});

// ── блокируем: вопрос не отправляется ──
const blocked: [string, string][] = [
  ['мой телефон +7 701 123 45 67, напишите', 'phone'],
  ['звоните 8(707)1234567', 'phone'],
  ['87011234567', 'phone'],
  ['почта aigerim.s@mail.kz', 'email'],
  ['мой ИИН 050312600123', 'iin'],
  ['карта 4400 4301 2345 6789', 'card'],
  ['4400430123456789', 'card'],
  ['паспорт N12345678', 'document'],
  ['удостоверение личности № 045612345', 'document'],
  ['ул. Абая 15', 'address'],
  ['улица Сатпаева, дом 30', 'address'],
  ['Абая көшесі 15', 'address'],
  ['Сейтжанова не понимает цикл', 'name'],
  ['спросите у Сейтжановой', 'name'],
  ['Иванову не засчитали', 'name'],
  ['Әлиев сказал, что так можно', 'name'],
  ['Королев опять не пришёл', 'name'],
];
for (const [text, kind] of blocked) {
  test(`блок: ${text}`, () => {
    const r = redactPii(text, dict);
    assert.ok(r.block.includes(kind as never), `ожидали ${kind}, получили ${r.block.join(',') || 'ничего'}`);
  });
}

// ── заменяем и отправляем ──
const replaced: [string, string, string][] = [
  ['мне 16 лет, можно проще?', '[возраст], можно проще?', 'age'],
  ['Мне уже 17 лет и я не понял', '[возраст] и я не понял', 'age'],
  ['мен 16 жастамын, түсінбедім', 'мен [возраст], түсінбедім', 'age'],
  ['в нашей группе это не объясняли', 'в [группа] это не объясняли', 'group'],
  ['я из группы программистов', '[группа] программистов', 'group'],
  ['у нас в группе ИС-21 никто не понял', 'у нас в [группа] никто не понял', 'group'],
  ['біздің топ түсінбеді', '[группа] түсінбеді', 'group'],
  ['мы из ис-21, что такое цикл?', 'мы из [группа], что такое цикл?', 'group'],
  ['мы из ПО22к', 'мы из [группа]', 'group'],
  ['мне 16 лет, в нашей группе не поняли', '[возраст], в [группа] не поняли', 'age,group'],
];
for (const [text, out, kinds] of replaced) {
  test(`замена: ${text}`, () => {
    const r = redactPii(text, dict);
    assert.deepEqual(r.block, [], `не должно блокироваться: ${r.block.join(',')}`);
    assert.equal(r.text, out);
    assert.equal(r.replaced.join(','), kinds);
  });
}

// ── пропускаем как есть ──
const allowed = [
  "почему int('5.5') даёт ошибку?",
  'сумма 1 700 ₸ или 1700?',
  'почему цикл бесконечный',
  'while i < 10: i += 1 — где ошибка?',
  'площадь 10,5 м² — это ответ?',
  'группа из 3 человек делит 1500 тенге',
  'как сделать группировку по ключу?',
  'мне 2 раза объяснили, но не понял',
  'нашли группу чисел больше 100',
  'может группировать через словарь?',
  'Вера купила 3 тетради — как посчитать сдачу?',
  'print(12 * 4 + 7) выводит 55',
  'x = 123456789012345 — почему так много цифр',
  'что значит граничное значение?',
  'Петр I — это про что?',
  'Айгерим из задачи купила 2 билета — как посчитать?',
  'я живу в общежитии и не успеваю',
  'я живу в Алматы, это важно для задачи про время?',
  'число 050312600124 делится на 3?',
  'почему 4400430123456780 % 7 даёт такой остаток',
];
for (const text of allowed) {
  test(`пропуск: ${text}`, () => {
    const r = redactPii(text, dict);
    assert.deepEqual(r.block, []);
    assert.deepEqual(r.replaced, []);
    assert.equal(r.text, text);
  });
}

test('ИИН: контрольная цифра', () => {
  assert.equal(iinValid('050312600123'), true);
  assert.equal(iinValid('050312600124'), false);
  assert.equal(iinValid('12345'), false);
});

test('карта: алгоритм Луна', () => {
  assert.equal(luhnValid('4400430123456789'), true);
  assert.equal(luhnValid('4400430123456780'), false);
});

test('без словаря работают шаблоны', () => {
  assert.deepEqual(redactPii('+7 777 000 11 22').block, ['phone']);
  assert.deepEqual(redactPii('Сейтжанова').block, []);
});

test('блок и замена вместе: блок главнее, текст всё равно с заменами', () => {
  const r = redactPii('мне 16 лет, мой телефон 87011234567', dict);
  assert.deepEqual(r.block, ['phone']);
  assert.deepEqual(r.replaced, ['age']);
  assert.ok(r.text.startsWith('[возраст]'));
});

test('причина для журнала — только виды, по алфавиту, без текста', () => {
  assert.equal(piiReason(['phone', 'email']), 'pii:email,phone');
});

test('пустой словарь не ломает проверку', () => {
  const empty = compileDict({ names: [], groups: [] });
  assert.deepEqual(redactPii('обычный вопрос', empty), { block: [], replaced: [], text: 'обычный вопрос' });
});

test('повторный вызов с тем же словарём даёт тот же результат (нет залипания lastIndex)', () => {
  const a = redactPii('мы из ис-21', dict);
  const b = redactPii('мы из ис-21', dict);
  assert.deepEqual(a, b);
});
