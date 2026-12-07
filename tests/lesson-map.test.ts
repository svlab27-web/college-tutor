// Карта урока эксперта (showMap в app/learn.js) в песочнице: фирменный вид по макету страницы 1 (07.12) — шапка урока, гора
// с красным флажком, тропа, остановки этапов; подписи остановок (stage_short, «Видео N», этап, шаг),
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
  mapAll: 'Все уровни пройдены', mapLeft: (n: number) => `осталось ${n}`, mapDur: (t: string) => `видео ${t}`, go: 'Начать уровень', lukName: (n: number) => `Тир: ${n}`,
};

const v = (id: string, stage?: string, extra: Any = {}): Any => ({ id, title: `Часть ${id}`, prompt: 'p', answer_type: 'video', hints: [], video: {} /* без длительности: в карточке «осталось N» */, ...(stage ? { stage } : {}), ...extra });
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
function client(o2: { solved?: string[]; justDone?: number | null; reduce?: boolean; tg?: Any; prev?: boolean; minutes?: number; files?: Any[]; list?: Any[]; note?: unknown; steps?: Any[] } = {}): Run {
  const solved = o2.solved || [];
  const timers = new Map<number, { f: () => void; ms: number; kind: string }>(), cleared: number[] = [], images: string[] = [];
  let id = 0;
  const hero: Any = { style: {}, classList: { add() {}, remove() {} }, src: '', offsetWidth: 1 };
  const scene: Any = { getBoundingClientRect: () => ({ top: 0 }), offsetHeight: 600, style: { setProperty() {} }, querySelector: () => hero };
  const ctx: Any = {
    S: {
      game: true, lesson: { id: 'L2', subject: 'mk', title: 'Урок-практикум', skill: 'Навык <b>', minutes: o2.minutes ?? 10, steps: o2.steps ?? steps, ...(o2.note !== undefined ? { levels_note: o2.note } : {}), ...(o2.files ? { files: o2.files } : {}) },
      list: o2.list ?? [{ id: 'L1', subject: 'mk' }, { id: 'L2', subject: 'mk' }, { id: 'X', subject: 'other' }, { id: 'L3', subject: 'mk' }], idx: 0, lukSum: false, result: {}, solved: new Set(solved), neutral: new Set(), miss: {}, hints: {},
      progress: null, canSave: false, first: Object.fromEntries(solved.map((x) => [x, true])), lukAnim: null, justDone: o2.justDone ?? null, helpOpen: null, sel: {}, mapT: [],
    },
    T: { ...T, lessonOf: (a: number, b: number) => `Урок ${a} из ${b}`, aboutMin: (n: number) => `≈ ${n} мин`, mapMatsLater: 'Материалы можно открыть позже', levelsNote: (n: number, t: string) => `${n} ${n === 1 ? 'уровень' : n < 5 ? 'уровня' : 'уровней'}: ${t}` }, esc, tg: o2.tg || { initData: 'подпись', BackButton: {}, isVersionAtLeast: () => true },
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
  const consts = ['TI', 'passed', 'lvSteps', 'stageOf', 'stOfLv', 'lvPassed', 'lvOf', 'lukHits', 'lvStars', 'curLv', 'MAPW', 'mx', 'IC_PLAY', 'IC_TIR', 'vidDur', 'mmss', 'nwOf', 'stopMap'];
  vm.runInNewContext(`${consts.map(constSrc).join('\n')}
    ${['starsFor', 'levels', 'stations', 'mapGeo', 'trail', 'mountain', 'coverHtml', 'showMap', 'addRestart'].map(fnSrc).join('\n')}
    this.map=()=>{showMap(true);return root.innerHTML};this.stopMap=stopMap;`, ctx);
  return { html: ctx.map(), ctx, timers, cleared, images };
}
const plats = (h: string) => [...h.matchAll(/<button type="button" class="lv-st(?: [^"]*)?"[^>]*>.*?<\/button>/g)].map((m) => m[0]);

test('карта: подписи остановок — stage_short, «Видео N» по счёту частей видео, название шага; всё экранировано', () => {
  const { html } = client();
  const p = plats(html);
  assert.equal(p.length, 4);
  // stage_short первого шага этапа: экранирован и в подписи, и в aria-label
  assert.match(p[0], /<span class="nm" aria-hidden="true">&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;<small>вы здесь<\/small><\/span>/);
  assert.match(p[0], /aria-label="Уровень 1 из 4\. &quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;\. вы здесь"/);
  // без stage_short часть видео с тиром — «Видео N»: номер по счёту таких этапов (первый ушёл на этап с stage_short)
  assert.match(p[1], /<span class="nm" aria-hidden="true">Видео 2<\/span>/);
  assert.match(p[2], /<span class="nm" aria-hidden="true">Видео 3<\/span>/);
  // шаг без этапа и без видео — его название, экранированное
  assert.match(p[3], /<span class="nm" aria-hidden="true">&lt;i&gt;x&lt;\/i&gt;<\/span>/);
  assert.equal(html.match(/<img/g)!.length, 1); // единственная картинка — Тьютор
  assert.match(html, /<img class="lv-hero" src="img\/tutor\/walk\.webp" style="left:calc\(28\.72% - 104px\);top:440px"/); // у первой остановки слева, ниже неё
});

test('карта: пройденный этап со звёздами, текущий открыт, дальше закрыто; в карточке полное название этапа', () => {
  const { html } = client({ solved: ['v1', 'l1'] });
  const p = plats(html);
  assert.match(p[0], /^<button type="button" class="lv-st done l" [^>]*data-lvl="0"[^>]*><span class="ic" aria-hidden="true">✓<\/span><span class="nm" aria-hidden="true">[^<]*<small class="st">⭐⭐⭐<\/small>/);
  assert.match(p[1], /^<button type="button" class="lv-st now r" [^>]*data-lvl="2" aria-label="Уровень 2 из 4\. Видео 2\. вы здесь">/);
  assert.match(p[2], /class="lv-st lock l t"/); // остановка над Тьютором (он справа) — подпись уже, не заходит на него (п. 7а)
  for (const [i, lv] of [[2, 4], [3, 6]] as const) {
    assert.match(p[i], new RegExp(`^<button type="button" class="lv-st lock [lr](?: t)?" [^>]*data-lvl="${lv}" aria-label="Уровень ${i + 1} из 4\\. [^"]*\\. Сначала пройдите уровень 2" aria-disabled="true">`));
  }
  // карточка: полное название этапа (экранировано) и число выстрелов, кнопка ведёт на текущий уровень
  assert.match(html, /<div class="lv-mcard"><div class="k">Уровень 2 из 4 · осталось 3<\/div><div class="tt">Часть &lt;b&gt;2&lt;\/b&gt; \+ 1 выстр\.<\/div><button type="button" class="lv-start" data-lvl="2">Начать уровень<\/button><\/div>/);
});

test('карта: всё пройдено — «Медаль получена» и «Открыть медаль»', () => {
  const { html } = client({ solved: steps.map((x) => x.id) });
  assert.match(html, /<div class="tt">Медаль получена<\/div><button type="button" class="lv-start" data-act="end">Открыть медаль<\/button>/);
  assert.equal(plats(html).filter((x) => x.includes('lv-st done')).length, 4);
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

test('Тьютор у текущей остановки со стороны края и смотрит на вершину; значки остановок; гора с красным флажком без 🏁', () => {
  // начало: первая остановка внизу слева (112, 510; ▶ и мишень — кружок 60 px) — Тьютор слева, ступни на 40 px ниже центра, не отражён
  const a = client().html;
  assert.match(a, /<img class="lv-hero" src="img\/tutor\/walk\.webp" style="left:calc\(28\.72% - 104px\);top:440px"/);
  // вторая остановка справа (262, 414) — Тьютор справа от кружка, ступни на 70 px ниже, отражён: смотрит влево, на остановку и вершину
  assert.match(client({ solved: ['v1', 'l1'] }).html, /<img class="lv-hero flip" src="img\/tutor\/walk\.webp" style="left:calc\(67\.18% \+ 24px\);top:374px"/);
  // значки: видео — ▶, тир — мишень; ни того ни другого — номер этапа
  const p = plats(a);
  assert.match(p[0], /<span class="ic" aria-hidden="true"><svg[^>]*><path d="M6 4 L16 10 L6 16 Z"[^>]*\/><\/svg><svg[^>]*><circle/);
  assert.match(p[3], /<span class="ic" aria-hidden="true">4<\/span>/);
  // вершина: красный флажок бренда; чёрно-белого 🏁 нет; тропа к вершине — пунктир золотом, пройденное — тёмно-синим
  assert.match(a, /<path d="M201,12 L230,21 L201,30 Z" fill="#B3261E"\/>/);
  assert.doesNotMatch(a, /🏁|lv-cloud|lv-hill|lv-flag/);
  assert.match(a, /stroke="#C9A24A" stroke-width="5" stroke-dasharray="1 11"/);
  assert.match(a, /stroke="#14213D" stroke-width="3\.5"/);
  // всё пройдено: тропа целиком тёмно-синяя, пунктира нет; медали на карте нет — она сюрприз (экран медали)
  const d = client({ solved: steps.map((x) => x.id) }).html;
  assert.doesNotMatch(d, /stroke-dasharray/);
  assert.doesNotMatch(d, /🏅|lv-medal/);
});

test('сцена растёт вниз с числом этапов: две верхние остановки как в макете, остальные ниже через 96 px', () => {
  const { html } = client();
  assert.match(html, /<div class="lv-scene" style="--h:592px">/); // 4 этапа: 400 + 2×96
  const p = plats(html);
  assert.match(p[3], /style="left:67\.18%;top:196px"/); // верхняя — (262, 196), как «Перед стартом» в макете
  assert.match(p[2], /style="left:28\.72%;top:318px"/); // (112, 318), нижняя остановка макета
  assert.match(p[1], /style="left:67\.18%;top:414px"/);
  assert.match(p[0], /style="left:28\.72%;top:510px"/); // нижняя: 592 − 82
});

test('урок пройден целиком: Тьютор на вершине слева от флажка, не отражён; над сценой запас под голову; иначе — у текущей остановки', () => {
  const all = steps.map((x) => x.id);
  const d = client({ solved: all }).html;
  // 124 из 390 — фигура (x 18…64 в рамке 80 px) кончается до древка (x 200) и на 360 px; ступни на снежной шапке (y 102)
  assert.match(d, /<img class="lv-hero" src="img\/tutor\/walk\.webp" style="left:31\.79%;top:-8px"/);
  assert.match(d, /<div class="lv-scene" style="--h:614px"><div class="lv-world" style="--h:592px;top:22px">/);
  // только что пройден последний этап: Тьютор прыгает с последней остановки на вершину
  const r = client({ solved: all, justDone: 6 });
  assert.match(r.html, /style="left:31\.79%;top:-8px"/);
  assert.deepEqual(r.images, ['img/tutor/jump.webp', 'img/tutor/walk-2.webp']);
  // урок не пройден — запаса нет, Тьютор у текущей остановки, как раньше
  const o = client({ solved: ['v1', 'l1'] }).html;
  assert.match(o, /<div class="lv-scene" style="--h:592px"><div class="lv-world">/);
  assert.doesNotMatch(o, /top:-8px/);
});

// Положение Тьютора в кадре 390 px по разметке карты: фигура в рамке 80×120 занимает x 18…64 (у отражённого 16…62), ступни — y 110
const MOUNT = (H: number) => [[-20, H], [-20, 322], [60, 244], [96, 180], [118, 166], [150, 112], [170, 96], [200, 52], [226, 90], [246, 100], [280, 152], [300, 166], [350, 232], [410, 302], [410, H]];
const inPoly = (x: number, y: number, P: number[][]) => {
  let r = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) r = !r;
  return r;
};
function heroIn(html: string) {
  const m = /<img class="lv-hero( flip)?" [^>]*style="left:calc\(([\d.]+)% ([+-]) (\d+)px\);top:(-?\d+)px"/.exec(html)!;
  const left = (+m[2] / 100) * 390 + (m[3] === '+' ? 1 : -1) * +m[4], top = +m[5], flip = !!m[1];
  const [f0, f1] = flip ? [16, 62] : [18, 64];
  const now = /class="lv-st now [lr][^"]*" style="left:([\d.]+)%;top:(\d+)px"[^>]*><span class="ic" aria-hidden="true">(.*?)<\/span>/.exec(html)!;
  const two = (now[3].match(/<svg/g) || []).length === 2;
  return { flip, fig: [left + f0, left + f1], feet: top + 110, head: top + 8, stop: [(+now[1] / 100) * 390, +now[2]], half: (two ? 30 : 22) + 5 };
}

test('Тьютор поднимается к вершине: ниже текущей остановки, на горе, сбоку от кружка и лицом к ней — слева и справа (ошибка на проде 07.12)', () => {
  const two = [v('a', 'S1'), l('b', 'S1'), v('c', 'S2'), l('d', 'S2')]; // две остановки, как в макете: (112, 318) и верхняя правая (262, 196)
  const cases = [client({ steps: two }).html, client({ steps: two, solved: ['a', 'b'] }).html, client().html, client({ solved: ['v1', 'l1'] }).html, client({ solved: ['v1', 'l1', 'v2', 'l2'] }).html];
  for (const [k, html] of cases.entries()) {
    const h = heroIn(html), H = +/<svg height="(\d+)"/.exec(html)![1], [sx, sy] = h.stop, right = sx > 195;
    assert.ok(h.feet >= sy, `${k}: ступни не выше центра остановки`);
    assert.equal(h.flip, right, `${k}: справа отражён, слева нет`);
    // лицом к остановке (и дальше вверх по тропе): слева от неё смотрит вправо, справа — влево; кружок с кольцом не закрывает
    if (right) assert.ok(h.fig[0] >= sx + h.half, `${k}: справа от кружка`); else assert.ok(h.fig[1] <= sx - h.half, `${k}: слева от кружка`);
    // стоит на горе: обе ступни внутри светлой горы, и середина фигуры тоже
    for (const x of h.fig) assert.ok(inPoly(x, h.feet - 2, MOUNT(H)), `${k}: ступня ${x} на горе`);
    assert.ok(inPoly((h.fig[0] + h.fig[1]) / 2, (h.head + h.feet) / 2, MOUNT(H)), `${k}: середина фигуры на горе`);
  }
  assert.equal(heroIn(cases[1]).feet, 196 + 90); // верхняя правая: гора там уже — ступни ниже
});

test('шапка урока тёмно-синей карточкой: «Урок N из M» по урокам курса, название, чему научится, ≈ минут; без данных — без строки', () => {
  const c = (h: string) => /<div class="lv-cover">.*?<\/div><\/div>|<div class="lv-cover">.*?<\/div>(?=<div class="lv-scene")/s.exec(h)?.[0] ?? '';
  const h = client().html;
  assert.match(h, /<div class="lv-mapscr"><div class="lv-cover"><div class="kick">Урок 2 из 3<\/div><h1><span class="nw">Урок-практикум<\/span><\/h1><div class="gl"><\/div><p class="goal">Навык &lt;b&gt;<\/p><div class="row"><b>≈ 10 мин<\/b><\/div><\/div><div class="lv-scene"/);
  // урока нет в списке курса — без «Урок N из M»; без минут — без плашки времени
  const h2 = client({ list: [], minutes: 0 }).html;
  assert.match(h2, /<div class="lv-cover"><h1>/);
  assert.doesNotMatch(c(h2), /kick|≈/);
});

test('шапка: «N уровня: <levels_note>» рядом с «≈ мин», N — число остановок; поля нет или пустое — строки нет; экранировано', () => {
  const row = (h: string) => /<div class="row">.*?<\/div>/s.exec(h)?.[0] ?? '';
  assert.equal(row(client({ note: 'короткое видео, затем <b>тир</b>' }).html), '<div class="row"><b>≈ 10 мин</b><span>4 уровня: короткое видео, затем &lt;b&gt;тир&lt;/b&gt;</span></div>');
  assert.equal(row(client().html), '<div class="row"><b>≈ 10 мин</b></div>');
  assert.equal(row(client({ note: '   ' }).html), '<div class="row"><b>≈ 10 мин</b></div>');
  assert.equal(row(client({ note: 'видео', minutes: 0 }).html), '<div class="row"><span>4 уровня: видео</span></div>'); // без минут — только уровни
  // склонение по-русски: 1 уровень, 2–4 уровня, 5+ и 11–14 уровней (в приложении — plural)
  assert.match(learn, /levelsNote:\(n,t\)=>`\$\{n\} \$\{plural\(n,\['уровень','уровня','уровней'\]\)\}: \$\{t\}`/);
  const plural = vm.runInNewContext(`${/const plural=[^\n]*/.exec(learn)![0]};plural`) as (n: number, f: string[]) => string;
  const f = ['уровень', 'уровня', 'уровней'];
  assert.deepEqual([1, 2, 4, 5, 8, 11, 12, 14, 21, 22, 25].map((n) => `${n} ${plural(n, f)}`),
    ['1 уровень', '2 уровня', '4 уровня', '5 уровней', '8 уровней', '11 уровней', '12 уровней', '14 уровней', '21 уровень', '22 уровня', '25 уровней']);
  assert.match(learn, /levelsNote:\(n,t\)=>`\$\{n\} деңгей: \$\{t\}`/); // kk — без склонения (вычитать)
});

test('карточка уровня: видео с длительностью — «видео М:СС» вместо «осталось N»; часть [61,82] → 0:21, duration 80 → 1:20, без данных — как раньше', () => {
  const k = (h: string) => /<div class="lv-mcard"><div class="k">(.*?)<\/div>/.exec(h)?.[1];
  const withVid = (video: Any) => steps.map((x) => (x.id === 'v1' ? { ...x, video } : x));
  assert.equal(k(client({ steps: withVid({ part: [61, 82] }) }).html), 'Уровень 1 из 4 · видео 0:21');
  assert.equal(k(client({ steps: withVid({ duration: 80 }) }).html), 'Уровень 1 из 4 · видео 1:20');
  assert.equal(k(client({ steps: withVid({ part: [0, 80.9] }) }).html), 'Уровень 1 из 4 · видео 1:20'); // вниз до секунды
  assert.equal(k(client({ steps: withVid({ part: [10, 30], duration: 80 }) }).html), 'Уровень 1 из 4 · видео 0:20'); // часть важнее длительности ролика
  assert.equal(k(client({ steps: withVid({}) }).html), 'Уровень 1 из 4 · осталось 4');
  assert.equal(k(client({ steps: withVid({ duration: 0 }) }).html), 'Уровень 1 из 4 · осталось 4');
  // уровень без видео (задание) — «осталось N»
  assert.equal(k(client({ solved: ['v1', 'l1', 'v2', 'l2', 'v3', 'l3'] }).html), 'Уровень 4 из 4 · осталось 1');
});

test('строка «Материалы можно открыть позже» в карточке — только если у урока есть файлы', () => {
  assert.doesNotMatch(client().html, /Материалы можно открыть позже/);
  assert.match(client({ files: [{ id: 'f1' }] }).html, /data-lvl="0">Начать уровень<\/button><p class="note">Материалы можно открыть позже<\/p><\/div>/);
  assert.doesNotMatch(client({ files: [{ id: 'f1' }], solved: steps.map((x) => x.id) }).html, /Материалы можно открыть позже/); // урок пройден
});
