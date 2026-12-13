// Шаг чтения: записал себя, а образец ещё не слушал. Кнопки «Прочитал(а) верно» и «Ошибся» появляются только после
// «Послушать», поэтому подсказка говорит, что делать дальше, а «Послушать» выделена (прогон 13.12, замечание Эльвиры:
// на этом месте застревали). Те же карточки у звуков, слов, фраз и урока «Что далось вам сложнее всего».
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');
const line = (start: string) => {
  const i = learn.indexOf(start);
  assert.ok(i >= 0, start);
  return learn.slice(i, learn.indexOf(';\n', i) + 1);
};
// Строки из readHtml0: кому выделять «Послушать» и какая подсказка над кнопками
const decide = `${line('    const toListen=')}${line('    const hint=x.noMic')}JSON.stringify({toListen,hint})`;
const R = {
  listen: '▶ Послушать',
  listenBrik: '▶ Послушать Брика',
  cmp: 'CMP',
  first: (b: boolean) => `FIRST:${b}`,
  after: (b: boolean) => `AFTER:${b}`,
};
type X = { rec?: string | null; heard?: boolean; miss?: boolean; tr?: boolean; noMic?: string | null };
function run(x: X, o: { dict?: boolean; brik?: boolean } = {}) {
  const out = vm.runInNewContext(decide, { x: { rec: null, heard: false, miss: false, tr: false, noMic: null, ...x }, dict: !!o.dict, R, brik: () => o.brik !== false }) as string;
  return JSON.parse(out) as { toListen: boolean; hint: string };
}

test('записал, образец не слушал: подсказка «послушайте и отметьте», «Послушать» выделена', () => {
  assert.deepEqual(run({ rec: 'blob:1' }), { toListen: true, hint: 'AFTER:true' });
  assert.deepEqual(run({ rec: 'blob:1' }, { brik: false }), { toListen: true, hint: 'AFTER:false' });
});

test('остальные состояния карточки: как раньше', () => {
  assert.deepEqual(run({}), { toListen: false, hint: 'FIRST:true' }, 'до записи: «сначала сами»');
  assert.deepEqual(run({ heard: true }), { toListen: false, hint: '' }, 'послушал, не записывал: кнопки отметки уже есть');
  assert.deepEqual(run({ rec: 'blob:1', heard: true }), { toListen: false, hint: 'CMP' }, 'записал и послушал: сравнить на слух');
  assert.deepEqual(run({ rec: 'blob:1', miss: true }), { toListen: false, hint: '' }, '«Ошибся»: там есть «Дальше»');
  assert.deepEqual(run({ rec: 'blob:1', tr: true }), { toListen: false, hint: '' }, 'перевод: там есть «Дальше»');
  assert.deepEqual(run({ rec: 'blob:1' }, { dict: true }), { toListen: false, hint: '' }, 'самодиктант без записи');
  assert.deepEqual(run({ rec: 'blob:1', noMic: 'нет микрофона' }), { toListen: true, hint: 'нет микрофона' });
});

test('«Послушать» основным цветом, пока она следующий шаг; текст подсказки', () => {
  assert.match(learn, /const listen=`<button type="button" class="btn \$\{toListen\?'primary':'secondary'\}" data-act="rdplay">/);
  assert.match(learn, /after:b=>`Теперь нажмите «\$\{b\?R\.listenBrik:R\.listen\}» и сравните\. Потом отметьте, верно ли прочитали\.`/);
  // текст подсказки целиком, из настоящей таблицы R
  const i = learn.indexOf('  const R={first:');
  const Rsrc = learn.slice(i, learn.indexOf('};\n', i) + 2);
  const realR = vm.runInNewContext(`${Rsrc};R`, { brik: () => true, plural: () => '' }) as { after: (b: boolean) => string };
  assert.equal(realR.after(true), 'Теперь нажмите «▶ Послушать Брика» и сравните. Потом отметьте, верно ли прочитали.');
  assert.equal(realR.after(false), 'Теперь нажмите «▶ Послушать» и сравните. Потом отметьте, верно ли прочитали.');
  // кнопки отметки по-прежнему только после «Послушать»
  assert.match(learn, /else acts=listen\+recb\+\(x\.heard\?`<button type="button" class="btn primary" data-act="rdok">/);
});
