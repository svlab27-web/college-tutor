// Задание урока как разговор (замечание Эльвиры 05.12, п. 10): у личного вопроса (open) вступление Тьютора (intro),
// «Ваши баллы» из шага score (scores.from) и уточнение автора (followup) — без ИИ, ответ на него второй строкой тетради.
// Без базы: проверка урока и сервер — функциями, приложение участника (app/learn.js) — вынутыми функциями в песочнице.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { publicStep, type Step } from '../api/_lib/lessons';
import { structureDiff, structureOf, validateLesson, type Obj } from '../scripts/lessons';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const base = JSON.parse(readFileSync(resolve(__dirname, '..', '..', 'content', 'python/01-skidka-v-kafe.json'), 'utf8')) as Obj;

/** Строка-определение «const имя=…» целиком (до конца строки). */
function constSrc(js: string, name: string): string {
  const m = new RegExp(`const ${name}=[^\\n]*`).exec(js);
  assert.ok(m, name);
  return m[0];
}
/** Исходник функции по имени: от «function имя(» до парной скобки. */
function fnSrc(js: string, name: string): string {
  const at = js.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  let i = js.indexOf('{', at), depth = 0;
  for (; i < js.length; i++) {
    if (js[i] === '{') depth++;
    else if (js[i] === '}' && --depth === 0) break;
  }
  return js.slice(at, i + 1);
}

const topics: Obj = { id: 'tp', title: 'Мои темы', prompt: 'Запишите темы.', answer_type: 'topics', hints: [], topics: { min: 1, max: 5 } };
const score: Obj = { id: 'sc', title: 'Оценка тем', prompt: 'Оцените.', answer_type: 'score', hints: [], score: { from: 'tp', criteria: ['Приходят', 'Нравится'], min: 1, max: 10 } };
const q = (id: string, extra: Obj = {}): Obj => ({ id, title: `Вопрос ${id}`, prompt: 'Ваш ответ?', answer_type: 'open', hints: [], ...extra });
const q1 = q('q1', { intro: 'Последний шаг урока: 3 коротких вопроса.', followup: { text: 'А почему именно она?', help: 'Назовите причину.' } });
const q2 = q('q2', { scores: { from: 'sc' }, followup: { text: 'Что сильнее всего повлияло на баллы?' } });
const lesson = { ...base, steps: [topics, score, q1, q2] };

test('lessons:check: intro, followup, scores у вопроса задания; scores.from — шаг score выше', () => {
  assert.deepEqual(validateLesson(lesson), []);
  const errs = (st: Obj[]) => validateLesson({ ...base, steps: st }).join('\n');
  assert.match(errs([q('a', { scores: { from: 'sc' } }), topics, score]), /steps\[0\]\.scores\.from: шаг «sc» должен быть выше/);
  assert.match(errs([topics, score, q('a', { scores: { from: 'tp' } })]), /steps\[2\]\.scores\.from: «tp» — не шаг score/);
  assert.match(errs([{ ...topics, followup: { text: 'Почему?' } }]), /steps\[0\]\.followup: только у шага с answer_type open/);
});

test('перевод: уточнение и «Ваши баллы» те же, тексты переводятся', () => {
  const kk = { ...lesson, steps: [topics, score, { ...q1, intro: 'Кіріспе', followup: { text: 'Неге?' } }, q2] };
  assert.deepEqual(structureDiff(structureOf(lesson), structureOf(kk)), []);
  const { followup, ...q1NoFu } = q1; // eslint-disable-line @typescript-eslint/no-unused-vars
  const noFu = { ...lesson, steps: [topics, score, q1NoFu, q2] };
  assert.ok(structureDiff(structureOf(lesson), structureOf(noFu)).some((d) => /followup/.test(d)));
});

test('сервер: вступление, уточнение и ссылка на оценку уходят участнику; карточка ИИ (ask) — нет', () => {
  const p = publicStep({ ...q1, ask: { card: 'для ИИ' } } as unknown as Step, 0);
  assert.equal(p.intro, 'Последний шаг урока: 3 коротких вопроса.');
  assert.deepEqual(p.followup, { text: 'А почему именно она?', help: 'Назовите причину.' });
  assert.equal(p.ask, undefined);
  assert.deepEqual(publicStep(q2 as unknown as Step, 0).scores, { from: 'sc' });
});

test('приложение: «Ваши баллы» — по сумме, тема через esc; ждём ответ на уточнение, пока в строке тетради одна строка', () => {
  const ctx: Any = {
    S: { lesson: { steps: [topics, score, q1, q2] }, notebook: {}, solved: new Set<string>(), ask: {} },
    T: { askScores: 'Ваши баллы', podPts: (n: number, m: number) => `${n} из ${m}` },
  };
  vm.runInNewContext(`${constSrc(learn, 'esc')}${constSrc(learn, 'nbOf')}${fnSrc(learn, 'askOf')}${constSrc(learn, 'fuOf')}${constSrc(learn, 'fuPend')}${fnSrc(learn, 'askScores')}${fnSrc(learn, 'askRecall')}
    this.askScores=askScores;this.fuPend=fuPend;`, ctx);
  const [, , s1, s2] = ctx.S.lesson.steps;
  assert.equal(ctx.askScores(s2), '', 'оценки ещё нет — списка нет');
  ctx.S.notebook.sc = { rows: [{ topic: 'Реклама', values: [3, 4] }, { topic: '<b>Боты</b>', values: [9, 8] }], max: 20 };
  assert.equal(ctx.askScores(s2), '\n\n<strong>Ваши баллы:</strong>\n&lt;b&gt;Боты&lt;/b&gt;: 17 из 20\nРеклама: 7 из 20');
  assert.equal(ctx.askScores(s1), '', 'без scores — без списка');
  assert.equal(ctx.fuPend(s1), false, 'ещё не ответили');
  ctx.S.solved.add('q1');
  ctx.S.notebook.q1 = 'Боты, 17 из 20';
  assert.equal(ctx.fuPend(s1), true, 'ответ записан — ждём ответ на уточнение');
  ctx.S.notebook.q1 = 'Боты, 17 из 20\nМного клиентов';
  assert.equal(ctx.fuPend(s1), false, 'на уточнение ответили');
  ctx.S.notebook.q1 = 'Боты';
  ctx.S.ask.q1 = { msgs: [], edit: true };
  assert.equal(ctx.fuPend(s1), false, '«Изменить ответ» — снова вопрос шага');
});
