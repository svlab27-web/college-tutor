// «Нужна помощь» → педагогам потока в Telegram (helpNotify.ts, docs/teacher-report.md, разд. 5б) на настоящем Postgres.
// Telegram подставной: notifyHelp с fake Sender; маршрут POST /api/help: с подменённым fetch.
import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { notifyHelp } from '../api/_lib/helpNotify';
import { consentVersion } from '../api/_lib/profile';
import type { SendResult, Sender } from '../api/_lib/reportSend';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const run = Date.now().toString(36);
let nextTg = 7_600_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;
const realFetch = globalThis.fetch;
const DAY = new Date('2026-12-10T07:00:00Z'); // 12:00 по Казахстану
const NIGHT = new Date('2026-12-10T18:30:00Z'); // 23:30 по Казахстану

let lessonPy = '';
let lessonMath = '';

function fakeTelegram(plan: Record<number, SendResult> = {}) {
  const calls: Parameters<Sender>[0][] = [];
  const send: Sender = async (msg) => {
    calls.push(msg);
    return plan[msg.chat_id] ?? { ok: true };
  };
  return { calls, send };
}

async function group(title: string) {
  const [{ id }] = await db()<{ id: string }[]>`insert into groups (title) values (${`${title} ${run}`}) returning id`;
  return id;
}
async function staff(o: { write?: boolean; disabled?: boolean; tg?: boolean; lang?: string } = {}) {
  const tg = o.tg === false ? null : ++nextTg;
  const [{ id }] = await db()<{ id: string }[]>`
    insert into users (full_name, full_name_source, birth_year, role, telegram_user_id, bot_write_at, disabled_at, ui_language)
    values (${`Педагог ${run}`}, 'roster', 1985, 'teacher', ${tg}, ${o.write === false ? null : new Date()},
            ${o.disabled ? new Date() : null}, ${o.lang ?? 'ru'})
    returning id`;
  return { id, tg: tg ?? 0 };
}
async function assign(userId: string, groupId: string, role: 'curator' | 'teacher', subject?: string) {
  await db()`insert into staff_assignments (user_id, group_id, role, subject_id) values (${userId}, ${groupId}, ${role}, ${subject ?? null})`;
}
async function learner(groupId: string, name = `Иванова <Анна> ${run}`) {
  const tg = ++nextTg;
  const [{ id }] = await db()<{ id: string }[]>`
    insert into users (full_name, full_name_source, birth_year, birth_date, role, telegram_user_id)
    values (${name}, 'roster', 1990, '1990-05-05', 'student', ${tg}) returning id`;
  await db()`insert into consents (user_id, telegram_user_id, kind, doc_version, granted_via)
             values (${id}, ${tg}, 'personal_data', ${consentVersion()}, 'telegram')`;
  await db()`insert into group_members (group_id, user_id, role) values (${groupId}, ${id}, 'student')`;
  return { id, tg };
}
async function ask(userId: string, groupId: string | null, text: string, o: { lesson?: string; at?: Date } = {}) {
  const [{ id }] = await db()<{ id: string }[]>`
    insert into help_requests (user_id, group_id, lesson_id, text, created_at)
    values (${userId}, ${groupId}, ${o.lesson ?? null}, ${text}, ${o.at ?? new Date()}) returning id`;
  return id;
}

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  delete process.env.EDITION;
  delete process.env.HELP_ALERTS;
  const sql = db();
  [{ id: lessonPy }] = await sql<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values ('python', ${`help-py-${run}`}, 'Урок 1', 1, ${sql.json({ steps: [] })}, 'ru', true) returning id`;
  [{ id: lessonMath }] = await sql<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values ('math', ${`help-math-${run}`}, 'Дроби', 1, ${sql.json({ steps: [] })}, 'ru', true) returning id`;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.EDITION;
  delete process.env.HELP_ALERTS;
  delete process.env.APP_URL;
});

after(async () => {
  globalThis.fetch = realFetch;
  if (url) await closeDb();
});

