// Карта урока эксперта (showMap в app/learn.js) в песочнице: подписи платформ (stage_short, «Видео N», этап, шаг),
// закрытые уровни, экранирование, «‹ Все уроки» без кнопки «Назад» Telegram, таймеры прыжка Тьютора
// (снимаются при уходе с карты, без движения по настройке их нет), S.justDone после финала. Без базы и без браузера.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fnSrc(name: string): string {
  const at = learn.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  let i = learn.indexOf('{', at), depth = 0;
  for (; i < learn.length; i++) {
    if (learn[i] === '{') depth++;
    else if (learn[i] === '}' && --depth === 0) break;
  }
  return learn.slice(at, i + 1);
}
function constSrc(name: string): string {
  const m = new RegExp(`const ${name}=[^\\n]*`).exec(learn);
  assert.ok(m, name);
  return m[0];
}
const esc = (x: unknown) => String(x == null ? '' : x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const T: Any = {
  levelOf: (a: number, b: number) => `Уровень ${a} из ${b}`, starsAria: (n: number) => `Звёзд: ${n}`, here: 'вы здесь', locked: (n: number) => `Сначала пройдите уровень ${n}`,
  psStaleMap: 'обновить', mapVideo: (n: number) => `Видео ${n}`, mapShots: (n: number) => `${n} выстр.`, mapMedal: 'Медаль получена', mapGet: 'Открыть медаль',
  mapAll: 'Все уровни пройдены', mapLeft: (n: number) => `осталось ${n}`, go: 'Начать уровень', lukName: (n: number) => `Тир: ${n}`,
};

const v = (id: string, stage?: string, extra: Any = {}): Any => ({ id, title: `Часть ${id}`, prompt: 'p', answer_type: 'video', hints: [], video: { part: [0, 10] }, ...(stage ? { stage } : {}), ...extra });
const l = (id: string, stage?: string): Any => ({ id, title: 'Вопрос', prompt: 'p', answer_type: 'choice', game: 'luk', options: ['а', 'б'], hints: [], ...(stage ? { stage } : {}) });
const o = (id: string, extra: Any = {}): Any => ({ id, title: `Задание ${id}`, prompt: 'p', answer_type: 'open', hints: [], ...extra });
// Уровни: v1 | l1 | v2 | l2 | v3 | l3 | t1 → этапы карты: [v1 l1] [v2 l2] [v3 l3] [t1]
const steps = [
  v('v1', 'Часть 1', { stage_short: '"><img src=x onerror=alert(1)>' }), l('l1', 'Часть 1'),
  v('v2', 'Часть <b>2</b>'), l('l2', 'Часть <b>2</b>'),
  v('v3', 'Часть 3'), l('l3', 'Часть 3'),
  o('t1', { title: '<i>x</i>' }),
];

type Run = { html: string; ctx: Any; timers: Map<number, { f: () => void; ms: number; kind: string }>; cleared: number[]; images: string[] };
function client(o2: { solved?: string[]; justDone?: number | null; reduce?: boolean; tg?: Any; prev?: boolean } = {}): Run {
  const solved = o2.solved || [];
  const timers = new Map<number, { f: () => void; ms: number; kind: string }>(), cleared: number[] = [], images: string[] = [];
  let id = 0;
  const hero: Any = { style: {}, classList: { add() {}, remove() {} }, src: '', offsetWidth: 1 };
  const scene: Any = { getBoundingClientRect: () => ({ top: 0 }), offsetHeight: 600, style: { setProperty() {} }, querySelector: () => hero };
  const ctx: Any = {
    S: {
      game: true, lesson: { title: 'Урок', skill: 'Навык', steps }, idx: 0, lukSum: false, result: {}, solved: new Set(solved), neutral: new Set(), miss: {}, hints: {},
      progress: null, canSave: false, first: Object.fromEntries(solved.map((x) => [x, true])), lukAnim: null, justDone: o2.justDone ?? null, helpOpen: null, sel: {}, mapT: [],
    },
    T, esc, tg: o2.tg || { initData: 'подпись', BackButton: {}, isVersionAtLeast: () => true },
    root: { innerHTML: '', querySelector: (q: string) => (q === '.lv-hud' ? null : q === '.lv-mcard' ? { offsetHeight: 120 } : scene) },
    header: () => '', back: () => {},
    // «‹ Предыдущий урок» (карта курса, решение Светланы 06.12): есть прошлый опубликованный урок — кнопка, нет — пусто
    prevLessonBtn: () => (o2.prev ? '<button class="lv-prevl">‹ Предыдущий урок</button>' : ''), matsHtml: () => '', nbHtml: () => '', isStale: () => false,
    window: { scrollTo: () => {}, scrollY: 0 }, innerHeight: 700, matchMedia: () => ({ matches: !!o2.reduce }),
    Image: class { set src(x: string) { images.push(x); } },
    setTimeout: (f: () => void, ms: number) => { timers.set(++id, { f, ms, kind: 'timeout' }); return id; },
    setInterval: (f: () => void, ms: number) => { timers.set(++id, { f, ms, kind: 'interval' }); return id; },
    clearTimeout: (t: number) => { cleared.push(t); timers.delete(t); }, clearInterval: (t: number) => { cleared.push(t); timers.delete(t); },
  };
  const consts = ['TI', 'passed', 'lvSteps', 'stageOf', 'stOfLv', 'lvPassed', 'lvOf', 'lukHits', 'lvStars', 'curLv', 'MAPX', 'mx', 'stopMap'];
  vm.runInNewContext(`${consts.map(constSrc).join('\n')}
    ${['starsFor', 'levels', 'stations', 'showMap', 'addRestart'].map(fnSrc).join('\n')}
    this.map=()=>{showMap(true);return root.innerHTML};this.stopMap=stopMap;`, ctx);
  return { html: ctx.map(), ctx, timers, cleared, images };
}
const plats = (h: string) => [...h.matchAll(/<button type="button" class="lv-pl[^"]*"[^>]*>.*?<\/button>/g)].map((m) => m[0]);

test('карта: подписи платформ — stage_short, «Видео N» по счёту частей видео, название шага; всё экранировано', () => {
  const { html } = client();
  const p = plats(html);
  assert.equal(p.length, 4);
  // stage_short первого шага этапа: экранирован и в подписи, и в aria-label
  assert.match(p[0], /<span class="nm">&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;<\/span>/);
  assert.match(p[0], /aria-label="Уровень 1 из 4\. &quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;\. вы здесь"/);
  // без stage_short часть видео с тиром — «Видео N»: номер по счёту таких этапов (первый ушёл на этап с stage_short)
  assert.match(p[1], /<span class="nm">Видео 2<\/span>/);
  assert.match(p[2], /<span class="nm">Видео 3<\/span>/);
  // шаг без этапа и без видео — его название, экранированное
  assert.match(p[3], /<span class="nm">&lt;i&gt;x&lt;\/i&gt;<\/span>/);
  assert.equal(html.match(/<img/g)!.length, 1); // единственная картинка — Тьютор
  assert.match(html, /<img class="lv-hero" src="img\/tutor\/walk\.webp"/);
});

test('карта: пройденный этап со звёздами, текущий открыт, дальше закрыто; в карточке полное название этапа', () => {
  const { html } = client({ solved: ['v1', 'l1'] });
  const p = plats(html);
  assert.match(p[0], /^<button type="button" class="lv-pl done" [^>]*data-lvl="0"[^>]*><span class="n" aria-hidden="true">✓<\/span><span class="st">⭐⭐⭐<\/span>/);
  assert.match(p[1], /^<button type="button" class="lv-pl hr l" [^>]*data-lvl="2" aria-label="Уровень 2 из 4\. Видео 2\. вы здесь">/);
  assert.match(p[3], /class="lv-pl lock s[rl]"/); // п. 7а: Тьютор на 2-й площадке закрывает подпись 4-й — она сбоку
  for (const [i, lv] of [[2, 4], [3, 6]] as const) {
    assert.match(p[i], new RegExp(`^<button type="button" class="lv-pl lock(?: s[rl])?" [^>]*data-lvl="${lv}" aria-label="Уровень ${i + 1} из 4\\. [^"]*\\. Сначала пройдите уровень 2" aria-disabled="true">`));
  }
  // карточка: полное название этапа (экранировано) и число выстрелов, кнопка ведёт на текущий уровень
  assert.match(html, /<div class="lv-mcard"><div class="k">Уровень 2 из 4 · осталось 3<\/div><div class="tt">Часть &lt;b&gt;2&lt;\/b&gt; \+ 1 выстр\.<\/div><button type="button" class="lv-start" data-lvl="2">Начать уровень<\/button><\/div>/);
});

test('карта: всё пройдено — «Медаль получена» и «Открыть медаль»', () => {
  const { html } = client({ solved: steps.map((x) => x.id) });
  assert.match(html, /<div class="tt">Медаль получена<\/div><button type="button" class="lv-start" data-act="end">Открыть медаль<\/button>/);
  assert.equal(plats(html).filter((x) => x.includes('lv-pl done')).length, 4);
});

test('карта: «‹ Все уроки» над сценой больше нет — назад ведёт кнопка «‹ Назад» верхней панели', () => {
  assert.ok(!client().html.includes('lv-maptop'));
  assert.ok(!client({ tg: { initData: '' } }).html.includes('lv-maptop')); // браузер
  assert.match(learn, /<\/header>`\}\$\{hud\(\)\}/); // панель — и на карте, где шапки нет
});

test('прыжок Тьютора: кадры заранее, все таймеры в S.mapT, уход с карты их снимает', () => {
  const r = client({ solved: ['v1', 'l1'], justDone: 1 });
  assert.equal(r.ctx.S.justDone, null);
  assert.deepEqual(r.images, ['img/tutor/jump.webp', 'img/tutor/walk-2.webp']);
  // прогоняем цепочку: 350 мс — прыжок, 700 — шаг (интервал 220) и его конец через 1100
  const run = (ms: number) => { const e = [...r.timers].find(([, t]) => t.ms === ms)!; r.timers.delete(e[0]); e[1].f(); };
  run(350); run(700);
  assert.deepEqual([...r.timers.values()].map((t) => `${t.kind}:${t.ms}`).sort(), ['interval:220', 'timeout:1100']);
  assert.equal(r.ctx.S.mapT.length, 4); // 350, 700, интервал, 1100
  const live = [...r.timers.keys()];
  r.ctx.stopMap(); // так делают showMap, enterLvl и list
  assert.equal(r.timers.size, 0);
  assert.ok(live.every((t) => r.cleared.includes(t)));
  assert.equal(r.ctx.S.mapT.length, 0); // массив из песочницы — сравниваем длину
  // повторный показ карты сначала снимает таймеры прошлого прыжка
  const r2 = client({ solved: ['v1', 'l1'], justDone: 1 });
  r2.ctx.S.justDone = 1;
  const first = [...r2.timers.keys()];
  r2.ctx.map();
  assert.ok(first.every((t) => r2.cleared.includes(t)));
  assert.equal(r2.ctx.S.mapT.length, 1);
});

test('без движения по настройке системы: ни таймеров, ни загрузки кадров; Тьютор сразу на текущей платформе', () => {
  const r = client({ solved: ['v1', 'l1'], justDone: 1, reduce: true });
  assert.equal(r.timers.size, 0);
  assert.equal(r.ctx.S.mapT.length, 0); // массив из песочницы — сравниваем длину
  assert.deepEqual(r.images, []);
  assert.equal(r.ctx.S.justDone, null);
  // и без «только что пройденного» этапа прыжка нет
  const r2 = client({ solved: ['v1', 'l1'] });
  assert.equal(r2.timers.size, 0);
  assert.deepEqual(r2.images, []);
});

test('таймеры карты снимаются при входе на уровень и в списке; после финала прыжка на карте нет', () => {
  assert.match(fnSrc('enterLvl'), /^function enterLvl\(i,play\)\{const ls=levels\(\),lv=ls\[i\];if\(!lv\)return;\s*stopMap\(\);/);
  assert.match(fnSrc('list'), /^function list\(\)\{\s*stopMap\(\);/);
  assert.match(fnSrc('showMap'), /^function showMap\(toTop\)\{\s*stopMap\(\);/);
  // финал эксперта обнуляет «только что пройденный» уровень: «‹ К карте» с финала — без лишнего прыжка
  assert.match(fnSrc('end'), /if\(S\.game\)\{back\(true\);S\.view='end';S\.justDone=null;/);
});

test('«‹ Предыдущий урок» — в нижней карточке под «Начать уровень»; первого урока курса — без кнопки', () => {
  const card = (h: string) => /<div class="lv-mcard">.*?<\/div><\/div>/s.exec(h)?.[0] ?? '';
  assert.match(card(client({ prev: true }).html), /data-lvl="0">Начать уровень<\/button><button class="lv-prevl">‹ Предыдущий урок<\/button><\/div>/);
  assert.doesNotMatch(client().html, /lv-prevl/);
});

test('кружок номера у платформы с Тьютором — сбоку, а не под ним (Светлана 06.12)', () => {
  // начало: Тьютор на 1-й платформе (x=14, слева) — кружок справа от неё; остальные — как были, над серединой
  const a = plats(client().html);
  assert.match(a[0], /class="lv-pl hr r"/);
  assert.ok(a.slice(1).every((p) => !/ hr /.test(p)));
  // всё пройдено: Тьютор на последней (x=130) — кружок слева, флаг 🏁 справа не задевает
  const b = plats(client({ solved: steps.map((x) => x.id) }).html);
  assert.match(b[3], /class="lv-pl done hr l"/);
  assert.equal(b.filter((p) => / hr /.test(p)).length, 1);
  assert.match(learn, /\.lv-pl\.hr \.n\{top:-4px;transform:none\}\.lv-pl\.hr\.r \.n\{left:calc\(100% \+ 6px\)\}\.lv-pl\.hr\.l \.n\{left:auto;right:calc\(100% \+ 6px\)\}/);
});
