// Кабинет автора, курс чтения: «Трудное» (разбор кабинета Эльвиры 12.12, п. 1) — звуки и слова, где участник сам нажал
// «✗ Ошибся». Сервер (hardOf, readItemsOf) считает серии с ошибкой по тексту карточки во всех шагах и уроках; кабинет
// показывает метки в карточке участника и сводку «Трудное у потока». Без базы: функции сервера и вынутые функции кабинета.
// Слова выдуманные.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { hardOf, readItemsOf } from '../api/_lib/routes/progress';

const teacher = readFileSync(resolve(__dirname, '..', '..', 'app', 'teacher.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const fnSrc = (name: string) => {
  const at = teacher.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  let i = teacher.indexOf('{', at), depth = 0;
  for (; i < teacher.length; i++) {
    if (teacher[i] === '{') depth++;
    else if (teacher[i] === '}' && --depth === 0) break;
  }
  return teacher.slice(at, i + 1);
};
const constSrc = (name: string) => { const m = new RegExp(`const ${name}=[^\\n]*`).exec(teacher); assert.ok(m, name); return m[0]; };
const TMsrc = (() => { const at = teacher.indexOf('const TM={'); const end = teacher.indexOf('}[lang];', at); return teacher.slice(at, end + 8); })();

function cab(lang = 'ru'): Any {
  const ctx: Any = { lang };
  vm.runInNewContext(`${fnSrc('plural')}\n${constSrc('esc')}\n${TMsrc}\n${constSrc('hardChip')}\n${fnSrc('hardCard')}\n${fnSrc('hardFlow')}\n`
    + 'this.card=hardCard;this.flow=hardFlow;this.TM=TM;', ctx);
  return ctx;
}

const read = (id: string, mode: string, items: string[]) => ({ id, answer_type: 'read', read: { mode, items: items.map((text) => ({ text })) } });
const items = readItemsOf({ steps: [read('meet', 'meet', ['Привет']), read('r1', 'letters', ['b', 'o', 'b']), read('r2', 'word', ['bob', ' obo ']), read('d', 'dict', ['bob']), read('b', 'build', ['bob']), read('f', 'phrase', ['Bob, obo.']), { id: 'q', answer_type: 'choice' }] });
const of = (_l: string, s: string) => items.get(s);

test('readItemsOf: тексты карточек шагов с «✗ Ошибся» (звуки, слова, фразы); знакомство, диктант, сборка — нет', () => {
  assert.deepEqual([...items.entries()], [['r1', ['b', 'o', 'b']], ['r2', ['bob', 'obo']], ['f', ['Bob, obo.']]]);
  assert.equal(readItemsOf({}).size, 0);
});

test('hardOf: серии с «Ошибся» по тексту во всех шагах; ok — последняя отметка; порядок: больше ошибок, потом ещё не верно', () => {
  const rows = [
    { lesson_id: 'L', step_id: 'r1', ok: [false, true, false] }, // b ×2 (две карточки b в одной серии)
    { lesson_id: 'L', step_id: 'r2', ok: [false, false] }, // bob ×1, obo ×1
    { lesson_id: 'L', step_id: 'r1', ok: [true, true, true] }, // b прочитан верно в последний раз
    { lesson_id: 'L', step_id: 'r2', ok: [true, false] }, // obo ×2, bob верно
    { lesson_id: 'L', step_id: 'r2', ok: [false] }, // длина не совпала (урок сменился) — пропуск
    { lesson_id: 'L', step_id: 'meet', ok: [false] }, // не чтение
    { lesson_id: 'L', step_id: 'r1', ok: 'x' },
  ];
  assert.deepEqual(hardOf(rows, of), [
    { text: 'obo', n: 2, ok: false },
    { text: 'b', n: 2, ok: true },
    { text: 'bob', n: 1, ok: true },
  ]);
  assert.deepEqual(hardOf([{ lesson_id: 'L', step_id: 'r1', ok: [true, true, true] }], of), []); // без ошибок — пусто
});

test('hardOf: серия «Что далось вам сложнее всего» (only) — считаются только читанные в ней карточки', () => {
  const rows = [
    { lesson_id: 'L', step_id: 'r2', ok: [false, false] }, // bob ×1, obo ×1
    { lesson_id: 'L', step_id: 'r2', ok: [false, true], only: [1] }, // читали только obo — верно; bob перенесён, не ×2
    { lesson_id: 'L', step_id: 'r2', ok: [false, true], only: [0] }, // bob снова «Ошибся» — ×2
  ];
  assert.deepEqual(hardOf(rows, of), [
    { text: 'bob', n: 2, ok: false },
    { text: 'obo', n: 1, ok: true },
  ]);
});

test('карточка участника: метки «текст ×N», ✓ у прочитанного верно в последний раз, пояснение к ✓; экранирование', () => {
  const c = cab();
  const h = c.card({ s: { hard: [{ text: 'obo', n: 2, ok: false }, { text: '<b>', n: 1, ok: true }] } });
  assert.match(h, /<h3[^>]*>Трудное<\/h3><div class="muted">Звуки и слова, где участник нажал «✗ Ошибся», по всем урокам\. Число после × показывает, сколько раз\.<\/div>/);
  assert.match(h, /<span class="tag t-draft hchip"><b>obo<\/b> ×2<\/span>/);
  assert.match(h, /<span class="tag t-none hchip"><b>&lt;b&gt;<\/b> ×1 ✓<\/span>/);
  assert.match(h, /✓ значит: в последний раз прочитал\(а\) верно\./);
  assert.doesNotMatch(c.card({ s: { hard: [{ text: 'obo', n: 1, ok: false }] } }), /✓ значит/);
  assert.equal(c.card({ s: {} }), '');
  assert.equal(c.card({ s: { hard: [] } }), '');
});

test('«Трудное у потока»: сколько участников и сколько раз, чаще у большего числа участников; не больше 8; пусто — без карточки', () => {
  const c = cab();
  const rows = [
    { s: { hard: [{ text: 'ob', n: 3, ok: false }, { text: 'bo', n: 1, ok: true }] } },
    { s: { hard: [{ text: 'bo', n: 1, ok: false }] } },
    { s: {} },
  ];
  const h = c.flow(rows);
  assert.match(h, /<b>Трудное у потока<\/b>/);
  assert.match(h, /<b class="grow hword">bo<\/b><span class="muted">2 участника, 2 раза<\/span>.*<b class="grow hword">ob<\/b><span class="muted">1 участник, 3 раза<\/span>/s);
  assert.deepEqual([1, 2, 5, 11, 21].map((n) => c.TM.hardLine(n, n)), ['1 участник, 1 раз', '2 участника, 2 раза', '5 участников, 5 раз', '11 участников, 11 раз', '21 участник, 21 раз']);
  const many = [{ s: { hard: 'abcdefghij'.split('').map((text) => ({ text, n: 1, ok: false })) } }];
  assert.equal((c.flow(many).match(/class="grow hword"/g) || []).length, 8);
  assert.equal(c.flow([{ s: {} }]), '');
});

test('разметка: «Трудное у потока» после списка участников, в карточке — после «Почему нужна поддержка»; сноска с отметками', () => {
  assert.match(teacher, /return sel\+tiles\+list\+hardFlow\(rows\)\+whereCard\}/); // «Материалы урока» — своя вкладка (teacher-mats-tab.test.ts)
  assert.match(teacher, /\$\{hardCard\(r\)\}\n\s*<h3 style="margin:14px 0 6px;font-size:15px">\$\{TM\.path\}<\/h3>/);
  assert.match(teacher, /\$\{hardCard\(r\)\?TM\.noAnswersHard:TM\.noAnswers\}/);
  assert.equal(cab().TM.noAnswersHard, 'Ответы участника здесь не показываем, только путь по уроку, звёзды и отметки «✗ Ошибся».');
  const kk = cab('kk');
  for (const k of ['hardTitle', 'hardSub', 'hardOk', 'hardFlow', 'hardFlowSub', 'noAnswersHard']) assert.ok(kk.TM[k], k);
  for (const k of ['hardSub', 'hardOk', 'hardFlowSub', 'noAnswersHard']) assert.doesNotMatch(cab().TM[k], /—/, k); // без длинных тире
});