test('куратор и педагог предмета урока получают имя, поток, урок и шаг; без текста обращения; днём со звуком', opts, async () => {
  const g = await group('Поток А');
  const cur = await staff();
  const py = await staff();
  const math = await staff();
  await assign(cur.id, g, 'curator');
  await assign(py.id, g, 'teacher', 'python');
  await assign(math.id, g, 'teacher', 'math');
  const s = await learner(g);
  const id = await ask(s.id, g, 'Шаг «Звук a»: не слышу разницу, секретное слово', { lesson: lessonPy });
  const t = fakeTelegram();
  const r = await notifyHelp(db(), id, { send: t.send, appUrl: 'https://app.example.kz/', now: DAY });
  assert.deepEqual(r, { status: 'done', to: 2, sent: 2, failed: 0, blocked: 0 });
  assert.deepEqual(t.calls.map((c) => c.chat_id).sort(), [cur.tg, py.tg].sort(), 'педагогу другого предмета не пишем');
  const m = t.calls[0];
  assert.match(m.text, /^🙋 <b>Иванова &lt;Анна&gt; .+<\/b> просит помощи/);
  assert.match(m.text, /Группа: Поток А/);
  assert.match(m.text, /Урок: Урок 1\nШаг: Звук a\n/);
  assert.doesNotMatch(m.text, /не слышу|секретное/, 'текста обращения в Telegram нет');
  assert.equal(m.silent, false);
  const u = new URL(m.button!.web_app.url);
  assert.equal(u.searchParams.get('view'), 'help');
  assert.equal(u.searchParams.get('group'), g);
  assert.equal(m.button!.text, 'Открыть обращения');
});

test('не подключён, отключён, без Telegram, педагог другого потока: не получают; без урока: только куратор', opts, async () => {
  const g = await group('Поток Б');
  const other = await group('Поток В');
  const off = await staff({ write: false });
  const gone = await staff({ disabled: true });
  const noTg = await staff({ tg: false });
  const py = await staff();
  const elsewhere = await staff();
  await assign(off.id, g, 'curator');
  await assign(gone.id, g, 'curator');
  await assign(noTg.id, g, 'curator');
  await assign(py.id, g, 'teacher', 'python');
  await assign(elsewhere.id, other, 'curator');
  const s = await learner(g);
  const t = fakeTelegram();
  const r = await notifyHelp(db(), await ask(s.id, g, 'помогите'), { send: t.send, now: DAY });
  assert.equal(r.to, 0, 'без урока педагогу предмета не пишем, а куратор не подключён');
  assert.equal(t.calls.length, 0);
  const r2 = await notifyHelp(db(), await ask(s.id, g, 'Шаг «Дроби»: ?', { lesson: lessonMath, at: new Date(Date.now() + 11 * 60_000) }), { send: t.send, now: DAY });
  assert.equal(r2.to, 0, 'урок другого предмета: педагогу python не пишем');
});

test('ночью без звука; без APP_URL без кнопки; режим эксперта: «Поток»', opts, async () => {
  process.env.EDITION = 'expert';
  const g = await group('Читаем');
  const cur = await staff();
  await assign(cur.id, g, 'curator');
  const s = await learner(g, `Петрова Мария ${run}`);
  const t = fakeTelegram();
  await notifyHelp(db(), await ask(s.id, g, 'Шаг «Звук p»: не получается', { lesson: lessonPy }), { send: t.send, now: NIGHT });
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0].silent, true);
  assert.equal(t.calls[0].button, undefined);
  assert.match(t.calls[0].text, /Поток: Читаем/);
});

