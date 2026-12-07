// Экран «Награды» у эксперта (п. 1, 8 и 9б генпрогона 06.12): как SCREENS.awards и SCREENS.final в закрытой v2.
// Поля урока achievement и recall в lessons:check, серии «Лука» на сервере, экран наград и «Ваши шаги из Практики 2»
// из app/learn.js в песочнице vm. Без базы.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { lessonAchievement, lukSeries, type Step } from '../api/_lib/lessons';
import { loadContent, validateLesson, type Obj } from '../scripts/lessons';

const base = JSON.parse(readFileSync(resolve(__dirname, '..', '..', 'content', 'python/01-skidka-v-kafe.json'), 'utf8')) as Obj;
const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const asEdition = (ed: string, fn: () => void) => {
  const saved = process.env.EDITION;
  process.env.EDITION = ed;
  try { fn(); } finally { if (saved === undefined) delete process.env.EDITION; else process.env.EDITION = saved; }
};
const ach = { icon: '🗺', title: 'Первый маршрут', tip: 'Пройдите урок 2.' };
const achErrs = (a: unknown) => validateLesson({ ...base, achievement: a } as Obj).filter((e) => /achievement/.test(e));
const openStep = (extra: Obj = {}): Obj => ({ id: 'q2', title: 'Вывод 2 из 3', prompt: 'Какие 3 шага?', answer_type: 'open', hints: [], ...extra });
const recall = { lesson: '02-praktika-2', steps: ['q1', 'q2', 'q3'], title: 'Ваши шаги из урока 2' };
const recallErrs = (s: Obj) => validateLesson({ ...base, steps: [s] } as Obj).filter((e) => /recall/.test(e));

