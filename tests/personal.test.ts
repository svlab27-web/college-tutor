// A15б: личные задания «Мои темы», «Оценка тем», «Пьедестал» — проверка формы ответа, тетрадь, lessons:check, скелет перевода. Без базы.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { BadAnswer, checkAnswer, publicStep, type Step } from '../api/_lib/lessons';
import { checkPersonal, notebookEntry, PersonalBad } from '../api/_lib/personal';
import { structureDiff, structureOf, validateLesson, type Obj } from '../scripts/lessons';

const CONTENT = resolve(__dirname, '..', '..', 'content');
const base = JSON.parse(readFileSync(resolve(CONTENT, 'python/01-skidka-v-kafe.json'), 'utf8')) as Obj;

const topics = { id: 'tp', title: 'Мои темы', prompt: 'Запишите темы.', answer_type: 'topics', hints: [], topics: { min: 3, max: 5 } } as Step;
const score = {
  id: 'sc', title: 'Оценка', prompt: 'Оцените.', answer_type: 'score', hints: [],
  score: { from: 'tp', criteria: ['Приходят', 'Нравится', 'Объяснить', 'Платят'], min: 1, max: 10 },
} as Step;
const podium = { id: 'pod', title: 'Пьедестал', prompt: 'Проверим.', answer_type: 'podium', hints: [], podium: { from: 'sc', questions: ['Да?', 'Точно?'] } } as Step;

test('темы: от min до max, без повторов (регистр и пробелы не важны), до 80 знаков', () => {
  const r = checkAnswer(topics, 0, ['Реклама', ' Упаковка  продукта ', 'Вебинар'], 'ru');
  assert.equal(r.correct, true);
  assert.deepEqual(r.stored, { items: ['Реклама', 'Упаковка продукта', 'Вебинар'], text: 'Реклама; Упаковка продукта; Вебинар' });
  assert.equal(r.typed?.full, 'Реклама\nУпаковка продукта\nВебинар'); // по нему фильтр личных данных
  for (const bad of [['а', 'б'], ['а', 'б', 'в', 'г', 'д', 'е'], ['а', 'А ', 'в'], ['а', '', 'в'], ['а', 'б', 'х'.repeat(81)], 'а; б; в', [1, 2, 3]]) {
    assert.throws(() => checkAnswer(topics, 0, bad, 'ru'), BadAnswer, JSON.stringify(bad));
  }
});

test('оценка: по каждой теме баллы по каждому критерию в пределах; в тетрадь — строки и максимум, Тьютору — текст по убыванию', () => {
  const ans = [{ topic: 'Реклама', values: [9, 8, 7, 9] }, { topic: 'Вебинар', values: [4, 9, 6, 3] }, { topic: 'Упаковка', values: [6, 7, 8, 5] }];
  const r = checkAnswer(score, 0, ans, 'ru');
  assert.equal(r.stored.max, 40);
  assert.deepEqual(r.stored.rows, ans);
  assert.equal(r.stored.text, 'Реклама: 33 из 40; Упаковка: 26 из 40; Вебинар: 22 из 40');
  for (const bad of [
    [{ topic: 'А', values: [9, 8, 7] }], // не все критерии
    [{ topic: 'А', values: [0, 8, 7, 9] }], // меньше min
    [{ topic: 'А', values: [11, 8, 7, 9] }],
    [{ topic: 'А', values: [9.5, 8, 7, 9] }],
    [{ topic: 'А', values: [9, 8, 7, 9] }, { topic: 'а ', values: [1, 1, 1, 1] }], // одна тема дважды
    [{ topic: 'А', values: [9, 8, 7, 9], extra: 1 }],
    [],
    { topic: 'А', values: [9, 8, 7, 9] },
  ]) assert.throws(() => checkAnswer(score, 0, bad, 'ru'), BadAnswer, JSON.stringify(bad));
});

