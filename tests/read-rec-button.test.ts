// «Записать себя» в шаге чтения (Светлана 12.12): большая оранжевая кнопка цвета кубика Брика с микрофоном,
// в одном ряду с «Послушать»; в самодиктанте (dict) записи нет; «▶ Послушать себя» — после записи.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');

test('«Записать себя» — кнопка рядом с «Послушать», оранжевая, с микрофоном; в dict нет', () => {
  assert.match(learn, /const recb=dict\?'':`<button type="button" class="btn rd-recb/);
  assert.match(learn, /\$\{MIC\}<span>\$\{x\.recing\?R\.recing\(x\.recLeft\|\|3\):x\.rec\?R\.recAgain:R\.rec\}<\/span>/);
  assert.match(learn, /else acts=listen\+recb\+\(x\.heard\?/); // до и после «Послушать» — в том же ряду
  assert.match(learn, /else if\(x\.miss\)acts=listen\+recb\+next;/);
  assert.match(learn, /\.rd-recb\{background:#ff7a1a;color:#fff;/); // цвет кубика Брика (#ff7a1a в kubSvg)
  assert.match(learn, /fill="#ff7a1a"/);
  assert.match(learn, /const rec=!dict&&x\.rec\?`<div class="rd-rec"><button type="button" class="btn rd-mineb" data-act="rdmine">/);
  assert.match(learn, /rec:'Записать себя',recAgain:'Ещё раз',recing:n=>`Говорите: \$\{n\}`,mine:'▶ Послушать себя'/);
  assert.match(learn, /if\(x\.tr\)acts=recb\+next;/); // и на экране перевода
  assert.match(learn, /\.rd-missb,html\.ed-expert \.rd-missb\{color:#8a1c1c\}/); // «Ошибся» красным и у эксперта (brand.js красит .secondary)
  assert.match(learn, /\.rd-acts\{align-items:stretch\}/); // кнопки ряда одной высоты
  assert.match(learn, /\.rd-acts \.btn\{flex:1 1 40%;/); // кнопки шага по две в ряд, стрелки ← → не растягиваем
  assert.match(learn, /class="btn secondary rd-missb" data-act="rdmiss"/); // «Ошибся» такой же кнопкой, как «Прочитал(а) верно» (Эльвира 11.12, п. 12)
});

test('запись: одна за раз, к своей карточке; ушли дальше — не привязываем и не проигрываем', () => {
  assert.match(learn, /async function rdRec\(s\)\{const x=rdOf\(s\);if\(x\.recing\)return;/);
  assert.match(learn, /const p=x\.p,j=x\.q\[x\.p\];x\.recing=true;x\.recLeft=3;lesson\(\);\s*let st;try\{st=await/); // recing до запроса микрофона
  assert.match(learn, /catch\(e\)\{x\.recing=false;/);
  assert.match(learn, /const same=x\.p===p&&x\.q\[x\.p\]===j;/);
  assert.match(learn, /if\(rdHere\(s\)\)lesson\(\);if\(same\)new Audio\(x\.rec\)\.play\(\)/);
});
