// Курс чтения: шаг read (серия карточек «Прочитал / Ошибся»), «Лук» со звуком, поля урока intro, brik, win, house.
// Проверка урока (scripts/lessons.ts), ответ на шаг read (POST /api/answer), что уходит в браузер, флаг стенда «→».
// Слова в тесте выдуманные, не из какого-либо курса.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadAnswer, checkAnswer, publicLesson } from '../api/_lib/lessons';
import { editionInfo } from '../api/_lib/edition';
import { islandOf } from '../api/_lib/routes/lessons';
import { validateLesson, type Obj } from '../scripts/lessons';

const card = (text: string, extra: Obj = {}) => ({ text, ...extra });
const readStep = (id: string, read: Obj, extra: Obj = {}) => ({ id, title: `Шаг ${id}`, prompt: 'Прочитайте вслух.', answer_type: 'read', hints: [], read, ...extra });
const lesson = (steps: Obj[], extra: Obj = {}): Obj => ({
  subject: 'python', slug: '01-chtenie', title: 'Урок 1', skill: 'Навык', minutes: 15, story: 'Зачем.', status: 'approved', steps, ...extra,
});
const errs = (l: Obj) => validateLesson(l).join('\n');

test('урок чтения с режимами letters, word, phrase, dict, build, meet, memo и полями урока проходит проверку', () => {
  const l = lesson([
    readStep('m1', { mode: 'meet', name: 'Кубик', items: [card('o', { say: 'oh' })] }),
    readStep('m2', { mode: 'memo', items: [card('Памятка')], do: ['Читать вслух'], dont: ['Спешить'] }),
    readStep('r1', { mode: 'letters', items: [card('o', { cue: '👄 Круглый рот', audio: '/a/o.mp3' }), card('k')], sounds: { k: 'k', o: { say: 'oh', audio: '/a/o.mp3' } } }),
    readStep('r2', { mode: 'word', count: true, drill: true, hl: 'first', items: [card('ok', { tr: 'ладно', audio: 'https://x.test/ok.mp3', audio_seg: '/a/ok_seg.mp3' }), card('ko', { secret: true })], pause: 'Пауза.' }),
    readStep('r3', { mode: 'phrase', fw: ['a'], done: 'Готово!', items: [card('Ok, ok!')] }),
    readStep('r4', { mode: 'dict', items: [card('ko')] }),
    readStep('r5', { mode: 'build', letters: ['o', 'k'], ear: true, hint: 1, items: [card('ok', { audio_seg: '/a/ok_seg.mp3', audio_mid: '/a/ok_mid.mp3', audio: '/a/ok.mp3' }), card('ko')] }),
    { id: 'l1', title: 'Выстрел', prompt: 'Какой звук?', answer_type: 'choice', options: ['o', 'k'], expected: 0, hints: ['Слушайте'], game: 'luk',
      say: { q: { text: 'o', lang: 'en-GB', audio: '/a/o.mp3' }, options: [{ text: 'o' }, { text: 'k' }] } },
  ], { intro: false, brik: true, win: { sounds: 2, say: 'Два звука.', shaky: 'Повторите завтра.' }, house: { sounds: 'ok', words: ['ok', 'ko'], say: { k: 'kh', ok: { audio: '/a/ok.mp3' } } } });
  assert.equal(errs(l), '');
});

