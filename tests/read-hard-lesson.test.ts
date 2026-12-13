// Курс чтения: урок «Что далось вам сложнее всего» (Светлана 12.12). После урока участнику, у которого в последней серии шага
// было «✗ Ошибся», на медали предлагают коротко почитать ещё раз только своё («Попробовать ещё раз» / «Позже»), на карте
// пройденного урока — кнопка. Слова Светланы: «Сложнее всего вам дались эти звуки: …», «Эти звуки даются пока вам сложно: … Давайте
// мы с вами ещё раз попробуем.» Итог серии уходит на сервер попытками по шагам урока (ревью Эльвиры к #181). Если и там «Ошибся» — повтор
// в начале следующего урока, перед первым шагом (отметки прошлого урока с сервера). Без базы: вынутые функции в песочнице и разметка. Слова выдуманные.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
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
const constSrc = (name: string) => { const m = new RegExp(`const ${name}=[^\\n]*`).exec(learn); assert.ok(m, name); return m[0]; };
const XHTsrc = (() => { const at = learn.indexOf('const XHT={'); const end = learn.indexOf('};', learn.indexOf("wuGo:", at)); return learn.slice(at, end + 2); })();

function load(S: Any, RD: Any = {}, store: Any = {}): Any {
  const ctx: Any = {
    S: { game: true, solved: new Set(), ...S }, RD,
    localStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } },
    tSay: (pose: string, html: string, cls?: string) => `[${pose}${cls ? ' ' + cls : ''}]${html}`, pr: (t: string) => t, esc: (t: string) => t,
  };
  vm.runInNewContext(`${constSrc('brik')}\n${fnSrc('rdMarks')}\n${constSrc('XH_MODES')}\n${constSrc('xhName')}\n${fnSrc('xhOk')}\n${fnSrc('xhList')}\n${fnSrc('xhPosts')}\n${XHTsrc}\n${constSrc('xhKey')}\n${constSrc('xhDone')}\n`
    + `${fnSrc('xhOffer')}\n${fnSrc('xhMapBtn')}\nthis.list=xhList;this.posts=xhPosts;this.offer=xhOffer;this.mapBtn=xhMapBtn;this.XHT=XHT;`, ctx);
  return ctx;
}
const read = (id: string, mode: string, items: Any[], extra: Any = {}) => ({ id, answer_type: 'read', read: { mode, items, ...extra } });
const L = {
  id: 'L1', brik: true,
  steps: [
    { id: 'v', answer_type: 'video' },
    read('r1', 'letters', [{ text: 'b' }, { text: 'o' }, { text: 'b' }]),
    read('r2', 'word', [{ text: 'b o b', blend: true }, { text: 'bob' }, { text: 'obo' }], { hl: 'o' }),
    read('d', 'dict', [{ text: 'ob' }]),
    read('f', 'phrase', [{ text: 'Bob,\nobo.' }], { fw: ['a'] }),
  ],
};
const names = (c: Any, l: Any[]) => c.XHT.names(l);

test('список: «Ошибся» в последней серии шага (звуки, слова, фразы), без повторов, по порядку урока; режим и подсветка — с карточкой', () => {
  const marks = { r1: [false, true, false], r2: [false, false, true], d: [false], f: [false] };
  const c = load({ lesson: L, rdOk: marks });
  const l = c.list(L);
  assert.equal(names(c, l), 'b, bob, Bob, obo.'); // b дважды — один раз; «b o b» и bob — одно слово; диктант не в счёт
  assert.deepEqual([...l.map((i: Any) => i._mode)], ['letters', 'word', 'phrase']);
  assert.equal(l[1].blend, true); // слово по звукам: в серии — как в уроке
  assert.equal(l[1]._hl, 'o');
  assert.deepEqual([...l[2]._fw], ['a']);
  // только что пройденная серия важнее записанной на сервере
  assert.equal(names(c, load({ lesson: L, rdOk: marks }, { r1: { p: 3, q: [0, 1, 2], ok: [true, true, true] } }).list(L)), 'bob, Bob, obo.');
  assert.equal(load({ lesson: L, rdOk: { r1: [true, true, true] } }).list(L).length, 0); // без «Ошибся» — урока нет
  assert.equal(load({ lesson: { ...L, brik: false }, rdOk: marks }).list(L).length, 0); // только курс с Бриком
  const many = { ...L, steps: [read('m', 'letters', 'abcdefghij'.split('').map((text) => ({ text })))] };
  assert.equal(load({ lesson: many, rdOk: { m: Array(10).fill(false) } }).list(many).length, 8); // не больше 8
});

