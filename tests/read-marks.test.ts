// Курс чтения на экране: отметки «Прочитал / Ошибся» после перезагрузки берутся с сервера (read_ok урока),
// «↻ Повторить» на карте курса — по repeat из списка уроков (PR 3, 11.12). Сервер — tests/read-marks.db.test.ts.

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

const step = (id: string, n: number, count = true) => ({ id, answer_type: 'read', read: { count, items: Array.from({ length: n }, (_, j) => ({ text: `w${j}` })) } });

function screen(RD: object, rdOk: unknown, steps: object[]) {
  const ctx: any = { RD, S: { rdOk }, out: null };
  vm.runInNewContext(`${fnSrc('rdMarks')}\n${constSrc('plural')}\n${fnSrc('readWin')}\nthis.rdMarks=rdMarks;this.readWin=readWin;`, ctx);
  return { marks: (s: object) => JSON.stringify(ctx.rdMarks(s)), win: () => ctx.readWin({ win: { sounds: 4, say: 'ok', shaky: 'tomorrow' }, steps }) };
}

test('rdMarks: только что пройденная серия, иначе отметки с сервера; неверные отметки — нет', () => {
  const d = step('d1', 3);
  assert.equal(screen({ d1: { q: [0, 1, 2], p: 3, ok: [true, false, true] } }, { d1: [false, false, false] }, [d]).marks(d), '[true,false,true]');
  assert.equal(screen({}, { d1: [false, true, false] }, [d]).marks(d), '[false,true,false]'); // после перезагрузки
  assert.equal(screen({ d1: { q: [0, 1, 2], p: 1, ok: [true, null, null] } }, { d1: [true, true, true] }, [d]).marks(d), '[true,true,true]'); // серия не дописана
  assert.equal(screen({}, { d1: [true, true] }, [d]).marks(d), 'null'); // число отметок не совпадает с карточками
  assert.equal(screen({}, { d1: [1, 0, 1] }, [d]).marks(d), 'null');
  assert.equal(screen({}, null, [d]).marks(d), 'null');
});

test('итог урока после перезагрузки: ошибки из read_ok, 3 и больше — совет повторить', () => {
  const steps = [step('w', 2, false), step('d1', 3), step('d2', 2)];
  const w = screen({}, { w: [false, false], d1: [false, true, false], d2: [false, true] }, steps).win();
  assert.equal(w.m, 3);
  assert.match(w.meta, /ошибок: 3$/);
  assert.equal(w.say, 'tomorrow');
  const none = screen({}, { d1: [true, true, true] }, steps).win(); // d2 не пройден — ошибок не показываем
  assert.doesNotMatch(none.meta, /ошибок/);
});

test('урок открыт: read_ok из ответа сервера; карта курса: «↻ Повторить» по repeat', () => {
  assert.match(learn, /S\.rdOk=r\.j\.read_ok&&typeof r\.j\.read_ok==='object'\?r\.j\.read_ok:\{\};/);
  assert.match(learn, /<small class="lv-isd">\$\{l\.repeat===true\?'↻ '\+T\.again:T\.crsDone\}<\/small>/);
  assert.doesNotMatch(learn, /localStorage\.(get|set)Item\(SHK/); // в телефоне отметку не храним
});