test('проверка шага read: режим, карточки, build собирается из letters, поля только своего режима, записи — адрес', () => {
  const one = (read: Obj) => errs(lesson([readStep('r', read)]));
  assert.match(one({ mode: 'word', items: [] }), /r\.read|steps\[0\]\.read: нужен \{ mode, items/);
  assert.match(one({ mode: 'sing', items: [card('ok')] }), /read\.mode: letters, word, phrase, dict, build, meet или memo/);
  assert.match(one({ mode: 'memo', items: [card('x')], do: [] }), /у memo нужны списки do и dont/);
  assert.match(one({ mode: 'build', items: [card('ok')] }), /у build нужен список звуков-кубиков/);
  assert.match(one({ mode: 'build', letters: ['o'], items: [card('ok'), card('oo')] }), /items\[0\]: «ok» не собрать из кубиков letters/);
  assert.doesNotMatch(one({ mode: 'build', letters: ['o'], items: [card('ok'), card('oo')] }), /items\[1\]/);
  assert.match(one({ mode: 'build', letters: ['kh', 'o'], items: [card('kho')] }), /read\.letters: кубик — один знак/); // экран режет слово по буквам
  assert.match(one({ mode: 'build', letters: ['o', 'k'], items: [card('o k')] }), /items\[0\]: у build слово без пробелов/);
  assert.match(one({ mode: 'build', letters: ['o', 'k'], items: [card('okokoko')] }), /items\[0\]: «okokoko» — больше 6 кубиков/);
  for (const f of ['letters', 'ear', 'hint']) assert.match(one({ mode: 'word', items: [card('ok')], [f]: f === 'letters' ? ['o'] : 1 }), new RegExp(`read\\.${f}: только у mode build`));
  assert.match(one({ mode: 'build', letters: ['o', 'k'], hint: 3, items: [card('ok')] }), /read\.hint: 0, 1 или 2/);
  assert.match(one({ mode: 'word', hl: 'middle', items: [card('ok')] }), /read\.hl: first или last/);
  assert.match(one({ mode: 'word', count: 'да', items: [card('ok')] }), /read\.count: true или false/);
  assert.match(one({ mode: 'word', drill: 1, items: [card('ok')] }), /read\.drill: true или false/);
  assert.match(one({ mode: 'word', pause: true, items: [card('ok')] }), /read\.pause: непустая строка/);
  assert.match(one({ mode: 'word', sounds: { k: 1 }, items: [card('ok')] }), /read\.sounds/);
  assert.match(one({ mode: 'word', sounds: { k: { audio: 'k.mp3' } }, items: [card('ok')] }), /read\.sounds/);
  assert.match(one({ mode: 'word', sounds: { k: {} }, items: [card('ok')] }), /read\.sounds/);
  assert.match(one({ mode: 'word', sounds: { k: { say: 'k', voice: 'x' } }, items: [card('ok')] }), /read\.sounds/);
  assert.match(one({ mode: 'word', items: [card('ok', { audio_mid: 'ok.mp3' })] }), /items\[0\]\.audio_mid: адрес записи/);
  assert.match(one({ mode: 'word', items: [card('ok', { audio: 'ok.mp3' })] }), /items\[0\]\.audio: адрес записи/);
  assert.match(one({ mode: 'word', items: [card('ok', { audio_seg: 'javascript:alert(1)' })] }), /items\[0\]\.audio_seg: адрес записи/);
  assert.match(one({ mode: 'word', items: [card('ok', { audio: '//x.test/ok.mp3' })] }), /items\[0\]\.audio: адрес записи/);
  assert.match(one({ mode: 'word', items: [card('ok', { audio: 'http://x.test/ok.mp3' })] }), /items\[0\]\.audio: адрес записи/);
  assert.match(one({ mode: 'word', items: [card('ok', { secret: 'да' })] }), /items\[0\]\.secret: true или false/);
  assert.match(one({ mode: 'word', items: [card('ok', { tr: 5 })] }), /items\[0\]\.tr: строка/);
  // read у шага другого типа
  assert.match(errs(lesson([{ id: 'c', title: 'В', prompt: '?', answer_type: 'choice', options: ['a', 'b'], expected: 0, hints: [], read: { mode: 'word', items: [card('ok')] } }])), /read: только у шага с answer_type read/);
});

test('«Лук» со звуком: say только у выстрела, по одному звуку на вариант', () => {
  const shot = (say: Obj | string, luk = true) => errs(lesson([{ id: 'l', title: 'В', prompt: '?', answer_type: 'choice', options: ['a', 'b'], expected: 0, hints: ['Слушайте'], ...(luk ? { game: 'luk' } : {}), say }]));
  assert.equal(shot({ q: { text: 'a' } }), '');
  assert.match(shot({ q: { text: 'a' } }, false), /say: только у выстрела «Лука»/);
  assert.match(shot({}), /say: нужен \{ q\?, options\? \}/);
  assert.match(shot({ q: { text: '' } }), /say\.q: \{ text, lang\?, audio\? \}/);
  assert.match(shot({ q: { text: 'a', audio: 'a.mp3' } }), /say\.q/);
  assert.match(shot({ options: [{ text: 'a' }] }), /say\.options: по одному/);
});

test('поля урока: intro и brik — true/false, win — {sounds, say, shaky?}, house — {sounds, words, say?}', () => {
  const ok = [readStep('r', { mode: 'word', items: [card('ok')] })];
  assert.match(errs(lesson(ok, { intro: 'да' })), /intro: true или false/);
  assert.match(errs(lesson(ok, { brik: 1 })), /brik: true или false/);
  assert.match(errs(lesson(ok, { win: { sounds: 0, say: 'x' } })), /win: \{ sounds/);
  assert.match(errs(lesson(ok, { win: { sounds: 2 } })), /win: \{ sounds/);
  assert.match(errs(lesson(ok, { win: { sounds: 2, say: 'x', sey: 'y' } })), /win: \{ sounds/); // опечатка в ключе
  assert.match(errs(lesson(ok, { house: { sounds: 'ok', words: [] } })), /house: \{ sounds/);
  assert.match(errs(lesson(ok, { house: { sounds: 'ok', words: ['ok'], say: { k: 2 } } })), /house: \{ sounds/);
});

test('POST /api/answer на шаге read: { ok } по числу карточек засчитан и хранится; иначе — 400', () => {
  const step = readStep('r', { mode: 'word', items: [card('ok'), card('ko')] }) as never;
  const r = checkAnswer(step, 0, { ok: [true, false] }, 'ru');
  assert.equal(r.correct, true);
  assert.deepEqual(r.stored, { ok: [true, false] });
  for (const bad of [{ ok: [true] }, { ok: [true, 'нет'] }, { ok: 'да' }, [true, false], null]) {
    assert.throws(() => checkAnswer(step, 0, bad, 'ru'), BadAnswer);
  }
  // «Что далось вам сложнее всего»: only — какие карточки читали в серии (номера в шаге, без повторов)
  assert.deepEqual(checkAnswer(step, 0, { ok: [true, false], only: [1] }, 'ru').stored, { ok: [true, false], only: [1] });
  assert.deepEqual(checkAnswer(step, 0, { ok: [true, true], only: [1, 0] }, 'ru').stored, { ok: [true, true], only: [1, 0] });
  for (const only of [[], [2], [-1], [0, 0], [0.5], ['1'], 1, null]) {
    assert.throws(() => checkAnswer(step, 0, { ok: [true, false], only }, 'ru'), BadAnswer, JSON.stringify(only));
  }
});

test('в браузер уходят read, say и поля урока intro, brik, win; на карту курса — intro и house', () => {
  const c = lesson([readStep('r', { mode: 'word', items: [card('ok')] })], { intro: true, brik: true, win: { sounds: 2, say: 'x' }, house: { sounds: 'ok', words: ['ok'] } });
  const p = publicLesson(c, () => 0);
  assert.equal(p.intro, true);
  assert.equal(p.brik, true);
  assert.deepEqual(p.win, { sounds: 2, say: 'x' });
  assert.deepEqual((p.steps as Obj[])[0].read, { mode: 'word', items: [card('ok')] });
  assert.deepEqual(islandOf(c), { icon: null, short: null, short_acc: null, intro: true, house: { sounds: 'ok', words: ['ok'] } });
  assert.deepEqual(islandOf(lesson([])), { icon: null, short: null, short_acc: null });
});

test('стрелка «→» для показа курса: только с TUTOR_DEMO_SKIP=1', () => {
  const was = process.env.TUTOR_DEMO_SKIP;
  try {
    delete process.env.TUTOR_DEMO_SKIP;
    assert.equal('demo_skip' in editionInfo(), false);
    process.env.TUTOR_DEMO_SKIP = 'yes';
    assert.equal('demo_skip' in editionInfo(), false);
    process.env.TUTOR_DEMO_SKIP = '1';
    assert.equal(editionInfo().demo_skip, true);
  } finally {
    if (was === undefined) delete process.env.TUTOR_DEMO_SKIP; else process.env.TUTOR_DEMO_SKIP = was;
  }
});
