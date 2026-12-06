// Карта курса у эксперта (ТЗ Эльвиры п. 6, 06.12) и возврат в пройденный урок (решение Светланы 06.12)
// на настоящем Postgres. Запускается, только если задан TEST_DATABASE_URL (в CI — чистая база в контейнере).
// Никогда не указывайте здесь рабочую базу: тест создаёт свой предмет, поток, уроки и людей. Имена выдуманные.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { EXPERT_CONSENT_VERSION } from '../api/_lib/profile';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = Date.now().toString(36);
const SUBJECT = `map-${run}`;
const wasEdition = process.env.EDITION;
let nextTg = 7_800_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;
let streamId = '';
let authorTg = 0;
const ids: Record<string, string> = {};

// Урок из одного шага-выбора (верный ответ 0): пройти урок = ответить верно на s1
const python = JSON.parse(readFileSync(resolve(__dirname, '..', '..', 'content', 'python/01-skidka-v-kafe.json'), 'utf8')) as Record<string, unknown>;
const { week: _week, order: _order, ...base } = python; // у эксперта без «Модуль N»: порядок только по order
const oneStep = (slug: string, extra: Record<string, unknown>) => ({
  ...base,
  subject: SUBJECT,
  slug,
  steps: [(python.steps as unknown[])[0]],
  ...extra,
});

