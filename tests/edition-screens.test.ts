// Режим установки на экранах (#108, ①б): app/terms.js (словарь expert поверх таблиц экранов), GET /api/edition,
// слова участника и автора курса в правилах тьютора. college — всё дословно как было.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { route } from '../api/_lib/router';
import { pupilWords, rules } from '../api/_lib/tutor';

async function withEnv(vars: Record<string, string | undefined>, fn: () => void | Promise<void>) {
  const was = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  try {
    for (const [k, v] of Object.entries(vars)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    await fn();
  } finally {
    for (const [k, v] of Object.entries(was)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
}

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const app = (f: string) => readFileSync(join(process.cwd(), 'app', f), 'utf8');

// terms.js в песочнице: минимальный document — классы, заголовок, body для экрана-заглушки
function loadEd(o: { ls?: Record<string, string>; tgLang?: string } = {}): { Ed: Obj; doc: Obj; reloads: () => number } {
  const nodes: Obj[] = [];
  const el = () => {
    const e: Obj = { style: {}, attrs: {}, children: [] as Obj[], textContent: '', innerHTML: '' };
    e.setAttribute = (k: string, v: string) => (e.attrs[k] = v);
    e.remove = () => nodes.splice(nodes.indexOf(e), 1);
    e.querySelector = (sel: string) => (e[sel] ??= { textContent: '' });
    return e;
  };
  const cls = new Set<string>();
  const heads: Obj[] = [];
  const doc: Obj = {
    title: 'Мой колледж',
    documentElement: { lang: '', style: {}, classList: { add: (c: string) => cls.add(c), remove: (c: string) => cls.delete(c), contains: (c: string) => cls.has(c) } },
    head: { appendChild: (n: Obj) => heads.push(n), nodes: heads },
    body: { appendChild: (n: Obj) => nodes.push(n) },
    createElement: el,
    getElementById: (id: string) => [...nodes, ...heads].find((n) => n.id === id) ?? null,
    addEventListener: () => undefined,
    nodes,
  };
  const ctx: Obj = { document: doc, window: {} };
  let reloads = 0;
  if (o.ls) {
    const ls = o.ls;
    ctx.localStorage = { getItem: (k: string) => ls[k] ?? null, setItem: (k: string, v: string) => (ls[k] = String(v)) };
    const ss: Record<string, string> = {};
    ctx.sessionStorage = { getItem: (k: string) => ss[k] ?? null, setItem: (k: string, v: string) => (ss[k] = String(v)) };
    ctx.location = { reload: () => reloads++ };
  }
  if (o.tgLang) ctx.window.Telegram = { WebApp: { initDataUnsafe: { user: { language_code: o.tgLang } } } };
  vm.runInNewContext(app('terms.js'), ctx);
  return { Ed: ctx.window.Ed, doc, reloads: () => reloads };
}

test('terms.js: college — таблицы экранов не меняются, заголовок и класс прежние', () => {
  const { Ed, doc } = loadEd();
  Ed.set({ edition: 'college', school_name: 'Мой колледж' });
  const T = { brand: 'Мой колледж', week: 'x', tabs: { groups: 'Мои группы' } };
  const copy = JSON.stringify(T);
  for (const part of ['learn', 'session', 'consent']) Ed.apply(part, T, 'ru');
  Ed.apply('cab', T, 'kk', 'T');
  assert.equal(JSON.stringify(T), copy);
  assert.equal(doc.title, 'Мой колледж');
  assert.equal(doc.documentElement.classList.contains('ed-expert'), false);
});

test('terms.js: expert — замены поверх, вложенные слияются, повторно не применяются, подтаблица кабинета по ключу', () => {
  const { Ed, doc } = loadEd();
  Ed.set({ edition: 'expert', school_name: '  Школа   Анны ' });
  assert.equal(Ed.school, 'Школа Анны');
  assert.equal(doc.title, 'Школа Анны');
  assert.ok(doc.documentElement.classList.contains('ed-expert'));
  const T: Obj = { brand: 'Мой колледж', tabs: { groups: 'Мои группы', roster: 'Студенты', aicheck: 'Проверка ИИ' }, other: 'как было' };
  Ed.apply('cab', T, 'ru', 'T');
  assert.equal(T.brand, 'Школа Анны');
  assert.equal(T.docTitle, 'Школа Анны — кабинет автора курса');
  assert.deepEqual(T.tabs, { groups: 'Мои группы', roster: 'Участники', aicheck: 'Проверка ИИ', progress: 'Прогресс', help: 'Обращения' });
  assert.equal(T.other, 'как было');
  T.brand = 'изменено';
  Ed.apply('cab', T, 'ru', 'T');
  assert.equal(T.brand, 'изменено'); // второй раз — без изменений
  const RT: Obj = { title: 'Отчёт по группе' };
  Ed.apply('cab', RT, 'kk', 'RT');
  assert.equal(RT.title, 'Ағын бойынша есеп');
  assert.equal(RT.unresLine(3), '3 қатысушы');
  const L: Obj = {};
  Ed.apply('learn', L, 'ru');
  assert.equal(L.week(2), 'Модуль 2');
  assert.equal(L.brand, 'Школа Анны');
});

test('terms.js: режим ставится один раз; подписчики вызываются и после', () => {
  const { Ed } = loadEd();
  const seen: string[] = [];
  Ed.on((e: Obj) => seen.push('a:' + e.expert));
  Ed.set({ edition: 'expert', school_name: 'Школа' });
  Ed.set({ edition: 'college', school_name: 'Мой колледж' });
  Ed.on((e: Obj) => seen.push('b:' + e.expert));
  assert.deepEqual(seen, ['a:true', 'b:true']);
  assert.equal(Ed.expert, true);
});

test('terms.js: экран-заглушка — все виды на ru и kk, название школы, один раз', () => {
  for (const lang of ['ru', 'kk']) {
    for (const kind of ['browser', 'link', 'offline', 'cab', 'staff']) {
      const { Ed, doc } = loadEd();
      Ed.set({ edition: 'expert', school_name: 'Школа Анны' });
      Ed.gate(kind, lang);
      Ed.gate(kind, lang);
      assert.equal(doc.nodes.length, 1);
      const g = doc.nodes[0];
      assert.equal(g.id, 'ed-gate');
      assert.equal(g.h1.textContent, 'Школа Анны');
      assert.ok(g.p.textContent.length > 20, `${lang}/${kind}`);
      // Остальное на странице скрыто от экранного диктора (ревью Эльвиры 63174, п. 4); стиль — один раз
      assert.ok(doc.documentElement.classList.contains('ed-gated'));
      assert.equal(doc.head.nodes.filter((n: Obj) => n.id === 'ed-gate-css').length, 1);
      // Сервер ответил позже — заглушку снимаем, страница снова видна
      Ed.ungate();
      assert.equal(doc.nodes.length, 0);
      assert.equal(doc.documentElement.classList.contains('ed-gated'), false);
      assert.match(doc.head.nodes.find((n: Obj) => n.id === 'ed-gate-css').textContent, /html\.ed-gated body>\*:not\(#ed-gate\)\{display:none!important\}/);
    }
  }
});

test('terms.js: русское число — 1 участник, 2 участника, 5/11/12 участников, 21 участник', () => {
  const { Ed } = loadEd();
  Ed.set({ edition: 'expert', school_name: 'Школа' });
  const RT: Obj = {};
  Ed.apply('cab', RT, 'ru', 'RT');
  assert.deepEqual([1, 2, 4, 5, 11, 12, 14, 21, 22, 111].map((n) => RT.unresLine(n)), [
    '1 участник', '2 участника', '4 участника', '5 участников', '11 участников', '12 участников', '14 участников', '21 участник', '22 участника', '111 участников',
  ]);
});

// Каждая замена должна попадать в настоящий ключ экрана (опечатка = замена молча не сработает),
// ru и kk — одни и те же ключи, и в expert не осталось слов колледжа.
const COLLEGE_RU = /студент|колледж|куратор|педагог|преподавател|методист|(^|[^а-яё])групп|(^|[^а-яё])пар[аеуы]([^а-яё]|$)|бланк/i;
const COLLEGE_KK = /студент|колледж|куратор|оқытушы|әдіскер|(^|[^а-яәіңғүұқөһ])топ|бланк/i;
const flat = (o: Obj, pre = ''): [string, string][] =>
  Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === 'object' && !Array.isArray(v) ? flat(v, pre + k + '.') : [[pre + k, typeof v === 'function' ? String(v(3, 4)) : Array.isArray(v) ? v.join(' ') : String(v)]],
  );

test('terms.js: ключи замен есть в экранах, ru = kk, без слов колледжа', () => {
  const { Ed } = loadEd();
  Ed.set({ edition: 'expert', school_name: 'Школа' });
  const screens: Record<string, string> = { learn: 'learn.js', session: 'session.js', consent: 'consent.js', cab: 'teacher.js' };
  const NEW_KEYS = new Set(['docTitle', 'full']); // только в expert (full — ссылка курса заполнена, #114)
  for (const [part, file] of Object.entries(screens)) {
    const src = app(file);
    const p = Ed.TERMS[part];
    const v = typeof p === 'function' ? p('Школа') : p;
    const ru = flat(v.ru),
      kk = flat(v.kk);
    const keys = (x: [string, string][]) => x.map(([k]) => k).sort();
    // kk может заменять больше (у казахского есть свои «ты»-формы), но не меньше ru
    for (const k of keys(ru)) assert.ok(keys(kk).includes(k), `${part}: нет kk для ${k}`);
    for (const [k] of [...ru, ...kk]) {
      const leaf = k.split('.').pop() as string;
      if (NEW_KEYS.has(leaf)) continue;
      assert.match(src, new RegExp(`[{,\\s]${leaf}:`), `${part}: ключа ${k} нет в ${file}`);
    }
    for (const [k, s] of ru) assert.doesNotMatch(s, COLLEGE_RU, `${part}.ru.${k}: ${s}`);
    for (const [k, s] of kk) assert.doesNotMatch(s, COLLEGE_KK, `${part}.kk.${k}: ${s}`);
  }
});

test('название школы без < и > — и на сервере, и на экране (оно попадает в разметку)', async () => {
  await withEnv({ EDITION: 'expert', SCHOOL_NAME: 'Школа <img src=x onerror=alert(1)>' }, async () => {
    const res = await route(new Request('http://localhost/api/edition'));
    const info = (await res.json()) as Obj;
    assert.equal(info.school_name, 'Школа img src=x onerror=alert(1)');
  });
  const { Ed } = loadEd();
  Ed.set({ edition: 'expert', school_name: 'Школа <b>Анны</b>' });
  assert.equal(Ed.school, 'Школа bАнны/b');
});

test('правила тьютора: «$» в названии курса не раскрывается как шаблон замены', async () => {
  for (const ed of [undefined, 'expert']) {
    await withEnv({ EDITION: ed }, () => {
      const r = rules("Цены $' и $& и $$", 'ru');
      assert.ok(r.includes("Цены $' и $& и $$"), String(ed));
      assert.ok(!r.includes('\u0000'));
    });
  }
});

test('GET /api/edition: без входа и без базы; college по умолчанию, expert — название школы', async () => {
  await withEnv({ EDITION: undefined, DATABASE_URL: undefined }, async () => {
    const res = await route(new Request('http://localhost/api/edition'));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { edition: 'college', school_name: 'Мой колледж' });
  });
  await withEnv({ EDITION: 'expert', SCHOOL_NAME: 'Школа Анны', DATABASE_URL: undefined }, async () => {
    const res = await route(new Request('http://localhost/api/edition'));
    assert.deepEqual(await res.json(), { edition: 'expert', school_name: 'Школа Анны' });
  });
});

test('pupilWords: college — дословно; expert — участник и автор курса, падежи, не трогает другие слова', async () => {
  const s = 'Студент спросил. Ответь студенту, похвали студента, рядом со студентом, о студенте. Решение педагога; педагог помог. Педагог — так. Студентам и студентка — как есть.';
  await withEnv({ EDITION: undefined }, () => assert.equal(pupilWords(s), s));
  await withEnv({ EDITION: 'expert' }, () =>
    assert.equal(
      pupilWords(s),
      'Участник спросил. Ответь участнику, похвали участника, рядом с участником, об участнике. Решение автора курса; автор курса помог. Автор курса — так. Студентам и студентка — как есть.',
    ),
  );
});

test('правила тьютора: в expert нет «студент» и «педагог», в college — прежние слова', async () => {
  await withEnv({ EDITION: 'expert' }, () => {
    for (const lang of ['ru', 'kk'] as const) {
      const r = rules('python', lang);
      assert.doesNotMatch(r, /студент|педагог/i);
    }
  });
  await withEnv({ EDITION: undefined }, () => assert.match(rules('python', 'ru'), /студент/i));
});

test('terms.js: казахский в expert не показываем — переключатель скрыт, язык русский (решение Светланы 04.12)', () => {
  // Стиль скрытия — только при классе ed-expert (college не задет)
  const { doc } = loadEd();
  assert.ok(doc.head.nodes.some((n: Obj) => /html\.ed-expert \.lang-switch,html\.ed-expert \.role-lang\{display:none!important\}/.test(n.textContent)));

  // Первый вход в expert с казахским Telegram: русский сохранён, страница открывается заново один раз
  const ls: Record<string, string> = {};
  const a = loadEd({ ls, tgLang: 'kk' });
  a.Ed.set({ edition: 'expert', school_name: 'Школа' });
  assert.deepEqual([ls['my-college-lang'], ls['my-college-ed'], a.reloads()], ['ru', 'expert', 1]);
  // Следующее открытие: режим известен с прошлого раза — русский сразу, без перезагрузки
  ls['my-college-lang'] = 'kk';
  const b = loadEd({ ls, tgLang: 'kk' });
  assert.deepEqual([ls['my-college-lang'], b.doc.documentElement.lang], ['ru', 'ru']);
  assert.ok(b.doc.documentElement.classList.contains('ed-expert')); // переключатель скрыт сразу, до ответа сервера
  b.Ed.set({ edition: 'expert', school_name: 'Школа' });
  assert.equal(b.reloads(), 0);

  // College: казахский как был
  const lc: Record<string, string> = { 'my-college-lang': 'kk' };
  const c = loadEd({ ls: lc, tgLang: 'kk' });
  c.Ed.set({ edition: 'college' });
  assert.deepEqual([lc['my-college-lang'], lc['my-college-ed'], c.reloads()], ['kk', 'college', 0]);

  // Русский уже выбран — expert без перезагрузки
  const lr: Record<string, string> = { 'my-college-lang': 'ru' };
  const d = loadEd({ ls: lr, tgLang: 'kk' });
  d.Ed.set({ edition: 'expert', school_name: 'Школа' });
  assert.equal(d.reloads(), 0);
});

test('terms.js: заглушка с причиной — «срок ссылки истёк» внутри заглушки, а не в скрытой плашке (ревью Эльвиры 63182)', () => {
  const { Ed, doc } = loadEd();
  Ed.set({ edition: 'expert', school_name: 'Школа Анны' });
  Ed.gate('link', 'ru', 'Срок ссылки истёк. Попросите у автора курса новую.');
  assert.equal(doc.nodes[0].p.textContent, 'Срок ссылки истёк. Попросите у автора курса новую.');
  const s: Obj = {};
  Ed.apply('session', s, 'ru');
  assert.match(s.full, /^По этой ссылке уже вошло столько участников/);
});

// 05.12 вычитка надписей эксперта (корректор + Света): без длинных тире, без «Лук», без «Подсказка 1 из 1»
test('expert: надписи урока на русском без длинного тире, тир называется «Тир», одна подсказка — просто «Подсказка»', () => {
  const ru = loadEd().Ed.TERMS.learn('Школа').ru as Obj;
  const show = (v: unknown) => (typeof v === 'function' ? (v as (...a: number[]) => unknown)(1, 2) : v);
  for (const [k, v] of Object.entries(ru)) {
    const s = show(v);
    if (typeof s === 'string') assert.ok(!s.includes(' — '), `длинное тире в ${k}: ${s}`);
  }
  assert.equal(ru.hint(1, 1), 'Подсказка');
  assert.equal(ru.hint(1, 2), 'Подсказка 1 из 2');
  assert.match(app('learn.js'), /lukName:n=>`🎯 Тир: \$\{n\}/);
  assert.match(app('teacher.js'), /luk:n=>`Тир: \$\{n\}/);
  assert.doesNotMatch(app('terms.js'), /#21614c/i); // заглушка эксперта в фирменных цветах
});

test('финал как в закрытой (63712): «Моя тема» с пьедестала с баллами, ниже «Почему она» без повтора темы (только первый вопрос после пьедестала)', () => {
  const js = app('learn.js');
  const at = js.indexOf('function resultHtml(){');
  let i = js.indexOf('{', at), depth = 0;
  for (; i < js.length; i++) { if (js[i] === '{') depth++; else if (js[i] === '}' && --depth === 0) break; }
  const steps = [
    { id: 'pod', answer_type: 'podium' },
    { id: 'q1', answer_type: 'open', title: 'Вопрос 1', result_label: 'Моя тема и почему она' },
    { id: 'q2', answer_type: 'open', title: 'Вопрос 2', result_label: 'Что показала оценка' },
  ];
  const run = (notebook: Obj, list: Obj[] = steps) => {
    const ctx: Obj = {
      S: { lesson: { steps: list }, notebook },
      T: { resTitle: 'Ваш результат в тетради', resTopic: 'Моя тема', resWhy: 'Почему она', resTopics: 'Ваши темы', resReady: 'Готовность', resReadyYes: 'твёрдое «да»', resPts: (n: number, m: number) => `${n} из ${m} баллов` },
      esc: (x: string) => String(x).replace(/</g, '&lt;'),
      kOf: (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase(),
      rowsFor: () => ({ max: 40, rows: [{ topic: 'Автоворонка продаж', sum: 36 }] }),
    };
    vm.runInNewContext(js.slice(at, i + 1) + ';out=resultHtml()', ctx);
    return String(ctx.out).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
  };
  // в конце «Готовность: твёрдое «да»» (тема с пьедестала есть) и «Ваши темы» с суммой, как в SCREENS.final закрытой (п. 8а генпрогона 06.12)
  // первая строка ответа — та же тема, дальше через перенос уточнение «почему»
  assert.equal(
    run({ pod: { topic: 'Автоворонка продаж' }, q1: 'Автоворонка продаж, 36 из 40\nС этим чаще всего приходят клиенты.', q2: 'Автоплатежи ниже.' }),
    '|Ваш результат в тетради|Моя тема|Автоворонка продаж, 36 из 40 баллов|Почему она|С этим чаще всего приходят клиенты.|Что показала оценка|Автоплатежи ниже.|Готовность|твёрдое «да»|Ваши темы|Автоворонка продаж 36|',
  );
  // уточнения ещё нет — тема одна строка, без повтора
  assert.equal(run({ pod: { topic: 'Автоворонка продаж' }, q1: 'автоворонка продаж' }), '|Ваш результат в тетради|Моя тема|Автоворонка продаж, 36 из 40 баллов|Готовность|твёрдое «да»|Ваши темы|Автоворонка продаж 36|');
  // ответ не про тему — показываем как есть, со своей подписью
  assert.equal(
    run({ pod: { topic: 'Автоворонка продаж' }, q1: 'Ещё думаю\nПотому что сложно' }),
    '|Ваш результат в тетради|Моя тема|Автоворонка продаж, 36 из 40 баллов|Моя тема и почему она|Ещё думаю\nПотому что сложно|Готовность|твёрдое «да»|Ваши темы|Автоворонка продаж 36|',
  );
  // первая строка начинается с темы, но это не сама тема — ответ не пропадает
  assert.equal(
    run({ pod: { topic: 'Йога' }, q1: 'Йога набрала больше всех баллов\nПотому что люблю' }),
    '|Ваш результат в тетради|Моя тема|Йога|Моя тема и почему она|Йога набрала больше всех баллов\nПотому что люблю|Готовность|твёрдое «да»|Ваши темы|Автоворонка продаж 36|',
  );
  // правило — только для первого вопроса после пьедестала и один раз: второй такой же ответ и вопрос до пьедестала — как есть
  const around = [{ id: 'q0', answer_type: 'open', title: 'До пьедестала' }, ...steps, { id: 'q3', answer_type: 'open', title: 'Ещё вопрос' }];
  assert.equal(
    run({ q0: 'Йога\nРаньше', pod: { topic: 'Йога' }, q1: 'Йога, 30 из 40\nНравится', q3: 'Йога\nЕщё раз' }, around),
    '|Ваш результат в тетради|До пьедестала|Йога\nРаньше|Моя тема|Йога|Почему она|Нравится|Ещё вопрос|Йога\nЕщё раз|Готовность|твёрдое «да»|Ваши темы|Автоворонка продаж 36|',
  );
});
