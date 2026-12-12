// Курс чтения, замечания Эльвиры после прохода 11.12: дом из кубиков без этажей у текущего урока (п. 3),
// «Спросить тьютора» в курсе с персонажем — «Задать вопрос» (п. 10).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');

test('дом из кубиков: этажи (слова) только у пройденного урока, у текущего — фундамент', () => {
  assert.match(learn, /rows\+=\(c==='done'\?\[\.\.\.f\.w\]\.reverse\(\)\.map\(/);
  assert.doesNotMatch(learn, /class="hs-w\$\{c==='done'\?'':' pl'\}"/);
});

test('в курсе с персонажем вместо «Спросить тьютора» — «Задать вопрос», на двух языках', () => {
  assert.match(learn, /\$\{chr\(\)\?T\.askChr:T\.ask\}/);
  assert.match(learn, /askChr:'💬 Задать вопрос'/);
  assert.match(learn, /askChr:'💬 Сұрақ қою'/);
});

test('«Лук»: после попадания старая подсказка не остаётся, до выстрела видна списком', () => {
  assert.match(learn, /const hints=shown&&!res&&!done\?`<div class="lv-hints">\$\{hl\}<\/div>`:''/);
});
