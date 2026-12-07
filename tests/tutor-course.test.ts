// План исправления после генпрогона 07.12: п. 4 (Тьютор знает курс целиком и отвечает на каждую часть вопроса),
// п. 13 (неполный ответ — уточнение по карточке шага) и п. 15 (отклик без пересказа). Без базы.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import type { Step } from '../api/_lib/lessons';
import { askRules } from '../api/_lib/ask';
import { joinAnswers } from '../api/_lib/routes/ask';
import { buildMessages, courseText, promptVersion, rules, COURSE_TEXT_MAX, type CourseLesson } from '../api/_lib/tutor';
import { validateLesson, SUMMARY_MAX, type Obj } from '../scripts/lessons';

const asEdition = <T>(ed: string, fn: () => T): T => {
  const saved = process.env.EDITION;
  process.env.EDITION = ed;
  try { return fn(); } finally { if (saved === undefined) delete process.env.EDITION; else process.env.EDITION = saved; }
};

const course: CourseLesson[] = [
  { title: 'Знакомство', summary: 'Путь в онлайн это система.', current: false },
  { title: 'Практика 2: карта пути клиента', summary: 'Точка А, точка Б и три шага клиента.', current: false },
  { title: 'Заключение', summary: 'Итоги и первый шаг на 24 часа.', current: true },
];
const lesson = { title: 'Заключение', skill: 'Подведите итоги', story: 'Зачем: увидеть, что изменилось.', steps: [] };
const step = { id: 'v1', title: 'Итоги', prompt: 'Посмотрите видео', answer_type: 'video', hints: [] } as unknown as Step;

test('п. 4: краткое содержание курса уходит Тьютору первым блоком, текущий урок отмечен', () => {
  const m = buildMessages({ lang: 'ru', subject: 'Курс', lesson, step, mode: 'chat', question: 'Как это связано с путём клиента?', history: [], course });
  const ctx = m[1].content;
  assert.ok(ctx.startsWith('Краткое содержание курса, уроки по порядку'), ctx.slice(0, 80));
  assert.match(ctx, /- «Практика 2: карта пути клиента»: Точка А, точка Б и три шага клиента\./);
  assert.match(ctx, /- «Заключение» \(этот урок\): Итоги/);
  assert.ok(ctx.indexOf('Практика 2') < ctx.indexOf('Урок: «Заключение»'));
});

test('п. 4: без кратких содержаний (колледж) блока нет, запрос как раньше', () => {
  const a = buildMessages({ lang: 'ru', subject: 'Курс', lesson, step, mode: 'chat', question: 'вопрос', history: [] });
  const b = buildMessages({ lang: 'ru', subject: 'Курс', lesson, step, mode: 'chat', question: 'вопрос', history: [], course: course.map((l) => ({ ...l, summary: ' ' })) });
  assert.deepEqual(a, b);
  assert.doesNotMatch(a[1].content, /Краткое содержание курса/);
  assert.equal(courseText(undefined), '');
});

test('п. 4: краткое содержание курса не длиннее предела, переносы схлопнуты', () => {
  const long = Array.from({ length: 10 }, (_, i) => ({ title: `Урок ${i}`, summary: 'слово\nслово '.repeat(60), current: false }));
  const t = courseText(long);
  assert.ok(Array.from(t).length <= COURSE_TEXT_MAX + 100);
  assert.ok(t.endsWith('…'));
  assert.doesNotMatch(t.split('\n').slice(1).join(' '), /слово\nслово/);
});

test('п. 4: у эксперта правила про курс и «ответь на каждую часть», новая версия правил; колледж без изменений', () => {
  const ex = asEdition('expert', () => ({ r: rules('Курс', 'ru'), v: promptVersion() }));
  assert.match(ex.r, /Опирайся только на материал урока, краткое содержание курса и эталон ниже\./);
  assert.match(ex.r, /Если это было в другом уроке курса, назови урок/);
  assert.match(ex.r, /Если в вопросе несколько частей, ответь коротко на каждую часть\./);
  assert.match(ex.r, /Ответов участника из прошлых уроков ты не видишь\./);
  assert.match(ex.r, /все его ответы записаны в его тетради, и верни к шагу\./);
  assert.match(ex.v, /-expert4$/);
  const co = asEdition('college', () => ({ r: rules('Курс', 'ru'), v: promptVersion() }));
  assert.match(co.r, /- Опирайся только на материал урока и эталон ниже\. Эталон/);
  assert.match(co.r, /скажи, что в этом уроке об этом подробно не говорится, и верни к шагу\.\n- 1–3 предложения/);
  assert.match(co.r, /Один вопрос в конце — не больше\.\n- Если студент ответил верно/);
  assert.doesNotMatch(co.r, /краткое содержание курса|каждую часть|тетради/);
  assert.equal(co.v, 'tutor-2026-12-02-ty');
});

test('lessons:check: summary — непустая строка до SUMMARY_MAX знаков', () => {
  const base = JSON.parse(readFileSync(resolve(__dirname, '..', '..', 'content', 'python/01-skidka-v-kafe.json'), 'utf8')) as Obj;
  const errs = (summary: unknown) => validateLesson({ ...base, summary } as Obj).filter((e) => /^summary:/.test(e));
  assert.deepEqual(errs('Две строки о том, что в уроке.'), []);
  assert.equal(errs('').length, 1);
  assert.equal(errs(42).length, 1);
  assert.equal(errs('а'.repeat(SUMMARY_MAX + 1)).length, 1);
  assert.deepEqual(validateLesson(base).filter((e) => /summary/.test(e)), []);
});

test('п. 15 и 13: правила задания — отклик без пересказа, уточнение недостающей части по карточке', () => {
  const r = askRules('Курс', 'ru');
  assert.match(r, /Ответ участника НЕ пересказываешь и не перечисляешь/);
  assert.match(r, /из каких частей состоит полный ответ, а одной из частей нет/);
  assert.match(r, /Сверх того, что перечислено в карточке шага, подробности и глубину не добирай/);
});

test('п. 13: строка тетради после уточнения — ответ до уточнения и после, без повтора', () => {
  assert.equal(joinAnswers(['Один ответ']), 'Один ответ');
  assert.equal(joinAnswers(['Запустить продажи', 'Клиент делает первые продажи']), 'Запустить продажи. Клиент делает первые продажи');
  assert.equal(joinAnswers(['Продажи!', 'И трафик']), 'Продажи! И трафик');
  assert.equal(joinAnswers(['Продажи', 'Продажи и трафик, 6 из 10']), 'Продажи и трафик, 6 из 10', 'переписал целиком — прежний не дублируем');
  assert.equal(joinAnswers(['А', 'Клиент начинает']), 'А. Клиент начинает', 'совпадение по целым словам');
  assert.ok(!joinAnswers(['раз', 'два', 'три']).includes('\n'), 'перевод строки — только для уточнения автора');
});
