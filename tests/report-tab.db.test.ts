// Вкладка «Отчёт» и «Подключить» (docs/teacher-report.md, разд. 5): GET/POST /api/teacher/telegram, предметы в /api/curator/groups.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const run = Date.now().toString(36);
let nextTg = 7_300_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;

let groupId = '';
const who: Record<string, { id: string; tg: number }> = {};

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  process.env.REPORTS_ACCESS = 'groups';
  const sql = db();
  [{ id: groupId }] = await sql<{ id: string }[]>`
    insert into groups (title, reports_enabled) values (${'Отчёт-вкладка ' + run}, true) returning id`;
  const user = async (k: string, role: 'teacher' | 'student') => {
    const tg = ++nextTg;
    const [{ id }] = await sql<{ id: string }[]>`
      insert into users (full_name, full_name_source, birth_year, role, telegram_user_id)
      values (${`${k} ${run}`}, 'roster', 1990, ${role}, ${tg}) returning id`;
    who[k] = { id, tg };
    return id;
  };
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${await user('teacher', 'teacher')}, ${groupId}, 'teacher', 'python')`;
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${await user('teacher2', 'teacher')}, ${groupId}, 'teacher', 'python')`;
  await sql`insert into staff_assignments (user_id, group_id, role) values (${await user('curator', 'teacher')}, ${groupId}, 'curator')`;
  await sql`insert into staff_roles (user_id, role) values (${await user('methodist', 'teacher')}, 'methodist')`;
  await sql`insert into staff_roles (user_id, role) values (${await user('admin', 'teacher')}, 'admin')`;
  await user('student', 'student');
});

after(async () => {
  if (!url) return;
  await db()`update groups set reports_enabled = false where id = ${groupId}`; // повторный прогон рассылки на этой базе — не нашим
  await closeDb();
});

function initData(telegramId: number) {
  const f = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: telegramId, first_name: 'Т' }) };
  return new URLSearchParams({ ...f, hash: signInitData(f, BOT_TOKEN) }).toString();
}
async function call(method: string, path: string, k?: string, body?: unknown) {
  const headers: Record<string, string> = k ? { 'x-telegram-init-data': initData(who[k].tg) } : {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await route(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: res.status, body: (await res.json()) as any };
}
/** needed / connected без окон «Когда присылать» (#97) */
const nc = (b: { needed: boolean; connected: boolean }) => ({ needed: b.needed, connected: b.connected });
const writeAt = async (k: string) =>
  (await db()<{ at: Date | null }[]>`select bot_write_at as at from users where id = ${who[k].id}`)[0].at;

test('педагог: не подключён → «Подключить» записывает bot_write_at только ему → подключён', opts, async () => {
  assert.deepEqual(nc((await call('GET', '/api/teacher/telegram', 'teacher')).body), { needed: true, connected: false });
  const r = await call('POST', '/api/teacher/telegram', 'teacher');
  assert.equal(r.status, 200);
  assert.deepEqual(nc(r.body), { needed: true, connected: true });
  assert.ok(await writeAt('teacher'));
  assert.equal(await writeAt('teacher2'), null); // другой педагог той же группы не тронут
});

test('403 при отправке сбрасывает bot_write_at → «не подключены»; снова «Подключить» → подключены', opts, async () => {
  await db()`update users set bot_write_at = null where id = ${who.teacher.id}`; // так делает runReports на blocked
  assert.deepEqual(nc((await call('GET', '/api/teacher/telegram', 'teacher')).body), { needed: true, connected: false });
  assert.deepEqual(nc((await call('POST', '/api/teacher/telegram', 'teacher')).body), { needed: true, connected: true });
});

test('отчёт не положен — needed: false (REPORTS_ACCESS=off, группа без отчётов, reports_on=false); all — положен', opts, async () => {
  const sql = db();
  const needed = async () => (await call('GET', '/api/teacher/telegram', 'teacher')).body.needed;
  try {
    process.env.REPORTS_ACCESS = 'off';
    assert.equal(await needed(), false);
    process.env.REPORTS_ACCESS = 'groups';
    await sql`update groups set reports_enabled = false where id = ${groupId}`;
    assert.equal(await needed(), false);
    process.env.REPORTS_ACCESS = 'all';
    assert.equal(await needed(), true);
    process.env.REPORTS_ACCESS = 'groups';
    await sql`update groups set reports_enabled = true where id = ${groupId}`;
    await sql`update staff_assignments set reports_on = false where user_id = ${who.teacher.id}`;
    assert.equal(await needed(), false);
  } finally {
    process.env.REPORTS_ACCESS = 'groups';
    await sql`update groups set reports_enabled = true where id = ${groupId}`;
    await sql`update staff_assignments set reports_on = true where user_id = ${who.teacher.id}`;
  }
  assert.equal(await needed(), true);
});

test('куратор и методист без назначения педагогом — needed: false; студент — 403; без initData — 401', opts, async () => {
  assert.equal((await call('GET', '/api/teacher/telegram', 'curator')).body.needed, false);
  assert.equal((await call('GET', '/api/teacher/telegram', 'methodist')).body.needed, false);
  assert.equal((await call('GET', '/api/teacher/telegram', 'student')).status, 403);
  assert.equal((await call('POST', '/api/teacher/telegram', 'student')).status, 403);
  assert.equal((await call('GET', '/api/teacher/telegram')).status, 401);
  assert.equal((await call('POST', '/api/teacher/telegram')).status, 401);
});

test('#88: crisis_needed — куратору группы с тьютором; педагогу и методисту — нет; TUTOR_ACCESS / CRISIS_ALERTS off — нет', opts, async () => {
  const sql = db();
  const cn = async (k: string) => (await call('GET', '/api/teacher/telegram', k)).body.crisis_needed;
  const was = { t: process.env.TUTOR_ACCESS, c: process.env.CRISIS_ALERTS };
  try {
    delete process.env.TUTOR_ACCESS;
    delete process.env.CRISIS_ALERTS;
    assert.equal(await cn('curator'), false, 'тьютор группе не включён — тревожных не будет');
    await sql`update groups set tutor_enabled = true where id = ${groupId}`;
    assert.equal(await cn('curator'), true);
    assert.equal(await cn('teacher'), false);
    assert.equal(await cn('methodist'), false);
    process.env.TUTOR_ACCESS = 'off';
    assert.equal(await cn('curator'), false);
    process.env.TUTOR_ACCESS = 'all';
    await sql`update groups set tutor_enabled = false where id = ${groupId}`;
    assert.equal(await cn('curator'), true);
    process.env.CRISIS_ALERTS = 'off';
    assert.equal(await cn('curator'), false);
  } finally {
    if (was.t === undefined) delete process.env.TUTOR_ACCESS;
    else process.env.TUTOR_ACCESS = was.t;
    if (was.c === undefined) delete process.env.CRISIS_ALERTS;
    else process.env.CRISIS_ALERTS = was.c;
    await sql`update groups set tutor_enabled = false where id = ${groupId}`;
  }
  // окно тревожных — своё, отдельно от отчёта
  const r = await call('POST', '/api/teacher/notify', 'curator', { crisis: { from: 8, to: 23 } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.windows.crisis, { from: 8, to: 23, custom: true });
  assert.equal(r.body.windows.report.custom, false);
});

test('#104: /api/admin/crisis-coverage — только администратору колледжа', opts, async () => {
  for (const k of ['curator', 'teacher', 'methodist']) assert.equal((await call('GET', '/api/admin/crisis-coverage', k)).status, 403, k);
  assert.equal((await call('GET', '/api/admin/crisis-coverage', 'student')).status, 403);
  assert.equal((await call('GET', '/api/admin/crisis-coverage')).status, 401);
  const r = await call('GET', '/api/admin/crisis-coverage', 'admin');
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.body.curators) && Array.isArray(r.body.groups));
});

