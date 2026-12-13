// Понятная запись голоса и лишние надписи (Светлана 12.12):
// «где прослушать себя, непонятно» — после записи большая кнопка «▶ Послушать себя», подсказка «Сравните на слух: Брик и вы.»,
// голос Брика — «▶ Послушать Брика», запись — с отсчётом «Говорите: 3, 2, 1», повторная — «Ещё раз»;
// «Звук 1 из 1» — тавтология: у шага с одним пунктом счётчика нет;
// название урока-знакомства с персонажем — только на обложке, на шагах с Бриком не путать персонажа и Брика.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');

test('после записи: большая кнопка «Послушать себя» и подсказка сравнить на слух', () => {
  assert.match(learn, /cmp:'Сравните на слух: Брик и вы\.'/);
  // записал, но Брика ещё не слушал: сначала «послушайте и отметьте» (read-rec-hint.test.ts), после Брика: сравнить на слух
  assert.match(learn, /const hint=x\.noMic\|\|\(dict\|\|x\.miss\|\|x\.tr\?'':toListen\?R\.after\(brik\(\)\):x\.rec&&brik\(\)\?R\.cmp:!x\.heard\?R\.first\(brik\(\)\):''\);/);
  assert.match(learn, /\+\(hint\?`<p class="rd-first">\$\{hint\}<\/p>`:''\)/);
  assert.match(learn, /\.rd-mineb\{flex:1;background:#fff3e8;color:#a34700;border:2px solid #ff7a1a;font-weight:700\}/);
});

test('голос Брика подписан, только в уроке с Бриком', () => {
  assert.match(learn, /listen:'▶ Послушать',listenBrik:'▶ Послушать Брика'/);
  assert.match(learn, /data-act="rdplay">\$\{brik\(\)\?R\.listenBrik:R\.listen\}<\/button>/);
});

test('отсчёт записи 3, 2, 1 и остановка таймера', () => {
  assert.match(learn, /tk=setInterval\(\(\)=>\{if\(x\.recLeft>1\)\{x\.recLeft--;if\(rdHere\(s\)\)lesson\(\)\}\},1000\)/);
  assert.match(learn, /mr\.onstop=\(\)=>\{clearInterval\(tk\);/);
  assert.match(learn, /\}catch\(e\)\{clearInterval\(tk\);st\.getTracks\(\)/);
});

test('один пункт в шаге — без счётчика «1 из 1», повтор остаётся', () => {
  assert.match(learn, /const cnt=its\.length<2&&!retry\?'':`<div class="rd-cnt">/);
});

test('Знакомство с персонажем: название только на обложке', () => {
  assert.match(learn, /function headOnce\(L\)\{return isIntro\(L\)&&!!chr\(\)\}/);
  assert.match(learn, /\$\{headOnce\(L\)\?'':`<div class="eyebrow">\$\{esc\(L\.skill\)\}<\/div><h1>\$\{esc\(L\.title\)\}<\/h1>`\}<\/div>`;/);
  assert.match(learn, /isIntro\(L\)\?`<div class="kick">Перед первым уроком<\/div>`/); // обложка с названием не тронута
});
