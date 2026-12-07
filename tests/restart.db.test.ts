// «Пройти урок заново» и «Пройти курс заново» (эксперт, план 07.12, п. 17; как в Спринте Обучалки) на настоящем Postgres.
// Запускается, только если задан TEST_DATABASE_URL (в CI — чистая база в контейнере).
// Никогда не указывайте здесь рабочую базу: тест создаёт свой курс, поток, уроки и людей. Имена выдуманные.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { HttpError } from '../api/_lib/http';
import { EXPERT_CONSENT_VERSION } from '../api/_lib/profile';
import { restartDays, restartLessons, withRestarts } from '../api/_lib/restarts';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = Date.now().toString(36);
const SUBJECT = `rst-${run}`;
const OTHER = `rst2-${run}`;
const wasEdition = process.env.EDITION;
let nextTg = 7_900_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;
let streamId = '';
const ids: Record<string, string> = {};

// Урок из двух шагов-выборов (верные ответы 0 и 1): пройти урок = ответить верно на s1 и s2
const python = JSON.parse(readFileSync(resolve(__dirname, '..', '..', 'content', 'python/01-skidka-v-kafe.json'), 'utf8')) as Record<string, unknown>;
const { week: _week, order: _order, ...base } = python;
const twoSteps = (subject: string, slug: string, extra: Record<string, unknown>) => ({
  ...base,
  subject,
  slug,
  steps: (python.steps as unknown[]).slice(0, 2),
  ...extra,
});

async function lesson(key: string, content: Record<string, unknown>) {
  const [{ id }] = await db()<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values (${content.subject as string}, ${content.slug as string}, ${content.title as string}, 1, ${db().json(content as never)}, 'ru', true)
    returning id`;
  ids[key] = id;
}

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  process.env.EDITION = 'expert';
  const sql = db();
  await sql`insert into subjects (id, title) values (${SUBJECT}, 'Курс сброса тест'), (${OTHER}, 'Чужой курс тест')`;
  [{ id: streamId }] = await sql<{ id: string }[]>`insert into groups (title) values ('Поток сброса тест') returning id`;
  const [{ id: authorId }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, birth_year, role)
    values (${++nextTg}, 'Автор Сбросов', 'roster', 1985, 'teacher') returning id`;
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${authorId}, ${streamId}, 'teacher', ${SUBJECT})`;
  await lesson('a', twoSteps(SUBJECT, `01-a-${run}`, { title: 'Знакомство', order: 1 }));
  await lesson('b', twoSteps(SUBJECT, `02-b-${run}`, { title: 'Практика 1', order: 2 }));
  await lesson('x', twoSteps(OTHER, `01-x-${run}`, { title: 'Чужой урок', order: 1 }));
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
  return { status: res.status, body: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}
async function participant() {
  const sql = db();
  const tg = ++nextTg;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, role)
    values (${tg}, 'Лесная Ирина', 'self', 'student') returning id`;
  await sql`insert into group_members (group_id, user_id, role) values (${streamId}, ${id}, 'student')`;
  await sql`insert into consents (user_id, telegram_user_id, kind, doc_version, granted_via)
            values (${id}, ${tg}, 'personal_data', ${EXPERT_CONSENT_VERSION}, 'telegram')`;
  return { id, tg };
}
let req = 0;
const answer = (tg: number, lessonId: string, step: string, a: unknown) =>
  call('POST', '/api/answer', tg, { lesson_id: lessonId, step_id: step, answer: a, hints_used: 0, request_id: `r-${run}-${++req}` });
async function pass(tg: number, lessonId: string) {
  assert.equal((await answer(tg, lessonId, 's1', 0)).body.correct, true);
  const r = await answer(tg, lessonId, 's2', 1);
  assert.ok(r.body.progress.completed_at, JSON.stringify(r.body));
}
const mine = async (tg: number) => {
  const r = await call('GET', '/api/lessons', tg);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { stats: r.body.stats, by: (id: string) => r.body.lessons.find((l: { id: string }) => l.id === id) };
};
const count = async (table: 'attempts' | 'progress', userId: string) =>
  (await db()<{ n: number }[]>`select count(*)::int as n from ${db()(table)} where user_id = ${userId}`)[0].n;
// Сдвинуть попытки участника по уроку на n дней назад (дни занятий для серии)
const shift = (userId: string, lessonId: string, days: number) =>
  db()`update attempts set created_at = created_at - make_interval(days => ${days}) where user_id = ${userId} and lesson_id = ${lessonId}`;

