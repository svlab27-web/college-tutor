// Проверка ответа и урок для браузера — на настоящих уроках из content/, без базы.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import {
  afterSolved,
  BadAnswer,
  BrowserCheck,
  checkAnswer,
  kzDate,
  medalOf,
  starsOf,
  normalizeText,
  parseNumber,
  publicStep,
  streakOf,
  parseNumbers,
  publicLesson,
  stepsOf,
  summarize,
  variantIndex,
  type Step,
} from '../api/_lib/lessons';

const CONTENT = resolve(__dirname, '..', '..', 'content');
const load = (p: string) => JSON.parse(readFileSync(resolve(CONTENT, p), 'utf8')) as Record<string, unknown>;
const python = load('python/01-skidka-v-kafe.json');
const math = load('math/01-dvor-maks-ploshchadi.json');
const step = (lesson: Record<string, unknown>, id: string) => stepsOf(lesson).find((s) => s.id === id)!;
const steps = (pub: Record<string, unknown>) => pub.steps as Record<string, unknown>[];

// Шаг «число + вторая числовая часть» (как python/05 s4 в #49: аудитории и сколько в последней)
const rooms: Step = {
  id: 's4', title: 't', prompt: 'p', answer_type: 'number', independent: true, hints: [],
  expected: { value: 3, tolerance: 0 },
  number_part: { label: 'Сколько человек в последней аудитории', expected: { value: 5, tolerance: 0 } },
  variants: [{ prompt: 'v1', expected: { value: 5, tolerance: 0 }, number_part: { label: 'l1', expected: { value: 4, tolerance: 0 } } }],
};

test('числа: пробелы, ₸, м², запятая, тысячи, типографский минус; мусор — NaN', () => {
  assert.equal(parseNumber('1 700 ₸'), 1700);
  assert.equal(parseNumber('1 700тг'), 1700);
  assert.equal(parseNumber('10,5 м²'), 10.5);
  assert.equal(parseNumber('450 кв.м'), 450);
  // Решение Светланы: запятая — всегда десятичный знак, тысячи — только пробелами
  assert.equal(parseNumber('1,5'), 1.5);
  assert.equal(parseNumber('0,125'), 0.125);
  assert.equal(parseNumber('1,500'), 1.5);
  assert.equal(parseNumber('10,005'), 10.005);
  assert.equal(parseNumber('1 000,5'), 1000.5); // узкий пробел между тысячами
  assert.equal(parseNumber('1 700'), 1700);
  assert.deepEqual(parseNumbers('1,700'), [1.7]);
  assert.ok(Number.isNaN(parseNumber('1,700,000')), 'две запятые — не число');
  assert.ok(Number.isNaN(parseNumber('1,2.3')), 'запятая и точка — не число');
  assert.equal(parseNumber('1.700'), 1.7);
  assert.equal(parseNumber('−5'), -5);
  assert.equal(parseNumber(12), 12);
  assert.ok(Number.isNaN(parseNumber('м5м')), 'единицы — только в конце');
  assert.ok(Number.isNaN(parseNumber('')));
  assert.ok(Number.isNaN(parseNumber('десять')));
  assert.ok(Number.isNaN(parseNumber('1e999')));
  assert.ok(Number.isNaN(parseNumber({})));
  assert.ok(Number.isNaN(parseNumber('9'.repeat(50))));
});

test('choice: верно / частая ошибка / общий текст; в базу — только индекс; неверный формат — BadAnswer', () => {
  const s2 = step(python, 's2');
  assert.deepEqual(checkAnswer(s2, 0, 1, 'ru'), { correct: true, feedback: 'Верно!', stored: { choice: 1 } });
  const wrong = checkAnswer(s2, 0, 0, 'ru');
  assert.equal(wrong.correct, false);
  assert.match(wrong.feedback, /1000 не больше 1000/);
  assert.equal(checkAnswer(step(python, 's1'), 0, 2, 'ru').feedback, 'Пока не так. Возьмите подсказку — готовый ответ не дадим.');
  assert.throws(() => checkAnswer(s2, 0, 7, 'ru'), BadAnswer);
  assert.throws(() => checkAnswer(s2, 0, '1', 'ru'), BadAnswer);
  assert.throws(() => checkAnswer(s2, 0, 1.5, 'ru'), BadAnswer);
});