test('слова Светланы: звук, звуки, слово, слова, фраза, вперемешку — род и число', () => {
  const c = load({ lesson: L });
  const it = (text: string, _mode: string) => ({ text, _mode });
  const m = (l: Any[]) => c.XHT.medal(l), i = (l: Any[]) => c.XHT.intro(l), a = (l: Any[]) => c.XHT.again(l, true);
  assert.equal(m([it('b', 'letters'), it('o', 'letters')]), 'Сложнее всего вам дались эти звуки: b, o. Мы попробуем ещё раз, и у вас точно получится.');
  assert.equal(i([it('b', 'letters'), it('o', 'letters')]), 'Эти звуки даются пока вам сложно: b, o. Давайте мы с вами ещё раз попробуем.');
  assert.equal(m([it('b', 'letters')]), 'Сложнее всего вам дался этот звук: b. Мы попробуем ещё раз, и у вас точно получится.');
  assert.equal(i([it('b', 'letters')]), 'Этот звук даётся пока вам сложно: b. Давайте мы с вами ещё раз попробуем.');
  assert.equal(m([it('bob', 'word')]), 'Сложнее всего вам далось это слово: bob. Мы попробуем ещё раз, и у вас точно получится.');
  assert.equal(i([it('bob', 'word'), it('obo', 'word')]), 'Эти слова даются пока вам сложно: bob, obo. Давайте мы с вами ещё раз попробуем.');
  assert.equal(m([it('Bob, obo!', 'phrase')]), 'Сложнее всего вам далась эта фраза: Bob, obo! Мы попробуем ещё раз, и у вас точно получится.'); // без второй точки
  assert.equal(i([it('bob', 'word'), it('Bob.', 'phrase')]), 'Эти слова даются пока вам сложно: bob, Bob. Давайте мы с вами ещё раз попробуем.');
  assert.equal(a([it('Bob.', 'phrase')]), 'Эту фразу я верну вам в начале следующего урока.');
  assert.equal(m([it('b', 'letters'), it('bob', 'word')]), 'Сложнее всего вам дались этот звук и это слово: b, bob. Мы попробуем ещё раз, и у вас точно получится.');
  assert.equal(m([it('b', 'letters'), it('bob', 'word'), it('obo', 'word')]), 'Сложнее всего вам дались этот звук и эти слова: b, bob, obo. Мы попробуем ещё раз, и у вас точно получится.');
  assert.equal(a([it('b', 'letters'), it('bob', 'word')]), 'Этот звук и это слово я верну вам в начале следующего урока.');
  assert.equal(a([it('b', 'letters'), it('Bob.', 'phrase')]), 'Этот звук и эту фразу я верну вам в начале следующего урока.');
  assert.equal(i([it('b', 'letters'), it('o', 'letters'), it('bob', 'word')]), 'Эти звуки и это слово даются пока вам сложно: b, o, bob. Давайте мы с вами ещё раз попробуем.');
  assert.equal(c.XHT.ok, 'Вот видите, получилось! Теперь можно идти дальше.');
  // следующего урока нет или он уже начат — повтор в его начале не обещаем
  assert.equal(c.XHT.again([it('b', 'letters')], false), 'К повтору можно вернуться в любой момент: кнопка «Что далось вам сложнее всего» есть на карте урока.');
  for (const t of [c.XHT.ok, m([it('b', 'letters')]), i([it('b', 'letters')]), a([it('b', 'letters')])]) assert.doesNotMatch(t, /—|трудн|ошиб|буқв|букв/i);
});

