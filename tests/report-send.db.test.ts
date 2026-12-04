// Утренняя рассылка отчёта (runReports, GET /api/cron/reports) на настоящем Postgres — docs/teacher-report.md, разд. 5–6.
// Telegram — подставной: считаем вызовы и отвечаем заданными кодами.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { closeDb, db } from '../api/_lib/db';
import { MAX_ATTEMPTS, runReports, type SendResult, type Sender } from '../api/_lib/reportSend';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = Date.now().toString(36);
let nextTg = 7_200_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;

// Чт 26.11 07:00 по Казахстану → отчёт за среду 25.11; пт 27.11 → за 26.11 (в этот день никто не занимался)
const NOW = new Date('2026-11-26T02:00:00Z');
const NOW_EMPTY = new Date('2026-11-27T02:00:00Z');
const NOW_PARALLEL = new Date('2026-11-25T02:00:00Z'); // ср 25.11 → отчёт за вторник 24.11 (тоже пустой)
const IN_DAY = new Date('2026-11-25T06:00:00Z'); // 25.11 11:00 по Казахстану

const groups: Record<string, string> = {};
const staff: Record<string, { id: string; tg: number }> = {};

/** Подставной Telegram: по chat_id — очередь ответов (последний повторяется), журнал вызовов */
function fakeTelegram(plan: Record<number, SendResult[]> = {}) {
  const calls: { chat_id: number; text: string; button?: { web_app: { url: string } } }[] = [];
  const send: Sender = async (msg) => {
    calls.push(msg);
    const q = plan[msg.chat_id];
    return q?.length ? (q.length > 1 ? q.shift()! : q[0]) : { ok: true };
  };
  return { calls, send, to: (k: string) => calls.filter((c) => c.chat_id === staff[k].tg) };
}

async function rows() {
  const ids = Object.values(staff).map((s) => s.id);
  const list = await db()<{ staff_id: string; kind: string; period_start: string; status: string; attempts: number; error: string | null; sent_at: Date | null }[]>`
    select staff_id, kind, period_start::text, status, attempts, error, sent_at from report_deliveries where staff_id in ${db()(ids)}`;
  const by = (k: string, period = '2026-11-25') => list.find((r) => r.staff_id === staff[k].id && r.period_start === period);
  return { list, by };
}