test('number с допуском и частой ошибкой; не число — подсказка; длинный ввод в базу обрезан', () => {
  const s3 = step(math, 's3');
  assert.equal(checkAnswer(s3, 0, '10', 'ru').correct, true);
  assert.equal(checkAnswer(s3, 0, '10,01', 'ru').correct, true);
  assert.equal(checkAnswer(s3, 0, '10,005', 'ru').correct, true); // «10,005» = 10.005 — в допуске
  assert.equal(checkAnswer(s3, 0, '10.5', 'ru').correct, false);
  assert.match(checkAnswer(s3, 0, '100', 'ru').feedback, /площадь/);
  const nan = checkAnswer(s3, 0, 'не знаю', 'ru');
  assert.equal(nan.correct, false);
  assert.match(nan.feedback, /Введите число/);
  assert.equal((checkAnswer(s3, 0, 'x'.repeat(5000), 'ru').stored.number as string).length, 40);
});

test('самостоятельная choice + number_part: обе части; ответ своего варианта, не чужого', () => {
  const s4 = step(python, 's4');
  const base = checkAnswer(s4, 0, { choice: 1, number: '1 700 ₸' }, 'ru');
  assert.deepEqual(base.parts, { choice: true, number: true });
  assert.equal(base.correct, true);
  assert.deepEqual(base.stored, { choice: 1, number: '1 700 ₸' });
  const half = checkAnswer(s4, 0, { choice: 1, number: '1500' }, 'ru');
  assert.deepEqual(half.parts, { choice: true, number: false });
  assert.match(half.feedback, /материалам урока/); // в самостоятельной подсказок нет
  assert.equal(checkAnswer(s4, 1, { choice: 1, number: '4700' }, 'ru').correct, true);
  assert.equal(checkAnswer(s4, 1, { choice: 1, number: '1700' }, 'ru').correct, false);
  assert.throws(() => checkAnswer(s4, 0, 1, 'ru'), BadAnswer);
});

test('number + number_part: { number, part }, обе части и варианты', () => {
  const ok = checkAnswer(rooms, 0, { number: '3', part: '5' }, 'ru');
  assert.deepEqual(ok.parts, { number: true, part: true });
  assert.equal(ok.correct, true);
  assert.deepEqual(ok.stored, { number: '3', part: '5' });
  const half = checkAnswer(rooms, 0, { number: '3', part: '21' }, 'ru');
  assert.deepEqual(half.parts, { number: true, part: false });
  assert.equal(half.correct, false);
  assert.match(checkAnswer(rooms, 0, { number: '3', part: 'пять' }, 'ru').feedback, /Введите число/);
  assert.equal(checkAnswer(rooms, 1, { number: 5, part: 4 }, 'ru').correct, true);
  assert.equal(checkAnswer(rooms, 1, { number: '3', part: '5' }, 'ru').correct, false);
  assert.throws(() => checkAnswer(rooms, 0, '3', 'ru'), BadAnswer);
});

