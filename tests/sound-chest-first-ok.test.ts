// Сундучок пополняется сразу (решение Светланы 12.12: «изучил звук — и он в сундучок попал»; «при первом „верно“»):
// звук урока ложится в сундучок с первого «верно» на его карточке (шаг read, режим letters), кирпичик летит с карточки
// в сундучок в шапке урока. Звуки урока — house.sounds и звуки, которые урок даёт прочитать по одному (letters с сервера),
// поэтому сундучок есть и в Знакомстве. На медали падают только звуки, которые ещё не попали в сундучок.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { islandOf, lettersOf } from '../api/_lib/routes/lessons';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const fnSrc = (name: string) => {
  const at = learn.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  let i = learn.indexOf('{', at), depth = 0;
  for (; i < learn.length; i++) {
    if (learn[i] === '{') depth++;
    else if (learn[i] === '}' && --depth === 0) break;
  }
  return learn.slice(at, i + 1);
};
const constSrc = (name: string) => { const m = new RegExp(`const ${name}=[^\\n]*`).exec(learn); assert.ok(m, name); return m[0]; };
const CHT = /(const CHT=\{[^\n]*\n[^\n]*\};)/.exec(learn)![1];

function load(S: Any, RD: Any = {}): Any {
  const ctx: Any = { S: { solved: new Set(), neutral: new Set(), ...S }, RD };
  vm.runInNewContext(`${['esc', 'cubeCls', 'brik', 'CH', 'CHG', 'CH_OPEN', 'CH_SHUT', 'CH_BODY', 'chestSvg', 'chSnd', 'chFly', 'passed', 'chestNew'].map(constSrc).join('\n')}\n${CHT}\n`
    + `${['chestOf', 'chestOk', 'chestNow', 'chestBtn', 'chestWinHtml'].map(fnSrc).join('\n')}\n`
    + 'this.chestOf=chestOf;this.chestNow=chestNow;this.chestBtn=chestBtn;this.chestWinHtml=chestWinHtml;this.chestNew=chestNew;this.CHT=CHT;', ctx);
  return ctx;
}
const letters = (id: string, texts: string[]) => ({ id, answer_type: 'read', read: { mode: 'letters', items: texts.map((text) => ({ text })) } });
const intro = { id: 'l0', subject: 'r', letters: 'a' };
const l1 = { id: 'l1', subject: 'r', house: { sounds: 'satp', words: ['sat'] }, letters: 'tasp' };
const l2 = { id: 'l2', subject: 'r', house: { sounds: 'cmnd', words: ['cat'] }, letters: 'astpcmnd' };
const list = [intro, l1, l2];
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));

test('сервер: letters — звуки шагов read в режиме letters, по одному, в порядке урока; без них поля нет', () => {
  const content = { steps: [letters('r1', ['t', 'a', 's', 'p', 'a', 't']), { id: 'w', answer_type: 'read', read: { mode: 'words', items: [{ text: 'sat' }] } }, letters('r2', ['m', 'A', 'sh'])] };
  assert.equal(lettersOf(content), 'tasp' + 'm'); // слова, заглавные и сочетания не звуки
  assert.equal(islandOf(content).letters, 'taspm');
  assert.equal('letters' in islandOf({ steps: [] }), false);
  assert.equal(lettersOf({}), '');
});

test('состав: Знакомство даёт a, урок 1 — новые s, t, p (a уже в сундучке), урок 2 — c, m, n, d', () => {
  const c = load({ list, lesson: { brik: true } });
  assert.deepEqual(plain(c.chestOf({ id: 'l0', subject: 'r' })), { old: [], add: ['a'] });
  assert.deepEqual(plain(c.chestOf({ id: 'l1', subject: 'r' })), { old: ['a'], add: ['s', 't', 'p'] });
  assert.deepEqual(plain(c.chestOf({ id: 'l2', subject: 'r' })), { old: ['a', 's', 't', 'p'], add: ['c', 'm', 'n', 'd'] });
});

test('в сундучке: прошлые уроки + звуки с первым «верно»; повторный круг тоже считается; урок пройден — все; летящий ещё не считается', () => {
  const steps = [letters('r2', ['t', 'a', 's', 'p'])];
  const L = { id: 'l1', subject: 'r', brik: true, steps };
  assert.deepEqual(plain(load({ list, lesson: L }).chestNow(L)), ['a']);
  // t — «верно» на экране, s — «Ошибся», потом «верно» в повторном круге, p — с сервера (прошлый заход)
  const RD = { r2: { ok: [true, null, false, null], got: new Set([0, 2]) } };
  assert.deepEqual(plain(load({ list, lesson: L, rdOk: { r2: [false, false, false, true] } }, RD).chestNow(L)), ['a', 's', 't', 'p']);
  assert.deepEqual(plain(load({ list, lesson: L, chFly: new Set(['t']) }, RD).chestNow(L)), ['a', 's']); // t ещё летит
  assert.deepEqual(plain(load({ list, lesson: L, solved: new Set(['r2']) }).chestNow(L)), ['a', 's', 't', 'p']); // урок пройден
});

