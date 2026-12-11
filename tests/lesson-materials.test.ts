// Страница 1 урока (план 07.12): «Материалы урока» у эксперта — «📓 Моя тетрадь» первой строкой (открывает «Награды»,
// «‹ Назад» оттуда — к карте урока), строка о файлах автора, пояснения к файлам по ▸. Колледж — как раньше.
// matsHtml из app/learn.js в песочнице vm и разбор кода. Без базы.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');
const teacher = readFileSync(resolve(__dirname, '..', '..', 'app', 'teacher.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fnSrc(js: string, name: string): string {
  const at = js.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  let i = js.indexOf('{', at), depth = 0;
  for (; i < js.length; i++) {
    if (js[i] === '{') depth++;
    else if (js[i] === '}' && --depth === 0) break;
  }
  return js.slice(at, i + 1);
}
const constSrc = (name: string) => {
  const m = new RegExp(`const ${name}=[^\\n]*`).exec(learn);
  assert.ok(m, name);
  return m[0];
};
const T = {
  mats: '📎 Материалы урока', matOpen: 'Открыть', matChat: 'Прислать в чат', nbTitle: '📓 Моя тетрадь',
  matsHint: 'Файлы автора курса к этому уроку.', myNbAbout: 'Ваши ответы из всех уроков курса.', myNbEmpty: 'Пока здесь пусто.',
};
const esc = (x: unknown) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function mats(S: Any): string {
  const ctx: Any = { S: { list: [], notebook: {}, ...S }, T, esc };
  vm.runInNewContext(`${constSrc('ownSrc')}\n${constSrc('isDone')}\n${fnSrc(learn, 'nbItems')}\n${fnSrc(learn, 'chr')}\n${fnSrc(learn, 'tWho')}\n${fnSrc(learn, 'matsHtml')}\nthis.out=matsHtml();`, ctx);
  return ctx.out;
}
const src = '/api/lesson-file?f=1&e=2&s=abc';
const doc = (o: Any = {}) => ({ id: 'd1', kind: 'document', title: 'Рабочая тетрадь', src, ...o });
const lesson = (files: Any[], extra: Any = {}) => ({ id: 'L1', subject: 'mk', title: 'Знакомство', steps: [{ id: 'q1', answer_type: 'open', title: 'Вопрос' }], files, ...extra });

test('эксперт: «Моя тетрадь» первой строкой с «Открыть», под ней строка о файлах; пояснение к файлу — по ▸', () => {
  const h = mats({ game: true, lesson: lesson([doc({ note: 'Три практики <с таблицами>.' }), doc({ id: 'd2', title: 'Введение', src: null })]) });
  assert.ok(h.indexOf('lv-mynb') < h.indexOf('lv-matsh') && h.indexOf('lv-matsh') < h.indexOf('lv-mats"'), 'тетрадь → строка → файлы');
  assert.match(h, /<div class="lv-mynb"><details><summary>📓 Моя тетрадь<\/summary><p>Ваши ответы из всех уроков курса\. Пока здесь пусто\.<\/p><\/details><button type="button" class="lv-mynbgo" data-act="mynb">Открыть<\/button><\/div>/);
  assert.match(h, /<details class="grow lv-matd"><summary><span aria-hidden="true">📄<\/span> Рабочая тетрадь<\/summary><p>Три практики &lt;с таблицами&gt;\.<\/p><\/details><a class="btn secondary lv-small" href="\/api\/lesson-file\?f=1&amp;e=2&amp;s=abc"/);
  // без пояснения — строка как раньше; больше 20 МБ — «Прислать в чат»
  assert.match(h, /<div class="lv-mat"><span aria-hidden="true">📄<\/span><span class="grow">Введение<\/span><button type="button" class="btn secondary lv-small" data-act="fsend" data-file="d2">Прислать в чат<\/button><\/div>/);
});

test('эксперт: файлов нет — «Моя тетрадь» есть, строки о файлах нет; «Пока здесь пусто» — только пока ответов нет', () => {
  const none = mats({ game: true, lesson: lesson([]) });
  assert.match(none, /lv-mynb/);
  assert.doesNotMatch(none, /lv-matsh|lv-mats"/);
  assert.match(none, /Пока здесь пусто/);
  assert.doesNotMatch(mats({ game: true, lesson: lesson([]), notebook: { q1: 'Мой ответ' } }), /Пока здесь пусто/);
  const doneOther = { id: 'L0', subject: 'mk', progress: { completed_at: '2026-12-07T10:00:00Z' } };
  assert.doesNotMatch(mats({ game: true, lesson: lesson([]), list: [doneOther] }), /Пока здесь пусто/);
  assert.match(mats({ game: true, lesson: lesson([]), list: [{ ...doneOther, subject: 'other' }] }), /Пока здесь пусто/);
});

test('колледж: как раньше — без «Моей тетради», без ▸ и строки о файлах; без файлов блока нет', () => {
  assert.equal(mats({ game: false, lesson: lesson([]) }), '');
  const h = mats({ game: false, lesson: lesson([doc({ note: 'Пояснение' })]) });
  assert.doesNotMatch(h, /lv-mynb|lv-matd|lv-matsh|Пояснение|Моя тетрадь/);
  assert.match(h, /<div class="lv-mat"><span aria-hidden="true">📄<\/span><span class="grow">Рабочая тетрадь<\/span><a class="btn secondary lv-small"/);
});

test('«Моя тетрадь» из урока: «Награды», назад — к карте того же урока (кнопка панели и «Назад» Telegram); из списка — как раньше', () => {
  // не открылось (нет связи) — остаёмся на карте, возврат не запоминаем
  assert.match(learn, /if\(a==='mynb'&&S\.lesson\)\{S\.awFrom=S\.lesson;S\.helpOpen=null;awards\(\)\.then\(\(\)=>\{if\(S\.view!=='awards'\)S\.awFrom=null\}\);return\}/);
  assert.match(learn, /v==='awards'\?\(S\.awFrom\?'awback':'list'\)/);
  assert.match(learn, /if\(S\.view==='awards'&&S\.awFrom\)\{awBack\(\);return\}/);
  assert.match(learn, /function awBack\(\)\{const L=S\.awFrom;S\.awFrom=null;if\(!L\)\{reloadList\(\);return\}S\.lesson=L;S\.subject=L\.subject;showMap\(true\)\}/);
  assert.match(learn, /S\.view='list';S\.awFrom=null;/); // список курса сбрасывает возврат
});

test('кабинет: поле «Пояснение для участников» у файла, сохранение action note; тексты без длинных тире', () => {
  assert.match(teacher, /data-act="fnote" data-id="\$\{esc\(f\.id\)\}">\$\{f\.note\?TM\.noteEdit:TM\.noteAdd\}/);
  assert.match(teacher, /<textarea class="i" id="fnote-txt" maxlength="400"/);
  assert.match(teacher, /api\('POST','\/curator\/lesson-files',\{action:'note',lesson_id:b\.dataset\.lesson,file_id:b\.dataset\.id,note:/);
  for (const line of [...learn.split('\n').filter((l) => /matsHint:|myNbAbout:/.test(l)), ...teacher.split('\n').filter((l) => /noteAdd:/.test(l))]) {
    assert.ok(!line.includes('—'), line.slice(0, 60));
  }
});
