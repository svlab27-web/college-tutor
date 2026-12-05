// A15б на настоящем Postgres: темы, оценка, пьедестал через POST /api/answer — запись, тетрадь в GET урока, личные данные. Только с TEST_DATABASE_URL.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { resetPiiDict } from '../api/_lib/piiDict';
import { consentVersion } from '../api/_lib/profile';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = Date.now().toString(36);
let nextTg = 6_600_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;
let lessonId = '';
let groupId = '';
const slug = `01-pers-t${run}`;

const content = {
  subject: 'python', slug, title: 'Выбор темы', skill: 'Тема', minutes: 10, status: 'approved',
  steps: [
    { id: 'tp', title: 'Мои темы', prompt: 'Запишите темы.', answer_type: 'topics', hints: [], topics: { min: 3, max: 5 } },
    { id: 'sc', title: 'Оценка', prompt: 'Оцените.', answer_type: 'score', hints: [], score: { from: 'tp', criteria: ['Приходят', 'Нравится'], min: 1, max: 10 } },
    { id: 'pod', title: 'Пьедестал', prompt: 'Проверим.', answer_type: 'podium', hints: [], podium: { from: 'sc', questions: ['Да?'] } },
  ],
};

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  delete process.env.EDITION;
  const sql = db();
  [{ id: lessonId }] = await sql<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values ('python', ${slug}, 'Выбор темы', 1, ${sql.json(content as never)}, 'ru', true) returning id`;
  [{ id: groupId }] = await sql<{ id: string }[]>`insert into groups (title, tutor_enabled) values (${'ЛЗ-' + run.slice(-3)}, true) returning id`;
  resetPiiDict();
});
after(async () => {
  if (url) await closeDb();
});

async function participant() {
  const sql = db();
  const tg = ++nextTg;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (full_name, full_name_source, birth_year, birth_date, role, telegram_user_id)
    values ('Участникова Анна', 'roster', 1990, '1990-05-05', 'student', ${tg}) returning id`;
  await sql`insert into consents (user_id, telegram_user_id, kind, doc_version, granted_via) values (${id}, ${tg}, 'personal_data', ${consentVersion()}, 'telegram')`;
  await sql`insert into group_members (group_id, user_id, role) values (${groupId}, ${id}, 'student')`;
  return { id, tg };
}
function initData(telegramId: number): string {
  const fields = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: telegramId, first_name: 'Тест' }) };
  return new URLSearchParams({ ...fields, hash: signInitData(fields, BOT_TOKEN) }).toString();
}
async function answer(tg: number, step_id: string, ans: unknown) {
  const res = await route(new Request('http://localhost/api/answer', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-init-data': initData(tg) },
    body: JSON.stringify({ lesson_id: lessonId, step_id, request_id: randomUUID(), hints_used: 0, lang: 'ru', answer: ans }),
  }));
  return { status: res.status, body: (await res.json()) as any };
}
async function lesson(tg: number) {
  const res = await route(new Request(`http://localhost/api/lessons/${lessonId}?lang=ru`, { headers: { 'x-telegram-init-data': initData(tg) } }));
  return (await res.json()) as any;
}

test('темы → оценка → пьедестал: попытки верные, урок пройден, тетрадь объектами; настройки шага у участника', opts, async () => {
  const p = await participant();
  const l0 = await lesson(p.tg);
  assert.deepEqual(l0.lesson.steps[1].score, { from: 'tp', criteria: ['Приходят', 'Нравится'], min: 1, max: 10 });
  const a1 = await answer(p.tg, 'tp', ['Реклама', 'Упаковка', 'Вебинар']);
  assert.equal(a1.status, 200);
  assert.equal(a1.body.correct, true);
  const a2 = await answer(p.tg, 'sc', [{ topic: 'Реклама', values: [9, 8] }, { topic: 'Упаковка', values: [5, 6] }, { topic: 'Вебинар', values: [3, 4] }]);
  assert.equal(a2.status, 200);
  const a3 = await answer(p.tg, 'pod', { topic: 'Реклама' });
  assert.equal(a3.status, 200);
  assert.ok(a3.body.progress.completed_at, 'урок пройден');
  const l = await lesson(p.tg);
  assert.deepEqual(l.notebook, {
    tp: { items: ['Реклама', 'Упаковка', 'Вебинар'] },
    sc: { rows: [{ topic: 'Реклама', values: [9, 8] }, { topic: 'Упаковка', values: [5, 6] }, { topic: 'Вебинар', values: [3, 4] }], max: 20 },
    pod: { topic: 'Реклама' },
  });
  // в attempts — текст для Тьютора (контекст ask) рядом с полями тетради
  const [row] = await db()<{ answer: any }[]>`select answer from attempts where user_id = ${p.id} and step_id = 'sc'`;
  assert.equal(row.answer.text, 'Реклама: 17 из 20; Упаковка: 11 из 20; Вебинар: 7 из 20');
});

test('форма неверна — 400, попытка не пишется; телефон в теме — 400 pii_in_answer, не пишется', opts, async () => {
  const p = await participant();
  assert.equal((await answer(p.tg, 'tp', ['Реклама', 'Упаковка'])).status, 400);
  assert.equal((await answer(p.tg, 'sc', [{ topic: 'А', values: [11, 1] }])).status, 400);
  const r = await answer(p.tg, 'tp', ['Реклама', 'Звоните +7 701 123 45 67', 'Вебинар']);
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'pii_in_answer');
  const n = await db()<{ n: number }[]>`select count(*)::int as n from attempts where user_id = ${p.id}`;
  assert.equal(n[0].n, 0);
  assert.deepEqual((await lesson(p.tg)).notebook, {});
});

test('«Спросить тьютора» и «Объясни мой ответ» на личном задании — 400 open_step, как у open', opts, async () => {
  const p = await participant();
  for (const mode of ['chat', 'explain']) {
    const res = await route(new Request('http://localhost/api/tutor', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-init-data': initData(p.tg) },
      body: JSON.stringify({ lesson_id: lessonId, step_id: 'sc', request_id: randomUUID(), lang: 'ru', mode, question: 'Как оценить?', hints_used: 0 }),
    }));
    assert.equal(res.status, 400, mode);
    assert.equal(((await res.json()) as any).error, 'open_step', mode);
  }
});
