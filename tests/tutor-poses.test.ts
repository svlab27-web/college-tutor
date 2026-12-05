// A12: Тьютор в уроке у эксперта — позы, реакции на ответ, серия верных с первой попытки, подсказка при промахе. Без базы.
// Приложение участника — один файл без сборки (app/learn.js): функции A12 вынимаем из него и запускаем в песочнице,
// остальное проверяем по разметке.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const APP = resolve(__dirname, '..', '..', 'app');
const js = readFileSync(resolve(APP, 'learn.js'), 'utf8');

/** Исходник функции из learn.js по имени: от «function имя(» до парной скобки. */
function fnSrc(name: string): string {
  const at = js.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  let i = js.indexOf('{', at), depth = 0;
  for (; i < js.length; i++) {
    if (js[i] === '{') depth++;
    else if (js[i] === '}' && --depth === 0) break;
  }
  return js.slice(at, i + 1);
}

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const T = {
  tutor: 'Тьютор', lukHit: '🎯 В цель!', lukMiss: 'Мимо.', rOk: 'Верно!', rOkLate: 'Верно! Разобрались.', rMiss: 'Пока не так.', partsBad: 'Часть неверна.',
  rSeries: (n: number) => `🔥 ${n} подряд`,
};
function sandbox(game: boolean): Obj {
  const ctx: Obj = {
    S: { game, series: 0, hints: {}, first: {} }, T,
    esc: (x: string) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  };
  vm.runInNewContext(`const TI=n=>\`img/tutor/\${n}.webp\`;${fnSrc('tSay')}${fnSrc('reactHtml')}${fnSrc('gameMark')}
    this.tSay=tSay;this.reactHtml=reactHtml;this.gameMark=gameMark;`, ctx);
  return ctx;
}

test('серия: верно с первой попытки +1, не с первой и промах — с нуля; 3-й и 5-й подряд — прыжок; видео и «нейтрально» не считаются', () => {
  const c = sandbox(true);
  const step = (id: string, extra: Obj = {}) => ({ id, answer_type: 'choice', hints: ['подсказка'], ...extra });
  const mark = (s: Obj, correct: boolean | null, fresh = true) => { const r: Obj = { correct }; c.gameMark(s, r, fresh); return r; };
  assert.equal(mark(step('a'), true).series, 1);
  assert.equal(mark(step('b'), true).series, 2);
  const r3 = mark(step('c'), true);
  assert.equal(r3.series, 3);
  assert.match(c.reactHtml(step('c'), r3, ''), /img\/tutor\/jump\.webp[\s\S]*🔥 3 подряд/);
  assert.equal(mark(step('v', { answer_type: 'video' }), true).series, undefined); // просмотр видео — не ответ
  assert.equal(c.S.series, 3);
  assert.equal(mark(step('n'), null).series, undefined);
  assert.equal(mark(step('d'), true, false).series, 0); // верно, но не с первой попытки — серия прерывается
  assert.equal(c.S.series, 0);
  assert.equal(mark(step('e'), true).series, 1);
  assert.match(c.reactHtml(step('e'), { correct: true, first: true, series: 1 }, ''), /happy\.webp[\s\S]*<strong>Верно!<\/strong>(?![\s\S]*🔥)/);
  const miss = mark(step('f'), false);
  assert.equal(c.S.series, 0);
  assert.equal(c.S.hints.f, 1, 'промах — первая подсказка сразу открыта');
  assert.equal(miss.first, false);
  const ind = step('g', { independent: true });
  mark(ind, false);
  assert.equal(c.S.hints.g, undefined, 'в самостоятельной подсказок нет');
});

test('реакция на промах: поза «подсказка», текст сервера экранирован, подсказки урока внутри; «Верно!» сервера не повторяем', () => {
  const c = sandbox(true);
  const h = c.reactHtml({ id: 'a', answer_type: 'choice' }, { correct: false, feedback: '<b>x</b> не так', parts: { choice: false } }, '<p>💡 п</p>');
  assert.match(h, /class="lv-tsay miss"><img class="lv-pose" src="img\/tutor\/hint\.webp" alt="" aria-hidden="true">/);
  assert.match(h, /<strong>&lt;b&gt;x&lt;\/b&gt; не так<\/strong> Часть неверна\.<p>💡 п<\/p>/);
  assert.match(c.reactHtml({ id: 'l', game: 'luk' }, { correct: false }, ''), /<strong>Мимо\.<\/strong>/);
  assert.doesNotMatch(c.reactHtml({ id: 'a' }, { correct: true, first: true, feedback: 'Верно!' }, ''), /Верно!<\/strong> Верно!/);
});

