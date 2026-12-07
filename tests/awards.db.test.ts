// Экран «Награды» у эксперта на настоящем Postgres (п. 1 и 9б генпрогона 06.12): GET /api/notebook — тетрадь всех
// уроков курса одним запросом и «Точно в цель»; достижение урока в списке уроков; «Ваши шаги из Практики 2» (recall)
// в GET урока. Запускается, только если задан TEST_DATABASE_URL. Тест создаёт свой курс, поток и людей; имена выдуманные.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { EXPERT_CONSENT_VERSION } from '../api/_lib/profile';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = Date.now().toString(36);
const SUBJECT = `aw-${run}`;
const wasEdition = process.env.EDITION;
let nextTg = 7_900_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;
let streamId = '';
const ids: Record<string, string> = {};

const shot = (id: string) => ({ id, title: 'Выстрел', prompt: 'Куда?', answer_type: 'choice', options: ['да', 'нет'], expected: 0, hints: [], game: 'luk' });
const open = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: `Задание, ${id}`, prompt: 'Ваш ответ?', answer_type: 'open', hints: [], ...extra });
const lessonOf = (slug: string, title: string, order: number, steps: unknown[], extra: Record<string, unknown> = {}) =>
  ({ subject: SUBJECT, slug, title, skill: 'Навык', minutes: 5, story: 'Зачем.', status: 'approved', order, steps, ...extra });
const P2 = `02-p2-${run}`;

async function lesson(key: string, content: Record<string, unknown>) {
  const [{ id }] = await db()<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values (${SUBJECT}, ${content.slug as string}, ${content.title as string}, 1, ${db().json(content as never)}, 'ru', true)
    returning id`;
  ids[key] = id;
}

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  process.env.EDITION = 'expert';
  const sql = db();
  await sql`insert into subjects (id, title) values (${SUBJECT}, 'Курс наград тест')`;
  [{ id: streamId }] = await sql<{ id: string }[]>`insert into groups (title) values ('Поток наград тест') returning id`;
  const [{ id: authorId }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, birth_year, role)
    values (${++nextTg}, 'Автор Наградов', 'roster', 1985, 'teacher') returning id`;
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${authorId}, ${streamId}, 'teacher', ${SUBJECT})`;
  await lesson('p2', lessonOf(P2, 'Урок 2: маршрут', 2, [
    shot('l1'), shot('l2'),
    open('q1', { result_label: 'Шаг 1' }), open('q2'), open('q3', { result_label: 'Шаг 3 и мой вклад', followup: { text: 'А где вы нужнее всего?', help: 'Назовите шаг.' } }),
  ], { achievement: { icon: '🗺', title: 'Первый маршрут', tip: 'Пройдите урок 2.' } }));
  await lesson('vy', lessonOf(`04-vy-${run}`, 'Выводы', 4, [
    open('q1'),
    open('q2', { recall: { lesson: P2, steps: ['q1', 'q2', 'q3', 'q9'], title: 'Ваши шаги из урока 2' } }),
  ]));
  await lesson('intro', lessonOf(`01-intro-${run}`, 'Знакомство', 1, [shot('l1')]));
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
  return { status: res.status, body: (await res.json()) as any };
}
async function participant(consent = true) {
  const sql = db();
  const tg = ++nextTg;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, role)
    values (${tg}, 'Полевая Ирина', 'self', 'student') returning id`;
  await sql`insert into group_members (group_id, user_id, role) values (${streamId}, ${id}, 'student')`;
  if (consent) {
    await sql`insert into consents (user_id, telegram_user_id, kind, doc_version, granted_via)
              values (${id}, ${tg}, 'personal_data', ${EXPERT_CONSENT_VERSION}, 'telegram')`;
  }
  return { id, tg };
}
let req = 0;
const answer = (tg: number, key: string, step: string, a: unknown) =>
  call('POST', '/api/answer', tg, { lesson_id: ids[key], step_id: step, answer: a, hints_used: 0, request_id: `aw-${run}-${++req}` });
const mineOf = (lessons: any[]) => lessons.filter((l: any) => [ids.intro, ids.p2, ids.vy].includes(l.id));