test('пьедестал: только выбранная тема (самопроверка «да» на всё — на клиенте); казахский текст для Тьютора', () => {
  assert.deepEqual(checkAnswer(podium, 0, { topic: 'Реклама' }, 'ru').stored, { topic: 'Реклама', text: 'Выбрана тема «Реклама»: на все вопросы самопроверки ответ «да».' });
  assert.match(String(checkAnswer(podium, 0, { topic: 'Реклама' }, 'kk').stored.text), /тақырыбы таңдалды/);
  for (const bad of [{}, { topic: '' }, { topic: 'А', yes: true }, 'Реклама']) assert.throws(() => checkAnswer(podium, 0, bad, 'ru'), BadAnswer);
  assert.throws(() => checkPersonal({ answer_type: 'podium' }, { topic: 'А' }, 'ru'), PersonalBad); // нет настроек — ответ не принимаем
});

test('участнику уходят настройки шага (тексты автора), лишнее — нет', () => {
  const s = { ...score, score: { ...(score.score as Obj), short: ['П', 'Н', 'О', 'Д'], secret: 1 } } as Step;
  assert.deepEqual(publicStep(s, 0).score, { from: 'tp', criteria: ['Приходят', 'Нравится', 'Объяснить', 'Платят'], min: 1, max: 10, short: ['П', 'Н', 'О', 'Д'] });
  assert.deepEqual(publicStep(topics, 0).topics, { min: 3, max: 5 });
  assert.deepEqual(publicStep(podium, 0).podium, { from: 'sc', questions: ['Да?', 'Точно?'] });
});

test('тетрадь: из попытки — только поля своего типа', () => {
  assert.deepEqual(notebookEntry('topics', { items: ['а', 'б'], text: 'а; б' }), { items: ['а', 'б'] });
  assert.deepEqual(notebookEntry('score', { rows: [{ topic: 'а', values: [1] }], max: 10, text: '…' }), { rows: [{ topic: 'а', values: [1] }], max: 10 });
  assert.deepEqual(notebookEntry('podium', { topic: 'а', text: '…' }), { topic: 'а' });
  assert.equal(notebookEntry('podium', { pii: true }), null); // ответ с личными данными в тетрадь не попадает
});

test('lessons:check: настройки и ссылки from — на шаг нужного типа выше; перевод — тот же скелет', () => {
  const lesson = (steps: Obj[]) => ({ ...base, steps });
  assert.deepEqual(validateLesson(lesson([topics, score, podium] as unknown as Obj[])), []);
  const errs = (steps: Obj[]) => validateLesson(lesson(steps)).join('\n');
  assert.match(errs([score, topics] as unknown as Obj[]), /score\.from: шаг «tp» должен быть выше/);
  assert.match(errs([topics, { ...podium, podium: { from: 'tp', questions: ['?'] } }] as unknown as Obj[]), /podium\.from: «tp» — не шаг score/);
  assert.match(errs([{ ...topics, topics: { min: 4, max: 3 } }] as unknown as Obj[]), /topics: \{ min, max \}/);
  for (const [min, max] of [[1, 1], [0, 10], [1, 12]]) { // 0 — «не оценено» в приложении; больше 11 кнопок на критерий — нет
    assert.match(errs([topics, { ...score, score: { ...(score.score as Obj), min, max } }] as unknown as Obj[]), /steps\[1\]\.score:/, `${min}…${max}`);
  }
  assert.deepEqual(validateLesson(lesson([topics, { ...score, score: { ...(score.score as Obj), min: 1, max: 11 } }] as unknown as Obj[])), []);
  assert.match(errs([topics, { ...score, score: { ...(score.score as Obj), short: ['а'] } }] as unknown as Obj[]), /score\.short/);
  assert.match(errs([{ ...topics, expected: 1, game: 'luk' }] as unknown as Obj[]), /expected: у личного задания/);
  assert.match(errs([{ ...topics, independent: true }] as unknown as Obj[]), /не бывает самостоятельной/);
  assert.match(errs([{ ...base.steps && (base.steps as Obj[])[0], podium: { from: 'x', questions: ['?'] } }] as Obj[]), /podium: только у шага с answer_type podium/);
  // перевод: другое число критериев — расходится скелет
  const ru = lesson([topics, score] as unknown as Obj[]);
  const kk = lesson([topics, { ...score, score: { ...(score.score as Obj), criteria: ['а', 'б', 'в'] } }] as unknown as Obj[]);
  assert.ok(structureDiff(structureOf(ru), structureOf(kk)).some((d) => /criteria/.test(d)));
  const kkOk = lesson([topics, { ...score, score: { ...(score.score as Obj), criteria: ['а', 'б', 'в', 'г'] } }] as unknown as Obj[]);
  assert.deepEqual(structureDiff(structureOf(ru), structureOf(kkOk)), []);
});