test('lessons:check: achievement — только у эксперта; { icon, title до 30, tip до 120, all: true? }', () => {
  asEdition('college', () => assert.match(achErrs(ach).join('\n'), /achievement: достижения — только в режиме «эксперт»/));
  asEdition('expert', () => {
    assert.deepEqual(achErrs(ach), []);
    assert.deepEqual(achErrs({ ...ach, all: true }), []);
    assert.match(achErrs('🗺').join('\n'), /achievement: \{ "icon"/);
    assert.match(achErrs({ ...ach, icon: 'П2' }).join('\n'), /achievement\.icon: значок-эмодзи/);
    assert.match(achErrs({ ...ach, title: '' }).join('\n'), /achievement\.title: непустая строка до 30 знаков/);
    assert.match(achErrs({ ...ach, tip: 'x'.repeat(121) }).join('\n'), /achievement\.tip: непустая строка до 120 знаков/);
    assert.match(achErrs({ ...ach, all: false }).join('\n'), /achievement\.all: true/);
    assert.match(achErrs({ ...ach, kind: 'x' }).join('\n'), /achievement: лишние поля kind/);
  });
});

test('lessons:check: recall — только у open и только у эксперта; урок курса, 1–5 шагов, подпись до 60', () => {
  asEdition('college', () => assert.match(recallErrs(openStep({ recall })).join('\n'), /steps\[0\]\.recall: .*только в режиме «эксперт»/));
  asEdition('expert', () => {
    assert.deepEqual(recallErrs(openStep({ recall })), []);
    assert.deepEqual(recallErrs(openStep()), []); // необязательное
    const choice = { id: 'c1', title: 'Выбор', prompt: '?', answer_type: 'choice', options: ['а', 'б'], expected: 0, hints: [], recall };
    assert.match(recallErrs(choice).join('\n'), /recall: только у шага с answer_type open/);
    assert.match(recallErrs(openStep({ recall: 'q1' })).join('\n'), /recall: \{ "lesson"/);
    assert.match(recallErrs(openStep({ recall: { ...recall, lesson: 'Практика 2' } })).join('\n'), /recall\.lesson: slug урока/);
    assert.match(recallErrs(openStep({ recall: { ...recall, steps: [] } })).join('\n'), /recall\.steps: от 1 до 5/);
    assert.match(recallErrs(openStep({ recall: { ...recall, steps: ['a', 'b', 'c', 'd', 'e', 'f'] } })).join('\n'), /recall\.steps/);
    assert.match(recallErrs(openStep({ recall: { ...recall, title: '' } })).join('\n'), /recall\.title: непустая строка до 60 знаков/);
    assert.match(recallErrs(openStep({ recall: { ...recall, from: 'x' } })).join('\n'), /recall: лишние поля from/);
  });
});

test('lessons:check: recall ведёт на урок этого курса и его шаги open — проверка по всем урокам', () => asEdition('expert', () => {
  const dir = mkdtempSync(join(tmpdir(), 'recall-'));
  try {
    writeFileSync(join(dir, 'subjects.json'), JSON.stringify({ subjects: [{ id: 'mk', title: 'Курс', position: 1 }] }));
    mkdirSync(join(dir, 'mk'));
    const lesson = (slug: string, steps: Obj[]) => ({ subject: 'mk', slug, title: slug, skill: 'Навык', minutes: 5, story: 'Зачем.', status: 'approved', steps });
    const put = (slug: string, steps: Obj[]) => writeFileSync(join(dir, 'mk', `${slug}.json`), JSON.stringify(lesson(slug, steps)));
    put('02-praktika-2', [openStep({ id: 'q1' }), openStep({ id: 'q2' }), { id: 'c1', title: 'Выбор', prompt: '?', answer_type: 'choice', options: ['а', 'б'], expected: 0, hints: [] }]);
    put('04-vyvody', [openStep({ recall: { ...recall, steps: ['q1', 'q2'] } })]);
    assert.deepEqual(loadContent(dir).errors, []);
    put('04-vyvody', [openStep({ recall: { ...recall, steps: ['q1', 'q9', 'c1'] } })]);
    const e = loadContent(dir).errors.join('\n');
    assert.match(e, /04-vyvody\.json: steps\[0\]\.recall\.steps: шага «q9» нет в уроке 02-praktika-2/);
    assert.match(e, /recall\.steps: «c1» — не личный вопрос/);
    put('04-vyvody', [openStep({ recall: { ...recall, lesson: '09-net-takogo' } })]);
    assert.match(loadContent(dir).errors.join('\n'), /recall\.lesson: урока mk\/09-net-takogo нет в content\//);
    put('04-vyvody', [openStep({ recall: { ...recall, lesson: '04-vyvody', steps: ['q2'] } })]);
    assert.match(loadContent(dir).errors.join('\n'), /recall\.lesson: урок ссылается сам на себя/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}));

test('сервер: достижение урока — из файла, битое — нет; серии «Лука» — подряд идущие выстрелы', () => {
  assert.deepEqual(lessonAchievement({ achievement: ach }), ach);
  assert.deepEqual(lessonAchievement({ achievement: { ...ach, all: true } }), { ...ach, all: true });
  assert.deepEqual(lessonAchievement({ achievement: { ...ach, all: 'да' } }), ach);
  assert.equal(lessonAchievement({ achievement: { ...ach, tip: ' ' } }), null);
  assert.equal(lessonAchievement({}), null);
  const st = (id: string, game?: string) => ({ id, title: id, prompt: '?', answer_type: 'choice', ...(game ? { game } : {}) }) as Step;
  assert.deepEqual(lukSeries([st('v1'), st('l1', 'luk'), st('l2', 'luk'), st('v2'), st('l3', 'luk'), st('q')]), [['l1', 'l2'], ['l3']]);
  assert.deepEqual(lukSeries([st('a'), st('b')]), []);
});

// ── Приложение участника ──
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
function constSrc(js: string, name: string): string {
  const m = new RegExp(`const ${name}=[^\\n]*`).exec(js);
  assert.ok(m, name);
  return m[0];
}
const T = {
  lmDone: 'Урок пройден', crsSoonTip: 'Скоро откроется', awNb: 'Тетрадь', awNbWait: 'Результат появится после урока',
  awMedals: (a: number, b: number) => `Медали уроков · ${a} из ${b}`, awAch: (a: number, b: number) => `Достижения · ${a} из ${b}`,
  awMedalTip: (t: string) => `Медаль урока «${t}»: пройдите все уровни урока.`,
  awLuk: 'Точно в цель', awLukTip: 'Все выстрелы', awStreak: 'Серия 3 дня', awStreakTip: '3 дня подряд',
  podPts: (n: number, m: number) => `${n} из ${m}`, podChosen: (t: string) => `Ваша тема: «${t}»`, selfDone: 'Да на все вопросы', nbTopic: 'Тема',
  nbLegend: () => 'легенда', nbLegend1: () => 'легенда',
  nbPass: (n: number) => `Проход ${n}`, nbPassNow: (n: number) => `Проход ${n} (текущий)`,
};
function sandbox(S: Any): Any {
  const ctx: Any = { S: { soon: [], subject: 'mk', stats: null, ...S }, T, esc: (x: unknown) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') };
  const consts = ['ordN', 'isDone', 'shortOf', 'lMedal', 'nbOf', 'kOf', 'winTopic', 'pastOf'].map((n) => constSrc(learn, n)).join('\n');
  const fns = ['islandsOf', 'scoreTable', 'nbItems', 'nbWith', 'nbPasses', 'nbBlocks', 'awardsHtml', 'askRecall'].map((n) => fnSrc(learn, n)).join('\n');
  vm.runInNewContext(`${consts}\n${fns}\nthis.awardsHtml=awardsHtml;this.askRecall=askRecall;`, ctx);
  return ctx;
}
const L = (id: string, n: number, extra: Obj = {}) => ({ id, subject: 'mk', slug: `0${n}-l`, order: n, title: `Урок ${n}`, short: `Практика ${n}`, medal: { icon: '🧭', title: `Медаль ${n}` }, progress: null, ...extra });
const done = { progress: { completed_at: '2026-12-06T10:00:00Z' } };
const nbLessons = [
  { id: 'a', steps: [{ id: 'q1', title: 'Задание, вопрос 1 из 3', answer_type: 'open', result_label: '3 <инсайта>' }, { id: 'q2', title: 'Вопрос 2', answer_type: 'open' }], notebook: { q1: 'Первый <b>', q2: 'Второй' } },
  { id: 'b', steps: [{ id: 'q1', title: 'Шаг 1', answer_type: 'open' }], notebook: { q1: 'Шаг клиента' } },
];

test('«Награды»: медали всех уроков (без медали — под замком), достижения, тетрадь — уроки с ответами, и пройденные, и те, что ещё идут', () => {
  const list = [L('a', 1, { ...done, achievement: { icon: '🗺', title: 'Первый <маршрут>', tip: 'Пройдите Практику 1.' } }), L('b', 2), L('c', 3, { achievement: { icon: '🏆', title: 'Весь курс', tip: 'Пройдите все уроки.', all: true } })];
  const c = sandbox({ list, aw: { lessons: nbLessons, luk: true }, stats: { streak_days: 3 }, soon: [{ subject: 'mk', slug: '05-s', title: 'Скоро урок', order: 9, icon: '🎁' }] });
  const h: string = c.awardsHtml();
  assert.match(h, /^<section class="lv-aw"><h2 class="lv-awh">Медали уроков · 1 из 4<\/h2><div class="lv-grid3">/);
  assert.match(h, /<button type="button" class="lv-mcell" data-act="awtip" data-tip="Медаль урока «Практика 1»: пройдите все уровни урока\."><span class="c" aria-hidden="true">🧭<\/span>Медаль 1<\/button>/);
  assert.match(h, /class="lv-mcell lock" data-act="awtip" data-tip="Медаль урока «Практика 2»/);
  assert.match(h, /class="lv-mcell lock" data-act="awtip" data-tip="Скоро откроется"><span class="c" aria-hidden="true">🎁<\/span>Скоро урок<\/button>/); // «скоро» — под замком
  // достижения: «Точно в цель», серия, достижения уроков (за урок и за весь курс); «Ответа голосом» нет (решение Светланы 07.12)
  assert.match(h, /<h2 class="lv-awh">Достижения · 3 из 4<\/h2>/);
  assert.doesNotMatch(h, /Ответ голосом|🗣/);
  assert.match(h, /class="lv-mcell" data-act="awtip" data-tip="Все выстрелы"><span class="c" aria-hidden="true">🎯<\/span>Точно в цель/);
  assert.match(h, /class="lv-mcell" data-act="awtip" data-tip="3 дня подряд"><span class="c" aria-hidden="true">🔥/);
  assert.match(h, /class="lv-mcell" data-act="awtip" data-tip="Пройдите Практику 1\."><span class="c" aria-hidden="true">🗺<\/span>Первый &lt;маршрут&gt;/);
  assert.match(h, /class="lv-mcell lock" data-act="awtip" data-tip="Пройдите все уроки\."><span class="c" aria-hidden="true">🏆/);
  assert.match(h, /<div class="lv-awnote lv-awtip" role="status" hidden><\/div>/);
  // тетрадь: пройденный урок и урок, который ещё идёт (решение Светланы 07.12), ответы короткими подписями (result_label), экранированно
  assert.match(h, /<h2 class="lv-awh">Тетрадь<\/h2><div class="lv-awnote"><b>Урок 1<\/b><div class="lv-nbi"><b>3 &lt;инсайта&gt;<\/b><p>Первый &lt;b&gt;<\/p><\/div><div class="lv-nbi"><b>Вопрос 2<\/b><p>Второй<\/p><\/div><\/div><div class="lv-awnote"><b>Урок 2<\/b><div class="lv-nbi"><b>Шаг 1<\/b><p>Шаг клиента<\/p><\/div><\/div><\/section>$/);
  assert.doesNotMatch(h, /Задание, вопрос 1 из 3|Результат появится/);
  assert.equal(c.S.lesson, undefined); // тетрадь урока подставлялась на время и вернулась
});

test('«Награды»: в курсе без «Лука» нет «Точно в цель»; пока ответов нет — «Результат появится после урока»; весь курс — «Мастер-класс»', () => {
  const c = sandbox({ list: [L('a', 1), L('b', 2)], aw: { lessons: nbLessons.map((n) => ({ ...n, notebook: {} })), luk: null } });
  const h: string = c.awardsHtml();
  assert.doesNotMatch(h, /Точно в цель/);
  assert.match(h, /Достижения · 0 из 1/);
  assert.match(h, /<h2 class="lv-awh">Тетрадь<\/h2><div class="lv-awnote off"><b>Урок 1<\/b>Результат появится после урока<\/div><\/section>$/);
  const all = sandbox({ list: [L('a', 1, done), L('b', 2, { ...done, achievement: { icon: '🏆', title: 'Весь курс', tip: 'Все уроки.', all: true } })], aw: { lessons: nbLessons, luk: false } }).awardsHtml();
  assert.match(all, /Медали уроков · 2 из 2/);
  assert.match(all, /class="lv-mcell lock" data-act="awtip" data-tip="Все выстрелы"/); // «Лук» есть, но не с первого выстрела
  assert.match(all, /class="lv-mcell" data-act="awtip" data-tip="Все уроки\."><span class="c" aria-hidden="true">🏆/);
  assert.match(all, /<b>Урок 2<\/b><div class="lv-nbi"><b>Шаг 1<\/b><p>Шаг клиента<\/p>/);
});

test('«Ваши шаги из Практики 2» под вопросом: подпись и ответы из другого урока, экранированно; без них — пусто', () => {
  const c = sandbox({ recall: { q2: { title: 'Ваши шаги из <П2>', items: [{ label: 'Шаг 1', text: 'Опрос <b>' }, { label: 'Шаг 3', text: 'Итог\nГде нужнее' }] } } });
  assert.equal(c.askRecall({ id: 'q2' }), '\n\n<strong>Ваши шаги из &lt;П2&gt;:</strong>\nШаг 1: Опрос &lt;b&gt;\nШаг 3: Итог\nГде нужнее');
  assert.equal(c.askRecall({ id: 'q1' }), '');
  assert.equal(sandbox({}).askRecall({ id: 'q2' }), '');
  // «Ваши баллы» без оценки отдают шаги из другого урока; GET урока кладёт их в S.recall
  assert.match(learn, /if\(!nb\|\|!Array\.isArray\(nb\.rows\)\|\|!nb\.rows\.length\)return askRecall\(s\);/);
  assert.match(learn, /S\.recall=r\.j\.recall&&typeof r\.j\.recall==='object'\?r\.j\.recall:\{\};/);
});

test('переходы: «Мои награды и тетрадь» и «Тетрадь» на медали — «Награды»; назад — к карте курса', () => {
  assert.match(learn, /if\(a==='crsend'\|\|a==='awards'\)\{awards\(\);return\}if\(a==='awtip'\)\{awTip\(b\);return\}/);
  assert.match(learn, /const bk=o\.back!==undefined\?o\.back:v==='awards'\?\(S\.awFrom\?'awback':'list'\):/); // из «Материалов урока» — к карте урока (lesson-materials.test)
  assert.match(learn, /if\(S\.lesson\|\|S\.view==='awards'\|\|root\.querySelector\('\.lv-end'\)\)\{S\.helpOpen=null;reloadList\(\)\}\}/);
  // свежие уроки и тетрадь с сервера; ушёл с экрана, пока грузилось — экран не подменяем
  const aw = fnSrc(learn, 'awards');
  assert.match(aw, /api\('\/api\/lessons\?lang='\+lang\)\.catch\(\(\)=>null\),api\('\/api\/notebook\?lang='\+lang\)\.catch\(\(\)=>null\)/);
  assert.match(aw, /if\(S\.view!==v0\|\|S\.lesson!==L0\)return;/);
  for (const k of ['awMedals', 'awAch', 'awNb', 'awMedalTip', 'awNbWait', 'awLuk', 'awLukTip', 'awStreak', 'awStreakTip', 'resTopics']) {
    assert.equal((learn.match(new RegExp(`[\\s,{]${k}:`, 'g')) ?? []).length, 2, k);
  }
  for (const line of learn.split('\n').filter((l) => /awMedals:|awLuk:/.test(l))) assert.ok(!line.includes('—'), line.slice(0, 60));
});

test('«Награды»: урок проходится заново — в тетради прошлый проход, хотя урок ещё не пройден (021)', () => {
  const lessons = [{ ...nbLessons[0], notebook: {}, passes: [{ pass: 1, at: '2026-12-07T10:00:00Z', notebook: { q1: 'Тревожность' } }] }, nbLessons[1]];
  const c = sandbox({ list: [L('a', 1), L('b', 2)], aw: { lessons, luk: null } });
  const h: string = c.awardsHtml();
  assert.match(h, /<div class="lv-awnote"><b>Урок 1<\/b><div class="lv-nbpass"><div class="lv-nbph">Проход 1<\/div><div class="lv-nbi"><b>3 &lt;инсайта&gt;<\/b><p>Тревожность<\/p><\/div><\/div><\/div>/);
  assert.match(h, /<b>Урок 2<\/b><div class="lv-nbi"><b>Шаг 1<\/b><p>Шаг клиента<\/p>/); // урок 2 ещё идёт — его ответы тоже видны (решение Светланы 07.12)
});