test('медаль: предложение с кнопками; «Позже» и успешный повтор на этом устройстве убирают его; на карте — кнопка', () => {
  const marks = { r1: [false, true, true] };
  const c = load({ lesson: L, rdOk: marks });
  assert.equal(c.offer(L), '[encourage lv-xh]Сложнее всего вам дался этот звук: b. Мы попробуем ещё раз, и у вас точно получится.'
    + '<div class="actions lv-xhb"><button type="button" class="btn primary" data-act="xhgo">Попробовать ещё раз</button><button type="button" class="btn secondary" data-act="xhlater">Позже</button></div>');
  assert.match(c.mapBtn(L), /^<button type="button" class="btn secondary lv-small lv-xhmap" data-act="xhgo">Что далось вам сложнее всего<\/button>$/);
  assert.equal(load({ lesson: L, rdOk: marks, xhLater: 'L1' }).offer(L), '');
  const done = load({ lesson: L, rdOk: marks }, {}, { 'xh-ok:L1': 'b' });
  assert.equal(done.offer(L), '');
  assert.equal(done.mapBtn(L), '');
  assert.notEqual(load({ lesson: L, rdOk: { r1: [false, false, true] } }, {}, { 'xh-ok:L1': 'b' }).offer(L), ''); // список сменился — снова
  // прогресс сохраняется — итог на сервере, «получилось» на устройстве не в счёт
  assert.notEqual(load({ lesson: L, rdOk: marks, canSave: true }, {}, { 'xh-ok:L1': 'b' }).offer(L), '');
  assert.equal(load({ lesson: L }).offer(L), '');
});