test('запятая — десятичная: «1,5» = 1.5, «0,125» = 0.125; тысячи — пробелами; две запятые — «введите число»', () => {
  const money: Step = { id: 'm', title: 't', prompt: 'p', answer_type: 'number', expected: { value: 1500, tolerance: 0 } };
  const frac: Step = { id: 'f', title: 't', prompt: 'p', answer_type: 'number', expected: { value: 1.5, tolerance: 0 } };
  const small: Step = { id: 's', title: 't', prompt: 'p', answer_type: 'number', expected: { value: 0.125, tolerance: 0 } };
  assert.equal(checkAnswer(frac, 0, '1,5', 'ru').correct, true);
  assert.equal(checkAnswer(small, 0, '0,125', 'ru').correct, true);
  assert.equal(checkAnswer(money, 0, '1 500', 'ru').correct, true);
  assert.equal(checkAnswer(money, 0, '1,500', 'ru').correct, false); // это 1,5
  assert.match(checkAnswer(money, 0, '1,500,000', 'ru').feedback, /Введите число/);
});

test('formula / code — BrowserCheck', () => {
  const formula: Step = { id: 'f', title: 't', prompt: 'p', answer_type: 'formula', expected: 'x' };
  assert.throws(() => checkAnswer(formula, 0, 'x', 'ru'), BrowserCheck);
});

test('казахский текст ответа', () => {
  assert.equal(checkAnswer(step(python, 's2'), 0, 1, 'kk').feedback, 'Дұрыс!');
});

test('урок для браузера: эталонов, решений, вариантов, частых ошибок, checks и free_input нет', () => {
  for (const lesson of [python, math]) {
    const pub = publicLesson(lesson, () => 0);
    const text = JSON.stringify(pub);
    for (const key of ['"solution"', '"variants"', '"common_mistakes"', '"status"', '"approved_by"', '"checks"', '"free_input"']) {
      assert.ok(!text.includes(key), `${lesson.slug}: ${key} не должен уходить в браузер до ответа`);
    }
    for (const s of steps(pub)) {
      assert.equal(s.expected, undefined);
      if (s.number_part) assert.deepEqual(Object.keys(s.number_part as object), ['label']);
    }
  }
});

test('после верного ответа: checks и free_input шага (без solution); у самостоятельной free_input нет', () => {
  const pub = publicLesson(python, () => 0, new Set(['s3', 's4']));
  const s3 = steps(pub).find((s) => s.id === 's3')!;
  assert.ok(Array.isArray(s3.checks));
  assert.ok(Array.isArray(s3.free_input));
  assert.equal((s3.free_input as Record<string, unknown>[])[0].solution, undefined);
  const s4 = steps(pub).find((s) => s.id === 's4')!;
  assert.equal(s4.free_input, undefined);
  assert.equal(steps(pub).find((s) => s.id === 's1')!.checks, undefined);
  assert.deepEqual(Object.keys(afterSolved(step(math, 's4'))), []); // самостоятельная математики: 450 не уходит
});

test('самостоятельная: тексты выбранного варианта', () => {
  const pub = publicLesson(python, (s) => (s.independent ? 2 : 0));
  const s4 = steps(pub).find((s) => s.id === 's4')!;
  assert.match(s4.prompt as string, /Бонус 500/);
  assert.deepEqual(s4.number_part, { label: 'Бонус за покупку на 3 000 ₸, ₸' });
});

test('вариант стабилен для студента и урока, обычным шагам — 0', () => {
  const s4 = step(python, 's4');
  const a = variantIndex('user-1', 'lesson-1', s4);
  assert.equal(variantIndex('user-1', 'lesson-1', s4), a);
  assert.ok(a >= 0 && a <= 2);
  const seen = new Set(Array.from({ length: 40 }, (_, i) => variantIndex(`user-${i}`, 'lesson-1', s4)));
  assert.equal(seen.size, 3);
  assert.equal(variantIndex('user-1', 'lesson-1', step(python, 's1')), 0);
});

test('прогресс: пройденные по порядку урока, текущий — первый непройденный', () => {
  const all = stepsOf(python);
  assert.deepEqual(summarize(all, new Set()), { completed: [], current: 's1' });
  assert.deepEqual(summarize(all, new Set(['s2', 's1'])), { completed: ['s1', 's2'], current: 's3' });
  assert.deepEqual(summarize(all, new Set(['s1', 's3'])), { completed: ['s1', 's3'], current: 's2' });
  assert.deepEqual(summarize(all, new Set(['s1', 's2', 's3', 's4'])).current, null);
});