test('/api/curator/groups отдаёт предметы колледжа с названиями (для выбора на вкладке «Отчёт»)', opts, async () => {
  const r = await call('GET', '/api/curator/groups', 'teacher');
  assert.equal(r.status, 200);
  const g = r.body.groups.find((x: { id: string }) => x.id === groupId);
  assert.deepEqual(g.subjects, ['python']);
  assert.ok(r.body.subjects.some((s: { id: string; title: string }) => s.id === 'python' && s.title));
});

test('«Когда присылать»: по умолчанию утро 07–09; своё окно сохраняется только себе; null — снова утро', opts, async () => {
  const win = async (k: string) => (await call('GET', '/api/teacher/telegram', k)).body.windows;
  assert.deepEqual(await win('teacher'), {
    report: { from: 7, to: 9, custom: false },
    crisis: { from: 7, to: 9, custom: false },
    default: { from: 7, to: 9 },
    crisis_default: { from: 7, to: 9 },
  });
  const r = await call('POST', '/api/teacher/notify', 'teacher', { report: { from: 22, to: 6 } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.windows.report, { from: 22, to: 6, custom: true });
  assert.deepEqual(r.body.windows.crisis, { from: 7, to: 9, custom: false }); // не передали — не тронут
  assert.deepEqual((await win('teacher2')).report, { from: 7, to: 9, custom: false }); // другой педагог не тронут
  const c = await call('POST', '/api/teacher/notify', 'curator', { crisis: { from: 8, to: 8 } }); // 8 → 8 — круглосуточно
  assert.deepEqual(c.body.windows.crisis, { from: 8, to: 8, custom: true });
  assert.deepEqual((await call('POST', '/api/teacher/notify', 'teacher', { report: null })).body.windows.report, { from: 7, to: 9, custom: false });
});

test('«Когда присылать»: неверное время — 400; студент — 403; без initData — 401', opts, async () => {
  for (const report of [{ from: 24, to: 6 }, { from: -1, to: 6 }, { from: 7.5, to: 9 }, { from: '7', to: 9 }, { from: 7 }, 7, [7, 9]]) {
    const r = await call('POST', '/api/teacher/notify', 'teacher', { report });
    assert.equal(r.status, 400, JSON.stringify(report));
    assert.equal(r.body.error, 'bad_window');
  }
  assert.equal((await call('POST', '/api/teacher/notify', 'teacher', {})).status, 400); // нечего сохранять
  assert.equal((await call('POST', '/api/teacher/notify', 'student', { report: { from: 7, to: 9 } })).status, 403);
  assert.equal((await call('POST', '/api/teacher/notify', undefined, { report: { from: 7, to: 9 } })).status, 401);
  const [u] = await db()<{ f: number | null }[]>`select notify_report_from as f from users where id = ${who.teacher.id}`;
  assert.equal(u.f, null); // после отказов окно не изменилось
});