async function lesson(key: string, content: Record<string, unknown>, published: boolean) {
  const [{ id }] = await db()<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values (${SUBJECT}, ${content.slug as string}, ${content.title as string}, 1, ${db().json(content as never)}, 'ru', ${published})
    returning id`;
  ids[key] = id;
}

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  process.env.EDITION = 'expert';
  const sql = db();
  await sql`insert into subjects (id, title) values (${SUBJECT}, 'Курс карты тест')`;
  [{ id: streamId }] = await sql<{ id: string }[]>`insert into groups (title) values ('Поток карты тест') returning id`;
  authorTg = ++nextTg;
  const [{ id: authorId }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, birth_year, role)
    values (${authorTg}, 'Автор Картов', 'roster', 1985, 'teacher') returning id`;
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${authorId}, ${streamId}, 'teacher', ${SUBJECT})`;
  // порядок вставки нарочно не совпадает с order: сортирует сервер
  await lesson('p1', oneStep(`02-p1-${run}`, { title: 'Практика 1: выбор темы', order: 2, icon: '🧭', short: 'Практика 1', short_acc: 'Практику 1' }), true);
  await lesson('intro', oneStep(`01-intro-${run}`, { title: 'Знакомство', order: 1, icon: '👋' }), true);
  await lesson('p2', oneStep(`03-p2-${run}`, { title: 'Практика 2: путь клиента', order: 3, icon: '🗺', short: 'Практика 2' }), false);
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
// Участник потока с согласием (как после входа по ссылке курса)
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
const answer = (tg: number, lessonId: string, a: unknown, hints = 0) =>
  call('POST', '/api/answer', tg, { lesson_id: lessonId, step_id: 's1', answer: a, hints_used: hints, request_id: `m-${run}-${++req}` });

test('эксперт: уроки по order, у урока значок и короткое название; неопубликованный — в soon без id и шагов', opts, async () => {
  const p = await participant();
  const r = await call('GET', '/api/lessons', p.tg);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const mine = r.body.lessons.filter((l: any) => l.subject === SUBJECT);
  assert.deepEqual(mine.map((l: any) => l.id), [ids.intro, ids.p1]);
  assert.deepEqual([mine[1].icon, mine[1].short, mine[1].short_acc, mine[1].order], ['🧭', 'Практика 1', 'Практику 1', 2]);
  assert.deepEqual([mine[0].icon, mine[0].short, mine[0].short_acc], ['👋', null, null]);
  assert.deepEqual(r.body.soon, [
    { subject: SUBJECT, slug: `03-p2-${run}`, title: 'Практика 2: путь клиента', week: null, order: 3, icon: '🗺', short: 'Практика 2', short_acc: null },
  ]);
  // открыть неопубликованный урок участник не может
  assert.equal((await call('GET', `/api/lessons/${ids.p2}`, p.tg)).status, 404);
});

test('эксперт: автор видит неопубликованный урок в общем списке (is_published: false), soon у него пуст', opts, async () => {
  const r = await call('GET', '/api/lessons', authorTg);
  const mine = r.body.lessons.filter((l: any) => l.subject === SUBJECT);
  assert.deepEqual(mine.map((l: any) => [l.id, l.is_published]), [[ids.intro, true], [ids.p1, true], [ids.p2, false]]);
  assert.deepEqual(r.body.soon, []);
});

test('колледж: soon и полей карты курса нет', opts, async () => {
  process.env.EDITION = 'college';
  try {
    const r = await call('GET', '/api/lessons', authorTg);
    assert.equal('soon' in r.body, false);
    const p1 = r.body.lessons.find((l: any) => l.id === ids.p1);
    assert.equal('icon' in p1, false);
    assert.equal('short' in p1, false);
  } finally {
    process.env.EDITION = 'expert';
  }
});

test('возврат в пройденный урок: промах и подсказки на повторе не снижают звёзды и медаль урока', opts, async () => {
  const p = await participant();
  const first = await answer(p.tg, ids.intro, 0);
  assert.equal(first.body.correct, true);
  assert.ok(first.body.progress.completed_at);
  assert.equal(first.body.progress.stars.s1, 3);
  const doneAt = first.body.progress.completed_at;
  // Вернулся из следующего урока «‹ Предыдущий урок», повторил уровень: промах с подсказками, потом верно с подсказкой
  const miss = await answer(p.tg, ids.intro, 1, 2);
  assert.equal(miss.body.correct, false);
  const again = await answer(p.tg, ids.intro, 0, 1);
  assert.equal(again.body.correct, true);
  for (const r of [miss, again]) {
    assert.equal(r.body.progress.stars.s1, 3);
    assert.equal(r.body.progress.completed_at, doneAt);
    assert.deepEqual(r.body.progress.completed, ['s1']);
  }
  const one = await call('GET', `/api/lessons/${ids.intro}`, p.tg);
  assert.equal(one.body.progress.stars.s1, 3);
  const list = await call('GET', '/api/lessons', p.tg);
  const intro = list.body.lessons.find((l: any) => l.id === ids.intro);
  assert.equal(intro.progress.completed_at, doneAt); // медаль урока у эксперта — за пройденный урок: остаётся
  assert.ok(intro.progress.medal);
  // в кабинете автора — те же звёзды (общий SQL с уроком участника)
  const cab = await call('GET', `/api/curator/progress?group_id=${streamId}`, authorTg);
  assert.equal(cab.status, 200, JSON.stringify(cab.body));
  const mine = cab.body.students.find((r: any) => r.id === p.id).lessons[ids.intro];
  assert.deepEqual(mine.stars, { s1: 3 });
  assert.ok(mine.completed_at);
});

test('звёзды: подсказки до первого верного ответа по-прежнему учитываются', opts, async () => {
  const p = await participant();
  await answer(p.tg, ids.intro, 1, 1); // промах с подсказкой
  const ok = await answer(p.tg, ids.intro, 0, 1);
  assert.equal(ok.body.progress.stars.s1, 1); // не с первой попытки — 1 звезда, как раньше
  const q = await participant();
  const hinted = await answer(q.tg, ids.intro, 0, 2);
  assert.equal(hinted.body.progress.stars.s1, 2); // с первой попытки, с подсказкой — 2
  const cab = await call('GET', `/api/curator/progress?group_id=${streamId}`, authorTg);
  const stars = (u: string) => cab.body.students.find((r: any) => r.id === u).lessons[ids.intro].stars.s1;
  assert.deepEqual([stars(p.id), stars(q.id)], [1, 2]); // в кабинете — так же
});
