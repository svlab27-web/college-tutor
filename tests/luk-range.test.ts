// «Лук» как в закрытой v2 (замечания Эльвиры 05.12, пп. 1–3): Тьютор с луком в сцене тира, стрела от лука к мишени,
// «В яблочко! +1 ⭐» и «почему верно» (поле шага why), итог серии: прыжок, ✓/💡, реплика о части видео, полоска до медали.
// Без базы: сервер и проверка урока — функциями, приложение участника (app/learn.js) — вынутыми функциями в песочнице.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { afterSolved, publicStep, type Step } from '../api/_lib/lessons';
import { structureDiff, structureOf, validateLesson, WHY_MAX, type Obj } from '../scripts/lessons';

const APP = resolve(__dirname, '..', '..', 'app');
const learn = readFileSync(resolve(APP, 'learn.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const base = JSON.parse(readFileSync(resolve(__dirname, '..', '..', 'content', 'python/01-skidka-v-kafe.json'), 'utf8')) as Obj;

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
const esc = (x: unknown) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const video = (id: string, stage: string, part: [number, number]): Obj => ({
  id, title: `Видео ${id}`, prompt: 'Посмотрите часть.', answer_type: 'video', hints: [], stage,
  video: { transcript: 'Текст', part, ...(id === 'v1' ? { url: 'https://youtu.be/dQw4w9WgXcQ' } : {}) },
});
const luk = (id: string, stage: string | undefined, extra: Obj = {}): Obj => ({
  id, title: 'Вопрос по видео', prompt: 'Какой ответ верный?', answer_type: 'choice', game: 'luk', options: ['А', 'Б', 'В'], expected: 0, hints: ['Подсказка'],
  ...(stage ? { stage } : {}), ...extra,
});
const open = (id: string): Obj => ({ id, title: `Вопрос ${id}`, prompt: 'Ваш ответ?', answer_type: 'open', hints: [] });

// 3 части видео: после «Лука» 1 — сразу часть 2, после «Лука» 2 — свой вопрос, потом часть 3; этапов 4
const steps = [
  video('v1', 'Часть 1', [0, 10]), luk('l11', 'Часть 1', { why: 'Потому что <b>так</b> в видео.' }), luk('l12', 'Часть 1', { options: ['А', 'Б'] }),
  video('v2', 'Часть 2', [10, 20]), luk('l21', 'Часть 2', { options: ['А', 'Б', 'В', 'Г'] }),
  open('t1'),
  video('v3', 'Часть 3', [20, 30]), luk('l31', 'Часть 3'),
];
const lesson = { ...base, steps };

const asExpert = (fn: () => void) => {
  const saved = process.env.EDITION;
  process.env.EDITION = 'expert';
  try { fn(); } finally { if (saved === undefined) delete process.env.EDITION; else process.env.EDITION = saved; }
};
const whyErrs = (st: Obj[]) => validateLesson({ ...base, steps: st }).filter((e) => /why/.test(e));

test('lessons:check: why — только у выстрела «Лука», непустая строка до 300 знаков', () => asExpert(() => {
  assert.equal(WHY_MAX, 300);
  assert.deepEqual(whyErrs(steps), []);
  assert.match(whyErrs([{ ...open('a'), why: 'Пояснение' }]).join('\n'), /steps\[0\]\.why: пояснение после попадания бывает только у выстрела «Лука»/);
  assert.match(whyErrs([luk('a', undefined, { why: ' ' })]).join('\n'), /steps\[0\]\.why: непустая строка до 300 знаков/);
  assert.match(whyErrs([luk('a', undefined, { why: 7 })]).join('\n'), /steps\[0\]\.why/);
  assert.match(whyErrs([luk('a', undefined, { why: 'я'.repeat(301) })]).join('\n'), /до 300 знаков/);
  assert.deepEqual(whyErrs([luk('a', undefined, { why: '⭐'.repeat(300) })]), []); // по символам, эмодзи — один знак
}));

test('перевод: пояснение why есть там же, где в основном файле; текст переводится', () => {
  const kk = { ...lesson, steps: steps.map((s) => (s.why ? { ...s, why: 'Аударма' } : s)) };
  assert.deepEqual(structureDiff(structureOf(lesson), structureOf(kk)), []);
  const lost = { ...lesson, steps: steps.map(({ why, ...s }) => s) }; // eslint-disable-line @typescript-eslint/no-unused-vars
  assert.ok(structureDiff(structureOf(lesson), structureOf(lost)).some((d) => /why/.test(d)));
});

test('сервер: why выдаёт ответ — участник получает его только после попадания', () => {
  const s = steps[1] as Step;
  assert.equal(publicStep(s, 0).why, undefined); // в уроке до ответа пояснения нет
  assert.equal(publicStep(s, 0, true).why, 'Потому что <b>так</b> в видео.'); // шаг пройден — пояснение в уроке
  assert.deepEqual(afterSolved(s), { why: 'Потому что <b>так</b> в видео.', hit: 0 }); // POST /api/answer, correct: true → reveal.why
  assert.deepEqual(afterSolved(steps[2] as Step), { hit: 0 }); // без why — только мишень попадания
  assert.deepEqual(afterSolved({ ...open('x'), why: 'Не «Лук»' } as unknown as Step), {});
});

test('сервер: мишень попадания (hit) — только у пройденного выстрела «Лука», с учётом варианта (план 07.12, п. 18)', () => {
  const s = steps[1] as Step;
  assert.equal(publicStep(s, 0).hit, undefined); // до попадания номер мишени не уходит
  assert.equal(publicStep(s, 0, true).hit, 0);
  assert.equal(publicStep({ ...s, expected: 2 } as Step, 0, true).hit, 2);
  assert.equal(afterSolved({ ...s, variants: [{ options: ['X', 'Y', 'Z'], expected: 1 }] } as unknown as Step, 1).hit, 1);
  assert.equal(afterSolved({ ...open('x') } as unknown as Step).hit, undefined); // не «Лук» — без hit
});

const T: Any = {
  tutor: 'Тьютор', mapBack: '‹ К карте', prevLv: '‹ Предыдущий уровень', story: 'Ситуация', theory: 'Теория', levelOf: (a: number, b: number) => `Уровень ${a} из ${b}`, starsAria: (n: number) => `Звёзд: ${n}`,
  lukShot: (a: number, b: number) => `Выстрел ${a} из ${b}`, lukHow: 'Нажмите на мишень.', lukAim: 'Целимся!', lukHitTag: 'в цель', lukMissTag: 'мимо',
  lukHit: '🎯 В цель!', lukMiss: 'Мимо.', lukNext: 'Следующий выстрел', lukToSum: 'Итог серии', lukDone: 'Серия пройдена', vRewatch: 'Пересмотреть', vWatchOn: 'Смотреть дальше', toMap: 'К карте', next: 'Дальше',
  lukSum: (a: number, b: number) => `В цель с первого выстрела: ${a} из ${b}`, lukRetry: (n: number) => `Не с первого: ${n}`,
  lukBull: 'В яблочко! +1 ⭐', lukBullMax: 'В яблочко!', lukHitLate: 'Верно, не с первого выстрела.', rOk: 'Верно!', rOkLate: 'Верно! Разобрались.', rMiss: 'Пока не так.', partsBad: '', rSeries: (n: number) => `🔥 ${n}`,
  lukPart: (a: number, b: number) => `Часть ${a} из ${b} пройдена.`, lukOn: 'Смотрим дальше.', lukLater: 'Вернёмся позже.', lukVidEnd: 'Видео досмотрено.', lukToMedal: 'До медали урока',
};
function client(solved: string[], extra: Any = {}): Any {
  const ctx: Any = {
    S: {
      game: true, lesson: { title: 'Урок', skill: 'Навык', steps }, idx: 0, lukSum: false, result: {}, solved: new Set(solved), neutral: new Set(), miss: {}, hints: {},
      lastAttempt: {}, reveal: {}, progress: null, canSave: false, first: Object.fromEntries(solved.map((id) => [id, true])), busy: false, lukAnim: null, ...extra,
    },
    T, esc, root: { innerHTML: '', querySelector: () => null }, header: () => '', back: () => {}, window: { scrollTo: () => {} }, matchMedia: () => ({ matches: false }),
  };
  const consts = ['TI', 'passed', 'starsHtml', 'lvSteps', 'stageOf', 'stOfLv', 'lvNoOf', 'lvPassed', 'lvOf', 'lukHits', 'lvStars', 'lukPlus', 'curLv', 'partOf', 'isPartLv', 'confetti', 'prevSt', 'prevBtn'];
  vm.runInNewContext(`${consts.map(constSrc).join('\n')}
    ${['starsFor', 'levels', 'stations', 'tSay', 'reactHtml', 'nextShot', 'lukShoot', 'showLuk', 'backBtn', 'withBack'].map(fnSrc).join('\n')}
    this.render=()=>{showLuk();return root.innerHTML};`, ctx);
  return ctx;
}

test('тир (план 07.12, п. 18): пройденный в другой день выстрел — мишень попадания видна (hit с сервера), стрела в ней, стрелять нельзя; «←» у выстрела', () => {
  const withHit = steps.map((x) => (x.id === 'l12' ? { ...x, hit: 1 } : x));
  const c = client(['v1', 'l11', 'l12'], { idx: 2, lesson: { title: 'Урок', skill: 'Навык', steps: withHit } });
  const html = c.render();
  assert.match(html, /<button type="button" class="lv-target hit" data-shot="1" aria-label="Б, в цель"\s+disabled><span class="ring" aria-hidden="true"><i class="lv-stuck lv-arw"><\/i>/);
  assert.doesNotMatch(html, /data-shot="0"[^>]*aria-label/); // другая мишень без отметки
  assert.doesNotMatch(html, /\+1 ⭐/); // звёзды за повтор не начисляются
  assert.match(html, /<div class="actions"><button type="button" class="btn secondary lv-back1" data-act="sback"[^>]*>←<\/button><button type="button" class="btn primary" data-act="lnext">/);
  // в этом же сеансе — по своему результату, как раньше
  const same = client(['v1', 'l11', 'l12'], { idx: 2, lesson: { title: 'Урок', skill: 'Навык', steps: withHit }, result: { l12: { correct: true, answered: 0 } } });
  assert.match(same.render(), /class="lv-target hit" data-shot="0"/);
  // не пройден — номера мишени нет и в уроке (сервер его не отдаёт), стрелять можно
  const open1 = client(['v1', 'l11'], { idx: 2 });
  assert.doesNotMatch(open1.render(), /lv-target hit/);
});

test('тир: Тьютор с луком стоит на земле под мишенями, его слова без второй фигуры', () => {
  const c = client(['v1'], { idx: 1 });
  const h = c.render();
  // 3 мишени: две сверху, третья по центру, Тьютор с тенью под ногами — в нижнем ряду, на земле (решение Светланы 06.12)
  assert.match(h, /<span class="lv-archerbox" style="grid-row:3"><img class="lv-archer" src="img\/tutor\/bow\.webp" alt="" aria-hidden="true"><i class="lv-ashadow"><\/i><\/span><i class="lv-arrow lv-arw" aria-hidden="true"><\/i><\/div>/);
  assert.match(h, /<div class="lv-msgs"><div class="lv-msg ai"><b>Тьютор<\/b>Нажмите на мишень\.<\/div><\/div>/);
  assert.doesNotMatch(h, /lv-pose/); // Тьютор один — в сцене
  assert.doesNotMatch(h, / fly/);
  c.S.idx = 2; // 2 мишени — Тьютор во втором ряду, 4 — в третьем: всегда под всеми мишенями
  assert.match(c.render(), /style="grid-row:2"/);
  c.S.idx = 4; c.S.solved = new Set(['v1', 'l11', 'l12', 'v2']);
  assert.match(c.render(), /style="grid-row:3"/);
});

test('выстрел: стрела летит к мишени (попадание и промах), «В яблочко! +1 ⭐» только с первого, пояснение экранировано', () => {
  const c = client(['v1', 'l11'], { idx: 1, lukAnim: 'l11', result: { l11: { correct: true, answered: 0, first: true } }, reveal: { l11: { why: 'Потому что <b>так</b>.' } } });
  let h = c.render();
  assert.match(h, /<button type="button" class="lv-target hit fly" data-shot="0" aria-label="[^"]+, в цель" disabled>/);
  // как в макете 06.12: под карточкой мишени подписей «в цель» / «мимо» нет, итог видно по цвету карточки; словами — только для экранного диктора
  assert.doesNotMatch(h, /class="tag"/);
  assert.match(h, /\+1 ⭐<\/span>/);
  assert.match(h, /<strong>В яблочко! \+1 ⭐<\/strong><p>Потому что &lt;b&gt;так&lt;\/b&gt;\.<\/p>/); // why из ответа сервера (reveal)
  assert.equal(c.S.lukAnim, null); // стрела — один раз, при пересмотре без полёта
  assert.doesNotMatch(c.render(), / fly/);
  // не с первого выстрела: без звезды; пояснение из урока (шаг пройден — why пришёл в уроке)
  c.S.first.l11 = false; c.S.reveal = {}; c.S.lukAnim = 'l11';
  h = c.render();
  assert.match(h, /<strong>Верно, не с первого выстрела\.<\/strong><p>Потому что &lt;b&gt;так&lt;\/b&gt; в видео\.<\/p>/);
  assert.doesNotMatch(h, /\+1 ⭐/);
  // без why — как раньше, без пояснения
  const n = client(['v1', 'l11', 'l12'], { idx: 2, lukAnim: 'l12', result: { l12: { correct: true, answered: 0 } } });
  assert.match(n.render(), /<strong>В яблочко! \+1 ⭐<\/strong><\/div>/);
  // промах: стрела летит мимо этой мишени
  const m = client(['v1'], { idx: 1, lukAnim: 'l11', result: { l11: { correct: false, answered: 2 } }, miss: { l11: new Set([2]) } });
  h = m.render();
  assert.match(h, /<button type="button" class="lv-target fly miss" data-shot="2" aria-label="[^"]+, мимо" disabled>/);
  assert.doesNotMatch(h, /class="tag"/); // одно «мимо» — плашка у мишени, не ещё и строка под карточкой
  assert.match(h, /data-shot="0" ><span class="ring"/); // мишень без выстрела: без подписи, по ней можно стрелять ещё
  assert.doesNotMatch(h, /В яблочко|Потому что/);
  // пройден раньше (другой сеанс): отметка и пояснение
  const p = client(['v1', 'l11'], { idx: 1 });
  assert.match(p.render(), /<div class="feedback" role="status">🎯 В цель! Потому что &lt;b&gt;так&lt;\/b&gt; в видео\.<\/div>/);
});

test('стрела (макет 06.12): от лука в центр кольца и остаётся в мишени; промах — мимо кольца, за край, «мимо»; звук hit/miss', () => {
  const rect = (left: number, top: number, width: number, height: number) => ({ getBoundingClientRect: () => ({ left, top, width, height }) });
  const shoot = (miss: boolean, reduce = false) => {
    const anims: Any[] = [], sounds: string[] = [], timers: (() => void)[] = [], added: Any[] = [];
    const a: Any = { style: {}, animate: (kf: Any[], o: Any) => { const an: Any = { kf, o, cancel: () => { an.cancelled = true; } }; anims.push(an); return an; } };
    const node = (cls: string[] = []): Any => { const n: Any = { style: { setProperty: () => {} }, cls, offsetWidth: 50, offsetHeight: 22, remove: () => {} }; n.classList = { add: (x: string) => cls.push(x), remove: (x: string) => { const i = cls.indexOf(x); if (i >= 0) cls.splice(i, 1); } }; return n; };
    const stuck = node();
    const ring: Any = { ...rect(160, 20, 60, 60), ...node(), querySelector: (q: string) => (q === '.lv-stuck' && !miss ? stuck : null), appendChild: (x: Any) => added.push(x) };
    const t = { ...rect(140, 20, 120, 150), classList: { contains: (x: string) => x === 'miss' && miss }, querySelector: (q: string) => (q === '.ring' ? ring : null) };
    const sc: Any = { ...rect(10, 10, 300, 400), isConnected: true, appendChild: (x: Any) => added.push(x), querySelector: (q: string) => (q === '.lv-target.fly' ? t : q === '.lv-arrow' ? a : q === '.lv-archer' ? rect(10, 210, 100, 150) : null) };
    const c = client([]);
    c.root.querySelector = () => sc;
    c.matchMedia = () => ({ matches: reduce });
    c.SND = (k: string) => sounds.push(k);
    c.setTimeout = (f: () => void) => { timers.push(f); return 0; };
    c.document = { createElement: () => node() };
    c.lukShoot();
    return { anims, sounds, timers, stuck, ring, added, sc };
  };
  const tr = (s: string) => { const m = /translate\(([-\d.e]+)px,([-\d.e]+)px\) rotate\(([-\d.e]+)rad\)/.exec(s)!; return m.slice(1).map(Number); };
  const [sx, sy] = [82, 263]; // лук: 82% ширины и 42% высоты фигуры (относительно сцены)
  // попадание: от лука, остриё — в центре кольца (стрела 64 px, остриё на 59 px от хвоста)
  const h = shoot(false);
  assert.equal(h.anims.length, 1);
  const [x0, y0] = tr(h.anims[0].kf[0].transform), [x, y, an] = tr(h.anims[0].kf[1].transform);
  assert.ok(Math.abs(x0 - sx) < 0.01 && Math.abs(y0 - sy) < 0.01, 'летит от лука');
  assert.ok(Math.abs(x + 59 * Math.cos(an) - 180) < 0.01 && Math.abs(y + 59 * Math.sin(an) - 40) < 0.01, 'остриё — в центре кольца');
  assert.equal(h.anims[0].o.duration, 480);
  assert.deepEqual(h.sounds, []); // звук — в момент попадания
  h.anims[0].onfinish();
  assert.deepEqual(h.sounds, ['hit']);
  assert.ok(h.anims[0].cancelled);
  assert.deepEqual(h.stuck.cls, ['in']); // стрела осталась в мишени под тем же углом
  assert.equal(h.stuck.style.transform, `rotate(${an}rad)`);
  assert.ok(h.ring.cls.includes('lv-wob'));
  assert.equal(h.added.length, 11); // вспышка и 10 искр
  // промах (Светлана 07.12): от лука мимо кольца (правее и выше, как в закрытой версии) и дальше за край сцены, медленно и не тая
  const m = shoot(true);
  const kf = m.anims[0].kf;
  assert.equal(kf.length, 2);
  const [mx0, my0, ma] = tr(kf[0].transform), [ex, ey] = tr(kf[1].transform);
  assert.ok(Math.abs(mx0 - sx) < 0.01 && Math.abs(my0 - sy) < 0.01, 'летит от лука');
  const ang = Math.atan2(4 - sy, 237 - sx); // точка мимо кольца: x 180 + 0,95·60, y 40 − 0,6·60
  assert.ok(Math.abs(ma - ang) < 1e-9, 'летит через точку мимо кольца');
  assert.equal(kf[1].opacity, 1); // не тает
  assert.ok(ey < 10 - 64 || ex > 310 + 64, 'за краем сцены');
  assert.equal(m.anims[0].o.easing, 'linear');
  const dist = Math.hypot(ex - sx, ey - sy) + 59;
  assert.ok(Math.abs(dist / m.anims[0].o.duration - 0.25) < 1e-9, '250 px в секунду: полёт видно');
  assert.ok(m.anims[0].o.duration > 1200);
  assert.deepEqual(m.sounds, []);
  m.timers[0]();
  assert.deepEqual(m.sounds, ['miss']);
  assert.equal(m.added.length, 1);
  // «мимо» — в колонке своей мишени (130…250 в сцене), по центру кольца (x 180), не выше верха мишени и не шире колонки:
  // на 320 px не закрывает соседние мишени, у третьей — подписи верхних
  assert.deepEqual([m.added[0].style.left, m.added[0].style.top, m.added[0].style.maxWidth], ['155px', '10px', '120px']);
  // ушли с экрана до конца полёта: ни звука, ни искр, ни «мимо» на чужом экране
  const hl = shoot(false); hl.sc.isConnected = false; hl.anims[0].onfinish();
  assert.deepEqual([hl.sounds, hl.added.length, hl.stuck.cls], [[], 0, []]);
  const ml = shoot(true); ml.sc.isConnected = false; ml.timers[0]();
  assert.deepEqual([ml.sounds, ml.added.length], [[], 0]);
  // без движения по настройке системы: стрела не летит, стрела в мишени видна сразу, звук есть
  const r = shoot(false, true);
  assert.equal(r.anims.length, 0);
  assert.deepEqual(r.sounds, ['hit']);
  assert.deepEqual(r.stuck.cls, ['in']);
  assert.deepEqual(shoot(true, true).sounds, ['miss']);
  // разметка: стрела после ответа сервера, у промаха тоже; попадание — стрела в кольце (и при пересмотре)
  assert.match(learn, /if\(res\.correct!==null\)S\.lukAnim=s\.id\}/);
  assert.match(learn, /if\(shoot\)lukShoot\(\);\n {2}\}/);
  assert.match(learn, /<span class="ring" aria-hidden="true">\$\{isHit\?'<i class="lv-stuck lv-arw"><\/i>':''\}<\/span>/);
  assert.match(learn, /@media \(prefers-reduced-motion:no-preference\)\{\.lv-target\.fly \.lv-stuck:not\(\.in\)\{opacity:0\}/);
  assert.match(learn, /@media \(prefers-reduced-motion:reduce\)\{[^}]*\}\.lv-confw,\.lv-arrow,\.lv-spark,\.lv-flash\{display:none\}\}/);
});

