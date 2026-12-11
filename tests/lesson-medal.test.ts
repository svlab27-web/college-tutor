// Медаль урока у эксперта (поле урока medal) и «Ваш результат в тетради» на финале урока. Без базы.
// Замечания Эльвиры 05.12: у эксперта одна медаль урока, как в закрытой v2, без золота, серебра и бронзы;
// на финале — результат из тетради участника. Сервер и lessons:check — функциями, приложения — вынутыми
// функциями в песочнице и по разметке.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { lessonMedal, publicLesson, publicStep, type Step } from '../api/_lib/lessons';
import { structureDiff, structureOf, validateLesson, type Obj } from '../scripts/lessons';

const APP = resolve(__dirname, '..', '..', 'app');
const learn = readFileSync(resolve(APP, 'learn.js'), 'utf8');
const teacher = readFileSync(resolve(APP, 'teacher.js'), 'utf8');
const terms = readFileSync(resolve(APP, 'terms.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const base = JSON.parse(readFileSync(resolve(__dirname, '..', '..', 'content', 'python/01-skidka-v-kafe.json'), 'utf8')) as Obj;
const medal = { title: 'Медаль теста', icon: '🧭' };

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
/** «const имя=x=>{…}» на нескольких строках: до парной скобки. */
function arrowSrc(js: string, name: string): string {
  const at = js.indexOf(`const ${name}=`);
  assert.ok(at >= 0, name);
  let i = js.indexOf('{', at), depth = 0;
  for (; i < js.length; i++) {
    if (js[i] === '{') depth++;
    else if (js[i] === '}' && --depth === 0) break;
  }
  return js.slice(at, i + 1) + ';';
}

const asEdition = (ed: string, fn: () => void) => {
  const saved = process.env.EDITION;
  process.env.EDITION = ed;
  try { fn(); } finally { if (saved === undefined) delete process.env.EDITION; else process.env.EDITION = saved; }
};
const medalErrs = (m: unknown) => validateLesson({ ...base, medal: m } as Obj).filter((e) => /medal/.test(e));

test('lessons:check: медаль урока — только у эксперта; в колледже золото, серебро, бронза', () => asEdition('college', () => {
  assert.match(medalErrs(medal).join('\n'), /medal: медаль урока — только в режиме «эксперт»/);
  assert.deepEqual(validateLesson(base).filter((e) => /medal/.test(e)), []); // без поля — как раньше
}));

test('lessons:check: medal — { title до 40 знаков, icon-эмодзи }, без лишних полей', () => asEdition('expert', () => {
  assert.deepEqual(medalErrs(medal), []);
  assert.deepEqual(medalErrs({ title: 'Тема', icon: '👩🏽‍💻' }), []); // эмодзи из нескольких знаков
  assert.match(medalErrs('🧭').join('\n'), /medal: \{ "title"/);
  assert.match(medalErrs({ title: '', icon: '🧭' }).join('\n'), /medal\.title: непустая строка до 40 знаков/);
  assert.match(medalErrs({ title: 'x'.repeat(41), icon: '🧭' }).join('\n'), /medal\.title/);
  assert.match(medalErrs({ title: 'Тема' }).join('\n'), /medal\.icon: значок-эмодзи/);
  assert.match(medalErrs({ title: 'Тема', icon: 'A' }).join('\n'), /medal\.icon/); // буквы — не значок
  assert.match(medalErrs({ title: 'Тема', icon: '<b>' }).join('\n'), /medal\.icon/);
  assert.match(medalErrs({ title: 'Тема', icon: '🧭🧭🧭🧭🧭🧭🧭🧭🧭' }).join('\n'), /medal\.icon/);
  assert.match(medalErrs({ ...medal, kind: 'gold' }).join('\n'), /medal: лишние поля kind/);
}));

test('перевод: медаль та же и значок тот же, название переводится', () => {
  const ru = { ...base, medal };
  assert.deepEqual(structureDiff(structureOf(ru), structureOf({ ...ru, medal: { ...medal, title: 'Сынақ медалі' } })), []);
  assert.deepEqual(structureDiff(structureOf(ru), structureOf({ ...ru, medal: { ...medal, icon: '🏆' } })), ['medal']);
  assert.deepEqual(structureDiff(structureOf(ru), structureOf(base)), ['medal']);
});

// Подпись ответа в «Ваш результат в тетради» (как в закрытой v2: «Что показала оценка», а не «Задание, вопрос 2 из 3»)
const openStep = (extra: Obj = {}): Obj => ({ id: 'q1', title: 'Задание, вопрос 1 из 3', prompt: 'Ваш ответ?', answer_type: 'open', hints: [], ...extra });
const labelErrs = (s: Obj) => validateLesson({ ...base, steps: [s] } as Obj).filter((e) => /result_label/.test(e));

test('lessons:check: result_label — только у open и только у эксперта, строка до 60 знаков', () => {
  asEdition('college', () => assert.match(labelErrs(openStep({ result_label: 'Подпись' })).join('\n'), /steps\[0\]\.result_label: .*только в режиме «эксперт»/));
  asEdition('expert', () => {
    assert.deepEqual(labelErrs(openStep({ result_label: 'Что показала оценка' })), []);
    assert.deepEqual(labelErrs(openStep()), []); // необязательное
    assert.match(labelErrs(openStep({ result_label: '' })).join('\n'), /непустая строка до 60 знаков/);
    assert.match(labelErrs(openStep({ result_label: 'x'.repeat(61) })).join('\n'), /до 60 знаков/);
    assert.match(labelErrs(openStep({ result_label: 7 })).join('\n'), /result_label/);
    const choice = { id: 'c1', title: 'Выбор', prompt: '?', answer_type: 'choice', options: ['а', 'б'], expected: 0, hints: [], result_label: 'Подпись' };
    assert.match(labelErrs(choice).join('\n'), /steps\[0\]\.result_label: только у шага с answer_type open/);
  });
});

test('result_label: участнику приходит в шаге; в переводе переводится, как title', () => {
  assert.equal(publicStep(openStep({ result_label: 'Что показала оценка' }) as Step, 0).result_label, 'Что показала оценка');
  assert.equal('result_label' in publicStep(openStep() as Step, 0), false);
  const ru = { ...base, steps: [openStep({ result_label: 'Что показала оценка' })] };
  assert.deepEqual(structureDiff(structureOf(ru), structureOf({ ...ru, steps: [openStep({ result_label: 'Бағалау нені көрсетті' })] })), []);
});

test('сервер: медаль урока уходит участнику; без поля или с битым полем — нет (браузер покажет общий вариант)', () => {
  assert.deepEqual(lessonMedal({ medal }), medal);
  assert.equal(lessonMedal({}), null);
  assert.equal(lessonMedal({ medal: { title: 'Тема' } }), null);
  assert.equal(lessonMedal({ medal: { title: ' ', icon: '🧭' } }), null);
  assert.deepEqual(publicLesson({ ...base, medal } as Obj, () => 0).medal, medal);
  assert.equal('medal' in publicLesson(base as Obj, () => 0), false); // колледж: ответ урока прежний
});

// ── Приложение участника ──
function sandbox(lesson: Any, notebook: Any): Any {
  const ctx: Any = {
    S: { lesson, notebook },
    T: {
      lmDone: 'Урок пройден', resTitle: 'Ваш результат в тетради', resTopic: 'Ваша тема', resTopics: 'Ваши темы', resReady: 'Готовность', resReadyYes: 'твёрдое «да»',
      resPts: (n: number, m: number) => `${n} из ${m} баллов`,
    },
    esc: (x: unknown) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  };
  vm.runInNewContext(`${constSrc(learn, 'kOf')}${constSrc(learn, 'nbOf')}${arrowSrc(learn, 'rowsFor')}${constSrc(learn, 'lMedal')}${fnSrc(learn, 'resultHtml')}
    this.lMedal=lMedal;this.resultHtml=resultHtml;`, ctx);
  return ctx;
}
const steps = [
  { id: 'tp', title: 'Мои темы', answer_type: 'topics', topics: { min: 1, max: 5 } },
  { id: 'sc', title: 'Оценка', answer_type: 'score', score: { from: 'tp', criteria: ['a', 'b', 'c', 'd'], min: 1, max: 10 } },
  { id: 'pod', title: 'Пьедестал', answer_type: 'podium', podium: { from: 'sc', questions: ['?'] } },
  { id: 'q1', title: 'Вопрос 1', answer_type: 'open' },
  { id: 'q2', title: 'Вопрос <2>', answer_type: 'open' },
  { id: 'q4', title: 'Задание, вопрос 4', answer_type: 'open', result_label: 'Чем <займусь>' },
  { id: 'q5', title: 'Задание, вопрос 5', answer_type: 'open', result_label: ' ' },
  { id: 'q3', title: 'Вопрос 3', answer_type: 'open' },
];
const nb = {
  tp: { items: ['Альфа', 'Бета'] },
  sc: { rows: [{ topic: 'Альфа', values: [9, 8, 8, 9] }, { topic: 'Бета', values: [6, 7, 5, 6] }], max: 40 },
  pod: { topic: 'Альфа' },
  q1: 'Ответ первый\nУточнение: <b>потому что</b> & так',
  q3: 'Ответ третий',
};

test('медаль урока: из файла урока; без поля — «Урок пройден» 🏅', () => {
  const c = sandbox({ steps }, {});
  assert.deepEqual({ ...c.lMedal({ medal }) }, { ...medal, own: true });
  assert.deepEqual({ ...c.lMedal({}) }, { icon: '🏅', title: 'Урок пройден', own: false });
  assert.deepEqual({ ...c.lMedal({ medal: { title: 'Тема' } }) }, { icon: '🏅', title: 'Урок пройден', own: false });
  assert.deepEqual({ ...c.lMedal(null) }, { icon: '🏅', title: 'Урок пройден', own: false });
});

test('«Ваш результат в тетради»: тема с пьедестала и её баллы, ответы open по порядку шагов, как есть и экранированно', () => {
  const h: string = sandbox({ steps }, nb).resultHtml();
  assert.match(h, /^<div class="lv-res"><div class="eyebrow">Ваш результат в тетради<\/div>/);
  assert.match(h, /<b>Ваша тема<\/b><p>Альфа, 34 из 40 баллов<\/p>/);
  // тема с пьедестала и строка оценки сравниваются без учёта регистра и лишних пробелов (как на пьедестале)
  assert.match(sandbox({ steps }, { ...nb, pod: { topic: 'бета ' } }).resultHtml(), /<p>бета , 24 из 40 баллов<\/p>/);
  // перевод строки (уточнение Тьютора) остаётся в строке: блок с white-space:pre-wrap
  assert.match(h, /<b>Вопрос 1<\/b><p>Ответ первый\nУточнение: &lt;b&gt;потому что&lt;\/b&gt; &amp; так<\/p>/);
  // подпись — result_label шага (экранирована), без неё или пустая — заголовок шага
  const lb: string = sandbox({ steps }, { q4: 'В среду', q5: 'Пост' }).resultHtml();
  assert.match(lb, /<b>Чем &lt;займусь&gt;<\/b><p>В среду<\/p>/);
  assert.doesNotMatch(lb, /Задание, вопрос 4/);
  assert.match(lb, /<b>Задание, вопрос 5<\/b><p>Пост<\/p>/);
  assert.doesNotMatch(h, /Вопрос &lt;2&gt;/); // без ответа — пункта нет
  assert.ok(h.indexOf('Ваша тема') < h.indexOf('Вопрос 1') && h.indexOf('Вопрос 1') < h.indexOf('Вопрос 3'));
  assert.doesNotMatch(h, /Мои темы|Оценка/); // таблица оценки — в тетради на экране «Награды», не здесь
  // «Ваши темы» с суммой — последней строкой, как в SCREENS.final закрытой v2 (п. 8а генпрогона 06.12)
  // перед ней «Готовность: твёрдое «да»»: тема на пьедестале сохраняется только после «да» на все вопросы (как в закрытой)
  assert.match(h, /<b>Готовность<\/b><p>твёрдое «да»<\/p><\/div><div class="lv-resi tp"><b>Ваши темы<\/b><p>Альфа 34 · Бета 24<\/p><\/div><\/div>$/);
  assert.doesNotMatch(sandbox({ steps }, { q1: 'да' }).resultHtml(), /Ваши темы|Готовность/); // без пьедестала — строк нет
  // строка под названием медали — как в закрытой: «24 ⭐ из 24 · 8 шагов»; без названия урока и «Уровней пройдено»;
  // «Не сохраняется (демо)» — только когда прогресс не сохраняется
  const win = fnSrc(learn, 'winHtml');
  assert.match(win, /<p class="small">\$\{wn\?`\$\{total\} ⭐ · \$\{wn\.meta\}`:T\.lmMeta\(total,3\*ss\.length,ss\.length\)\}\$\{S\.canSave\?'':' · '\+T\.notSaved\}<\/p>/);
  assert.doesNotMatch(win, /esc\(L\.title\)|T\.endLevels|T\.saved/);
  const meta = new Function('plural', `return (${/lmMeta:(\(a,b,n\)=>`[^`]*`)/.exec(learn)![1]})`)((n: number, f: string[]) => f[n % 10 === 1 && n % 100 !== 11 ? 0 : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 1 : 2]);
  assert.equal(meta(24, 24, 8), '24 ⭐ из 24 · 8 шагов');
  assert.equal(meta(3, 6, 2), '3 ⭐ из 6 · 2 шага');
  // заголовок шага — из урока, экранирован
  assert.match(sandbox({ steps }, { q2: 'да' }).resultHtml(), /<b>Вопрос &lt;2&gt;<\/b><p>да<\/p>/);
  // тема есть, оценки нет (или тема не из оценки) — без баллов
  assert.match(sandbox({ steps }, { pod: { topic: 'Гамма' }, sc: nb.sc }).resultHtml(), /<b>Ваша тема<\/b><p>Гамма<\/p>/);
  assert.equal(sandbox({ steps }, {}).resultHtml(), ''); // тетрадь пуста — блока нет
  assert.equal(sandbox({ steps }, { q1: '   ' }).resultHtml(), '');
});

test('финал эксперта: медаль с лучами и конфетти, «Поздравляю!» без имени, результат из тетради; колледж — как был', () => {
  // «Моя тетрадь» под медалью не дублирует результат: тетрадь — на экране «Награды» (п. 8а генпрогона 06.12)
  assert.match(learn, /if\(S\.game\)\{back\(true\);S\.view='end';S\.justDone=null;root\.innerHTML=header\(\)\+winHtml\(indepHtml\);/);
  // «Ошибка в ФИО?» у эксперта нет нигде (Светлана 06.12): ни на финале, ни в шапке; шапки приложения у эксперта нет вовсе
  assert.match(learn, /<p class="lv-hi">\$\{esc\(T\.lmHi\(''\)\)\}<\/p><h1>/);
  assert.ok(!learn.includes('lv-nameerr'));
  assert.match(learn, /const nameBtn=me\.registered&&!S\.game\?nameErrBtn\(\):'';\n    const nameForm=S\.helpOpen==='__name'&&!S\.game\?nameErrForm\(\):'';\n    return `\$\{S\.game\?'':`<header class="lv-top">/);
  assert.match(learn, /<section class="card lv-end lv-win">\$\{confetti\(\)\}<div class="lv-mdl" aria-hidden="true"><i class="rays"><\/i><i class="rib"><\/i><span class="coin">\$\{esc\(lm\.icon\)\}<\/span><\/div>/);
  assert.match(learn, /<\/p><h1>\$\{esc\(lm\.own\?T\.lmName\(lm\.title\):lm\.title\)\}<\/h1>/);
  // имени на медали нет: из Telegram оно приходило латиницей («Поздравляю, Svetlana!»), п. 6 генпрогона, решение Светланы 07.12
  const win = learn.slice(learn.indexOf('function winHtml('), learn.indexOf('<p class="lv-hi">'));
  assert.ok(win.length > 0 && !/first_name|full_name|initDataUnsafe/.test(win));
  // под результатом, как в SCREENS.final: «Тетрадь» (экран «Награды») и «К карте курса»; коллекции медалей тут нет — она на «Наградах»
  assert.match(learn, /\$\{extra\}\$\{resultHtml\(\)\}<div class="lv-row2"><button type="button" class="btn secondary" data-act="awards">\$\{T\.awNb\}<\/button><button type="button" class="btn primary" data-act="list">/);
  assert.doesNotMatch(fnSrc(learn, 'winHtml'), /collectionHtml|data-act="map"/);
  // колледж: прежний финал со своим значком, без медали эксперта
  assert.match(learn, /root\.innerHTML=header\(\)\+`<section class="card lv-end">\$\{medal\|\|'<div class="badge" aria-hidden="true">🏁<\/div>'\}<h1>\$\{T\.endTitle\}<\/h1>/);
  // лучи не крутятся по настройке «меньше движения» (конфетти уже прячется); тёмная тема — своя подложка
  assert.doesNotMatch(learn, /prefers-reduced-motion/); // Светлана 08.12: анимация игры всегда, и при «Уменьшении движения»
  assert.match(learn, /html\[data-theme=dark\] \.lv-win\{background:/);
  assert.match(learn, /\.lv-resi p\{margin:2px 0 0;white-space:pre-wrap;overflow-wrap:anywhere\}/);
});

test('у эксперта нет золота, серебра и бронзы: карта, главная, коллекция, кабинет автора', () => {
  // карта урока (только эксперт), как в закрытой v2: карточки медали на экране нет, медаль — кольцом в верхней панели
  const map = fnSrc(learn, 'showMap');
  assert.doesNotMatch(map, /lv-medal|T\.medalLesson/);
  assert.doesNotMatch(map, /T\.medal\[|medalWhy|medalNext/);
  // главная: значок медали урока у пройденного урока и один счётчик медалей вместо 🥇🥈🥉
  assert.match(learn, /\$\{S\.game\?esc\(lMedal\(l\)\.icon\):T\.medal\[md\]\.split\(' '\)\[0\]\}/);
  assert.match(learn, /if\(S\.game\)return ''; \/\/ эксперт: серия — в верхней панели \(hud\), медали уроков — на главной курса/); // строки lv-stats у эксперта нет (п. 4 списка 63614)
  assert.match(learn, /return m&&S\.game\?esc\(lMedal\(l\)\.icon\):m&&T\.medal\[m\]/); // коллекция медалей
  const win = fnSrc(learn, 'winHtml');
  assert.doesNotMatch(win, /T\.medal\[|medalWhy|medalNext|lv-endpose/);
  // кабинет автора: медаль урока из файла урока, без золота/серебра/бронзы
  assert.doesNotMatch(teacher, /золото|серебро|бронза|алтын|күміс|қола/);
  assert.match(teacher, /const medalTxt=l=>\{const m=l&&l\.medal;return m&&m\.icon&&m\.title\?`\$\{esc\(m\.icon\)\} \$\{esc\(m\.title\)\}`:TM\.medalDone\};/);
  assert.match(teacher, /<span class="mst">\$\{mapStatus\(m,stuck,l\)\}<\/span>/);
  // подмены строк эксперта: про золото и серебро ничего не осталось
  assert.doesNotMatch(terms, /medalWhy|medalNext|До золота|До серебра/);
});

test('тексты медали и результата — на двух языках, в русских без длинного тире', () => {
  for (const k of ['lmDone', 'lmGot', 'lmHow', 'lmName', 'lmHi', 'lmCount', 'resTitle', 'resTopic', 'resPts']) {
    assert.equal((learn.match(new RegExp(`[\\s,{]${k}:`, 'g')) ?? []).length, 2, k);
  }
  for (const line of learn.split('\n').filter((l) => /lmDone:|resTitle:/.test(l))) assert.ok(!line.includes('—'), line.slice(0, 60));
  for (const k of ['medalDone']) assert.equal((teacher.match(new RegExp(`[\\s,{]${k}:`, 'g')) ?? []).length, 2, k);
});