test('повтор того же участника в 10 минут: без второго сообщения; «ошибка в ФИО»: не пересылается', opts, async () => {
  const g = await group('Поток Г');
  const cur = await staff();
  await assign(cur.id, g, 'curator');
  const s = await learner(g);
  const t = fakeTelegram();
  const at = new Date();
  assert.equal((await notifyHelp(db(), await ask(s.id, g, 'первое', { at }), { send: t.send, now: DAY })).status, 'done');
  const again = await ask(s.id, g, 'второе', { at: new Date(at.getTime() + 5 * 60_000) });
  assert.equal((await notifyHelp(db(), again, { send: t.send, now: DAY })).status, 'repeat');
  const later = await ask(s.id, g, 'третье', { at: new Date(at.getTime() + 16 * 60_000) });
  assert.equal((await notifyHelp(db(), later, { send: t.send, now: DAY })).status, 'done', 'после 10 минут от предыдущего: снова пишем');
  const name = await ask(s.id, g, 'Ошибка в ФИО: Иванова', { at: new Date(at.getTime() + 40 * 60_000) });
  assert.equal((await notifyHelp(db(), name, { send: t.send, now: DAY })).status, 'skip');
  assert.equal(t.calls.length, 2);
});

test('пауза 10 минут считается от обращения, о котором бот сообщил (замечание Эльвиры 13.12)', opts, async () => {
  const g = await group('Поток Ж');
  const cur = await staff();
  await assign(cur.id, g, 'curator');
  const s = await learner(g);
  const t = fakeTelegram();
  const at = new Date();
  const min = (m: number) => new Date(at.getTime() + m * 60_000);
  const notified = async (id: string) => (await db()<{ v: boolean }[]>`select notified_at is not null as v from help_requests where id = ${id}`)[0].v;
  // Серия: 0 мин сообщено, 5 мин повтор, 12 мин снова сообщаем (от сообщённого прошло больше 10 минут)
  const a = await ask(s.id, g, 'первое', { at: min(0) });
  assert.equal((await notifyHelp(db(), a, { send: t.send, now: DAY })).status, 'done');
  assert.equal(await notified(a), true);
  const b = await ask(s.id, g, 'второе', { at: min(5) });
  assert.equal((await notifyHelp(db(), b, { send: t.send, now: DAY })).status, 'repeat');
  assert.equal(await notified(b), false);
  const c = await ask(s.id, g, 'третье', { at: min(12) });
  assert.equal((await notifyHelp(db(), c, { send: t.send, now: DAY })).status, 'done', 'раньше было бы repeat: второе в 10 минутах');
  assert.equal(t.calls.length, 2);

  // Telegram не принял ни одного: обращение не сообщено, следующее через минуту сообщаем
  const s2 = await learner(g);
  const down = fakeTelegram({ [cur.tg]: { ok: false, permanent: false, code: 'timeout' } as SendResult });
  const d = await ask(s2.id, g, 'Telegram лежит', { at: min(0) });
  const rd = await notifyHelp(db(), d, { send: down.send, now: DAY });
  assert.deepEqual([rd.status, rd.sent, rd.failed], ['done', 0, 1]);
  assert.equal(await notified(d), false);
  const e = await ask(s2.id, g, 'ещё раз', { at: min(1) });
  const re = await notifyHelp(db(), e, { send: t.send, now: DAY });
  assert.deepEqual([re.status, re.sent], ['done', 1]);
  assert.equal(await notified(e), true);

  // Педагог не подключён: сообщать некому, пауза не начинается; подключился: о следующем сообщаем
  const g2 = await group('Поток З');
  const cur2 = await staff();
  await assign(cur2.id, g2, 'curator');
  await db()`update users set bot_write_at = null where id = ${cur2.id}`;
  const s3 = await learner(g2);
  const f = await ask(s3.id, g2, 'никто не подключён', { at: min(0) });
  assert.deepEqual((await notifyHelp(db(), f, { send: t.send, now: DAY })).to, 0);
  await db()`update users set bot_write_at = now() where id = ${cur2.id}`;
  const h = await ask(s3.id, g2, 'подключился', { at: min(2) });
  const rh = await notifyHelp(db(), h, { send: t.send, now: DAY });
  assert.deepEqual([rh.status, rh.sent], ['done', 1]);
});

