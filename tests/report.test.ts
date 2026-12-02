// Отчёт педагогу — чистые подсчёты без базы (docs/teacher-report.md).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerParts, dueReport, massErrorsOf, mondayOf, periodOf, stuckOf, type AttemptRow } from '../api/_lib/report';

const L = '11111111-1111-1111-1111-111111111111';
let t = Date.parse('2026-12-01T05:00:00Z');
function a(user: string, step: string, correct: boolean | null, answer: Record<string, unknown>, independent = false): AttemptRow {
  t += 60_000;
  return { user_id: user, lesson_id: L, step_id: step, answer, is_correct: correct, is_independent: independent, created_at: new Date(t) };
}

test('период дня — сутки по Казахстану (UTC+5), а не по часам сервера', () => {
  const p = periodOf('day', '2026-12-02');
  assert.equal(p.start, '2026-12-02');
  assert.equal(p.from.toISOString(), '2026-12-01T19:00:00.000Z');
  assert.equal(p.to.toISOString(), '2026-12-02T19:00:00.000Z');
});

test('период недели — с понедельника по воскресенье, от любого дня недели', () => {
  assert.equal(mondayOf('2026-12-06'), '2026-11-30'); // воскресенье → понедельник
  assert.equal(mondayOf('2026-11-30'), '2026-11-30');
  const p = periodOf('week', '2026-12-03');
  assert.equal(p.start, '2026-11-30');
  assert.equal(p.from.toISOString(), '2026-11-29T19:00:00.000Z');
  assert.equal(p.to.toISOString(), '2026-12-06T19:00:00.000Z');
});

test('неверная дата → RangeError', () => {
  assert.throws(() => periodOf('day', '02.12.2026'), RangeError);
  assert.throws(() => periodOf('day', '2026-13-45'), RangeError);
});

test('утренний отчёт: в понедельник — прошлая неделя, иначе — вчера (граница суток по Казахстану)', () => {
  // вт 07:00 по Казахстану = пн 02:00 UTC → день за понедельник
  assert.deepEqual([dueReport(new Date('2026-12-01T02:00:00Z')).kind, dueReport(new Date('2026-12-01T02:00:00Z')).start], ['day', '2026-11-30']);
  // пн 07:00 по Казахстану = пн 02:00 UTC → неделя пн 23.11 – вс 29.11
  const w = dueReport(new Date('2026-11-30T02:00:00Z'));
  assert.deepEqual([w.kind, w.start], ['week', '2026-11-23']);
  // вс 23:30 UTC = пн 04:30 по Казахстану → уже понедельник
  assert.equal(dueReport(new Date('2026-11-29T23:30:00Z')).kind, 'week');
});

test('застрял: 3 неверных подряд и шаг не пройден', () => {
  const s = stuckOf([a('u1', 's1', false, { choice: 0 }), a('u1', 's1', false, { choice: 2 }), a('u1', 's1', false, { choice: 0 })]);
  assert.deepEqual([...(s.get(`${L}|s1`) ?? [])], ['u1']);
});

test('не застрял: 3 неверных, потом верный; 2 неверных; неверные не подряд', () => {
  assert.equal(stuckOf([a('u1', 's1', false, {}), a('u1', 's1', false, {}), a('u1', 's1', false, {}), a('u1', 's1', true, {})]).size, 0);
  assert.equal(stuckOf([a('u2', 's1', false, {}), a('u2', 's1', false, {})]).size, 0);
  assert.equal(stuckOf([a('u3', 's1', false, {}), a('u3', 's1', null, {}), a('u3', 's1', false, {}), a('u3', 's1', false, {})]).size, 0);
});

test('застрял на самостоятельной — по шагу, вариант не важен', () => {
  const s = stuckOf([
    a('u1', 's4', false, { choice: 0 }, true),
    a('u1', 's4', false, { choice: 1 }, true),
    a('u1', 's4', false, { choice: 2 }, true),
  ]);
  assert.deepEqual([...(s.get(`${L}|s4`) ?? [])], ['u1']);
});

test('части ответа: вариант, число через parseNumbers, вторая часть', () => {
  assert.deepEqual(answerParts({ choice: 1 }), [{ part: 'choice', value: '1' }]);
  assert.deepEqual(answerParts({ number: '1 700' }), [{ part: 'number', value: '1700' }]);
  assert.deepEqual(answerParts({ choice: 0, number: '1700 ₸' }), [{ part: 'choice', value: '0' }, { part: 'number', value: '1700' }]);
  assert.deepEqual(answerParts({ number: '12', part: '3,5' }), [{ part: 'number', value: '12' }, { part: 'part', value: '3.5' }]);
  assert.deepEqual(answerParts({ number: 'abc' }), [{ part: 'number', value: 'abc' }]);
});

test('массовая ошибка: ≥ 3 студента И ≥ 20 % ответивших', () => {
  const rows = [
    ...['u1', 'u2', 'u3'].map((u) => a(u, 's1', false, { choice: 1 })),
    ...Array.from({ length: 9 }, (_, i) => a(`ok${i}`, 's1', true, { choice: 0 })),
  ];
  const m = massErrorsOf(rows);
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].part, m[0].value, m[0].students, m[0].answered], ['choice', '1', 3, 12]); // 3 из 12 = 25 %
});

test('не массовая: 1 студент из 4 (25 %), один студент 5 раз, 3 студента из 20 (15 %)', () => {
  assert.equal(massErrorsOf([a('u1', 's1', false, { choice: 1 }), ...['x', 'y', 'z'].map((u) => a(u, 's1', true, { choice: 0 }))]).length, 0);
  assert.equal(massErrorsOf(Array.from({ length: 5 }, () => a('u1', 's1', false, { choice: 1 }))).length, 0);
  const rows = [...['u1', 'u2', 'u3'].map((u) => a(u, 's1', false, { choice: 1 })), ...Array.from({ length: 17 }, (_, i) => a(`k${i}`, 's1', true, { choice: 0 }))];
  assert.equal(massErrorsOf(rows).length, 0);
});

test('массовая ошибка — по первой попытке; 1 700 и 1700 — один ответ; самостоятельные не считаются', () => {
  const rows = [
    a('u1', 's2', false, { number: '1 700' }),
    a('u2', 's2', false, { number: '1700' }),
    a('u3', 's2', false, { number: '1700 ₸' }),
    a('u4', 's2', false, { number: '5' }),
    a('u4', 's2', false, { number: '1700' }), // вторая попытка — не считается
  ];
  const m = massErrorsOf(rows);
  assert.deepEqual(m.map((x) => [x.value, x.students, x.answered]), [['1700', 3, 4]]);
  const ind = ['u1', 'u2', 'u3'].map((u) => a(u, 's4', false, { choice: 1 }, true));
  assert.equal(massErrorsOf(ind).length, 0);
});
