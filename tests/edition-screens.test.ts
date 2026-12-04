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
function loadEd(): { Ed: Obj; doc: Obj } {
  const nodes: Obj[] = [];
  const el = () => {
    const e: Obj = { style: {}, attrs: {}, children: [] as Obj[], textContent: '', innerHTML: '' };
    e.setAttribute = (k: string, v: string) => (e.attrs[k] = v);
    e.querySelector = (sel: string) => (e[sel] ??= { textContent: '' });
    return e;
  };
  const cls = new Set<string>();
  const heads: Obj[] = [];
  const doc: Obj = {
    title: 'Мой колледж',
    documentElement: { style: {}, classList: { add: (c: string) => cls.add(c), remove: (c: string) => cls.delete(c), contains: (c: string) => cls.has(c) } },
    head: { appendChild: (n: Obj) => heads.push(n), nodes: heads },
    body: { appendChild: (n: Obj) => nodes.push(n) },
    createElement: el,
    getElementById: (id: string) => [...nodes, ...heads].find((n) => n.id === id) ?? null,
    addEventListener: () => undefined,
    nodes,
  };
  const ctx: Obj = { document: doc, window: {} };
  vm.runInNewContext(app('terms.js'), ctx);
  return { Ed: ctx.window.Ed, doc };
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
      assert.deepEqual(doc.head.nodes.map((n: Obj) => n.id), ['ed-gate-css']);
      assert.match(doc.head.nodes[0].textContent, /html\.ed-gated body>\*:not\(#ed-gate\)\{display:none!important\}/);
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
  const NEW_KEYS = new Set(['docTitle']); // только в expert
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
      'Участник спросил. Ответь участнику, похвали участника, рядом с участником, о участнике. Решение автора курса; автор курса помог. Автор курса — так. Студентам и студентка — как есть.',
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

test('roster-import.js: год рождения — у эксперта с 1920, в колледже с 1950 (как на сервере)', () => {
  for (const [expert, birth] of [[false, null], [true, { year: 1940 }]] as const) {
    const w: Obj = { Ed: { expert } };
    vm.runInNewContext(app('roster-import.js'), { window: w, document: {}, console });
    const [row] = w.RosterImport.parseText('Ахметова Роза 1940');
    assert.equal(row.name, 'Ахметова Роза');
    assert.equal(JSON.stringify(row.birth), JSON.stringify(birth)); // объект из vm — сравниваем по значению
  }
});