test('значок урока: золото — всё с первой попытки без подсказок; серебро — самостоятельная с первой; иначе бронза', () => {
  const base = { completed: true, allFirstTry: true, hints: 0, independentFirstTry: true };
  assert.equal(medalOf(base), 'gold');
  assert.equal(medalOf({ ...base, hints: 1 }), 'silver');
  assert.equal(medalOf({ ...base, allFirstTry: false }), 'silver');
  assert.equal(medalOf({ ...base, allFirstTry: false, independentFirstTry: false }), 'bronze');
  assert.equal(medalOf({ ...base, independentFirstTry: null, allFirstTry: false }), 'bronze');
  assert.equal(medalOf({ ...base, completed: false }), null);
});

test('серия дней: сегодня или вчера + подряд назад; дата — по Казахстану (UTC+5)', () => {
  assert.deepEqual(streakOf(['2026-10-16', '2026-10-15', '2026-10-14', '2026-10-12'], '2026-10-16'), { streak_days: 3, active_today: true });
  assert.deepEqual(streakOf(['2026-10-15', '2026-10-14'], '2026-10-16'), { streak_days: 2, active_today: false }); // вчера — серия жива
  assert.deepEqual(streakOf(['2026-10-14'], '2026-10-16'), { streak_days: 0, active_today: false }); // пропустил день
  assert.deepEqual(streakOf([], '2026-10-16'), { streak_days: 0, active_today: false });
  assert.deepEqual(streakOf(['2026-03-01', '2026-02-28'], '2026-03-01'), { streak_days: 2, active_today: true }); // через конец февраля
  assert.equal(kzDate(new Date(Date.UTC(2026, 9, 13, 18, 59))), '2026-10-13'); // 23:59 в Алматы
  assert.equal(kzDate(new Date(Date.UTC(2026, 9, 13, 19, 0))), '2026-10-14'); // 00:00 в Алматы
});

test('лаборатория уходит в браузер, но не в самостоятельной задаче', () => {
  const lab = { kind: 'threshold', title: 't', label: 'l', threshold: 1000, then_factor: 0.9, presets: [999] };
  const step = { id: 's3', title: 't', prompt: 'p', answer_type: 'choice', options: ['>', '>='], expected: 1, hints: [], lab } as any;
  assert.deepEqual(publicStep(step, 0).lab, lab);
  assert.equal(publicStep({ ...step, independent: true }, 0).lab, undefined);
});

// ── Термины урока (terms, docs/ai-dialog.md разд. 2а) ──
import { validateLesson as vTerms } from '../scripts/lessons';
const baseLesson = () => ({
  subject: 'python', slug: '01-x', title: 'Т', skill: 'С', minutes: 5, story: 'И', status: 'draft',
  steps: [{ id: 's1', title: 'Ш', prompt: 'В', answer_type: 'choice', options: ['a', 'b'], expected: 0, hints: [] }],
});
test('terms: правильные проходят', () => {
  assert.deepEqual(vTerms({ ...baseLesson(), terms: [{ term: 'print', definition: 'вывод' }] }), []);
});
test('terms: повтор без учёта регистра, пустые и лишние поля — ошибки', () => {
  const e = vTerms({ ...baseLesson(), terms: [{ term: 'Print', definition: 'a' }, { term: 'print', definition: 'b' }, { term: '', definition: 'c' }, { term: 'x', definition: 'd', extra: 1 }] });
  assert.ok(e.some((x) => x.includes('повторяется')));
  assert.ok(e.some((x) => x.includes('terms[2]')));
  assert.ok(e.some((x) => x.includes('лишние поля')));
});