test('GET /api/notebook: тетрадь всех уроков курса одним запросом; «Точно в цель» — серия «Лука» с первого выстрела', opts, async () => {
  const p = await participant();
  const empty = await call('GET', '/api/notebook', p.tg);
  assert.equal(empty.status, 200, JSON.stringify(empty.body));
  assert.equal(empty.body.luk_perfect, false); // «Лук» в курсе есть, серий ещё нет
  assert.deepEqual(mineOf(empty.body.lessons).map((l: any) => [l.id, l.notebook]), [[ids.p2, {}], [ids.vy, {}]]); // Знакомство без ответов в тетрадь — нет
  for (const [s, a] of [['l1', 1], ['l1', 0], ['l2', 0], ['q1', 'Составить план занятий'], ['q2', 'Разобрать <вопросы>'], ['q3', 'Пробное занятие']] as const) {
    assert.equal((await answer(p.tg, 'p2', s, a)).status, 200);
  }
  assert.equal((await answer(p.tg, 'vy', 'q1', 'Йога для спины')).status, 200);
  const r = await call('GET', '/api/notebook', p.tg);
  const [p2, vy] = mineOf(r.body.lessons);
  assert.deepEqual(p2.notebook, { q1: 'Составить план занятий', q2: 'Разобрать <вопросы>', q3: 'Пробное занятие' });
  assert.deepEqual(p2.steps.map((s: any) => [s.id, s.answer_type, s.result_label ?? null]), [['q1', 'open', 'Шаг 1'], ['q2', 'open', null], ['q3', 'open', 'Шаг 3 и мой вклад']]);
  assert.equal('expected' in p2.steps[0], false); // шаги — как участник видит их в уроке
  assert.deepEqual(vy.notebook, { q1: 'Йога для спины' });
  assert.equal(r.body.luk_perfect, false); // первый выстрел по l1 — мимо
  // Знакомство: один выстрел с первого раза — серия сбита вся
  assert.equal((await answer(p.tg, 'intro', 'l1', 0)).status, 200);
  assert.equal((await call('GET', '/api/notebook', p.tg)).body.luk_perfect, true);
  // чужая тетрадь не видна
  const other = await participant();
  assert.deepEqual(mineOf((await call('GET', '/api/notebook', other.tg)).body.lessons).map((l: any) => l.notebook), [{}, {}]);
});

test('GET /api/notebook: без согласия — пусто; посторонний — 403, как уроки', opts, async () => {
  const p = await participant(false);
  const r = await call('GET', '/api/notebook', p.tg);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.lessons, []);
  assert.equal((await call('GET', '/api/notebook', ++nextTg)).status, 403);
});

test('список уроков: достижение урока из файла (эксперт); в колледже — нет', opts, async () => {
  const p = await participant();
  const p2 = (await call('GET', '/api/lessons', p.tg)).body.lessons.find((l: any) => l.id === ids.p2);
  assert.deepEqual(p2.achievement, { icon: '🗺', title: 'Первый маршрут', tip: 'Пройдите урок 2.' });
  process.env.EDITION = 'college';
  try {
    const r = await call('GET', '/api/lessons', p.tg);
    assert.equal('achievement' in (r.body.lessons.find((l: any) => l.id === ids.p2) ?? {}), false);
  } finally {
    process.env.EDITION = 'expert';
  }
});

test('GET урока: recall — шаги участника из Практики 2: название шага и первая строка ответа; нет ответов — поля нет', opts, async () => {
  const p = await participant();
  const before = await call('GET', `/api/lessons/${ids.vy}`, p.tg);
  assert.equal(before.status, 200);
  assert.equal('recall' in before.body, false);
  await answer(p.tg, 'p2', 'q1', 'Составить план занятий');
  await answer(p.tg, 'p2', 'q3', 'Пробное занятие');
  const fu = await call('POST', '/api/answer', p.tg, { lesson_id: ids.p2, step_id: 'q3', answer: 'Нужнее всего на шаге 1', hints_used: 0, followup: true, request_id: `aw-${run}-${++req}` });
  assert.equal(fu.body.text, 'Пробное занятие\nНужнее всего на шаге 1'); // в тетради ответ на уточнение — второй строкой
  const r = await call('GET', `/api/lessons/${ids.vy}`, p.tg);
  assert.deepEqual(r.body.recall, {
    q2: { title: 'Ваши шаги из урока 2', items: [{ label: 'Задание, q1', text: 'Составить план занятий' }, { label: 'Задание, q3', text: 'Пробное занятие' }] },
  }); // подпись — название шага, не result_label; ответ на уточнение (со второй строки) не попадает; q2 без ответа и несуществующий q9 пропущены
  // ответы другого участника сюда не попадают
  const other = await participant();
  assert.equal('recall' in (await call('GET', `/api/lessons/${ids.vy}`, other.tg)).body, false);
});
