// Ответ педагога на «Нужна помощь» → участнику в Telegram (POST /api/curator/help/:id/reply, helpReply.ts, миграция 025)
// на настоящем Postgres. Telegram подставной: подменённый fetch.
import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const run = Date.now().toString(36);
let nextTg = 7_700_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;
const realFetch = globalThis.fetch;
let lessonId = '';

type Tg = { url: string; body: any };
let sent: Tg[] = [];
let answer: number | 'down' = 200;

async function group(title: string) {
  const [{ id }] = await db()<{ id: string }[]>`insert into groups (title) values (${`${title} ${run}`}) returning id`;
  return id;
}
async function staff(groupId: string, role: 'curator' | 'teacher', name = `Педагог ${run}`) {
  const tg = ++nextTg;
  const [{ id }] = await db()<{ id: string }[]>`
    insert into users (full_name, full_name_source, birth_year, role, telegram_user_id)
    values (${name}, 'roster', 1985, 'teacher', ${tg}) returning id`;
  await db()`insert into staff_assignments (user_id, group_id, role, subject_id) values (${id}, ${groupId}, ${role}, ${role === 'teacher' ? 'python' : null})`;
  return { id, tg };
}
async function learner(groupId: string, o: { tg?: boolean; lang?: string } = {}) {
  const tg = o.tg === false ? null : ++nextTg;
  const [{ id }] = await db()<{ id: string }[]>`
    insert into users (full_name, full_name_source, birth_year, role, telegram_user_id, ui_language)
    values (${`Иванова Анна ${run}`}, 'roster', 1990, 'student', ${tg}, ${o.lang ?? 'ru'}) returning id`;
  await db()`insert into group_members (group_id, user_id, role) values (${groupId}, ${id}, 'student')`;
  return { id, tg: tg ?? 0 };
}
async function ask(userId: string, groupId: string, text: string) {
  const [{ id }] = await db()<{ id: string }[]>`
    insert into help_requests (user_id, group_id, lesson_id, text) values (${userId}, ${groupId}, ${lessonId}, ${text}) returning id`;
  return id;
}
async function call(method: string, path: string, tg: number, body?: unknown) {
  const fields = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: tg, first_name: 'Тест' }) };
  const res = await route(new Request(`http://localhost${path}`, {
    method,
    headers: { 'x-telegram-init-data': new URLSearchParams({ ...fields, hash: signInitData(fields, BOT_TOKEN) }).toString(), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
  return { status: res.status, body: (await res.json()) as any };
}
const reply = (tg: number, id: string, text: unknown) => call('POST', `/api/curator/help/${id}/reply`, tg, { text });
async function state(id: string) {
  const [h] = await db()<{ status: string; n: number }[]>`
    select h.status, (select count(*)::int from help_replies r where r.request_id = h.id) as n from help_requests h where h.id = ${id}`;
  return h;
}

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  process.env.APP_URL = 'https://app.example.kz/';
  delete process.env.EDITION;
  const sql = db();
  [{ id: lessonId }] = await sql<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values ('python', ${`reply-${run}`}, 'Урок 1', 1, ${sql.json({ steps: [] })}, 'ru', true) returning id`;
  globalThis.fetch = (async (u: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(u), body: JSON.parse(String(init?.body)) });
    if (answer === 'down') throw new TypeError('fetch failed');
    const desc = answer === 403 ? 'Forbidden: bot was blocked by the user' : '';
    return new Response(JSON.stringify({ ok: answer === 200, description: desc }), { status: answer });
  }) as typeof fetch;
});

afterEach(() => {
  sent = [];
  answer = 200;
  delete process.env.EDITION;
});

after(async () => {
  globalThis.fetch = realFetch;
  if (url) await closeDb();
});

test('куратор отвечает: бот присылает участнику урок, шаг, его вопрос и ответ; ответ сохранён, обращение решено', opts, async () => {
  const g = await group('Поток ответов');
  const cur = await staff(g, 'curator', `Куратор Ответов ${run}`);
  const s = await learner(g);
  const id = await ask(s.id, g, 'Шаг «Звук a»: не слышу <разницу>');
  const r = await reply(cur.tg, id, '  Послушайте ещё раз & сравните с «cat».  ');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, 'resolved');
  assert.equal(r.body.reply.text, 'Послушайте ещё раз & сравните с «cat».');
  assert.equal(r.body.reply.staff_name, `Куратор Ответов ${run}`);
  assert.equal(sent.length, 1);
  const m = sent[0].body;
  assert.match(sent[0].url, /\/sendMessage$/);
  assert.equal(m.chat_id, s.tg);
  assert.equal(m.parse_mode, 'HTML');
  assert.equal(m.text, [
    '💬 <b>Куратор ответил на ваш вопрос</b>',
    'Урок: Урок 1',
    'Шаг: Звук a',
    'Ваш вопрос: «не слышу &lt;разницу&gt;»',
    '',
    'Послушайте ещё раз &amp; сравните с «cat».',
    '',
    'Остались вопросы? Нажмите «Нужна помощь» в уроке.',
  ].join('\n'));
  assert.deepEqual(m.reply_markup, { inline_keyboard: [[{ text: 'Открыть уроки', web_app: { url: 'https://app.example.kz/' } }]] });
  assert.deepEqual(await state(id), { status: 'resolved', n: 1 });

  // Второй ответ на то же обращение: можно; GET отдаёт ответы по порядку с именем
  assert.equal((await reply(cur.tg, id, 'И ещё: нажмите ▶ дважды.')).status, 200);
  const list = await call('GET', `/api/curator/help?group_id=${g}&status=all`, cur.tg);
  assert.equal(list.status, 200);
  const h = list.body.requests.find((x: any) => x.id === id);
  assert.deepEqual(h.replies.map((x: any) => [x.text, x.staff_name]), [
    ['Послушайте ещё раз & сравните с «cat».', `Куратор Ответов ${run}`],
    ['И ещё: нажмите ▶ дважды.', `Куратор Ответов ${run}`],
  ]);
});

test('права: педагог группы может, куратор другой группы: 404; «ошибка в ФИО» и пустой или длинный ответ: 400', opts, async () => {
  const g = await group('Поток прав');
  const other = await group('Чужой поток');
  const teacher = await staff(g, 'teacher');
  const stranger = await staff(other, 'curator');
  const s = await learner(g);
  const id = await ask(s.id, g, 'помогите');
  assert.equal((await reply(stranger.tg, id, 'чужой ответ')).status, 404);
  assert.equal((await reply(teacher.tg, id, '')).status, 400);
  const long = await reply(teacher.tg, id, 'я'.repeat(1001));
  assert.equal(long.status, 400);
  assert.match(long.body.message, /^Ответ длиннее 1000 символов/);
  assert.equal((await reply(teacher.tg, id, 42)).status, 400);
  assert.equal(sent.length, 0);
  assert.equal((await reply(teacher.tg, id, 'я'.repeat(1000))).status, 200);
  const name = await ask(s.id, g, 'Ошибка в ФИО: Иванова');
  const r = await reply(teacher.tg, name, 'исправлю');
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'name_error');
  assert.equal((await reply(teacher.tg, '00000000-0000-0000-0000-000000000000', 'x')).status, 404);
});

test('не дошло: нет Telegram: 409, бот заблокирован: 409, Telegram не ответил: 502; ответ не сохранён, обращение открыто', opts, async () => {
  process.env.EDITION = 'expert';
  const g = await group('Поток сбоев');
  const cur = await staff(g, 'curator');
  const noTg = await learner(g, { tg: false });
  const a = await ask(noTg.id, g, 'помогите');
  const r1 = await reply(cur.tg, a, 'ответ');
  assert.equal(r1.status, 409);
  assert.equal(r1.body.error, 'no_telegram');
  assert.match(r1.body.message, /^Бот не может передать ответ: участник ещё не входил через Telegram\./);
  assert.equal(sent.length, 0);

  const s = await learner(g);
  const b = await ask(s.id, g, 'помогите');
  answer = 403;
  const r2 = await reply(cur.tg, b, 'ответ');
  assert.equal(r2.status, 409);
  assert.equal(r2.body.error, 'student_blocked');
  assert.match(r2.body.message, /^Бот не может передать ответ: участник не открывал чат с ботом/);
  assert.deepEqual(await state(b), { status: 'new', n: 0 });

  answer = 'down';
  const r3 = await reply(cur.tg, b, 'ответ');
  assert.equal(r3.status, 502);
  assert.match(r3.body.message, /^Ответ не отправлен/);
  assert.deepEqual(await state(b), { status: 'new', n: 0 });

  answer = 200;
  const r4 = await reply(cur.tg, b, 'ответ');
  assert.equal(r4.status, 200);
  assert.match(sent.at(-1)!.body.text, /^💬 <b>Автор курса ответил на ваш вопрос<\/b>/);
  assert.equal(sent.at(-1)!.body.reply_markup.inline_keyboard[0][0].text, 'Открыть курс');
  assert.deepEqual(await state(b), { status: 'resolved', n: 1 });
});

test('колледж: участнику на казахском: ответ на казахском', opts, async () => {
  const g = await group('Топ');
  const cur = await staff(g, 'curator');
  const s = await learner(g, { lang: 'kk' });
  const id = await ask(s.id, g, 'Шаг «Бөлшек»: түсінбеймін');
  assert.equal((await reply(cur.tg, id, 'Қайта қараңыз.')).status, 200);
  assert.match(sent[0].body.text, /^💬 <b>Куратор сұрағыңызға жауап берді<\/b>\nСабақ: Урок 1\nҚадам: Бөлшек\nСіздің сұрағыңыз: «түсінбеймін»/);
  assert.match(sent[0].body.text, /\nСұрақтарыңыз қалды ма\? Сабақта «Көмек керек» батырмасын басыңыз\.$/);
});