// ── Термины не выдают ответ на шаг (ревью #74) ──
import { termLeaks } from '../scripts/lessons';
const withTerms = (terms: { term: string; definition: string }[], steps: unknown[]) => ({ ...baseLesson(), terms, steps }) as never;
test('termLeaks: выражение из условия шага — ошибка (47 // 20)', () => {
  const e = termLeaks(withTerms([{ term: 'целочисленное деление', definition: 'Деление знаком //: 47 // 20 → 2.' }],
    [{ id: 's1', title: 'Ш', prompt: 'Что вернёт выражение 47 // 20?', answer_type: 'number', expected: { value: 2, tolerance: 0 }, hints: [] }]));
  assert.equal(e.length, 1);
  assert.match(e[0], /47 \/\/ 20/);
});
test('termLeaks: строка из кода шага — ошибка ("17" + "1")', () => {
  const e = termLeaks(withTerms([{ term: 'склеивание строк', definition: 'Знак + соединяет строки: "17" + "1" → "171".' }],
    [{ id: 's2', title: 'Ш', prompt: 'Откуда взялось 171?', code: 'age = "17"\nprint(age + "1")', answer_type: 'choice', options: ['a', 'b'], expected: 0, hints: [] }]));
  assert.equal(e.length, 1);
});
test('termLeaks: эталон шага и текст верного варианта — ошибка', () => {
  const steps = [{ id: 's1', title: 'Ш', prompt: 'Сколько автобусов?', answer_type: 'number', expected: { value: 3, tolerance: 0 }, hints: [] },
    { id: 's2', title: 'Ш', prompt: 'Какой знак?', answer_type: 'choice', options: ['balance -= fare', 'fare'], expected: 0, hints: [] }];
  assert.equal(termLeaks(withTerms([{ term: 'x', definition: 'Нужно написать balance -= fare.' }], steps)).length, 1);
});
test('termLeaks: «чужие» числа и выражения — без ошибок', () => {
  assert.deepEqual(termLeaks(withTerms([{ term: 'остаток', definition: 'Знак %: 17 % 5 → 2.' }],
    [{ id: 's1', title: 'Ш', prompt: 'Что вернёт 47 % 20?', answer_type: 'number', expected: { value: 7, tolerance: 0 }, hints: [] }])), []);
});

// ── Ответ словом (answer_type text) — правила согласованы с Эльвирой 03.12 ──

const textStep = (over: Partial<Step> = {}): Step => ({
  id: 't1', title: 'Артикль', prompt: 'Впиши: I ate ___ apple.', answer_type: 'text', hints: [],
  expected: { accept: ['an apple', 'one apple'] },
  common_mistakes: [{ pattern: 'a apple', feedback: 'Перед гласным звуком — an.' }],
  ...over,
});

test('text: регистр, лишние пробелы, знаки по краям не важны; опечатки не прощаем', () => {
  const s = textStep();
  for (const ans of ['an apple', 'An Apple.', '  AN   apple!! ', 'one apple', '"an apple"', '«an apple»', 'an apple ...']) {
    assert.equal(checkAnswer(s, 0, ans, 'ru').correct, true, ans);
  }
  for (const ans of ['an aple', 'anapple', 'apple', 'the apple', 'an apple pie']) {
    const r = checkAnswer(s, 0, ans, 'ru');
    assert.equal(r.correct, false, ans);
    assert.match(r.feedback, /^Пока не так/);
  }
  assert.deepEqual(checkAnswer(s, 0, '  An   Apple! ', 'ru').stored, { text: 'an apple' }); // в attempts — нормализованный
});

