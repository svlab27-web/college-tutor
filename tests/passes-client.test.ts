// Прошлые проходы в «Моей тетради» (эксперт, 021, решение Светланы 07.12) — что держит app/learn.js: сверху текущий
// «Проход N (текущий)», ниже прошлые от нового к старому; без прошлых — тетрадь как раньше. Вынутыми функциями, без базы.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fnSrc(name: string): string {
  const at = learn.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  let i = learn.indexOf('{', at), depth = 0;
  for (; i < learn.length; i++) {
    if (learn[i] === '{') depth++;
    else if (learn[i] === '}' && --depth === 0) break;
  }
  return learn.slice(at, i + 1);
}
const constSrc = (name: string) => { const m = new RegExp(`const ${name}=[^\\n]*`).exec(learn); assert.ok(m, name); return m[0]; };
const ru = learn.slice(learn.indexOf('const T={ru:{'), learn.indexOf('},kk:{'));
const fnTxt = (k: string) => { const m = new RegExp(`[\\s,]${k}:(n=>\`[^\`]*\`)`).exec(ru); assert.ok(m, k); return m[1]; };

const steps = [
  { id: 'l1', title: 'Выстрел', answer_type: 'choice' },
  { id: 'q1', title: 'Задание, вопрос 1', answer_type: 'open', result_label: 'Моя тема' },
  { id: 'q2', title: 'Задание, вопрос 2', answer_type: 'open' },
];
function client(S: Any): Any {
  const ctx: Any = { S: { lesson: { title: 'Практика 1', steps }, notebook: {}, passes: [], ...S } };
  vm.runInNewContext(`const T={nbTitle:'📓 Моя тетрадь',nbCopy:'Скопировать тетрадь',nbPass:${fnTxt('nbPass')},nbPassNow:${fnTxt('nbPassNow')}};
    const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;');const scoreTable=()=>'';const winTopic=()=>null;
    ${constSrc('pastOf')}
    ${['nbItems', 'nbPasses', 'nbBlocks', 'nbHtml', 'nbWith'].map(fnSrc).join('\n')}
    this.api2={nbHtml,nbBlocks,nbPasses,nbItems};`, ctx);
  return ctx;
}
const text = (h: string) => h.replace(/<[^>]+>/g, '|').split('|').map((x) => x.trim()).filter(Boolean);

test('прошлых проходов нет — тетрадь как раньше, без подписей «Проход»', () => {
  const c = client({ notebook: { q1: 'Сон и тревожность у взрослых' } });
  const h = c.api2.nbHtml();
  assert.doesNotMatch(h, /Проход|lv-nbpass/);
  assert.deepEqual(text(h), ['📓 Моя тетрадь', 'Моя тема', 'Сон и тревожность у взрослых', 'Скопировать тетрадь']);
  assert.equal(client({}).api2.nbHtml(), ''); // ни ответов, ни проходов — блока нет
});

test('есть прошлые: сверху «Проход 3 (текущий)», ниже «Проход 2», «Проход 1»; ответы — через esc', () => {
  const c = client({
    notebook: { q1: 'Бессонные ночи' },
    passes: [
      { pass: 1, at: '2026-12-07T10:00:00Z', notebook: { q1: 'Тревожность', q2: 'Первый <вариант>' } },
      { pass: 2, at: '2026-12-07T11:00:00Z', notebook: { q2: 'Второй вариант' } },
    ],
  });
  const h = c.api2.nbHtml();
  assert.deepEqual(text(h), [
    '📓 Моя тетрадь',
    'Проход 3 (текущий)', 'Моя тема', 'Бессонные ночи',
    'Проход 2', 'Задание, вопрос 2', 'Второй вариант',
    'Проход 1', 'Моя тема', 'Тревожность', 'Задание, вопрос 2', 'Первый &lt;вариант>',
    'Скопировать тетрадь',
  ]);
  assert.match(h, /<div class="lv-nbpass now"><div class="lv-nbph">Проход 3 \(текущий\)<\/div>/);
  assert.deepEqual(c.S.lesson.title, 'Практика 1'); // nbWith вернул урок на место
});

test('урок начат заново и ещё без ответов — видны только прошлые проходы', () => {
  const c = client({ passes: [{ pass: 1, at: 'x', notebook: { q1: 'Тревожность' } }] });
  assert.deepEqual(text(c.api2.nbHtml()), ['📓 Моя тетрадь', 'Проход 1', 'Моя тема', 'Тревожность', 'Скопировать тетрадь']);
  // мусор от сервера не роняет тетрадь
  assert.equal(client({ passes: [null, { pass: 'x' }, { pass: 2 }] }).api2.nbHtml(), '');
});

test('экран «Награды» и копирование — те же проходы; окно «Пройти заново» — тексты Светланы', () => {
  assert.match(learn, /const h=nbBlocks\(nbOfL\(l\)\);/);
  assert.match(learn, /const nb=all\.filter\(l=>!l\.soon&&nbOfL\(l\)\)\.map\(l=>\{const h=nbBlocks\(nbOfL\(l\)\);/); // все уроки с ответами или прошлыми проходами
  assert.match(learn, /function copyNb\(\)\{const bl=nbPasses\(\{steps:S\.lesson\.steps,passes:S\.passes\},nbItems\(\)\)/);
  assert.match(learn, /S\.passes=Array\.isArray\(r\.j\.passes\)\?r\.j\.passes:\[\];/);
  for (const k of ['nbPass', 'nbPassNow']) assert.equal((learn.match(new RegExp(`[\\s,{]${k}:`, 'g')) ?? []).length, 2, k);
});
