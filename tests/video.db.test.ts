// Шаг «видео» (#110) целиком: урок с плеером → POST /api/answer { watched: true } → attempts и прогресс. Только с TEST_DATABASE_URL.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { CONSENT_DOC_VERSION } from '../api/_lib/profile';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = Date.now().toString(36);
let nextTg = 7_500_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;
let groupId = '';
let lessonId = '';

const content = {
  subject: 'python', slug: `01-video-${run}`, title: 'Мастер-класс', skill: 'Цена', minutes: 15, status: 'approved', story: 'Эксперт выбирает цену',
  steps: [
    { id: 'v1', title: 'Видео', prompt: 'Посмотрите мастер-класс.', answer_type: 'video', hints: [],
      video: { url: 'https://youtu.be/dQw4w9WgXcQ', minutes: 12, transcript: 'Цену называем после пользы.' } },
    { id: 't1', title: 'Вопрос', prompt: 'Что называем после пользы?', answer_type: 'text', hints: [], expected: { accept: ['цену'] } },
  ],
};

async function student() {
  const sql = db();
  const tg = ++nextTg;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (full_name, full_name_source, birth_year, birth_date, role, telegram_user_id)
    values ('Студент Видео', 'roster', 2000, '2000-05-05', 'student', ${tg}) returning id`;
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
async function answer(tg: number, a: unknown, step = 'v1') {
  const res = await route(new Request('http://localhost/api/answer', {
    method: 'POST',
    headers: { 'x-telegram-init-data': initData(tg), 'content-type': 'application/json' },
    body: JSON.stringify({ lesson_id: lessonId, step_id: step, answer: a, request_id: `v-${run}-${++req}`, lang: 'ru' }),
  }));
  return { status: res.status, body: (await res.json()) as any };
}

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  const sql = db();
  [{ id: groupId }] = await sql<{ id: string }[]>`insert into groups (title) values (${'Видео ' + run}) returning id`;
  [{ id: lessonId }] = await sql<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values ('python', ${content.slug}, ${content.title}, 1, ${sql.json(content as never)}, 'ru', true) returning id`;
});

after(async () => {
  if (url) await closeDb();
});

test('видео: плеер и текст — ученику; «посмотрел» засчитан и сохранён; другой ответ — 400', opts, async () => {
  const s = await student();
  const pub = await route(new Request(`http://localhost/api/lessons/${lessonId}`, { headers: { 'x-telegram-init-data': initData(s.tg) } }));
  assert.equal(pub.status, 200);
  const lesson = (await pub.json()) as any;
  const v = (lesson.lesson ?? lesson).steps[0].video;
  assert.deepEqual(v, {
    kind: 'youtube', src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0', url: 'https://youtu.be/dQw4w9WgXcQ',
    minutes: 12, transcript: 'Цену называем после пользы.',
  });

  assert.equal((await answer(s.tg, 'watched')).status, 400);
  assert.equal((await answer(s.tg, { watched: false })).status, 400);
  const ok = await answer(s.tg, { watched: true });
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.body.correct, ok.body.feedback, ok.body.saved], [true, 'Отмечено: видео просмотрено.', true]);
  assert.deepEqual(ok.body.progress.completed, ['v1']);
  assert.equal(ok.body.progress.current_step, 't1');
  const rows = await db()<{ answer: unknown; is_correct: boolean; hints_used: number }[]>`
    select answer, is_correct, hints_used from attempts where user_id = ${s.id}`;
  assert.deepEqual(rows.map((r) => [r.answer, r.is_correct, r.hints_used]), [[{ watched: true }, true, 0]]);

  // после видео — вопрос; урок пройден целиком
  const done = await answer(s.tg, 'цену', 't1');
  assert.equal(done.body.correct, true);
  assert.deepEqual([...done.body.progress.completed].sort(), ['t1', 'v1']);
});