test('text: частая ошибка — по нормализованному ответу; пустой ответ — просьба вписать', () => {
  const s = textStep();
  assert.equal(checkAnswer(s, 0, 'A apple.', 'ru').feedback, 'Перед гласным звуком — an.');
  const empty = checkAnswer(s, 0, ' ?! ', 'kk');
  assert.deepEqual([empty.correct, empty.feedback], [false, 'Жауапты сөзбен немесе сөз тіркесімен енгізіңіз.']);
  assert.throws(() => checkAnswer(s, 0, 5, 'ru'), BadAnswer);
  assert.throws(() => checkAnswer(s, 0, 'a'.repeat(201), 'ru'), BadAnswer);
  assert.equal(checkAnswer(s, 0, 'an apple' + ' '.repeat(150), 'ru').correct, true); // 200 знаков с пробелами — ещё ответ
  assert.throws(() => checkAnswer(textStep({ expected: undefined }), 0, 'x', 'ru'), BrowserCheck); // нет эталона — как раньше
});

test('text: вид апострофа и кавычек, ё = е; внутренние знаки важны', () => {
  assert.equal(checkAnswer(textStep({ expected: { accept: ["I'm fine"] } }), 0, 'I’m fine', 'ru').correct, true);
  assert.equal(checkAnswer(textStep({ expected: { accept: ["I'm fine"] } }), 0, 'Im fine', 'ru').correct, false);
  assert.equal(checkAnswer(textStep({ expected: { accept: ['ёж'] } }), 0, 'ЕЖ', 'ru').correct, true);
  assert.equal(checkAnswer(textStep({ expected: { accept: ['yes, I do'] } }), 0, 'Yes , I do.', 'ru').correct, true);
  assert.equal(checkAnswer(textStep({ expected: { accept: ['yes, I do'] } }), 0, 'yes I do', 'ru').correct, false);
  // апостроф на краю — часть слова (students' ≠ students)
  assert.equal(checkAnswer(textStep({ expected: { accept: ["students'"] } }), 0, 'students', 'ru').correct, false);
});

test('text: case и punct — педагог делает строже', () => {
  const c = textStep({ expected: { accept: ['London'], case: true } });
  assert.equal(checkAnswer(c, 0, 'London.', 'ru').correct, true);
  assert.equal(checkAnswer(c, 0, 'london', 'ru').correct, false);
  const p = textStep({ expected: { accept: ['Yes, I do.'], punct: true } });
  assert.equal(checkAnswer(p, 0, 'yes, i do.', 'ru').correct, true);
  assert.equal(checkAnswer(p, 0, 'Yes, I do', 'ru').correct, false);
});

test('text: самостоятельная — эталон своего варианта', () => {
  const s = textStep({ independent: true, variants: [{ prompt: 'Впиши: ___ hour', expected: { accept: ['an hour'] } }] });
  assert.equal(checkAnswer(s, 1, 'An hour', 'ru').correct, true);
  assert.equal(checkAnswer(s, 1, 'an apple', 'ru').correct, false);
  assert.equal(checkAnswer(s, 0, 'an apple', 'ru').correct, true);
});

test('normalizeText: повторная нормализация ничего не меняет (в attempts — уже нормализованный ответ)', () => {
  for (const x of ['  ( An  Apple ) !', '«Ёж» , да.', 'I’m   fine…', '"yes"']) assert.equal(normalizeText(normalizeText(x)), normalizeText(x), x);
});

test('text, ревью PR B: одинарные кавычки вокруг ответа, дефисы, невидимые знаки; ё = е и при case', () => {
  const s = textStep();
  for (const ans of ["'an apple'", 'an​ apple', '­an apple']) assert.equal(checkAnswer(s, 0, ans, 'ru').correct, true, ans);
  assert.equal(checkAnswer(textStep({ expected: { accept: ['well-known'] } }), 0, 'well‑known', 'ru').correct, true); // неразрывный дефис
  assert.equal(checkAnswer(textStep({ expected: { accept: ['Ёлка'], case: true } }), 0, 'Елка', 'ru').correct, true);
  assert.equal(checkAnswer(textStep({ expected: { accept: ["students'"] } }), 0, "students'", 'ru').correct, true);
});