test('итог серии: Тьютор в прыжке, ✓/💡 по выстрелам, реплика о части видео, «До медали урока» по этапам', () => {
  const first = (ids: string[], late: string[] = []) => Object.fromEntries(ids.map((id) => [id, !late.includes(id)]));
  // часть 1 из 3, дальше сразу часть 2; второй выстрел — не с первого
  let c = client(['v1', 'l11', 'l12'], { idx: 1, lukSum: true });
  c.S.first = first(['v1', 'l11', 'l12'], ['l12']);
  let h = c.render();
  assert.match(h, /<img class="lv-endpose" src="img\/tutor\/jump\.webp" alt="" aria-hidden="true">/);
  assert.match(h, /<div class="lv-streak" aria-hidden="true"><i>✓<\/i><i>💡<\/i><\/div>/);
  assert.match(h, /<div class="lv-msg ai"><b>Тьютор<\/b>Часть 1 из 3 пройдена\. Смотрим дальше\.<\/div>/);
  assert.match(h, /<div class="lv-meterh">До медали урока<\/div><div class="lv-meter" role="progressbar" aria-label="До медали урока" aria-valuemin="0" aria-valuemax="100" aria-valuenow="25"><i style="width:25%"><\/i><\/div>/);
  assert.match(h, /data-act="lwatch"/);
  // часть 2 из 3, дальше свой вопрос: к видео вернёмся позже; 2 этапа из 4
  c = client(['v1', 'l11', 'l12', 'v2', 'l21'], { idx: 4, lukSum: true });
  h = c.render();
  assert.match(h, /Часть 2 из 3 пройдена\. Вернёмся позже\./);
  assert.match(h, /aria-valuenow="50"/);
  assert.match(h, /<i>✓<\/i><\/div>/);
  // последняя часть: видео досмотрено; все этапы — полоска полная
  c = client(['v1', 'l11', 'l12', 'v2', 'l21', 't1', 'v3', 'l31'], { idx: 7, lukSum: true });
  h = c.render();
  assert.match(h, /Часть 3 из 3 пройдена\. Видео досмотрено\./);
  assert.match(h, /aria-valuenow="100"><i style="width:100%">/);
  // «Лук» не после части видео — без реплики о части
  const saved = steps.slice();
  steps.splice(0, steps.length, open('t0'), luk('l1', undefined));
  try {
    c = client(['t0', 'l1'], { idx: 1, lukSum: true });
    h = c.render();
    assert.doesNotMatch(h, /lv-msg ai/);
    assert.match(h, /aria-valuenow="100"/);
  } finally { steps.splice(0, steps.length, ...saved); }
});

