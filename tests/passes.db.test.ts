// Прошлые проходы в «Моей тетради» (эксперт, 021, решение Светланы 07.12): «Пройти урок / курс заново» не теряет
// ответы — тетрадь показывает текущие, а ниже «Проход 1», «Проход 2». На настоящем Postgres.
// Запускается, только если задан TEST_DATABASE_URL (в CI — чистая база в контейнере).
// Никогда не указывайте здесь рабочую базу: тест создаёт свой курс, поток, уроки и людей. Имена и ответы выдуманные.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { EXPERT_CONSENT_VERSION } from '../api/_lib/profile';
import { pastPasses } from '../api/_lib/restarts';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = Date.now().toString(36);
const SUBJECT = `pas-${run}`;
const wasEdition = process.env.EDITION;
let nextTg = 7_950_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;
let streamId = '';
const ids: Record<string, string> = {};

const open = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: `Задание, ${id}`, prompt: 'Ваш ответ?', answer_type: 'open', hints: [], ...extra });
const shot = (id: string) => ({ id, title: 'Выстрел', prompt: 'Куда?', answer_type: 'choice', options: ['да', 'нет'], expected: 0, hints: [], game: 'luk' });
const lessonOf = (slug: string, title: string, order: number, steps: unknown[]) =>
  ({ subject: SUBJECT, slug, title, skill: 'Навык', minutes: 5, story: 'Зачем.', status: 'approved', order, steps });