const far = () => Date.now() + 60_000;

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.REPORTS_ACCESS = 'groups';
  const sql = db();
  for (const [k, enabled] of [['a', true], ['b', true], ['c', false]] as const) {
    [{ id: groups[k] }] = await sql<{ id: string }[]>`
      insert into groups (title, reports_enabled) values (${`Рассылка ${k.toUpperCase()} ${run}`}, ${enabled}) returning id`;
  }
  const content = { subject: 'python', slug: `01-send-${run}`, title: 'Скидка', steps: [{ id: 's1', title: 'Знак', prompt: '?', answer_type: 'choice', options: ['>', '>='], expected: 1 }] };
  const [{ id: lessonId }] = await sql<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values ('python', ${content.slug}, 'Скидка', 1, ${sql.json(content as never)}, 'ru', true) returning id`;

  // По студенту в группах A и B, оба занимались 25.11
  for (const g of ['a', 'b']) {
    const [{ id }] = await sql<{ id: string }[]>`
      insert into users (full_name, full_name_source, birth_year, role, telegram_user_id)
      values (${`Студент ${g} ${run}`}, 'roster', 2000, 'student', ${++nextTg}) returning id`;
    await sql`insert into group_members (group_id, user_id, role) values (${groups[g]}, ${id}, 'student')`;
    await sql`insert into attempts (user_id, lesson_id, step_id, answer, is_correct, created_at)
              values (${id}, ${lessonId}, 's1', ${sql.json({ choice: 1 } as never)}, true, ${IN_DAY})`;
  }

  // Педагоги: t1 — две группы (одно сообщение); t2 — только в группе без отчётов; t3 — бот не получил права писать;
  // t4 — выключил отчёт на назначении; t5 — заблокировал бота (403); t6 — 429, потом ок; t7 — всегда 502
  const teacher = async (k: string, write = true) => {
    const t = ++nextTg;
    const [{ id }] = await sql<{ id: string }[]>`
      insert into users (full_name, full_name_source, role, telegram_user_id, bot_write_at)
      values (${`Педагог ${k} ${run}`}, 'roster', 'teacher', ${t}, ${write ? new Date() : null}) returning id`;
    staff[k] = { id, tg: t };
    return id;
  };
  const assign = (user: string, g: string, on = true) =>
    sql`insert into staff_assignments (user_id, group_id, role, subject_id, reports_on) values (${user}, ${groups[g]}, 'teacher', 'python', ${on})`;
  const t1 = await teacher('t1');
  await assign(t1, 'a');
  await assign(t1, 'b');
  await assign(await teacher('t2'), 'c');
  await assign(await teacher('t3', false), 'a');
  await assign(await teacher('t4'), 'a', false);
  for (const k of ['t5', 't6', 't7']) await assign(await teacher(k), 'a');
});

after(async () => {
  if (!url) return;
  // Чтобы повторный прогон на той же базе не рассылал «нашим» педагогам из прошлого раза
  await db()`update groups set reports_enabled = false where id in ${db()(Object.values(groups))}`;
  await closeDb();
});

test('REPORTS_ACCESS=off — ни строк, ни вызовов Telegram', opts, async () => {
  process.env.REPORTS_ACCESS = 'off';
  try {
    const tg = fakeTelegram();
    const r = await runReports(db(), { now: NOW, send: tg.send, deadline: far() });
    assert.equal(r.mode, 'off');
    assert.equal(tg.calls.length, 0);
    assert.equal((await rows()).list.length, 0);
  } finally {
    process.env.REPORTS_ACCESS = 'groups';
  }
});

test('первый запуск: одно сообщение на педагога с двумя группами; 403 — blocked, 429 — повтор; кому не положено — skipped', opts, async () => {
  const tg = fakeTelegram({
    [staff.t5.tg]: [{ ok: false, permanent: true, code: '403' }],
    [staff.t6.tg]: [{ ok: false, permanent: false, code: '429' }, { ok: true }],
    [staff.t7.tg]: [{ ok: false, permanent: false, code: '502' }],
  });
  await runReports(db(), { now: NOW, send: tg.send, appUrl: 'https://example.test/', deadline: far() });

  const t1 = tg.to('t1');
  assert.equal(t1.length, 1);
  assert.ok(t1[0].text.includes(`Рассылка A ${run}`) && t1[0].text.includes(`Рассылка B ${run}`));
  assert.match(t1[0].text, /^📊 Отчёт за 25\.11/);
  assert.ok(!t1[0].text.includes('Студент')); // в Telegram — только числа
  assert.ok(t1[0].button?.web_app.url.includes('view=report'));

  const { by } = await rows();
  assert.equal(by('t1')?.status, 'sent');
  assert.ok(by('t1')?.sent_at);
  assert.equal(by('t2'), undefined); // группа без отчётов — строки нет
  assert.deepEqual([by('t3')?.status, by('t3')?.error], ['skipped', 'no_write_access']);
  assert.deepEqual([by('t4')?.status, by('t4')?.error], ['skipped', 'reports_off']);
  assert.deepEqual([by('t5')?.status, by('t5')?.error], ['blocked', '403']);
  const [t5] = await db()<{ at: Date | null }[]>`select bot_write_at as at from users where id = ${staff.t5.id}`;
  assert.equal(t5.at, null); // 403 — бот писать не может: в кабинете снова «Подключить»
  assert.deepEqual([by('t6')?.status, by('t6')?.error, by('t6')?.attempts], ['failed', '429', 1]);
  assert.equal(tg.to('t3').length + tg.to('t4').length, 0);
});

test('повторный запуск: второй раз не шлёт; 429 дошлёт; 403 не трогает; после 5 попыток — стоп', opts, async () => {
  const tg = fakeTelegram({ [staff.t7.tg]: [{ ok: false, permanent: false, code: '502' }] });
  await runReports(db(), { now: NOW, send: tg.send, deadline: far() });
  assert.equal(tg.to('t1').length, 0);
  assert.equal(tg.to('t5').length, 0);
  assert.equal(tg.to('t6').length, 1);
  const { by } = await rows();
  assert.deepEqual([by('t6')?.status, by('t6')?.attempts], ['sent', 2]);

  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) await runReports(db(), { now: NOW, send: tg.send, deadline: far() });
  assert.equal(tg.to('t7').length, MAX_ATTEMPTS - 1); // 1-я попытка была в прошлом тесте
  const t7 = (await rows()).by('t7');
  assert.deepEqual([t7?.status, t7?.attempts, t7?.error], ['failed', MAX_ATTEMPTS, '502']);
});

test('бюджет кончился после брони — строки ждут; следующий запуск дошлёт; пустой день — empty без сообщения', opts, async () => {
  const tg = fakeTelegram();
  const r = await runReports(db(), { now: NOW_EMPTY, send: tg.send, deadline: 0 });
  assert.equal(tg.calls.length, 0);
  assert.ok(r.left >= 1);
  assert.deepEqual([(await rows()).by('t1', '2026-11-26')?.status, (await rows()).by('t1', '2026-11-26')?.attempts], ['pending', 0]);

  await runReports(db(), { now: NOW_EMPTY, send: tg.send, deadline: far() });
  assert.equal(tg.to('t1').length, 0); // 26.11 никто не занимался
  assert.equal((await rows()).by('t1', '2026-11-26')?.status, 'empty');
});

test('два запуска одновременно — каждую строку обрабатывает один (attempts = 1)', opts, async () => {
  const tg = fakeTelegram();
  await Promise.all([1, 2].map(() => runReports(db(), { now: NOW_PARALLEL, send: tg.send, deadline: far() })));
  const { list } = await rows();
  const day = list.filter((r) => r.period_start === '2026-11-24');
  assert.equal(day.length, 6); // t1, t3–t7
  for (const r of day) assert.equal(r.attempts, 1);
  assert.equal(tg.calls.length, 0);
});

test('два запуска одновременно при медленном Telegram — педагог получает одно сообщение', opts, async () => {
  // Новый педагог группы A: строки за 25.11 у него ещё нет — забронирует любой из двух запусков
  const t = ++nextTg;
  const [{ id }] = await db()<{ id: string }[]>`
    insert into users (full_name, full_name_source, role, telegram_user_id, bot_write_at)
    values (${'Педагог t8 ' + run}, 'roster', 'teacher', ${t}, now()) returning id`;
  staff.t8 = { id, tg: t };
  await db()`insert into staff_assignments (user_id, group_id, role, subject_id) values (${id}, ${groups.a}, 'teacher', 'python')`;
  const calls: number[] = [];
  const slow: Sender = async (msg) => {
    calls.push(msg.chat_id);
    await new Promise((r) => setTimeout(r, 200));
    return { ok: true };
  };
  await Promise.all([1, 2].map(() => runReports(db(), { now: NOW, send: slow, deadline: far() })));
  assert.deepEqual(calls, [t]);
  const t8 = (await rows()).by('t8');
  assert.deepEqual([t8?.status, t8?.attempts], ['sent', 1]);
});

async function newTeacher(k: string) {
  const t = ++nextTg;
  const [{ id }] = await db()<{ id: string }[]>`
    insert into users (full_name, full_name_source, role, telegram_user_id, bot_write_at)
    values (${`Педагог ${k} ${run}`}, 'roster', 'teacher', ${t}, now()) returning id`;
  staff[k] = { id, tg: t };
  await db()`insert into staff_assignments (user_id, group_id, role, subject_id) values (${id}, ${groups.a}, 'teacher', 'python')`;
}

test('сбой на одной строке не останавливает остальных: failed / internal / attempts 1', opts, async () => {
  await newTeacher('t9');
  await newTeacher('t10');
  const calls: number[] = [];
  const send: Sender = async (msg) => {
    calls.push(msg.chat_id);
    if (msg.chat_id === staff.t9.tg) throw new Error('boom');
    return { ok: true };
  };
  const r = await runReports(db(), { now: NOW, send, deadline: far() });
  assert.ok(calls.includes(staff.t10.tg));
  const { by } = await rows();
  assert.deepEqual([by('t9')?.status, by('t9')?.error, by('t9')?.attempts], ['failed', 'internal', 1]);
  assert.equal(by('t10')?.status, 'sent');
  assert.ok(r.failed >= 1);
});

test('до конца бюджета меньше таймаута отправки — не шлём с урезанным таймаутом, строка ждёт', opts, async () => {
  // t9 после прошлого теста — failed, attempts 1. Первый вызов часов (проверка в цикле) — 0, дальше — 15 с:
  // до дедлайна 20 с остаётся 5 с < SEND_TIMEOUT_MS
  let n = 0;
  const clock = () => (n++ === 0 ? 0 : 15_000);
  const tg = fakeTelegram();
  const r = await runReports(db(), { now: NOW, send: tg.send, deadline: 20_000, clock });
  assert.equal(tg.calls.length, 0);
  assert.ok(r.left >= 1);
  const t9 = (await rows()).by('t9');
  assert.deepEqual([t9?.status, t9?.attempts], ['failed', 1]);
});

test('«Подключить» во время отправки, которая получила 403, — свежее разрешение не затирается', opts, async () => {
  await newTeacher('t11');
  const send: Sender = async (msg) => {
    if (msg.chat_id !== staff.t11.tg) return { ok: true };
    // Педагог нажал «Подключить», пока бот отправлял (отдельное соединение — как POST /api/teacher/telegram)
    await db()`update users set bot_write_at = clock_timestamp() where id = ${staff.t11.id}`;
    return { ok: false, permanent: true, code: '403' };
  };
  await runReports(db(), { now: NOW, send, deadline: far() });
  assert.equal((await rows()).by('t11')?.status, 'blocked');
  const [u] = await db()<{ at: Date | null }[]>`select bot_write_at as at from users where id = ${staff.t11.id}`;
  assert.ok(u.at); // разрешение новее начала отправки — остаётся «подключены»
});

test('GET /api/cron/reports: без секрета и с чужим — 401; off — ничего не делает', opts, async () => {
  process.env.CRON_SECRET = 'cron-TEST_ONLY-secret';
  const call = (auth?: string) =>
    route(new Request('http://localhost/api/cron/reports', { headers: auth ? { authorization: auth } : {} }));
  assert.equal((await call()).status, 401);
  assert.equal((await call('Bearer wrong')).status, 401);
  assert.equal((await call('cron-TEST_ONLY-secret')).status, 401); // без «Bearer »
  process.env.REPORTS_ACCESS = 'off';
  process.env.CRISIS_ALERTS = 'off'; // тревожные (#88) — свой выключатель: настоящий Telegram в тестах не зовём
  try {
    const res = await call('Bearer cron-TEST_ONLY-secret');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { mode: 'off', crisis: { mode: 'off' } });
  } finally {
    process.env.REPORTS_ACCESS = 'groups';
    delete process.env.CRISIS_ALERTS;
  }
});

// «Когда присылать» (#97). Сб 28.11: 07:00 и 20:00 по Казахстану — отчёт за пятницу 27.11
const SAT_7 = new Date('2026-11-28T02:00:00Z');
const SAT_20 = new Date('2026-11-28T15:00:00Z');
// Пн 30.11 07:00 — недельный за 23–29.11; вт 01.12 07:00 и 20:00
const MON_7 = new Date('2026-11-30T02:00:00Z');
const TUE_7 = new Date('2026-12-01T02:00:00Z');
const TUE_20 = new Date('2026-12-01T15:00:00Z');

test('«Когда присылать»: вне окна строка ждёт (waiting, попытки не тратятся), в окне уходит; не задано — утро', opts, async () => {
  await newTeacher('w1');
  await newTeacher('w2');
  await db()`update users set notify_report_from = 20, notify_report_to = 22 where id = ${staff.w1.id}`;
  const tg = fakeTelegram();
  const r = await runReports(db(), { now: SAT_7, send: tg.send, deadline: far() });
  let R = await rows();
  assert.deepEqual([R.by('w1', '2026-11-27')?.status, R.by('w1', '2026-11-27')?.attempts], ['pending', 0]);
  assert.notEqual(R.by('w2', '2026-11-27')?.status, 'pending'); // утро по умолчанию — обработан
  assert.ok(r.waiting >= 1);
  assert.equal(tg.to('w1').length, 0);

  await runReports(db(), { now: SAT_20, send: tg.send, deadline: far() });
  R = await rows();
  assert.notEqual(R.by('w1', '2026-11-27')?.status, 'pending'); // 20:00 — в окне
  assert.equal(R.by('w1', '2026-11-27')?.attempts, 1);
});

test('недельный отчёт: понедельник вне окна — дошлём во вторник в окне, а не потеряем', opts, async () => {
  const tg = fakeTelegram();
  await runReports(db(), { now: MON_7, send: tg.send, deadline: far() });
  let R = await rows();
  const week = (k: string) => R.list.find((x) => x.staff_id === staff[k].id && x.kind === 'week' && x.period_start === '2026-11-23');
  assert.equal(week('w1')?.status, 'pending'); // окно 20–22
  assert.notEqual(week('w2')?.status, 'pending');

  await runReports(db(), { now: TUE_7, send: tg.send, deadline: far() }); // вторник утром — у w1 всё ещё не окно
  R = await rows();
  assert.equal(week('w1')?.status, 'pending');

  await runReports(db(), { now: TUE_20, send: tg.send, deadline: far() });
  R = await rows();
  assert.notEqual(week('w1')?.status, 'pending'); // недельный дослан во вторник
  assert.notEqual(R.list.find((x) => x.staff_id === staff.w1.id && x.kind === 'day' && x.period_start === '2026-11-30')?.status, 'pending');
});

test('ночное и круглосуточное окно — не в 00:07, а в начале окна; узкое окно сорвалось — дошлём в окно следующего дня', opts, async () => {
  await newTeacher('n1'); // 22 → 6
  await newTeacher('n2'); // 8 → 8, весь день
  await newTeacher('n3'); // 20 → 21, первая попытка — 429
  await db()`update users set notify_report_from = 22, notify_report_to = 6 where id = ${staff.n1.id}`;
  await db()`update users set notify_report_from = 8, notify_report_to = 8 where id = ${staff.n2.id}`;
  await db()`update users set notify_report_from = 20, notify_report_to = 21 where id = ${staff.n3.id}`;
  // 03.12 в группе A занимались — отчёт не пустой, Telegram вызывается
  const [{ id: lessonId }] = await db()<{ id: string }[]>`select id from lessons where slug = ${`01-send-${run}`}`;
  const [{ id: studentId }] = await db()<{ id: string }[]>`select id from users where full_name = ${`Студент a ${run}`}`;
  await db()`insert into attempts (user_id, lesson_id, step_id, answer, is_correct, created_at)
             values (${studentId}, ${lessonId}, 's1', ${db().json({ choice: 1 } as never)}, true, ${new Date('2026-12-03T06:00:00Z')})`;
  const tick = (iso: string, plan: Record<number, SendResult[]> = {}) =>
    runReports(db(), { now: new Date(iso), send: fakeTelegram(plan).send, deadline: far() });
  const st = async (k: string, p = '2026-12-03') => {
    const r = (await rows()).list.find((x) => x.staff_id === staff[k].id && x.kind === 'day' && x.period_start === p);
    return [r?.status, r?.attempts];
  };

  await tick('2026-12-03T19:07:00Z'); // 04.12 00:07 по Казахстану: отчёт за 03.12 положен, но окна n1 / n2 начались раньше
  assert.deepEqual(await st('n1'), ['pending', 0]);
  assert.deepEqual(await st('n2'), ['pending', 0]);

  await tick('2026-12-04T03:07:00Z'); // 08:07 — n2 в начале своего окна
  assert.notEqual((await st('n2'))[0], 'pending');
  assert.deepEqual(await st('n1'), ['pending', 0]);

  await tick('2026-12-04T15:07:00Z', { [staff.n3.tg]: [{ ok: false, permanent: false, code: '429' }] }); // 20:07 — 429
  assert.deepEqual(await st('n3'), ['failed', 1]);

  await tick('2026-12-04T17:07:00Z'); // 22:07 — n1 в начале окна
  assert.notEqual((await st('n1'))[0], 'pending');
  assert.deepEqual(await st('n3'), ['failed', 1]); // 22:07 — не окно n3

  await tick('2026-12-05T15:07:00Z'); // 05.12 20:07 — «вчера» уже 04.12, но 03.12 у n3 дошлём
  const [s3, a3] = await st('n3');
  assert.ok(s3 !== 'failed' && s3 !== 'pending', String(s3));
  assert.equal(a3, 2);
});