test('text, ревью PR B: русская буква в английском слове — подсказка про раскладку, а не «неверно»', () => {
  const r = checkAnswer(textStep(), 0, 'an аpple', 'ru'); // «а» кириллицей
  assert.equal(r.correct, false);
  assert.match(r.feedback, /смешаны русские и латинские буквы/);
  assert.match(checkAnswer(textStep(), 0, 'an аpple', 'kk').feedback, /пернетақта/);
  assert.match(checkAnswer(textStep(), 0, 'an orange', 'ru').feedback, /^Пока не так/);
});

test('normalizeText, ревью PR B (2): невидимый знак перед диакритикой и лишняя U+0308 после ё — повтор ничего не меняет', () => {
  for (const x of ['e​́', 'ё̈', 'Ё̈ж']) assert.equal(normalizeText(normalizeText(x)), normalizeText(x), JSON.stringify(x));
});

test('starsOf: звёзды шага для «Проходки» (A11)', () => {
  assert.equal(starsOf({ solved: false, firstCorrect: null, hints: 0 }), 0);
  assert.equal(starsOf({ solved: false, firstCorrect: false, hints: 2 }), 0);
  assert.equal(starsOf({ solved: true, firstCorrect: true, hints: 0 }), 3);
  assert.equal(starsOf({ solved: true, firstCorrect: true, hints: 1 }), 2);
  assert.equal(starsOf({ solved: true, firstCorrect: false, hints: 0 }), 1);
  assert.equal(starsOf({ solved: true, firstCorrect: null, hints: 0 }), 1);
});

// ── A14 «Лук»: game = "luk" у шага выбора ──
test('«Лук»: шаг choice с game luk проходит и отдаётся браузеру; эталон не уходит', () => {
  const luk = { id: 's1', title: 'Ш', prompt: 'В', answer_type: 'choice', options: ['a', 'b', 'c'], expected: 2, hints: ['Вспомните видео'], game: 'luk' };
  assert.deepEqual(vTerms({ ...baseLesson(), steps: [luk] }), []);
  const out = publicStep(luk as never, 0);
  assert.equal(out.game, 'luk');
  assert.equal('expected' in out, false);
});
test('«Лук»: не choice, больше 4 мишеней, самостоятельная, чужое значение — ошибки', () => {
  const s = (o: Record<string, unknown>) => vTerms({ ...baseLesson(), steps: [{ id: 's1', title: 'Ш', prompt: 'В', answer_type: 'choice', options: ['a', 'b'], expected: 0, hints: ['Подсказка'], game: 'luk', ...o }] });
  assert.deepEqual(s({}), []);
  assert.ok(s({ game: 'bow' }).some((x) => x.includes('только "luk"')));
  assert.ok(s({ options: ['a', 'b', 'c', 'd', 'e'] }).some((x) => x.includes('не больше 4')));
  assert.ok(s({ independent: true }).some((x) => x.includes('не бывает «Луком»')));
  assert.ok(s({ answer_type: 'number', expected: { value: 1, tolerance: 0 } }).some((x) => x.includes('только у шага choice')));

  assert.ok(s({ hints: [] }).some((x) => x.includes('хотя бы одна подсказка')));
  assert.ok(s({ code: 'print(1)', simple: 'проще' }).some((x) => x.includes('нет места для code, simple')));
});
test('«Лук»: промах — свой текст без кнопки «Подсказка», разбор автора остаётся', () => {
  const luk = { id: 's1', title: 'Ш', prompt: 'В', answer_type: 'choice', options: ['a', 'b', 'c'], expected: 2, hints: ['Вспомните видео'], game: 'luk' };
  const r = checkAnswer(luk as never, 0, 0, 'ru');
  assert.equal(r.correct, false);
  assert.match(r.feedback, /^Мимо\./);
  assert.equal(checkAnswer({ ...luk, game: undefined } as never, 0, 0, 'ru').feedback.startsWith('Мимо'), false);
  assert.equal(checkAnswer(luk as never, 0, 2, 'ru').correct, true);
});