test('серия: своим экраном, не через check(); режим карточки — её шага; назад — откуда пришли; итог с кирпичиками', () => {
  assert.match(learn, /\$\{wn\?chestWinHtml\(L\):''\}\$\{xhOffer\(L\)\}\$\{extra\}/);
  assert.match(learn, /\$\{all\?xhMapBtn\(L\):''\}\$\{prevLessonBtn\(L\)\}/);
  assert.match(learn, /if\(x\.p<x\.q\.length\)\{lesson\(\);return\}\n\s*if\(s\.xh\)\{xhFinish\(s\);return\}/); // до отправки check()
  assert.match(learn, /function lesson\(toTop\)\{\n\s*if\(S\.view==='xh'&&S\.xh\)\{xhShow\(toTop\);return\}/);
  assert.match(learn, /if\(a&&\/\^rd\/\.test\(a\)&&S\.view==='xh'&&S\.xh\)\{readClick\(a,S\.xh\.step,b\);return\}/);
  assert.match(learn, /const rdHere=s=>S\.view==='xh'\?!!S\.xh&&S\.xh\.step===s:/);
  assert.match(learn, /function rdBig\(r0,it,x\)\{const r=it\._mode\?\{mode:it\._mode,hl:it\._hl,fw:it\._fw\}:r0,/);
  assert.match(learn, /R\.of\(x\.p\+1,its\.length,it\._mode\|\|r\.mode\)/);
  assert.match(learn, /v==='xh'\?'xhback'/); // «‹ Назад» в панели
  assert.match(learn, /if\(S\.view==='xh'&&S\.xh\)\{const f=S\.xh\.from;S\.xh=null;if\(f==='map'\)showMap\(true\);else end\(\);return\}/); // «Назад» Telegram
  assert.match(learn, /if\(ok&&!S\.canSave\)try\{localStorage\.setItem\(xhKey\(X\.L\),XHT\.names\(X\.l\)\)\}catch\(e\)\{\}\n\s*xhSave\(X\.L,xhPosts\(X\.L,X\.l,x\.ok,mk\),mk\);xhShow\(true\)\}/);
});

test('повтор в начале следующего урока: список по отметкам прошлого урока, слова, кто и когда его видит', () => {
  const c = load({ lesson: L });
  // отметки другого урока передаются явно: id шагов в уроках повторяются, RD этого урока не смешивается
  const l = c.list(L, { r1: [false, true, true], r2: [true, true, false] });
  assert.equal(names(c, l), 'b, obo');
  assert.equal(names(c, load({ lesson: L }, { r1: { p: 3, q: [0, 1, 2], ok: [true, true, true] } }).list(L, { r1: [false, true, true] })), 'b');
  assert.equal(c.list(L, { r1: [false] }).length, 0); // шаг сменился — отметки не по длине
  const it = (text: string, _mode: string) => ({ text, _mode });
  assert.equal(c.XHT.wuIntro([it('b', 'letters'), it('bob', 'word')]), 'На прошлом уроке сложнее всего вам дались этот звук и это слово: b, bob. Давайте мы с вами ещё раз попробуем.');
  assert.equal(c.XHT.wuIntro([it('b', 'letters')]), 'На прошлом уроке сложнее всего вам дался этот звук: b. Давайте мы с вами ещё раз попробуем.');
  for (const t of [c.XHT.wuOk, c.XHT.wuAgain([it('b', 'letters')]), c.XHT.wuGo, c.XHT.wuSkip]) assert.doesNotMatch(t, /—|трудн|страшн|со всеми/i);
  // загрузка: только курс чтения, карта уроков, урок не начат и не пройден; прошлый урок — отдельным запросом, его read_ok
  const wl = fnSrc('wuLoad');
  assert.match(wl, /const P=S\.game&&brik\(\)&&!S\.solved\.size&&!\(S\.progress&&S\.progress\.completed_at\)&&prevLessonOf\(L\);if\(!P\)return;/);
  assert.match(wl, /api\(`\/api\/lessons\/\$\{encodeURIComponent\(P\.id\)\}\?lang=\$\{lang\}`\)/);
  assert.match(wl, /if\(!r\|\|!r\.ok\|\|S\.lesson!==L\|\|!r\.j\|\|!r\.j\.lesson\)return;/); // ушли из урока, пока грузилось
  assert.match(wl, /if\(l\.length&&!xhDone\(PL,l\)\)S\.wu=\{L,P:PL,mk:r\.j\.read_ok\}/); // уже получилось — без повтора
  assert.match(learn, /wuLoad\(S\.lesson\);[^\n]*\n\s*if\(S\.game&&toEnd&&S\.progress&&S\.progress\.completed_at\)\{end\(\);return\}/);
  // перед шагом с карты: ещё ни одного пройденного шага, не пропущен; после — тот же шаг, куда шли
  // список — по отметкам прошлого урока на этот момент: вернулся с повтора «‹ Назад» — без прочитанного верно
  assert.match(fnSrc('wuWant'), /if\(!W\|\|W\.L!==L\|\|S\.solved\.size\|\|S\.wuSkip===L\.id\)return false;const l=xhList\(W\.P,W\.mk\);\n\s*if\(!l\.length\|\|xhDone\(W\.P,l\)\)return false;xhBegin\(W\.P,l,'map',\{L,lvl:i,mk:W\.mk\}\);return true/);
  assert.match(learn, /if\(a==='wugo'\|\|a==='wuskip'\)\{const w=S\.xh&&S\.xh\.wu;S\.xh=null;if\(!w\|\|S\.lesson!==w\.L\)return;S\.wuSkip=w\.L\.id;S\.view='map';lvlGo\(w\.lvl\);return\}/);
  assert.match(learn, /if\(a==='xhgo'\)\{const X=S\.view==='xh'&&S\.xh;if\(X\)xhBegin\(X\.L,X\.l,X\.from,X\.wu\);else xhStart\(\);return\}/);
  // обещание «верну в начале следующего урока» — только если следующий урок есть и ещё не начат
  assert.match(learn, /tSay\('encourage',pr\(XHT\.again\(X\.l,xhNext\(X\.L\)\)\)\)/);
  const nx = (list: Any[]) => { const k: Any = { S: { list }, pubOf: (ls: Any[]) => ls.filter((x) => x.is_published !== false) }; vm.runInNewContext(`${fnSrc('xhNext')}\nthis.f=xhNext;`, k); return k.f({ id: 'L1', subject: 'x' }); };
  assert.equal(nx([{ id: 'L1', subject: 'x' }, { id: 'L2', subject: 'x' }]), true);
  assert.equal(nx([{ id: 'L1', subject: 'x' }, { id: 'L2', subject: 'x', progress: { completed_steps: 2 } }]), false);
  assert.equal(nx([{ id: 'L1', subject: 'x' }, { id: 'L2', subject: 'x', is_published: false }]), false);
  assert.equal(nx([{ id: 'L1', subject: 'x' }]), false);
});

test('итог серии на сервер (ревью Эльвиры к #181): по шагам урока, верно — везде, снова «Ошибся» — одна ошибка у карточки, откуда слово', () => {
  const marks = { r1: [false, true, false], r2: [false, false, true], d: [false], f: [false] };
  const c = load({ lesson: L, rdOk: marks });
  const l = c.list(L);
  assert.equal(names(c, l), 'b, bob, Bob, obo.');
  assert.deepEqual([...l.map((i: Any) => `${i._st}:${i._j}`)], ['r1:0', 'r2:0', 'f:0']);
  // b — верно (обе карточки b в r1), bob — снова «Ошибся» (только r2:0, откуда взят; r2:1 — то же слово, не вторая ошибка), фраза — верно
  const ps = c.posts(L, l, [true, false, true]);
  assert.deepEqual(JSON.parse(JSON.stringify(ps.map((p: Any) => ({ id: p.step.id, ok: p.ok, only: p.only })))), [
    { id: 'r1', ok: [true, true, true], only: [0, 2] },
    { id: 'r2', ok: [false, false, true], only: [0] },
    { id: 'f', ok: [true], only: [0] },
  ]);
  assert.deepEqual(marks.r1, [false, true, false]); // отметки урока не трогает: их обновляет xhSave
  // повтор в начале следующего урока: отметки прошлого урока переданы явно
  const mk = { r1: [true, true, true], r2: [true, false, true] };
  assert.deepEqual(JSON.parse(JSON.stringify(c.posts(L, c.list(L, mk), [true], mk).map((p: Any) => [p.step.id, p.ok, p.only]))), [['r2', [true, true, true], [1]]]);
  assert.equal(c.posts(L, l, [null, null, null]).length, 0); // серия не дочитана — нечего отправлять
});

test('xhSave: отметки на экране сразу, на сервер — POST /api/answer по шагу с ok и only; без сохранения прогресса — только на экране', async () => {
  const run = async (S: Any, mk?: Any) => {
    const sent: Any[] = [], RD: Any = { r1: { p: 3, q: [0, 1, 2], ok: [false, true, false] } };
    const ctx: Any = { S: { canSave: true, rdOk: { r1: [false, true, false] }, ...S }, RD, lang: 'ru', uuid: () => 'rid-' + sent.length,
      api: async (path: string, o: Any) => { sent.push({ path, ...JSON.parse(o.body) }); return { ok: true, status: 200, j: {} }; } };
    vm.runInNewContext(`async ${fnSrc('xhSave')}\nthis.save=xhSave;`, ctx);
    const step = { id: 'r1' };
    await ctx.save(L, [{ step, ok: [true, true, true], only: [0, 2] }], mk);
    return { sent, ctx, RD };
  };
  const a = await run({ lesson: L });
  assert.deepEqual(JSON.parse(JSON.stringify(a.sent)), [{ path: '/api/answer', lesson_id: 'L1', step_id: 'r1', request_id: 'rid-0', hints_used: 0, lang: 'ru', answer: { ok: [true, true, true], only: [0, 2] } }]);
  assert.deepEqual([...a.ctx.S.rdOk.r1], [true, true, true]);
  assert.deepEqual([...a.RD.r1.ok], [true, true, true]); // только что пройденная серия шага — тоже
  const mk: Any = { r1: [false, true, false] };
  const b = await run({ lesson: { id: 'L2' } }, mk); // повтор прошлого урока: пишем в его отметки, этот урок не трогаем
  assert.deepEqual(mk.r1, [true, true, true]);
  assert.deepEqual([...b.ctx.S.rdOk.r1], [false, true, false]);
  assert.equal(b.sent[0].lesson_id, 'L1');
  const c = await run({ lesson: L, canSave: false });
  assert.equal(c.sent.length, 0);
  assert.deepEqual([...c.ctx.S.rdOk.r1], [true, true, true]);
});
