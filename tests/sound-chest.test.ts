// Сундучок курса чтения (решение Светланы 11.12): выученные звуки-кубики лежат в сундучке.
// Кубики внутри сундучка не видны (Светлана 12.12). Только в уроке с Бриком (brik: true): на медали новые кубики падают в открытый сундучок и скрываются, крышка закрывается, в «Собери на слух» / «Собери слово» — кубики в открытом сундучке.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');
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
const constSrc = (name: string) => new RegExp(`const ${name}=[^\\n]*`).exec(learn)![0];

function load(S: object) {
  const ctx: any = { S, RD: {} };
  vm.runInNewContext(
    `${constSrc('esc')}\n${constSrc('cubeCls')}\n${constSrc('brik')}\n${constSrc('CH')}\n${constSrc('CHG')}\n${constSrc('CH_OPEN')}\n${constSrc('CH_SHUT')}\n${constSrc('CH_BODY')}\n${constSrc('chestSvg')}\n${constSrc('chSnd')}\n`
    + `${fnSrc('chestOf')}\n${fnSrc('chestOk')}\n${fnSrc('chestWinHtml')}\n${fnSrc('trayHtml')}\nthis.chestOf=chestOf;this.chestWinHtml=chestWinHtml;this.trayHtml=trayHtml;`, ctx);
  return ctx;
}

const l1 = { id: 'l1', subject: 'r', house: { sounds: 'satp', words: ['sat'] } };
const l2 = { id: 'l2', subject: 'r', house: { sounds: 'cmnd', words: ['cat'] } };
const intro = { id: 'l0', subject: 'r' };
const other = { id: 'x', subject: 'q', house: { sounds: 'zz', words: [] } };

test('chestOf: звуки прошлых уроков курса и новые звуки урока; без Брика или без house — нет сундучка', () => {
  const list = [intro, l1, other, l2];
  assert.deepEqual(JSON.parse(JSON.stringify(load({ list, lesson: { brik: true } }).chestOf({ id: 'l2', subject: 'r' }))), { old: ['s', 'a', 't', 'p'], add: ['c', 'm', 'n', 'd'] });
  assert.deepEqual(JSON.parse(JSON.stringify(load({ list, lesson: { brik: true } }).chestOf({ id: 'l1', subject: 'r' }))), { old: [], add: ['s', 'a', 't', 'p'] });
  assert.equal(load({ list, lesson: { brik: false } }).chestOf(l1), null);
  assert.equal(load({ list, lesson: { brik: true } }).chestOf(intro), null);
  assert.equal(load({ list: [], lesson: { brik: true } }).chestOf({ id: 'l1', subject: 'r' }), null); // нет списка курса
});

test('медаль: новые кубики падают в сундучок, подпись «Новые звуки» / «Новый звук»', () => {
  const h = load({ list: [l1, l2], lesson: { brik: true } }).chestWinHtml({ id: 'l2', subject: 'r' });
  assert.match(h, /class="ch ch-anim" style="--shut:2\.90s"/); // крышка закрывается после последнего кубика
  assert.equal((h.match(/ch-in/g) || []).length, 4); // падают только новые кубики
  assert.equal((h.match(/class="rd-cube/g) || []).length, 4); // старые звуки внутри не видны
  assert.match(h, /<g class="ch-o">.*<g class="ch-s">/);
  assert.match(h, /Новые звуки: c, m, n, d/);
  const one = { id: 'l3', subject: 'r', house: { sounds: 'e', words: [] } };
  assert.match(load({ list: [one], lesson: { brik: true } }).chestWinHtml({ id: 'l3', subject: 'r' }), /Новый звук: e/);
  assert.equal(load({ list: [l1], lesson: {} }).chestWinHtml(l1), '');
});

test('сундучок экранирует звуки из урока', () => {
  const bad = { id: 'x1', subject: 'r', house: { sounds: '<i', words: [] } };
  const h = load({ list: [bad], lesson: { brik: true } }).chestWinHtml({ id: 'x1', subject: 'r' });
  assert.doesNotMatch(h, /<i<|>&</);
  assert.match(h, /&lt;/);
  assert.match(h, /Новые звуки: &lt;, i/);
});

test('кубики внизу: в уроке с Бриком — в открытом сундучке, без Брика — как раньше', () => {
  const on = load({ lesson: { brik: true } }).trayHtml(['s', 'a']);
  assert.match(on, /^<div class="ch-tray"><svg class="ch-svg open"/);
  assert.match(on, /<div class="rb-tray"><button type="button" class="rd-cube c" data-act="rbadd" data-c="s">s<\/button>/);
  const off = load({ lesson: {} }).trayHtml(['s', 'a']);
  assert.match(off, /^<div class="rb-tray">/);
  assert.doesNotMatch(off, /ch-svg/);
});
