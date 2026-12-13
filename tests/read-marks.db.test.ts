// Курс чтения: ошибки тренировки (Drill) и «↻ Повторить» на карте курса берутся с сервера, а не из телефона (PR 3, 11.12).
// На настоящем Postgres. Запускается, только если задан TEST_DATABASE_URL (в CI — чистая база в контейнере).
// Никогда не указывайте здесь рабочую базу: тест создаёт свой предмет, поток, урок и людей. Имена и слова выдуманные.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { drillMisses, REPEAT_AT, type Step } from '../api/_lib/lessons';
import { EXPERT_CONSENT_VERSION } from '../api/_lib/profile';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = Date.now().toString(36);
const SUBJECT = `marks-${run}`;
const wasEdition = process.env.EDITION;
let nextTg = 7_900_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;
let streamId = '';
let lessonId = '';
let authorTg = 0;

const card = (text: string) => ({ text });
const readStep = (id: string, read: Record<string, unknown>) => ({ id, title: `Шаг ${id}`, prompt: 'Прочитайте вслух', answer_type: 'read', read });
// два счётных шага (3 + 2 карточки) и один несчётный: ошибки несчётного в итог не идут
const content = {
  subject: SUBJECT,
  slug: `01-marks-${run}`,
  title: 'Урок отметок',
  order: 1,
  win: { sounds: 2, say: 'Готово.', shaky: 'Повторите завтра.' },
  steps: [
    readStep('w1', { mode: 'word', items: [card('ob'), card('bo')] }),
    readStep('d1', { mode: 'word', count: true, items: [card('ob'), card('bo'), card('bob')] }),
    readStep('d2', { mode: 'word', count: true, items: [card('obo'), card('bob')] }),
  ],
};

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  process.env.EDITION = 'expert';
  const sql = db();
  await sql`insert into subjects (id, title) values (${SUBJECT}, 'Курс отметок тест')`;
  [{ id: streamId }] = await sql<{ id: string }[]>`insert into groups (title) values ('Поток отметок тест') returning id`;
  // курс потока задаёт автор (staff_assignments), как в course-map.db.test.ts
  const [{ id: authorId }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, birth_year, role)
    values (${(authorTg = ++nextTg)}, 'Автор Отметкин', 'roster', 1985, 'teacher') returning id`;
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${authorId}, ${streamId}, 'teacher', ${SUBJECT})`;
  [{ id: lessonId }] = await sql<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values (${SUBJECT}, ${content.slug}, ${content.title}, 1, ${sql.json(content as never)}, 'ru', true) returning id`;
});

after(async () => {
  if (wasEdition === undefined) delete process.env.EDITION;
  else process.env.EDITION = wasEdition;
  if (url) await closeDb();
});

function initData(telegramId: number): string {
  const fields = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: telegramId, first_name: 'Тест' }) };
  return new URLSearchParams({ ...fields, hash: signInitData(fields, BOT_TOKEN) }).toString();
}
async function call(method: string, path: string, tg: number, body?: unknown) {
  const res = await route(
    new Request(`http://localhost${path}`, {
      method,
      headers: { 'x-telegram-init-data': initData(tg), 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  return { status: res.status, body: (await res.json()) as any };
}
async function participant() {
  const sql = db();
  const tg = ++nextTg;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, role)
    values (${tg}, 'Звонкая Ольга', 'self', 'student') returning id`;
  await sql`insert into group_members (group_id, user_id, role) values (${streamId}, ${id}, 'student')`;
  await sql`insert into consents (user_id, telegram_user_id, kind, doc_version, granted_via)
            values (${id}, ${tg}, 'personal_data', ${EXPERT_CONSENT_VERSION}, 'telegram')`;
  return tg;
}
let req = 0;
const mark = async (tg: number, step: string, ok: boolean[]) => {
  const r = await call('POST', '/api/answer', tg, { lesson_id: lessonId, step_id: step, answer: { ok }, hints_used: 0, request_id: `rm-${run}-${++req}` });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};
const mine = async (tg: number) => (await call('GET', '/api/lessons', tg)).body.lessons.find((l: any) => l.id === lessonId);

test('drillMisses: только счётные шаги, последние отметки; не все пройдены — null', () => {
  const steps = content.steps as unknown as Step[];
  assert.equal(drillMisses(steps, { w1: [false, false], d1: [false, true, false], d2: [false, true] }), 3);
  assert.equal(drillMisses(steps, { d1: [true, true, true] }), null); // d2 ещё не пройден
  assert.equal(drillMisses(steps, { d1: [true, true], d2: [true, true] }), null); // отметок меньше, чем карточек
  assert.equal(drillMisses([steps[0]], { w1: [false, false] }), null); // счётных шагов нет
  assert.equal(REPEAT_AT, 3);
});

test('3 ошибки в тренировке: урок пройден — repeat в списке, отметки в уроке (read_ok) переживают перезагрузку', opts, async () => {
  const tg = await participant();
  await mark(tg, 'w1', [false, false]);
  await mark(tg, 'd1', [false, true, false]);
  const half = await mine(tg);
  assert.equal('repeat' in half, false); // урок не пройден
  const last = await mark(tg, 'd2', [false, true]);
  assert.ok(last.progress.completed_at);
  assert.equal((await mine(tg)).repeat, true);
  const l = await call('GET', `/api/lessons/${lessonId}`, tg);
  assert.deepEqual(l.body.read_ok, { w1: [false, false], d1: [false, true, false], d2: [false, true] });
});

test('2 ошибки — без repeat; считается последняя серия шага', opts, async () => {
  const tg = await participant();
  await mark(tg, 'w1', [false, false]); // несчётный шаг: его ошибки не в счёт
  await mark(tg, 'd1', [false, true, true]);
  await mark(tg, 'd2', [false, true]);
  assert.equal('repeat' in (await mine(tg)), false);
  await mark(tg, 'd1', [false, false, false]); // серия заново — берётся последняя: 3 + 1 = 4
  assert.equal((await mine(tg)).repeat, true);
  assert.deepEqual((await call('GET', `/api/lessons/${lessonId}`, tg)).body.read_ok.d1, [false, false, false]);
});

test('«Пройти урок заново» убирает отметки и repeat', opts, async () => {
  const tg = await participant();
  await mark(tg, 'w1', [true, true]);
  await mark(tg, 'd1', [false, false, false]);
  await mark(tg, 'd2', [true, true]);
  assert.equal((await mine(tg)).repeat, true);
  const r = await call('POST', '/api/restart', tg, { lesson_id: lessonId });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal('repeat' in (await mine(tg)), false);
  assert.equal('read_ok' in (await call('GET', `/api/lessons/${lessonId}`, tg)).body, false);
});

test('кабинет автора: «Трудное» — отметки «Ошибся» по тексту карточки во всех шагах, со знаком последней отметки', opts, async () => {
  const tg = await participant();
  const [{ id }] = await db()<{ id: string }[]>`select id from users where telegram_user_id = ${tg}`;
  const calm = await participant(); // без ошибок — поля hard нет
  await mark(calm, 'w1', [true, true]);
  await mark(tg, 'w1', [false, true]); // ob ×1
  await mark(tg, 'd1', [false, true, false]); // ob ×2, bob ×1
  await mark(tg, 'd2', [true, true]); // bob в последний раз верно, obo без ошибок
  const r = await call('GET', `/api/curator/progress?group_id=${streamId}`, authorTg);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const me = r.body.students.find((s: any) => s.id === id);
  assert.deepEqual(me.hard, [{ text: 'ob', n: 2, ok: false }, { text: 'bob', n: 1, ok: true }]);
  const [{ id: calmId }] = await db()<{ id: string }[]>`select id from users where telegram_user_id = ${calm}`;
  assert.equal('hard' in r.body.students.find((s: any) => s.id === calmId), false);
  // участнику в кабинет не попасть
  assert.equal((await call('GET', `/api/curator/progress?group_id=${streamId}`, tg)).status, 403);
});

test('«Что далось вам сложнее всего»: итог серии — попытка шага с only; read_ok — новые отметки, «Трудное» не считает старую ошибку второй раз', opts, async () => {
  const tg = await participant();
  const [{ id }] = await db()<{ id: string }[]>`select id from users where telegram_user_id = ${tg}`;
  await mark(tg, 'w1', [true, true]);
  await mark(tg, 'd1', [false, true, false]); // ob ×1, bob ×1
  await mark(tg, 'd2', [true, true]);
  // в серии читали только bob (карточка 2) — верно; ob (карточка 0) не читали, его «Ошибся» перенесено
  const x = async (ok: boolean[], only: unknown) =>
    call('POST', '/api/answer', tg, { lesson_id: lessonId, step_id: 'd1', answer: { ok, only }, hints_used: 0, request_id: `rm-${run}-${++req}` });
  const r = await x([false, true, true], [2]);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.progress.completed_at); // урок по-прежнему пройден
  assert.deepEqual((await call('GET', `/api/lessons/${lessonId}`, tg)).body.read_ok.d1, [false, true, true]);
  const me = async () => (await call('GET', `/api/curator/progress?group_id=${streamId}`, authorTg)).body.students.find((s: any) => s.id === id);
  assert.deepEqual((await me()).hard, [{ text: 'ob', n: 1, ok: false }, { text: 'bob', n: 1, ok: true }]); // без only было бы ob ×2
  // снова «Ошибся» на ob — новая ошибка в счёт
  assert.equal((await x([false, true, true], [0])).status, 200);
  assert.deepEqual((await me()).hard, [{ text: 'ob', n: 2, ok: false }, { text: 'bob', n: 1, ok: true }]);
  for (const bad of [[], [3], [0, 0], ['0'], 1.5, 'все']) assert.equal((await x([true, true, true], bad)).status, 400, JSON.stringify(bad));
});

test('колледж: ни repeat, ни read_ok', opts, async () => {
  const tg = await participant();
  await mark(tg, 'w1', [true, true]);
  await mark(tg, 'd1', [false, false, false]);
  await mark(tg, 'd2', [true, true]);
  process.env.EDITION = 'college';
  try {
    const l = (await call('GET', '/api/lessons', tg)).body.lessons.find((x: any) => x.id === lessonId);
    if (l) assert.equal('repeat' in l, false);
    assert.equal('read_ok' in (await call('GET', `/api/lessons/${lessonId}`, tg)).body, false);
  } finally {
    process.env.EDITION = 'expert';
  }
});