test('тексты «Лука» — на двух языках, без длинного тире; медали урока здесь нет, только полоска', () => {
  for (const k of ['lukBull', 'lukHitLate', 'lukPart', 'lukOn', 'lukLater', 'lukVidEnd', 'lukToMedal']) {
    assert.equal((learn.match(new RegExp(`[\\s,{]${k}:`, 'g')) ?? []).length, 2, k);
  }
  for (const line of learn.split('\n').filter((l) => /lukBull:|lukLater:/.test(l))) assert.ok(!line.includes('—'), line.slice(0, 60));
  assert.match(learn, /lukBull:'В яблочко! \+1 ⭐'/);
  assert.match(learn, /lukToMedal:'До медали урока'/);
});

test('«‹ Предыдущий уровень» (решение Светланы 06.12): с уровня 2 — прошлый уровень в режиме повтора, на уровне 1 кнопки нет', () => {
  const c = client(['v1', 'l11', 'l12', 'v2'], { idx: 4 }); // выстрел этапа «Часть 2» — уровень 2
  assert.match(c.render(), /<button type="button" class="btn plain" data-act="prevlv">‹ Предыдущий уровень<\/button>/);
  c.S.idx = 1; // этап «Часть 1» — уровень 1
  assert.doesNotMatch(c.render(), /data-act="prevlv"/);
  // и на экране шага, и в тире; открывает первый уровень прошлого этапа: он пройден, значит повтор (enterLvl: flow=false)
  assert.equal(learn.split('${T.mapBack}</button>${prevBtn()}').length - 1, 2);
  assert.match(learn, /if\(a==='prevlv'&&S\.lesson\)\{const st=prevSt\(\);if\(st\)\{S\.helpOpen=null;enterLvl\(st\.lv\[0\]\)\}return\}/);
});

test('тир: «Цельтесь в правильный ответ», без «Нажмите на мишень» (Светлана 07.12)', () => {
  const terms = readFileSync(resolve(APP, 'terms.js'), 'utf8');
  for (const src of [learn, terms]) assert.ok(!src.includes('Нажмите на мишень'));
  assert.match(learn, /lukAim:'Цельтесь в правильный ответ\.'/);
  assert.match(learn, /lukHow:'Цельтесь в правильный ответ\. /);
  assert.match(terms, /lukHow:'Цельтесь в правильный ответ\. /);
});