test('приложение участника: три экрана, сохранение через /api/answer, тетрадь с таблицей; тексты на двух языках', () => {
  const js = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');
  assert.match(js, /const PERS=\['topics','score','podium'\]/);
  assert.match(js, /if\(a==='pyes'\)\{if\(x\.q<s\.podium\.questions\.length-1\)\{x\.q\+\+;lesson\(\);return\}/); // «да» на все — только потом запись
  assert.match(js, /if\(a==='pno'\)\{x\.q=0;x\.no=true;lesson\(\);return\}/);
  assert.match(js, /x\.pick=0;S\.idx=j;lesson\(true\);return\}/); // пересмотр оценки — снова с первой темы
  assert.match(js, /h:scoreTable\(x,e,winTopic\(\)\)/);
  // ревью: оценка — только по записанным темам; изменили темы или оценку — зависимые шаги снова к правке; пока идёт запись — ничего не меняем
  assert.match(js, /const topicsFor=s=>\{const src=s\.score&&S\.lesson\.steps\.find\(x=>x\.id===s\.score\.from\);return src&&\(nbOf\(src\.id\)\|\|\{\}\)\.items\|\|\[\]\}/);
  assert.match(js, /if\(before!=='null'&&before!==JSON\.stringify\(S\.notebook\[s\.id\]\)&&staleAfter\(s\)\)/);
  assert.match(js, /old=ix\.some\(j=>isStale\(steps\[j\]\)\),sub=old\?`<span class="nm">↻ \$\{T\.psStaleMap\}<\/span>`/); // на карте — «нужно обновить» под платформой (по всем шагам этапа)
  assert.match(js, /if\(!s\|\|!isPers\(s\)\|\|S\.busy\)return/);
  assert.match(js, /S\.busy=false;if\(S\.lesson!==L\)return;\n    if\(!r\)say\(T\.fail\)/);
  assert.match(js, /s\.answer_type!=='open'&&!isPers\(s\)\)btns\.push\(`<button type="button" class="btn secondary" data-act="task"/); // «Спросить тьютора» — нет, как у open
  for (const k of ['tpAdd', 'tpPh', 'tpNeed', 'tpDone', 'tpDel', 'tpDup', 'tpFull', 'psEdit', 'scOf', 'scHow', 'scSum', 'scPrev', 'scNext', 'scDone', 'scNoTopics', 'podTitle', 'podPts', 'podCheck', 'podQ', 'psYes', 'psNo', 'podNo', 'podRescore', 'podOther', 'podNoRows', 'podChosen', 'nbLegend', 'nbTopic', 'psStaleSc', 'psStalePod', 'psStaleMap']) {
    assert.equal((js.match(new RegExp(`[\\s,{]${k}:`, 'g')) ?? []).length, 2, k);
  }
  for (const line of js.split('\n').filter((l) => /tpAdd:|scOf:|podTitle:|podNo:/.test(l))) assert.ok(!line.includes('—'), line.slice(0, 50));
});