test('кирпичик летит только с первого «верно» на новом звуке урока', () => {
  const steps = [letters('r2', ['t', 'a', 's', 'p'])];
  const L = { id: 'l1', subject: 'r', brik: true, steps };
  const c = load({ list, lesson: L });
  assert.equal(c.chestNew(steps[0], { text: 't' }), true);
  assert.equal(c.chestNew(steps[0], { text: 'a' }), false); // a уже из Знакомства
  assert.equal(load({ list, lesson: L }, { r2: { ok: [true, null, null, null] } }).chestNew(steps[0], { text: 't' }), false); // уже прочитан верно
  assert.equal(c.chestNew({ read: { mode: 'words' } }, { text: 'sat' }), false);
  assert.match(learn, /if\(a==='rdok'\)\{const j=x\.q\[x\.p\],fly=chestNew\(s,it\),from=fly&&\(root\.querySelector\('\.rd-card \.rd-cube'\)\|\|root\.querySelector\('\.rd-card'\)\),r=from&&from\.getBoundingClientRect\(\);/);
  assert.match(learn, /if\(fly\)chFly\(\)\.add\(it\.text\);if\(x\.ok\[j\]===null\)x\.ok\[j\]=true;\(x\.got=x\.got\|\|new Set\(\)\)\.add\(j\);/);
  assert.match(learn, /if\(fly\)chestFly\(it\.text,r\);return\}/);
  assert.match(learn, /an\.onfinish=\(\)=>\{e\.remove\(\);land\(\)\}/); // долетел — число в шапке растёт, сундучок подпрыгивает
});

test('шапка: закрытый сундучок с числом звуков и подписью для диктора; без сундучка — пусто', () => {
  const L = { id: 'l1', subject: 'r', brik: true, steps: [] };
  const h = load({ list, lesson: L }).chestBtn();
  assert.match(h, /^<button type="button" class="lv-chb" data-act="chest" aria-label="Сундучок: 1 звук"><svg class="ch-svg"[^>]*>.*<\/svg><b>1<\/b><\/button>$/s);
  assert.equal(load({ list, lesson: { id: 'x', subject: 'q', brik: true } }).chestBtn(), '');
  assert.equal(load({ list, lesson: { ...L, brik: false } }).chestBtn(), '');
  const a = load({ list, lesson: L }).CHT.aria;
  assert.deepEqual([0, 1, 2, 4, 5, 11, 14, 21, 22, 25].map(a), ['Сундучок: пусто', 'Сундучок: 1 звук', 'Сундучок: 2 звука', 'Сундучок: 4 звука', 'Сундучок: 5 звуков',
    'Сундучок: 11 звуков', 'Сундучок: 14 звуков', 'Сундучок: 21 звук', 'Сундучок: 22 звука', 'Сундучок: 25 звуков']);
  assert.match(learn, /\$\{S\.lesson&&S\.view!=='end'\?chestBtn\(\):''\}\$\{S\.lesson&&S\.view!=='end'\?`<button type="button" class="lv-nbbtn"/);
  assert.match(learn, /if\(a==='chest'\)\{chestSheet\(\);return\}/);
});

test('медаль: падают только звуки урока, которые ещё не в сундучке; подпись — все новые звуки урока', () => {
  const steps = [letters('r2', ['t', 'a', 's', 'p'])];
  const L = { id: 'l1', subject: 'r', brik: true, steps };
  const some = load({ list, lesson: L }, { r2: { ok: [true, true, true, false] } }).chestWinHtml(L);
  assert.equal((some.match(/ch-in/g) || []).length, 1); // только p
  assert.match(some, /class="rd-cube c ch-in"[^>]*>p</);
  assert.match(some, /--shut:1\.55s/);
  assert.match(some, /Новые звуки: s, t, p/);
  const all = load({ list, lesson: L }, { r2: { ok: [true, true, true, true] } }).chestWinHtml(L);
  assert.equal((all.match(/ch-in/g) || []).length, 0); // всё уже в сундучке: крышка закрывается без падения
  assert.match(all, /Новые звуки: s, t, p/);
});