test('урок заново: ответы, звёзды, медаль и тетрадь урока пусты, другой урок цел; серия дней та же', opts, async () => {
  const p = await participant();
  await pass(p.tg, ids.a);
  await pass(p.tg, ids.b);
  const was = await mine(p.tg);
  assert.ok(was.by(ids.a).progress.medal);
  assert.equal(was.stats.streak_days, 1);

  const r = await call('POST', '/api/restart', p.tg, { lesson_id: ids.a });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const now = await mine(p.tg);
  assert.equal(now.by(ids.a).progress, null); // «Начать», без медали
  assert.ok(now.by(ids.b).progress.completed_at); // второй урок не тронут
  assert.deepEqual(now.stats, was.stats); // серия — дни подряд, а не ответы
  const one = await call('GET', `/api/lessons/${ids.a}`, p.tg);
  assert.equal(one.body.progress, null);
  assert.deepEqual(one.body.notebook, {});
  assert.deepEqual(one.body.last_attempts, {});

  // урок проходится заново: первый ответ снова «с первой попытки», 3 звезды
  const again = await answer(p.tg, ids.a, 's1', 0);
  assert.equal(again.body.correct, true);
  assert.equal(again.body.progress.stars.s1, 3);
  assert.equal(again.body.progress.completed_at, null);
});

test('курс заново: «медалей 0 из N» — пусто во всех уроках курса; серия из прошлых дней сохраняется', opts, async () => {
  const p = await participant();
  await pass(p.tg, ids.a);
  await shift(p.id, ids.a, 2); // урок A — позавчера
  await answer(p.tg, ids.b, 's1', 0);
  await shift(p.id, ids.b, 1); // урок B начат вчера
  await answer(p.tg, ids.b, 's2', 1); // и закончен сегодня
  const was = await mine(p.tg);
  assert.deepEqual(was.stats, { streak_days: 3, active_today: true });

  const r = await call('POST', '/api/restart', p.tg, { subject: SUBJECT });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(await count('attempts', p.id), 0);
  assert.equal(await count('progress', p.id), 0);
  const now = await mine(p.tg);
  assert.equal(now.by(ids.a).progress, null);
  assert.equal(now.by(ids.b).progress, null);
  assert.deepEqual(now.stats, { streak_days: 3, active_today: true });
  // дни занятий — в lesson_restarts (строка на урок), а не в ответах
  const days = (await restartDays(db(), p.id)).sort();
  assert.equal(days.length, 3);
});

test('только свои ответы: сброс одного участника не трогает другого; id участника в запросе нет', opts, async () => {
  const p = await participant();
  const q = await participant();
  await pass(p.tg, ids.a);
  await pass(q.tg, ids.a);
  // лишние поля игнорируются: участник — по initData
  const r = await call('POST', '/api/restart', p.tg, { subject: SUBJECT, user_id: q.id });
  assert.equal(r.status, 200);
  assert.equal(await count('attempts', p.id), 0);
  assert.equal(await count('attempts', q.id), 2);
  assert.ok((await mine(q.tg)).by(ids.a).progress.completed_at);
});

test('чужой курс и урок — 404; неверный запрос — 400; без регистрации — 403; колледж — 404', opts, async () => {
  const p = await participant();
  await pass(p.tg, ids.a);
  assert.equal((await call('POST', '/api/restart', p.tg, { subject: OTHER })).status, 404);
  assert.equal((await call('POST', '/api/restart', p.tg, { lesson_id: ids.x })).status, 404);
  assert.equal((await call('POST', '/api/restart', p.tg, { subject: 'нет-такого' })).status, 404);
  assert.equal((await call('POST', '/api/restart', p.tg, { lesson_id: 'не-uuid' })).status, 404);
  assert.equal((await call('POST', '/api/restart', p.tg, {})).status, 400);
  assert.equal((await call('POST', '/api/restart', p.tg, { subject: SUBJECT, lesson_id: ids.a })).status, 400);
  assert.equal((await call('POST', '/api/restart', ++nextTg, { subject: SUBJECT })).status, 403);
  process.env.EDITION = 'college';
  try {
    assert.equal((await call('POST', '/api/restart', p.tg, { subject: SUBJECT })).status, 404);
  } finally {
    process.env.EDITION = 'expert';
  }
  assert.equal(await count('attempts', p.id), 2); // ничего не удалено
});

test('доступ к курсу закончился — сбросить нельзя, ответы целы', opts, async () => {
  const p = await participant();
  await pass(p.tg, ids.a);
  await db()`update group_members set access_until = now() - interval '1 day' where user_id = ${p.id}`;
  assert.equal((await call('POST', '/api/restart', p.tg, { subject: SUBJECT })).status, 403);
  assert.equal(await count('attempts', p.id), 2);
});

test('до миграции 019: сброс ничего не удаляет (503), серия и уточнения — как раньше', async () => {
  const missing = Object.assign(new Error('relation "lesson_restarts" does not exist'), { code: '42P01' });
  // таблицы 021 тоже нет (to_regclass → null): сброс до неё доходит и падает на lesson_restarts
  const fake = Object.assign(async () => [{ ok: false }], { begin: async () => { throw missing; } }) as never;
  await assert.rejects(restartLessons(fake, 'u', ['l']), (e: unknown) => e instanceof HttpError && e.status === 503);
  const sqlFail = (() => Promise.reject(missing)) as never;
  assert.deepEqual(await restartDays(sqlFail, 'u'), []);
  assert.equal(await withRestarts(async (on) => { if (on) throw missing; return 'как раньше'; }), 'как раньше');
  await assert.rejects(withRestarts(async () => { throw new Error('другая ошибка'); }), /другая ошибка/);
});
