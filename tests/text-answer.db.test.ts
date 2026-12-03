// Ответ словом (answer_type text) целиком: POST /api/answer → attempts → отчёт педагогу. Только с TEST_DATABASE_URL.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { kzDate } from '../api/_lib/lessons';
import { CONSENT_DOC_VERSION } from '../api/_lib/profile';
import { buildReport, periodOf } from '../api/_lib/report';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = Date.now().toString(36);
let nextTg = 7_400_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;
let groupId = '';
let lessonId = '';

const content = {
  subject: 'python', slug: `01-text-${run}`, title: 'Артикли', skill: 'a / an', minutes: 5, status: 'approved', story: 'Кафе',
  steps: [
    { id: 't1', title: 'Яблоко', prompt: 'I ate ___ apple.', answer_type: 'text', hints: ['Какой звук в начале?'],
      expected: { accept: ['an apple', 'one apple'] }, common_mistakes: [{ pattern: 'a apple', feedback: 'Перед гласным звуком — an.' }] },
  ],
};

async function student() {
  const sql = db();
  const tg = ++nextTg;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (full_name, full_name_source, birth_year, birth_date, role, telegram_user_id)
    values ('Студент Слова', 'roster', 2000, '2000-05-05', 'student', ${tg}) returning id`;
  await sql`insert into group_members (group_id, user_id, role) values (${groupId}, ${id}, 'student')`;
  await sql`insert into consents (user_id, telegram_user_id, kind, doc_version, granted_via)
            values (${id}, ${tg}, 'personal_data', ${CONSENT_DOC_VERSION}, 'telegram')`;
  return { id, tg };
}

function initData(telegramId: number): string {
  const fields = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: telegramId, first_name: 'Тест' }) };
  return new URLSearchParams({ ...fields, hash: signInitData(fields, BOT_TOKEN) }).toString();
}

let req = 0;
async function answer(tg: number, a: unknown) {
  const res = await route(new Request('http://localhost/api/answer', {
    method: 'POST',
    headers: { 'x-telegram-init-data': initData(tg), 'content-type': 'application/json' },
    body: JSON.stringify({ lesson_id: lessonId, step_id: 't1', answer: a, request_id: `t-${run}-${++req}`, lang: 'ru' }),
  }));
  return { status: res.status, body: (await res.json()) as any };
}

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  const sql = db();
  [{ id: groupId }] = await sql<{ id: string }[]>`insert into groups (title) values (${'Слово ' + run}) returning id`;
  [{ id: lessonId }] = await sql<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values ('python', ${content.slug}, ${content.title}, 1, ${sql.json(content as never)}, 'ru', true) returning id`;
});

after(async () => {
  if (url) await closeDb();
});

test('ответ словом: сервер проверяет, в attempts — нормализованный ответ; эталона в уроке нет', opts, async () => {
  const s = await student();
  const pub = await route(new Request(`http://localhost/api/lessons/${lessonId}`, { headers: { 'x-telegram-init-data': initData(s.tg) } }));
  const text = JSON.stringify(await pub.json());
  assert.ok(!text.includes('one apple') && !text.includes('a apple'), 'accept и common_mistakes — только на сервере');

  const wrong = await answer(s.tg, 'A apple.');
  assert.equal(wrong.status, 200);
  assert.deepEqual([wrong.body.correct, wrong.body.feedback, wrong.body.saved], [false, 'Перед гласным звуком — an.', true]);
  const ok = await answer(s.tg, '  An   Apple! ');
  assert.equal(ok.body.correct, true);
  const rows = await db()<{ answer: { text: string }; is_correct: boolean }[]>`
    select answer, is_correct from attempts where user_id = ${s.id} order by created_at`;
  assert.deepEqual(rows.map((r) => [r.answer, r.is_correct]), [[{ text: 'a apple' }, false], [{ text: 'an apple' }, true]]);
  assert.equal((await answer(s.tg, 7)).status, 400);
});

test('отчёт: массовая ошибка словом — из частых ошибок с текстом, свободный ввод без текста; «застряли» по слову', opts, async () => {
  const typed = 'мой ответ Иванова';
  const st = [];
  for (let i = 0; i < 9; i++) st.push(await student());
  for (const s of st.slice(0, 3)) await answer(s.tg, 'a apple');
  for (const s of st.slice(3, 6)) await answer(s.tg, typed);
  for (const s of st.slice(6, 9)) await answer(s.tg, 'the apples'); // ещё одна группа одинаковых — та же строка
  // застрял: ещё два неверных подряд у последнего
  await answer(st[5].tg, 'the apple');
  await answer(st[5].tg, 'apple');

  const today = kzDate(new Date());
  const r = await buildReport(db(), { groupId, subjectId: 'python', period: periodOf('day', today), today });
  const mine = r.mass_errors.filter((m) => m.lesson_id === lessonId);
  const known = mine.find((m) => m.answer === 'a apple');
  assert.ok(known, 'частая ошибка — с текстом педагога');
  assert.equal(known.feedback, 'Перед гласным звуком — an.');
  const free = mine.filter((m) => m.answer_hidden);
  assert.equal(free.length, 1, 'свободный ввод — одной строкой на шаг');
  assert.deepEqual([free[0].answer, free[0].value, free[0].students], ['', '', 6]);
  assert.ok(!JSON.stringify(r).includes(typed) && !JSON.stringify(r).includes('иванова'), 'ввод студента в отчёт не попадает');
  const stuck = r.stuck.find((x) => x.lesson_id === lessonId && x.step_id === 't1');
  assert.deepEqual(stuck?.students.map((x) => x.id), [st[5].id]);
  assert.ok(!JSON.stringify(r).includes('the apples'));
});