test('колледж: разметка Тьютора прежняя, серии и автоподсказки нет', () => {
  const c = sandbox(false);
  assert.equal(c.tSay('happy', 'Текст'), '<div class="lv-msgs"><div class="lv-msg ai"><b>🧑‍🏫 Тьютор</b>Текст</div></div>');
  const r: Obj = { correct: false };
  c.gameMark({ id: 'a', answer_type: 'choice', hints: ['п'] }, r, true);
  assert.equal(r.first, undefined);
  assert.equal(c.S.hints.a, undefined);
  assert.match(js, /const gr=S\.game&&res&&res\.correct!==null&&s\.answer_type!=='video';/); // реакция вместо полосы ответа — только у эксперта
  assert.match(js, /S\.game&&!gr\?tSay\('hint',hl\):`<div class="lv-hints">\$\{hl\}<\/div>`/);
});

test('картинки поз: каждая, на которую ссылается код, есть, не тяжелее 40 КБ; лишних нет', () => {
  const used = new Set<string>();
  for (const m of js.matchAll(/TI\('([a-z0-9-]+)'\)/g)) used.add(m[1]);
  for (const m of js.matchAll(/'(happy|hint|jump|walk|bow|listen|clarify|encourage|calm)'/g)) used.add(m[1]);
  const files = readdirSync(resolve(APP, 'img', 'tutor')).map((f) => f.replace(/\.webp$/, ''));
  assert.deepEqual([...used].sort(), files.sort());
  for (const n of used) {
    const f = resolve(APP, 'img', 'tutor', `${n}.webp`);
    assert.ok(existsSync(f) && statSync(f).size < 40_000, n);
  }
  for (const m of js.matchAll(/<img class="lv-(pose|hero|endpose|av)[^>]*>/g)) assert.match(m[0], /alt="" aria-hidden="true"/, m[0]); // поза — украшение
});

test('«Лук», карта, финал, тёмная тема Telegram, без движения по настройке', () => {
  assert.match(js, /const aim=!res&&!done\?tSay\('bow',k===0\?T\.lukHow:T\.lukAim\):'';/);
  assert.match(js, /<img class="lv-endpose" src="\$\{TI\(hits===n\?'jump':'happy'\)\}"/);
  assert.match(js, /<img class="lv-hero\$\{S\.justDone!==null\?' jump':''\}"/); // прыжок — только сразу после пройденного уровня
  assert.match(js, /\$\{S\.game\?`<img class="lv-endpose" src="\$\{TI\('jump'\)\}"/);
  assert.match(js, /html\[data-theme=dark\] \.lv-tsay\.miss \.lv-msg\.ai\{/); // тема приложения — data-theme (Telegram), не системная
  assert.doesNotMatch(js, /prefers-color-scheme:dark\)\{\.lv-tsay/);
  assert.match(js, /@media \(prefers-reduced-motion:reduce\)\{\.lv-tsay\.jump \.lv-pose,\.lv-hero\.jump\{animation:none\}\}/);
});

test('личный вопрос: последняя реплика Тьютора с позой по вердикту', () => {
  assert.match(js, /pose:j\.verdict==='clarify'\?'clarify':j\.kind==='crisis'\?'calm':'listen'/);
  assert.match(js, /j\.verdict==='accept'\?'happy':'listen'\)/);
  assert.match(js, /S\.game&&i===lastAi\?tSay\(m\.pose\|\|'listen',esc\(m\.text\)\)/);
});

test('тексты реакций — на двух языках, без длинного тире в русских', () => {
  for (const k of ['rOk', 'rOkLate', 'rMiss', 'lukAim', 'rSeries']) {
    assert.equal((js.match(new RegExp(`[\\s,{]${k}:`, 'g')) ?? []).length, 2, k);
  }
  for (const line of js.split('\n').filter((l) => /rOk:|rSeries:/.test(l))) assert.ok(!line.includes('—'), line.slice(0, 60));
});

test('финал: «До серебра» только если в уроке есть самостоятельная задача (как на карте)', () => {
  assert.match(js, /\$\{T\.medalNext\[md\]&&\(md!=='bronze'\|\|L\.steps\.some\(x=>x\.independent\)\)\?` \$\{T\.medalNext\[md\]\}`:''\}/);
});
