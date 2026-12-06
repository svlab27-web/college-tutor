// Карта курса у эксперта (ТЗ Эльвиры п. 6, 06.12): поля урока icon, short, short_acc в lessons:check
// и разметка приложения (острова, «‹ Предыдущий урок», Тьютор на пьедестале, «Можно голосом»). Без базы.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { structureDiff, structureOf, validateLesson, type Obj } from '../scripts/lessons';

const base = JSON.parse(readFileSync(resolve(__dirname, '..', '..', 'content', 'python/01-skidka-v-kafe.json'), 'utf8')) as Obj;
const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');
const asEdition = (ed: string, fn: () => void) => {
  const saved = process.env.EDITION;
  process.env.EDITION = ed;
  try { fn(); } finally { if (saved === undefined) delete process.env.EDITION; else process.env.EDITION = saved; }
};
const errs = (extra: Obj) => validateLesson({ ...base, ...extra }).filter((e) => /^(icon|short|short_acc):/.test(e));

test('lessons:check: icon, short, short_acc — только у эксперта', () => asEdition('college', () => {
  assert.deepEqual(errs({}), []);
  const e = errs({ icon: '🧭', short: 'Практика 1' }).join('\n');
  assert.match(e, /icon: карта курса — только в режиме «эксперт»/);
  assert.match(e, /short: карта курса — только в режиме «эксперт»/);
}));

test('lessons:check: icon — эмодзи, short и short_acc — строки до 30 знаков', () => asEdition('expert', () => {
  assert.deepEqual(errs({ icon: '🧭', short: 'Практика 1', short_acc: 'Практику 1' }), []);
  assert.deepEqual(errs({ icon: '👩🏽‍💻' }), []);
  assert.match(errs({ icon: 'П1' }).join('\n'), /icon: значок-эмодзи острова/);
  assert.match(errs({ icon: '' }).join('\n'), /icon: значок-эмодзи/);
  assert.match(errs({ short: '' }).join('\n'), /short: непустая строка до 30 знаков/);
  assert.match(errs({ short_acc: 'x'.repeat(31) }).join('\n'), /short_acc: непустая строка до 30 знаков/);
  assert.match(errs({ short: 5 }).join('\n'), /short:/);
}));

test('перевод: значок острова тот же', () => {
  const ru = { ...base, icon: '🧭' };
  assert.deepEqual(structureDiff(structureOf(ru), structureOf({ ...ru })), []);
  assert.deepEqual(structureDiff(structureOf(ru), structureOf({ ...ru, icon: '🗺' })), ['icon']);
});

test('приложение: карта курса только у эксперта и только при 2+ опубликованных уроках; без «Модуль N» у эксперта', () => {
  assert.match(learn, /const useIslands=ls=>S\.game&&pubOf\(ls\)\.length>1;/);
  assert.match(learn, /if\(useIslands\(ls\)\)\{courseMap\(ls\);return\}/);
  assert.match(learn, /\$\{S\.game\?'':`<div class="lv-week eyebrow">/);
  // неопубликованный урок участника — остров «скоро» без id: по нажатию только подсказка
  assert.match(learn, /const act=l\.id\?`data-open="\$\{esc\(l\.id\)\}"`:'data-act="crssoon"'/);
  assert.match(learn, /if\(a==='crssoon'\)\{say\(T\.crsSoonTip\);return\}/);
});

test('приложение: «‹ Предыдущий урок» со 2-го опубликованного урока, Тьютор в прыжке на 1-м месте, «Можно голосом»', () => {
  assert.match(learn, /function prevLessonOf\(L\)\{const ls=pubOf\(S\.list\.filter\(l=>l\.subject===L\.subject\)\),i=ls\.findIndex\(l=>l\.id===L\.id\);return i>0\?ls\[i-1\]:null\}/);
  assert.match(learn, /\$\{T\.all\}<\/button>\$\{prevBtn\(L\)\}/);
  assert.match(learn, /no===1&&S\.game\?`<img class="lv-podhero" src="\$\{TI\('jump'\)\}"/);
  // на пьедестале Тьютор один, в прыжке на 1-м месте: у вопроса и проверки темы реплика без позы, как в закрытой
  assert.match(learn, /s\.answer_type==='podium'\?null:'listen'/);
  assert.match(learn, /return stand\+tSay\(null,`\$\{esc\(T\.podCheck\(ch\.topic\)\)\}/);
  assert.match(learn, /S\.game\?`<p class="small muted" style="margin:6px 0 0">\$\{T\.tpVoice\}<\/p>`:''/);
  assert.match(learn, /prevLesson:'‹ Предыдущий урок'/);
  assert.match(learn, /tpVoice:'Можно голосом: нажмите 🎤 на клавиатуре телефона\.'/);
  // как в закрытой: у эксперта кнопка «＋» (пример в поле читается), на итоге при карте островов — «К карте курса»
  assert.match(learn, /class="btn secondary lv-tpadd" data-act="tpadd" aria-label="\$\{T\.tpAdd\}">＋<\/button>/);
  assert.match(learn, /\$\{useIslands\(S\.list\)\?T\.crsBack:T\.back\}/);
  assert.match(learn, /crsBack:'К карте курса'/);
});
