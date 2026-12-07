// Приветствие эксперта, вариант A (Светлана 07.12): плашка «Приветствие» + название курса + время курса, Тьютор машет,
// реплика из закрытой версии, звёзды и медаль, «Что впереди» свёрнуто до урока 1. Показ при каждом открытии курса (07.12), «Начнём!» — в первый непройденный урок.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const APP = resolve(__dirname, '..', '..', 'app');
const learn = readFileSync(resolve(APP, 'learn.js'), 'utf8');

test('приветствие: тексты как в одобренном варианте A', () => {
  assert.match(learn, /helloText:'Здравствуйте! Я Тьютор, проведу вас по мастер-классу\. Буду спрашивать, подсказывать и радоваться вашим находкам\. Ошибиться здесь не страшно: я подскажу, и вы попробуете ещё раз\.'/);
  assert.match(learn, /helloKick:'Приветствие',helloStar:'звёзды за каждый шаг',helloMedal:'медаль за каждый урок',helloAhead:'Что впереди',helloGo:'Начнём!'/);
  // без строки «6 уроков: от выбора темы…» и без «Автор…, школа…» (Светлана: лишнее)
  assert.ok(!/от выбора темы до ваших выводов|школа ПроРост/.test(learn));
});

test('приветствие: время курса — сумма минут уроков', () => {
  const src = /helloDur:(m=>[^,]+:`≈ \$\{m\} мин`),/.exec(learn)![1];
  const dur = vm.runInNewContext(`(${src})`) as (m: number) => string;
  assert.equal(dur(100), '≈ 1 ч 40 мин');
  assert.equal(dur(60), '≈ 1 ч');
  assert.equal(dur(25), '≈ 25 мин');
  assert.match(learn, /mins=all\.reduce\(\(m,l\)=>m\+\(Number\(l\.minutes\)\|\|0\),0\)/);
});

test('приветствие: «Что впереди» свёрнуто до урока 1, «Начнём!» открывает первый непройденный урок', () => {
  // строка урока 1 — summary (красный кружок), остальные уроки — в раскрывающемся списке
  assert.match(learn, /<details class="lv-ahead"><summary>\$\{row\(all\[0\],0\)\}<span class="chev" aria-hidden="true">▾<\/span><\/summary>/);
  assert.match(learn, /<ol>\$\{all\.slice\(1\)\.map\(\(l,i\)=>`<li>\$\{row\(l,i\+1\)\}<\/li>`\)\.join\(''\)\}<\/ol><\/details>/);
  assert.match(learn, /\.lv-ahead summary \.n\{background:#B3261E\}/);
  assert.match(learn, /if\(a==='hellogo'\)\{helloSeen\.add\(S\.subject\);SND\('step'\);if\(b\.dataset\.id\)open\(b\.dataset\.id\);else list\(\);return\}/);
  assert.match(learn, /nx=all\.find\(l=>!\(l\.progress&&l\.progress\.completed_at\)\)/);
  assert.match(learn, /data-act="hellogo"\$\{nx&&nx\.id\?` data-id="\$\{esc\(nx\.id\)\}"`:''\}/);
  // Светлана 07.12: при каждом открытии курса, и вернувшемуся тоже; без localStorage и без проверки прогресса
  assert.match(learn, /if\(useIslands\(ls\)\)\{if\(!tabs&&needHello\(ls\)\)\{hello\(ls\);return\}courseMap\(ls,tabs\);return\}/);
  assert.match(learn, /function needHello\(ls\)\{return S\.game&&!helloSeen\.has\(S\.subject\)\}/);
  assert.ok(!/HELLO\+S\.subject/.test(learn));
});
