// Тревожный вопрос тьютору → куратору (#88): текст сообщения и выключатель, без базы и без бота.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crisisLine, crisisMode, formatCrisis, type CrisisItem } from '../api/_lib/crisisSend';

const item = (o: Partial<CrisisItem> = {}): CrisisItem => ({
  student_id: 's1',
  name: 'Иванова Айгерим',
  groups: 'ИС-21',
  first: new Date('2026-12-03T09:20:00Z'), // 14:20 по Казахстану
  last: new Date('2026-12-03T09:20:00Z'),
  count: 1,
  ...o,
});

test('строка студента: ФИО, группа, дата и время по Казахстану; без текста вопроса', () => {
  assert.equal(crisisLine(item(), 'ru'), '<b>Иванова Айгерим</b> (ИС-21) — 03.12 в 14:20');
  assert.equal(crisisLine(item(), 'kk'), '<b>Иванова Айгерим</b> (ИС-21) — 03.12, 14:20');
  // несколько обменов: сколько и когда последний (тот же день — только время, другой — с датой)
  assert.equal(crisisLine(item({ count: 3, last: new Date('2026-12-03T10:05:00Z') }), 'ru'), '<b>Иванова Айгерим</b> (ИС-21) — 03.12 в 14:20, всего 3, последний 15:05');
  assert.equal(
    crisisLine(item({ first: new Date('2026-12-03T18:50:00Z'), last: new Date('2026-12-03T19:10:00Z'), count: 2 }), 'ru'),
    '<b>Иванова Айгерим</b> (ИС-21) — 03.12 в 23:50, всего 2, последний 04.12 в 00:10',
  );
  assert.equal(crisisLine(item({ count: 2, last: new Date('2026-12-03T10:05:00Z') }), 'kk'), '<b>Иванова Айгерим</b> (ИС-21) — 03.12, 14:20, барлығы 2, соңғысы 15:05');
});

test('строка студента: экранирование, нет ФИО, нет группы, длинное — обрезано', () => {
  assert.equal(crisisLine(item({ name: 'А <b>&', groups: 'ИС<1>' }), 'ru'), '<b>А &lt;b&gt;&amp;</b> (ИС&lt;1&gt;) — 03.12 в 14:20');
  assert.match(crisisLine(item({ name: null, groups: null }), 'ru'), /^<b>Студент без ФИО<\/b> — 03\.12/);
  assert.match(crisisLine(item({ name: '  ' }), 'kk'), /^<b>Аты-жөні жоқ студент<\/b>/);
  const long = crisisLine(item({ name: 'я'.repeat(300), groups: 'г'.repeat(300) }), 'ru');
  assert.ok(long.length < 300, String(long.length));
  assert.ok(long.includes('…'));
});

test('сообщение: заголовок по числу студентов, подвал «свяжитесь»; ru / kk', () => {
  const one = formatCrisis([item()], 'ru');
  assert.equal(one.used, 1);
  assert.equal(
    one.text,
    '⚠️ <b>Тревожный вопрос тьютору</b>\n<b>Иванова Айгерим</b> (ИС-21) — 03.12 в 14:20\n\n' +
      'Текста вопроса нет. Тьютор ответил бережно и посоветовал обратиться к куратору или близким. Свяжитесь со студентом.',
  );
  const two = formatCrisis([item(), item({ student_id: 's2', name: 'Петров Ерлан' })], 'kk');
  assert.match(two.text, /^⚠️ <b>Тьюторға алаңдатарлық сұрақтар<\/b>\n/);
  assert.match(two.text, /Студентпен байланысыңыз\.$/);
  assert.equal(two.used, 2);
});

test('сообщение длиннее лимита: целые студенты, остальные — следующим сообщением', () => {
  const many = Array.from({ length: 30 }, (_, i) => item({ student_id: `s${i}`, name: `Студент ${i} ${'ф'.repeat(60)}` }));
  const r = formatCrisis(many, 'ru', 1000);
  assert.ok(r.text.length <= 1000, String(r.text.length));
  assert.ok(r.used > 0 && r.used < 30);
  assert.ok(r.text.includes('…остальные — следующим сообщением'));
  assert.ok(r.text.includes('Студент 0 ') && !r.text.includes(`Студент ${r.used} `));
  // один студент — всегда целиком, даже если не влезает
  assert.equal(formatCrisis([item()], 'ru', 10).used, 1);
});

test('CRISIS_ALERTS: не задан / on — включено; off — выключено; опечатка — включено (мера безопасности)', () => {
  const was = process.env.CRISIS_ALERTS;
  try {
    delete process.env.CRISIS_ALERTS;
    assert.equal(crisisMode(), 'on');
    process.env.CRISIS_ALERTS = ' OFF ';
    assert.equal(crisisMode(), 'off');
    process.env.CRISIS_ALERTS = 'on';
    assert.equal(crisisMode(), 'on');
    process.env.CRISIS_ALERTS = 'of';
    assert.equal(crisisMode(), 'on');
  } finally {
    if (was === undefined) delete process.env.CRISIS_ALERTS;
    else process.env.CRISIS_ALERTS = was;
  }
});