test('два нажатия почти разом: одно сообщение, а не два; сбой по дороге не оставляет отметку (ревью Эльвиры к #189)', opts, async () => {
  const g = await group('Поток И');
  const cur = await staff();
  await assign(cur.id, g, 'curator');
  const s = await learner(g);
  const notified = async (id: string) => (await db()<{ v: boolean }[]>`select notified_at is not null as v from help_requests where id = ${id}`)[0].v;
  // Telegram отвечает не сразу: оба обращения успевают дойти до отправки одновременно
  const calls: Parameters<Sender>[0][] = [];
  const slow: Sender = async (msg) => {
    calls.push(msg);
    await new Promise((r) => setTimeout(r, 150));
    return { ok: true };
  };
  const at = new Date();
  const a = await ask(s.id, g, 'первое', { at });
  const b = await ask(s.id, g, 'второе', { at: new Date(at.getTime() + 1_000) });
  const both = await Promise.all([notifyHelp(db(), a, { send: slow, now: DAY }), notifyHelp(db(), b, { send: slow, now: DAY })]);
  assert.deepEqual(both.map((r) => r.status).sort(), ['done', 'repeat']);
  assert.equal(calls.length, 1, 'педагогу одно сообщение');
  assert.equal([await notified(a), await notified(b)].filter(Boolean).length, 1);

  // Позднее обращение обработано раньше: более раннее в те же 10 минут тоже повтор
  const s2 = await learner(g);
  const t = fakeTelegram();
  const c = await ask(s2.id, g, 'раньше', { at });
  const d = await ask(s2.id, g, 'позже', { at: new Date(at.getTime() + 2_000) });
  assert.equal((await notifyHelp(db(), d, { send: t.send, now: DAY })).status, 'done');
  assert.equal((await notifyHelp(db(), c, { send: t.send, now: DAY })).status, 'repeat');
  assert.equal(t.calls.length, 1);

  // Сбой по дороге (отправка бросила ошибку): отметки нет, следующее обращение сообщаем
  const s3 = await learner(g);
  const boom: Sender = async () => {
    throw new Error('сеть упала');
  };
  const e = await ask(s3.id, g, 'сбой', { at });
  await assert.rejects(notifyHelp(db(), e, { send: boom, now: DAY }));
  assert.equal(await notified(e), false);
  const f = await ask(s3.id, g, 'ещё раз', { at: new Date(at.getTime() + 60_000) });
  assert.deepEqual((await notifyHelp(db(), f, { send: t.send, now: DAY })).sent, 1);
});

test('два нажатия почти разом, а по первому не ушло никому: второе ждёт и сообщает само (ревью Эльвиры к #193)', opts, async () => {
  const g = await group('Поток К');
  const cur = await staff();
  await assign(cur.id, g, 'curator');
  const s = await learner(g);
  const notified = async (id: string) => (await db()<{ v: boolean }[]>`select notified_at is not null as v from help_requests where id = ${id}`)[0].v;
  // Первая отправка: Telegram думает и не отвечает; вторая проходит
  let n = 0;
  const flaky: Sender = async () => {
    await new Promise((r) => setTimeout(r, 150));
    return ++n === 1 ? ({ ok: false, permanent: false, code: 'timeout' } as SendResult) : { ok: true };
  };
  const at = new Date();
  const a = await ask(s.id, g, 'первое', { at });
  const b = await ask(s.id, g, 'второе', { at: new Date(at.getTime() + 1_000) });
  const both = await Promise.all([notifyHelp(db(), a, { send: flaky, now: DAY }), notifyHelp(db(), b, { send: flaky, now: DAY })]);
  assert.deepEqual(both.map((r) => r.status), ['done', 'done'], 'второе не стало повтором');
  assert.deepEqual(both.map((r) => r.sent).sort(), [0, 1], 'педагогу ушло одно сообщение');
  assert.equal(n, 2);
  assert.equal([await notified(a), await notified(b)].filter(Boolean).length, 1);
});

