// Этапы карты урока (stage): подряд идущие шаги с одним stage — одна остановка на карте участника и в кабинете автора.
// Уровни внутри не меняются (часть видео → «Лук», вопросы задания по очереди). Без базы: сервер — функциями,
// приложения (app/learn.js, app/teacher.js) — вынутыми функциями в песочнице и по разметке.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { levelsOf, publicStep, stepsOf, type Step } from '../api/_lib/lessons';
import { structureDiff, structureOf, validateLesson, type Obj } from '../scripts/lessons';

const APP = resolve(__dirname, '..', '..', 'app');
const learn = readFileSync(resolve(APP, 'learn.js'), 'utf8');
const teacher = readFileSync(resolve(APP, 'teacher.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const base = JSON.parse(readFileSync(resolve(__dirname, '..', '..', 'content', 'python/01-skidka-v-kafe.json'), 'utf8')) as Obj;

/** Исходник функции по имени: от «function имя(» до парной скобки. */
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
/** Строка-определение «const имя=…» целиком (до конца строки). */
function constSrc(js: string, name: string): string {
  const m = new RegExp(`const ${name}=[^\\n]*`).exec(js);
  assert.ok(m, name);
  return m[0];
}

const video = (id: string, stage?: string, part?: [number, number]): Obj => ({
  id, title: `Видео ${id}`, prompt: 'Посмотрите часть.', answer_type: 'video', hints: [],
  video: { transcript: 'Текст', ...(part ? { part } : {}), ...(id === 'v1' ? { url: 'https://youtu.be/dQw4w9WgXcQ' } : {}) },
  ...(stage ? { stage } : {}),
});
const luk = (id: string, stage?: string): Obj => ({
  id, title: 'Вопрос по видео', prompt: 'Какой ответ верный?', answer_type: 'choice', game: 'luk', options: ['А', 'Б'], expected: 0, hints: ['Подсказка'],
  ...(stage ? { stage } : {}),
});
const open = (id: string, stage?: string): Obj => ({ id, title: `Вопрос ${id}`, prompt: 'Ваш ответ?', answer_type: 'open', hints: [], ...(stage ? { stage } : {}) });

// как Практика 1: 4 части видео с «Луком», шаг без этапа, самопроверка, три вопроса задания
const steps = [
  video('v1', 'Часть 1', [0, 10]), luk('l11', 'Часть 1'), luk('l12', 'Часть 1'),
  video('v2', 'Часть 2', [10, 20]), luk('l21', 'Часть 2'),
  open('t1'),
  video('v5', 'Пьедестал', [20, 30]), open('pod', 'Пьедестал'),
  open('q1', 'Задание'), open('q2', 'Задание'), open('q3', 'Задание'),
];
const lesson = { ...base, steps };
const stageErrs = (st: Obj[]) => validateLesson({ ...base, steps: st }).filter((e) => /stage/.test(e));

const asEdition = (ed: string, fn: () => void) => {
  const saved = process.env.EDITION;
  process.env.EDITION = ed;
  try { fn(); } finally { if (saved === undefined) delete process.env.EDITION; else process.env.EDITION = saved; }
};

test('lessons:check: в колледже этапов нет (карты урока там нет)', () => asEdition('college', () => {
  assert.match(stageErrs([open('a', 'X')]).join('\n'), /steps\[0\]\.stage: этапы карты — только в режиме «эксперт»/);
  assert.deepEqual(stageErrs([open('a'), open('b')]), []);
}));

test('lessons:check: stage — непустая строка до 60 знаков; шаги одного этапа подряд; «Лук» этапом не делится', () => asEdition('expert', () => {
  assert.deepEqual(stageErrs(steps), []);
  assert.match(stageErrs([open('a', 'X'), open('b'), open('c', 'X')]).join('\n'), /steps\[2\]\.stage: этап «X» уже был выше/);
  assert.match(stageErrs([{ ...open('a'), stage: '' }]).join('\n'), /steps\[0\]\.stage: непустая строка/);
  assert.match(stageErrs([open('a', 'x'.repeat(61))]).join('\n'), /до 60 знаков/);
  assert.match(stageErrs([open('a', 'Y')].map((s) => ({ ...s, stage: 3 }))).join('\n'), /steps\[0\]\.stage/);
  assert.match(stageErrs([video('v1', 'A', [0, 10]), luk('l1', 'A'), luk('l2', 'B')]).join('\n'), /steps\[2\]\.stage: выстрелы одного «Лука» — в одном этапе/);
  assert.match(stageErrs([video('v1', undefined, [0, 10]), luk('l1'), luk('l2', 'B')]).join('\n'), /выстрелы одного «Лука»/);
}));

// Подпись под платформой, как в закрытой v2 («Мои темы», «Оценка»): stage_short на первом шаге этапа, полное название — в карточке
test('lessons:check: stage_short — только эксперт, до 20 знаков, на первом шаге этапа; уходит участнику, переводится', () => {
  const shortErrs = (st: Obj[]) => validateLesson({ ...base, steps: st }).filter((e) => /stage_short/.test(e));
  asEdition('college', () => assert.match(shortErrs([{ ...open('a'), stage_short: 'Темы' }]).join('\n'), /steps\[0\]\.stage_short: .*только в режиме «эксперт»/));
  asEdition('expert', () => {
    assert.deepEqual(shortErrs([{ ...open('tp', 'Полное название этапа'), stage_short: 'Мои темы' }, { ...open('sc'), stage_short: 'Оценка' }]), []);
    assert.deepEqual(shortErrs([{ ...video('v1', 'A', [0, 10]), stage_short: 'Видео 1' }, luk('l1', 'A')]), []);
    assert.match(shortErrs([video('v1', 'A', [0, 10]), { ...luk('l1', 'A'), stage_short: 'Вопрос' }]).join('\n'), /steps\[1\]\.stage_short: только у первого шага этапа/);
    assert.match(shortErrs([video('v1', undefined, [0, 10]), luk('l1'), { ...luk('l2'), stage_short: 'Лук' }]).join('\n'), /steps\[2\]\.stage_short: только у первого шага этапа/);
    assert.match(shortErrs([{ ...open('a'), stage_short: '' }]).join('\n'), /непустая строка до 20 знаков/);
    assert.match(shortErrs([{ ...open('a'), stage_short: 'x'.repeat(21) }]).join('\n'), /до 20 знаков/);
    assert.match(shortErrs([{ ...open('a'), stage_short: 5 }]).join('\n'), /steps\[0\]\.stage_short/);
  });
  assert.equal(publicStep({ ...open('tp', 'Темы'), stage_short: 'Мои темы' } as unknown as Step, 0).stage_short, 'Мои темы');
  assert.equal('stage_short' in publicStep(open('t1') as unknown as Step, 0), false);
  const ru = { ...lesson, steps: [{ ...open('tp', 'Темы'), stage_short: 'Мои темы' }] };
  assert.deepEqual(structureDiff(structureOf(ru), structureOf({ ...ru, steps: [{ ...open('tp', 'Тақырыптар'), stage_short: 'Тақырыптарым' }] })), []);
});

test('сервер: stage уходит участнику; уровни кабинета — с этапом, сами уровни прежние', () => {
  assert.equal(publicStep(steps[0] as Step, 0).stage, 'Часть 1');
  assert.equal(publicStep(steps[5] as Step, 0).stage, undefined);
  const lv = levelsOf(stepsOf(lesson));
  assert.deepEqual(lv.map((x) => [x.steps.join('+'), x.stage ?? null]), [
    ['v1', 'Часть 1'], ['l11+l12', 'Часть 1'], ['v2', 'Часть 2'], ['l21', 'Часть 2'], ['t1', null], ['v5', 'Пьедестал'], ['pod', 'Пьедестал'],
    ['q1', 'Задание'], ['q2', 'Задание'], ['q3', 'Задание'],
  ]);
});

test('перевод: этапы те же (где начинается и продолжается), название этапа переводится', () => {
  const kk = { ...lesson, steps: steps.map((s) => (s.stage ? { ...s, stage: `${s.stage} (kk)` } : s)) };
  assert.deepEqual(structureDiff(structureOf(lesson), structureOf(kk)), []);
  const moved = { ...lesson, steps: steps.map((s) => (s.id === 'q3' ? { ...s, stage: 'Другое' } : s)) };
  assert.ok(structureDiff(structureOf(lesson), structureOf(moved)).some((d) => /stage/.test(d)));
  const none = { ...lesson, steps: steps.map((s) => (s.id === 't1' ? { ...s, stage: 'Новый' } : s)) };
  assert.ok(structureDiff(structureOf(lesson), structureOf(none)).some((d) => /stage/.test(d)));
});

test('приложение участника: на карте — этапы; номер «Уровень k из n» — по этапам', () => {
  const ctx: Any = { S: { lesson: { steps } }, T: { levelOf: (a: number, b: number) => `${a}/${b}` } };
  vm.runInNewContext(`${fnSrc(learn, 'levels')}${constSrc(learn, 'stageOf')}${fnSrc(learn, 'stations')}${constSrc(learn, 'stOfLv')}${constSrc(learn, 'lvNoOf')}
    this.levels=levels;this.stations=stations;this.lvNoOf=lvNoOf;`, ctx);
  const ls = ctx.levels();
  assert.equal(ls.length, 10); // уровни прежние
  const ss = ctx.stations(ls);
  assert.deepEqual(JSON.parse(JSON.stringify(ss)), [
    { g: 'Часть 1', lv: [0, 1] }, { g: 'Часть 2', lv: [2, 3] }, { g: null, lv: [4] }, { g: 'Пьедестал', lv: [5, 6] }, { g: 'Задание', lv: [7, 8, 9] },
  ]);
  assert.equal(ctx.lvNoOf(ls, 1), '1/5'); // «Лук» части 1 — тот же этап 1
  assert.equal(ctx.lvNoOf(ls, 9), '5/5');
  // урок без stage — этап на уровень, как раньше
  ctx.S.lesson = { steps: steps.map(({ stage, ...s }) => s) }; // eslint-disable-line @typescript-eslint/no-unused-vars
  assert.equal(ctx.stations(ctx.levels()).length, 10);
});

test('приложение участника: этап не закончен — сразу следующий его уровень, без карты; карта и итог считают этапы', () => {
  // и при повторном проходе пройденного этапа: q1 → q2 → q3, видео → его «Лук»; «К карте» — всегда на карту
  assert.match(learn, /if\(!toMap&&nx<ls\.length&&stOfLv\(ss,nx\)===stOfLv\(ss,li\)&&\(lvPassed\(ls\[nx\]\)\|\|nx===curLv\(ls\)\)\)\{enterLvl\(nx\);return\}/);
  assert.match(learn, /if\(!was\)S\.justDone=li\}/);
  assert.match(learn, /data-act="lend" data-map="1">\$\{T\.toMap\}/);
  assert.match(learn, /if\(a==='lend'&&S\.lesson\)\{leaveLevel\(b\.dataset\.map==='1'\);return\}/);
  // устаревший личный шаг этапа открывается с карты сразу; пройденная платформа — свой уровень (повтор)
  assert.match(learn, /stale=st\.lv\.find\(j=>ls\[j\]\.idx\.some\(q=>isStale\(steps\[q\]\)\)\),go=stale!==undefined\?stale:cur\?ci:st\.lv\[0\]/);
  assert.match(learn, /const stops=ss\.map\(\(st,i\)=>\{/);
  assert.match(learn, /const k=Math\.min\(\.\.\.lvs\.map\(lvStars\)\)/); // ★★★ у этапа — только если весь этап с первой попытки
  // под платформой, как в закрытой v2: stage_short из файла урока; без неё часть видео с тиром — «Видео N» (номер считается и при
  // своей подписи), иначе название этапа (шага); экранировано
  assert.match(learn, /vn=x\.video&&st\.lv\.some\(j=>ls\[j\]\.luk\)\?\+\+vk:0,sh=typeof x\.stage_short==='string'&&x\.stage_short\.trim\(\);/);
  assert.match(learn, /return sh\|\|\(vn\?T\.mapVideo\(vn\):st\.g\|\|\(lv\.luk\?T\.lukName\(lv\.idx\.length\):x\.title\)\)/);
  assert.match(learn, /<span class="nm"(?: aria-hidden="true")?>\$\{nwOf\(names\[i\]\)\}\$\{sub\}<\/span>/);
  // нижняя карточка: «Уровень N из M · осталось K», полное название этапа (+ выстрелы у части видео), «Начать уровень»
  assert.match(learn, /const title=all\?T\.mapMedal:\(cs\.g\?esc\(cs\.g\):clv\.luk\?T\.lukName\(clv\.idx\.length\):esc\(cx\.title\)\);/); // Светлана 07.12: без «+ N выстрела»
  assert.match(learn, /const later=!all&&cx\.video&&shots\?`<p class="sub">\$\{T\.mapAsk\(shots\)\}<\/p>`:'';/);
  assert.match(learn, /\$\{T\.levelOf\(sci\+1,sn\)\}\$\{dur\?` · \$\{T\.mapDur\(mmss\(dur\)\)\}`:''\}/); // «Шаг N из M · видео М:СС», без видео — только номер шага (Светлана 07.12)
  assert.match(learn, /<button type="button" class="lv-start" data-lvl="\$\{ci\}">\$\{cx\.video\?T\.mapWatch:T\.go\}<\/button>/);
  // всё пройдено: «Медаль получена» (медаль урока дают за пройденный урок), кнопка — на финал
  assert.match(learn, /mapMedal:'Медаль получена',mapGet:'Открыть медаль',/);
  assert.match(learn, /<button type="button" class="lv-start" data-act="end">\$\{T\.mapGet\}<\/button>/);
  // экран карты в фирменном стиле: тёмная карточка урока, сцена на всю ширину, без карточки медали; карточка уровня закреплена снизу
  assert.match(learn, /root\.innerHTML=header\(\)\+`<div class="lv-mapscr">\$\{coverHtml\(L,sn\)\}\$\{scene\}\$\{card\}<\/div>`\+matsHtml\(\)\+nbHtml\(\);/);
  assert.match(learn, /return `\$\{S\.game\?'':`<header class="lv-top">/);
  assert.match(learn, /\.lv-mapscr\{margin:0 -16px\}/);
  assert.match(learn, /\.lv-scene\{position:relative;overflow:hidden;line-height:normal;height:var\(--h\);background:#FBF8F1\}/); // высота сцены — по числу остановок, как в макете
  assert.match(learn, /\.lv-mcard\{position:sticky;bottom:10px;z-index:4;margin:6px 10px 10px;/);
  // длинная сцена — сразу к Тьютору с соседними остановками, между верхней панелью и карточкой; короткая — наверху, с шапкой урока
  assert.match(learn, /const a=mt\+Math\.min\(hy,py\)-125,b=mt\+Math\.max\(all\?hy:feetY\(hi\),jump\?feetY\(from\):0\)\+5,bt=bar\?bar\.offsetHeight:0,bb=innerHeight-mp;/);
  assert.match(learn, /if\(b>bb\)window\.scrollTo\(0,Math\.max\(0,Math\.min\(a-bt,\(a\+b\)\/2-\(bt\+bb\)\/2\)\)\)/);
  assert.match(learn, /T\.lmMeta\(total,3\*ss\.length,ss\.length\)/); // итог: уровней — по этапам, как в закрытой «24 ⭐ из 24 · 8 уровней»
  assert.match(learn, /say\(T\.locked\(stOfLv\(ss,ci\)\+1\)\)/);
});

test('кабинет автора: путь участника и «где застревают» — по этапам, как у участника', () => {
  const ctx: Any = { esc: (x: string) => String(x).replace(/</g, '&lt;'), TM: { luk: (n: number) => `Лук ${n}` } };
  vm.runInNewContext(`${constSrc(teacher, 'lvName')}${fnSrc(teacher, 'stagesOf')}${constSrc(teacher, 'stName')}${fnSrc(teacher, 'mapOf')}
    this.mapOf=mapOf;this.stName=stName;`, ctx);
  const l = { levels: levelsOf(stepsOf(lesson)) };
  const st = { v1: 3, l11: 3, l12: 1, v2: 3, l21: 3, t1: 3 }; // этап 1: видео 3, «Лук» 1 из 2 попаданий → 2; этап — по слабому, 2
  const m = ctx.mapOf(l, { stars: st, medal: null });
  assert.equal(m.n, 5);
  assert.deepEqual([...m.done], [true, true, true, false, false]);
  assert.equal(m.cur, 3);
  assert.equal(m.stars[0], 2);
  assert.equal(m.stars[1], 3);
  assert.equal(ctx.stName(l, m.ss[3]), 'Пьедестал');
  assert.equal(ctx.stName(l, m.ss[2]), 'Вопрос t1'); // без этапа — название уровня
  assert.match(teacher, /const path=`<ol class="mpath">\$\{m\.ss\.map\(/);
  assert.match(teacher, /TM\.levelOf\(x\.i\+1,ss\.length\)/);
});
