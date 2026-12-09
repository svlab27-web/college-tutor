// Правки после генпрогона 06.12 (PR 1): экраны, видео, самопроверка, кабинет.
// Без базы: приложение участника (app/learn.js) и кабинет (app/teacher.js) — вынутыми функциями в песочнице vm,
// сервер — функциями personal.ts.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { personalErrors, podiumCfg, publicPersonal } from '../api/_lib/personal';

const APP = resolve(__dirname, '..', '..', 'app');
const learn = readFileSync(resolve(APP, 'learn.js'), 'utf8');
const teacher = readFileSync(resolve(APP, 'teacher.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fnSrc(name: string, src = learn): string {
  const at = src.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  let i = src.indexOf('{', at), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) break;
  }
  return src.slice(at, i + 1);
}
function constSrc(name: string, src = learn): string {
  const m = new RegExp(`const ${name}=[^\\n]*`).exec(src);
  assert.ok(m, name);
  return m[0];
}

test('п. 3: страница не двигает окно Telegram: нет scrollIntoView, фокус без прокрутки, прокрутка только своей страницы', () => {
  assert.ok(!/\.scrollIntoView\(/.test(learn), 'scrollIntoView прокручивает и родительское окно (Telegram Web)');
  assert.match(fnSrc('focusIn'), /focus\(\{preventScroll:true\}\)/);
  assert.ok(!/\.focus\(\)(?!\})/.test(learn.replace(/catch\(e\)\{el\.focus\(\)\}/, '')), 'focus() без preventScroll только как запасной путь');
  const calls: Any[] = [];
  const sb: Any = {
    window: { scrollY: 100, innerHeight: 800, visualViewport: null, scrollTo: (o: Any) => calls.push(o) },
    root: { querySelector: () => ({ getBoundingClientRect: () => ({ bottom: 60 }) }) },
  };
  sb.innerHeight = 800;
  vm.createContext(sb);
  vm.runInContext(`${fnSrc('seeEl')};this.seeEl=seeEl`, sb);
  const el = (top: number, h = 40) => ({ getBoundingClientRect: () => ({ top, bottom: top + h, height: h }) });
  sb.seeEl(el(300)); // видно — не двигаем
  assert.equal(calls.length, 0);
  sb.seeEl(el(900)); // ниже экрана — докручиваем вниз
  assert.equal(calls.length, 1);
  assert.equal(calls[0].top, 100 + (940 - 800 + 8));
  sb.seeEl(el(20)); // под верхней панелью — вверх, но не выше начала
  assert.equal(calls[1].top, Math.max(0, 100 + (20 - 60 - 8)));
});

test('п. 5а: перемотка за конец части = досмотрено, раньше начала — на начало части', () => {
  const at = learn.indexOf("root.addEventListener('seeked'");
  assert.ok(at > 0);
  const h = learn.slice(at, learn.indexOf('},true);', at));
  assert.match(h, /if\(t<\+v\.dataset\.from-\.5\)\{v\.currentTime=\+v\.dataset\.from;return\}/);
  assert.match(h, /if\(t<partStop\(v\)-\.2\)return;v\.pause\(\);v\.__lt=t;/);
  assert.match(h, /partEnd\(s\)/);
});

test('п. 5б: «Смотреть дальше» запускает часть: без звука, если браузер не дал; повтор, когда ролик загрузился', async () => {
  assert.match(fnSrc('enterLvl'), /playPart\(v\)/);
  const sb: Any = {};
  vm.createContext(sb);
  vm.runInContext(`${fnSrc('playPart')};this.playPart=playPart`, sb);
  const fake = (reject: boolean) => {
    const on: Record<string, Array<() => void>> = {};
    const v: Any = {
      muted: false, paused: true, isConnected: true, plays: 0,
      play() { v.plays++; if (reject && !v.muted) return Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })); v.paused = false; return Promise.resolve(); },
      addEventListener(t: string, f: () => void) { (on[t] = on[t] || []).push(f); },
      removeEventListener(t: string, f: () => void) { on[t] = (on[t] || []).filter((x) => x !== f); },
      fire(t: string) { const fs = on[t] || []; on[t] = []; fs.forEach((f) => f()); },
    };
    return v;
  };
  const a = fake(true);
  sb.playPart(a);
  await new Promise((r) => setImmediate(r));
  assert.equal(a.muted, true, 'нет звука без касания — играем без звука');
  assert.equal(a.plays, 2);
  assert.equal(a.paused, false);
  const b = fake(false); // что-то остановило до загрузки — запускаем на canplay
  sb.playPart(b);
  await new Promise((r) => setImmediate(r));
  b.paused = true;
  b.fire('canplay');
  await new Promise((r) => setImmediate(r));
  assert.equal(b.plays, 2);
  const c = fake(false); // участник сам нажал паузу — не трогаем
  sb.playPart(c);
  await new Promise((r) => setImmediate(r));
  c.paused = true;
  c.fire('pause');
  c.fire('canplay');
  assert.equal(c.plays, 1);
});

test('п. 5в: часть с середины ролика до ▶ встаёт на своё начало явной перемоткой (кадр, а не чёрный экран)', () => {
  assert.match(learn, /e\.type==='loadedmetadata'&&v\.paused&&a>0\)\)v\.currentTime=a/);
});

test('п. 6: медаль эксперта — «Поздравляю!» без имени', () => {
  const w = fnSrc('winHtml');
  assert.match(w, /T\.lmHi\(''\)/);
  assert.ok(!/first_name|full_name|initDataUnsafe/.test(w));
});