test('403: сброс bot_write_at; временная ошибка: в счётчик, остальным уходит; HELP_ALERTS=off: ничего', opts, async () => {
  const g = await group('Поток Д');
  const blocked = await staff();
  const flaky = await staff();
  const ok = await staff();
  for (const x of [blocked, flaky, ok]) await assign(x.id, g, 'curator');
  const s = await learner(g);
  const t = fakeTelegram({
    [blocked.tg]: { ok: false, permanent: true, code: '403' },
    [flaky.tg]: { ok: false, permanent: false, code: '502' },
  });
  const r = await notifyHelp(db(), await ask(s.id, g, 'помогите'), { send: t.send, now: DAY });
  assert.deepEqual(r, { status: 'done', to: 3, sent: 1, failed: 1, blocked: 1 });
  const [row] = await db()<{ w: Date | null }[]>`select bot_write_at as w from users where id = ${blocked.id}`;
  assert.equal(row.w, null);

  process.env.HELP_ALERTS = 'off';
  const t2 = fakeTelegram();
  const s2 = await learner(g);
  assert.equal((await notifyHelp(db(), await ask(s2.id, g, 'помогите'), { send: t2.send, now: DAY })).status, 'off');
  assert.equal(t2.calls.length, 0);
});

test('POST /api/help: бот пишет педагогу; сбой Telegram участнику не мешает', opts, async () => {
  const g = await group('Поток Е');
  const cur = await staff({ lang: 'kk' });
  await assign(cur.id, g, 'curator');
  const s = await learner(g);
  const sent: { url: string; body: any }[] = [];
  let fail = false;
  globalThis.fetch = (async (u: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(u), body: JSON.parse(String(init?.body)) });
    if (fail) throw new TypeError('fetch failed');
    return new Response('{"ok":true}', { status: 200 });
  }) as typeof fetch;
  process.env.APP_URL = 'https://app.example.kz/';
  const call = async (text: string) => {
    const fields = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: s.tg, first_name: 'Тест' }) };
    const res = await route(new Request('http://localhost/api/help', {
      method: 'POST',
      headers: { 'x-telegram-init-data': new URLSearchParams({ ...fields, hash: signInitData(fields, BOT_TOKEN) }).toString(), 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'help', text, lesson_id: lessonPy }),
    }));
    return { status: res.status, body: (await res.json()) as any };
  };
  const r = await call('Шаг «Звук t»: не понимаю');
  assert.equal(r.status, 200);
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /\/sendMessage$/);
  assert.equal(sent[0].body.chat_id, cur.tg);
  assert.match(sent[0].body.text, /көмек сұрайды/, 'язык педагога в колледже: его ui_language');
  assert.match(sent[0].body.text, /Сабақ: Урок 1\nҚадам: Звук t\n/);
  assert.equal(sent[0].body.parse_mode, 'HTML');

  // Через 10 минут: снова; Telegram недоступен, а обращение сохранено и участник получает 200
  await db()`update help_requests set created_at = created_at - interval '11 minutes' where user_id = ${s.id}`;
  fail = true;
  const r2 = await call('Шаг «Звук t»: всё ещё не понимаю');
  assert.equal(r2.status, 200);
  assert.equal(sent.length, 2);
  const [{ n }] = await db()<{ n: number }[]>`select count(*)::int as n from help_requests where user_id = ${s.id}`;
  assert.equal(n, 2);
});

test('GET /api/teacher/telegram: help_on: включены ли обращения в Telegram (HELP_ALERTS)', opts, async () => {
  const g = await group('Поток Ж');
  const cur = await staff();
  await assign(cur.id, g, 'curator');
  const get = async () => {
    const fields = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: cur.tg, first_name: 'Тест' }) };
    const res = await route(new Request('http://localhost/api/teacher/telegram', {
      headers: { 'x-telegram-init-data': new URLSearchParams({ ...fields, hash: signInitData(fields, BOT_TOKEN) }).toString() },
    }));
    assert.equal(res.status, 200);
    return (await res.json()) as any;
  };
  assert.equal((await get()).help_on, true);
  process.env.HELP_ALERTS = 'off';
  assert.equal((await get()).help_on, false);
});
