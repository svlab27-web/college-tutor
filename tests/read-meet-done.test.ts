// Курс чтения: знакомство с персонажем-кирпичиком (шаг read, режим meet) и памятка (memo) после прохождения. Замечание Светланы 12.12
// («где здесь сам Брик?»): на пройденном шаге оставался только итоговый ответ ведущего, а сам персонаж, его слова и
// «Послушать» пропадали. Теперь итог шага показывает персонажа, его слова и кнопку; при нажатии он «говорит». Без базы.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');

test('пройденное знакомство: персонаж, его слова, «Послушать» и итоговая реплика', () => {
  assert.match(learn, /if\(r\.mode==='meet'\)\{const it=its\[0\];return `<div class="rd-kubw">\$\{kubSvg\(150\)\}<\/div><div class="rb-meet">\$\{r\.name\?`<b>\$\{esc\(r\.name\)\}<\/b>`:''\}<p>\$\{esc\(it\.text\)\}<\/p><\/div>`/);
  assert.match(learn, /data-act="rdsay" data-j="0" data-t="\$\{esc\(it\.say\|\|it\.text\)\}">\$\{r\.hear\?esc\(r\.hear\):RB\.hi\}<\/button><\/div>`\+\(r\.done\?tSay\('happy',esc\(r\.done\)\):''\)\}/);
  assert.match(learn, /if\(a==='rdsay'\)\{voice\(s\.read\.items\[\+b\.dataset\.j\],b\.dataset\.t\);if\(s\.read\.mode==='meet'\)kubMouth\(\['!','a','t','\*','!'\]\);return\}/);
});

test('пройденная памятка: список «Делать / Не делать» остаётся, под ним итоговая реплика', () => {
  assert.match(learn, /const memoList=r=>\{const li=a=>\(a\|\|\[\]\)\.map\(t=>`<li>\$\{esc\(t\)\}<\/li>`\)\.join\(''\);return `<div class="rd-memo"><b>Делать<\/b><ul>\$\{li\(r\.do\)\}<\/ul><b class="no">Не делать<\/b>/);
  assert.match(learn, /return tSay\('listen',pr\(s\.prompt\)\)\+memoList\(r\)/); // на первом проходе — тот же список
  assert.match(learn, /if\(r\.mode==='memo'\)return memoList\(r\)\+\(r\.done\?tSay\('happy',esc\(r\.done\)\):''\);/);
});