test('п. 7а: подпись остановки над Тьютором не заходит на него (карта в фирменном виде, 07.12)', () => {
  // Тьютор у правой остановки — подпись левой остановки над ним уже; подписи справа от остановок всегда узкие
  assert.match(learn, /\$\{i===hi\+1&&x<200&&hx>=200\?' t':''\}/);
  assert.match(learn, /\.lv-st\.t \.nm\{max-width:140px\}/);
  assert.match(learn, /\.lv-st\.r \.nm\{right:calc\(100% \+ 12px\);max-width:120px;text-align:right\}/);
});

test('п. 7б: под картой курса место для подписи нижнего острова (путь снизу вверх), текущий остров над нижней карточкой', () => {
  const m = fnSrc('courseMap');
  assert.match(m, /h=islXY\(0,n\)\[1\]\+128/);
  assert.match(m, /querySelectorAll\('\.lv-isl'\)\[ti\]/);
  assert.match(m, /cc\.getBoundingClientRect\(\)\.top;if\(d>0\)window\.scrollTo\(0,d\)/);
});

test('п. 9а и 10: объяснение термина рядом с термином, подсказка не уходит под «Записано в тетрадь»', () => {
  const st = fnSrc('stepHtml');
  assert.match(st, /askIntro\(s\)\+tSay\('listen',marked\.html\+askScores\(s\)\+nbHint\(s\)\)\+nearHtml\(s\)\+hints\+askHtml\(s\)/);
  assert.match(st, /return head\+body\+\(open\?'':hints\)/);
  assert.match(learn, /askTutor\(s,'term',\{term:x\.term\},T\.whatIs\(x\.term\),b\.classList\.contains\('lv-term'\)\)/);
  assert.match(learn, /if\(a==='tnok'\)\{tutorOf\(s\)\.near=\[\]/);
});

test('п. 11: «+1 ⭐» только пока у уровня меньше трёх звёзд', () => {
  const steps = ['l1', 'l2', 'l3', 'l4'].map((id) => ({ id }));
  const sb: Any = {
    S: { lesson: { steps } },
    levels: () => [{ idx: [0, 1, 2, 3] }],
    lvOf: () => 0,
    starsFor: () => 3,
  };
  vm.createContext(sb);
  vm.runInContext(`${constSrc('lukPlus')};this.lukPlus=lukPlus`, sb);
  assert.deepEqual(steps.map((s) => sb.lukPlus(s)), [true, true, true, false]);
  assert.match(learn, /lukBullMax:'В яблочко!'/);
  assert.match(learn, /lukBullMax:'Дәл ортасына!'/);
});

test('п. 12: 2–3 строки с наименьшими баллами (равные — по порядку списка, все равны — нет подсветки)', () => {
  const sb: Any = {};
  vm.createContext(sb);
  vm.runInContext(`${constSrc('lowOf')};this.lowOf=(v)=>JSON.stringify([...lowOf(v)].sort((a,b)=>a-b))`, sb);
  assert.equal(sb.lowOf([7, 4, 8, 3, 9, 6, 3, 8, 10, 5]), '[1,3,6]');
  assert.equal(sb.lowOf([2, 2, 2, 2, 9]), '[0,1,2]');
  assert.equal(sb.lowOf([5, 5, 5]), '[]');
  assert.equal(sb.lowOf([9, 1, null, 9]), '[1]');
  const tbl = fnSrc('scoreTable');
  assert.match(tbl, /const lo=S\.game\?lowOf\(v\):new Set\(\)/); // колледж без изменений
  assert.ok(!/слабое место/i.test(learn));
});

test('п. 14: «назад» самопроверки — свой шаг на каждый вопрос', () => {
  const sb: Any = {};
  vm.createContext(sb);
  vm.runInContext(`${constSrc('backOf')};this.backOf=backOf`, sb);
  assert.equal(sb.backOf({ back: ['qa', 'qb', 'q1'] }, 1), 'qb');
  assert.equal(sb.backOf({ back: 'q1' }, 2), 'q1');
  const earlier = [{ id: 'qa', answer_type: 'open' }, { id: 'qb', answer_type: 'open' }];
  const step = (back: unknown) => ({ id: 'qs', title: 'Самопроверка', prompt: 'Проверьте себя.', answer_type: 'podium', hints: [], podium: { questions: ['Первый?', 'Второй?'], on_no: 'Вернитесь.', back } });
  assert.deepEqual(personalErrors(step(['qa', 'qb']), 's', earlier), []);
  assert.deepEqual(podiumCfg(step(['qa', 'qb']))?.back, ['qa', 'qb']);
  assert.deepEqual((publicPersonal(step(['qa', 'qb'])).podium as Any).back, ['qa', 'qb']);
  assert.ok(personalErrors(step(['qa']), 's', earlier).some((x) => /по одному id шага на каждый вопрос \(вопросов 2, в списке 1\)/.test(x)));
  assert.ok(personalErrors(step(['qa', 'zz']), 's', earlier).some((x) => /podium\.back\[1\]/.test(x)));
  assert.deepEqual(personalErrors(step('qa'), 's', earlier), []);
});

test('п. 16: кабинет без списка учеников, если группа не своя (404 group_not_found), а не «Нет связи с сервером»', () => {
  const sb: Any = {};
  vm.createContext(sb);
  vm.runInContext(`${constSrc('noList', teacher)};this.noList=noList`, sb);
  assert.equal(sb.noList({ status: 404, body: { error: 'group_not_found' } }), undefined);
  assert.throws(() => sb.noList({ status: 500, body: { error: 'server' } }));
  assert.throws(() => sb.noList(new Error('offline')));
  assert.match(fnSrc('liveStart', teacher), /loadLive\(\)\.catch\(noList\)/);
});