async function lesson(key: string, content: Record<string, unknown>, version = 1) {
  const [{ id }] = await db()<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values (${SUBJECT}, ${content.slug as string}, ${content.title as string}, ${version}, ${db().json(content as never)}, 'ru', true)
    returning id`;
  ids[key] = id;
}

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  process.env.EDITION = 'expert';
  const sql = db();
  await sql`insert into subjects (id, title) values (${SUBJECT}, 'Курс проходов тест')`;
  [{ id: streamId }] = await sql<{ id: string }[]>`insert into groups (title) values ('Поток проходов тест') returning id`;
  const [{ id: authorId }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, birth_year, role)
    values (${++nextTg}, 'Автор Проходов', 'roster', 1985, 'teacher') returning id`;
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${authorId}, ${streamId}, 'teacher', ${SUBJECT})`;
  await lesson('a', lessonOf(`01-a-${run}`, 'Практика 1', 1, [shot('l1'), open('q1', { result_label: 'Моя тема' }), open('q2')]));
  await lesson('b', lessonOf(`02-b-${run}`, 'Практика 2', 2, [open('q1')]));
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
  const res = await route(new Request(`http://localhost${path}`, {
    method,
    headers: { 'x-telegram-init-data': initData(tg), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  return { status: res.status, body: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}
async function participant() {
  const sql = db();
  const tg = ++nextTg;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, role)
    values (${tg}, 'Луговая Анна', 'self', 'student') returning id`;
  await sql`insert into group_members (group_id, user_id, role) values (${streamId}, ${id}, 'student')`;
  await sql`insert into consents (user_id, telegram_user_id, kind, doc_version, granted_via)
            values (${id}, ${tg}, 'personal_data', ${EXPERT_CONSENT_VERSION}, 'telegram')`;
  return { id, tg };
}
let req = 0;
const answer = async (tg: number, key: string, step: string, a: unknown) => {
  const r = await call('POST', '/api/answer', tg, { lesson_id: ids[key], step_id: step, answer: a, hints_used: 0, request_id: `ps-${run}-${++req}` });
  assert.equal(r.status, 200, JSON.stringify(r.body));
};
const restart = async (tg: number, body: unknown) => assert.equal((await call('POST', '/api/restart', tg, body)).status, 200);
const nbOf = async (tg: number, key: string) => {
  const r = await call('GET', '/api/notebook', tg);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.lessons.find((l: { id: string }) => l.id === ids[key]);
};
const shape = (ps: { pass: number; notebook: unknown }[] | undefined) => (ps ?? []).map((p) => [p.pass, p.notebook]);

test('урок заново: прошлые ответы — «Проход 1» в тетради, текущие пусты; второй сброс — «Проход 2»', opts, async () => {
  const p = await participant();
  await answer(p.tg, 'a', 'l1', 0);
  await answer(p.tg, 'a', 'q1', 'Сон и тревожность у взрослых');
  await answer(p.tg, 'a', 'q2', 'Первая версия');
  await answer(p.tg, 'a', 'q2', 'Вторая версия'); // в тетради — последний ответ шага
  await answer(p.tg, 'b', 'q1', 'Путь клиента');

  await restart(p.tg, { lesson_id: ids.a });
  let a = await nbOf(p.tg, 'a');
  assert.deepEqual(a.notebook, {});
  assert.deepEqual(shape(a.passes), [[1, { q1: 'Сон и тревожность у взрослых', q2: 'Вторая версия' }]]); // выстрел «Лука» в тетрадь не идёт
  const b = await nbOf(p.tg, 'b');
  assert.deepEqual(b.notebook, { q1: 'Путь клиента' }); // другой урок не тронут
  assert.equal(b.passes, undefined);
  // и в самом уроке: тетрадь пуста, прошлый проход рядом
  const one = await call('GET', `/api/lessons/${ids.a}`, p.tg);
  assert.deepEqual(one.body.notebook, {});
  assert.deepEqual(shape(one.body.passes), [[1, { q1: 'Сон и тревожность у взрослых', q2: 'Вторая версия' }]]);
  assert.ok(!Number.isNaN(Date.parse(one.body.passes[0].at)));

  // второй проход: ответил только на q1 — «Проход 2» без q2
  await answer(p.tg, 'a', 'q1', 'Бессонные ночи у взрослых');
  a = await nbOf(p.tg, 'a');
  assert.deepEqual(a.notebook, { q1: 'Бессонные ночи у взрослых' });
  await restart(p.tg, { lesson_id: ids.a });
  a = await nbOf(p.tg, 'a');
  assert.deepEqual(a.notebook, {});
  assert.deepEqual(shape(a.passes), [
    [1, { q1: 'Сон и тревожность у взрослых', q2: 'Вторая версия' }],
    [2, { q1: 'Бессонные ночи у взрослых' }],
  ]);

  // сброс без ответов — нового прохода нет
  await restart(p.tg, { lesson_id: ids.a });
  assert.equal((await nbOf(p.tg, 'a')).passes.length, 2);
});

test('курс заново: прошлый проход у каждого урока со своим номером', opts, async () => {
  const p = await participant();
  await answer(p.tg, 'a', 'q1', 'Тревожность у взрослых');
  await restart(p.tg, { lesson_id: ids.a }); // у урока A уже есть «Проход 1»
  await answer(p.tg, 'a', 'q1', 'Тревожность по ночам');
  await answer(p.tg, 'b', 'q1', 'Стресс на работе');
  await restart(p.tg, { subject: SUBJECT });
  assert.deepEqual(shape((await nbOf(p.tg, 'a')).passes), [[1, { q1: 'Тревожность у взрослых' }], [2, { q1: 'Тревожность по ночам' }]]);
  assert.deepEqual(shape((await nbOf(p.tg, 'b')).passes), [[1, { q1: 'Стресс на работе' }]]);
});

test('прошлые проходы хранятся по уроку (subject и slug), а не по версии: новая версия их не теряет', opts, async () => {
  const p = await participant();
  await answer(p.tg, 'a', 'q1', 'До новой версии');
  await restart(p.tg, { lesson_id: ids.a });
  const rows = await pastPasses(db(), p.id, SUBJECT, `01-a-${run}`, ['q1', 'q2']);
  assert.deepEqual(rows.map((r) => [r.pass, r.rows.map((x) => x.step_id)]), [[1, ['q1']]]);
});

test('только свои: чужой участник прошлых проходов не видит', opts, async () => {
  const p = await participant();
  const q = await participant();
  await answer(p.tg, 'a', 'q1', 'Ответ Анны');
  await restart(p.tg, { lesson_id: ids.a });
  assert.equal((await nbOf(q.tg, 'a')).passes, undefined);
  assert.equal((await call('GET', `/api/lessons/${ids.a}`, q.tg)).body.passes, undefined);
  assert.equal((await nbOf(p.tg, 'a')).passes.length, 1);
});

test('до миграции 021: сброс удаляет ответы, как раньше; тетрадь без прошлых проходов', opts, async () => {
  const p = await participant();
  await answer(p.tg, 'a', 'q1', 'Без архива');
  const sql = db();
  await sql`alter table lesson_pass_answers rename to lesson_pass_answers_off`;
  try {
    await restart(p.tg, { lesson_id: ids.a });
    const a = await nbOf(p.tg, 'a');
    assert.deepEqual(a.notebook, {});
    assert.equal(a.passes, undefined);
    assert.deepEqual(await pastPasses(sql, p.id, SUBJECT, `01-a-${run}`, ['q1']), []);
  } finally {
    await sql`alter table lesson_pass_answers_off rename to lesson_pass_answers`;
  }
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from lesson_pass_answers where user_id = ${p.id}`;
  assert.equal(n, 0); // копии нет
  assert.equal((await nbOf(p.tg, 'a')).passes, undefined);
});

test('колледж: прошлых проходов в тетради нет (сброса там нет)', opts, async () => {
  const p = await participant();
  await answer(p.tg, 'a', 'q1', 'Ответ');
  await restart(p.tg, { lesson_id: ids.a });
  process.env.EDITION = 'college';
  try {
    const r = await call('GET', `/api/lessons/${ids.a}`, p.tg);
    assert.equal(r.body.passes, undefined);
  } finally {
    process.env.EDITION = 'expert';
  }
});
