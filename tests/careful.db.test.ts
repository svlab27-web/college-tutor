// «Бережный режим» потока (D6, миграция 017): переключатель автора курса в кабинете.
// Запускается, только если задан TEST_DATABASE_URL (в CI — чистая база в контейнере со всеми миграциями).
// Никогда не указывайте здесь рабочую базу: тест создаёт свои потоки и пользователей.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { carefulFor } from '../api/_lib/careful';
import { closeDb, db } from '../api/_lib/db';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = String(Date.now());
let nextTg = Math.floor(Date.now() / 1000) * 1000 + 700_000;
let groupId = '';
let otherGroupId = '';
let authorTg = 0;
let strangerTg = 0;
let adminTg = 0;
let teacherTg = 0; // педагог этого потока, не куратор
let studentId = '';
const wasEdition = process.env.EDITION;

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  process.env.EDITION = 'expert';
  const sql = db();
  [{ id: groupId }] = await sql<{ id: string }[]>`insert into groups (title, tutor_enabled) values (${'Поток бережный ' + run}, true) returning id`;
  [{ id: otherGroupId }] = await sql<{ id: string }[]>`insert into groups (title) values (${'Поток другой ' + run}) returning id`;
  const staff = async (group: string) => {
    const tg = ++nextTg;
    const [{ id }] = await sql<{ id: string }[]>`
      insert into users (telegram_user_id, full_name, full_name_source, birth_year, role)
      values (${tg}, 'Автор Тестовый', 'roster', 1985, 'teacher') returning id`;
    await sql`insert into staff_assignments (user_id, group_id, role) values (${id}, ${group}, 'curator')`;
    return tg;
  };
  authorTg = await staff(groupId);
  strangerTg = await staff(otherGroupId);
  const user = async () => {
    const tg = ++nextTg;
    const [{ id }] = await sql<{ id: string }[]>`
      insert into users (telegram_user_id, full_name, full_name_source, birth_year, role)
      values (${tg}, 'Сотрудник Тестовый', 'roster', 1985, 'teacher') returning id`;
    return { tg, id };
  };
  const adm = await user();
  await sql`insert into staff_roles (user_id, role) values (${adm.id}, 'admin')`;
  adminTg = adm.tg;
  const tch = await user();
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${tch.id}, ${groupId}, 'teacher', 'python')`;
  teacherTg = tch.tg;
  [{ id: studentId }] = await sql<{ id: string }[]>`
    insert into users (full_name, full_name_source, birth_year, role) values ('Участник Тестовый', 'roster', 1990, 'student') returning id`;
  await sql`insert into group_members (group_id, user_id, role) values (${groupId}, ${studentId}, 'student')`;
});

after(async () => {
  if (wasEdition === undefined) delete process.env.EDITION;
  else process.env.EDITION = wasEdition;
  if (url) await closeDb();
});

function initData(telegramId: number): string {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: telegramId, first_name: 'Тест', language_code: 'ru' }),
  };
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

test('эксперт: по умолчанию выключен; автор включает и выключает свой поток', opts, async () => {
  const list = await call('GET', '/api/curator/groups', authorTg);
  assert.equal(list.status, 200);
  assert.equal(list.body.careful_ready, true);
  assert.equal(list.body.groups.find((g: any) => g.id === groupId).careful_mode, false);
  assert.equal(await carefulFor(db(), studentId), false);

  const on = await call('PATCH', `/api/curator/groups/${groupId}`, authorTg, { careful_mode: true });
  assert.equal(on.status, 200);
  assert.deepEqual(on.body.group, { id: groupId, careful_mode: true });
  assert.equal((await call('GET', '/api/curator/groups', authorTg)).body.groups.find((g: any) => g.id === groupId).careful_mode, true);
  assert.equal(await carefulFor(db(), studentId), true);

  const off = await call('PATCH', `/api/curator/groups/${groupId}`, authorTg, { careful_mode: false });
  assert.equal(off.body.group.careful_mode, false);
  assert.equal(await carefulFor(db(), studentId), false);
});

test('чужой поток — 404, флаг не меняется; не boolean — 400', opts, async () => {
  const r = await call('PATCH', `/api/curator/groups/${groupId}`, strangerTg, { careful_mode: true });
  assert.equal(r.status, 404);
  const [g] = await db()<{ careful_mode: boolean }[]>`select careful_mode from groups where id = ${groupId}`;
  assert.equal(g.careful_mode, false);
  assert.equal((await call('PATCH', `/api/curator/groups/${groupId}`, authorTg, { careful_mode: 'yes' })).status, 400);
  assert.equal((await call('PATCH', '/api/curator/groups/not-a-uuid', authorTg, { careful_mode: true })).status, 404);
});

test('колледж: переключателя нет (404), в списке групп флага нет, защита у студента всегда', opts, async () => {
  process.env.EDITION = 'college';
  try {
    assert.equal((await call('PATCH', `/api/curator/groups/${groupId}`, authorTg, { careful_mode: true })).status, 404);
    const list = await call('GET', '/api/curator/groups', authorTg);
    assert.equal(list.body.careful_ready, false);
    assert.equal('careful_mode' in list.body.groups.find((g: any) => g.id === groupId), false);
    assert.equal(await carefulFor(db(), studentId), true);
    assert.equal(await carefulFor(db(), null), true);
  } finally {
    process.env.EDITION = 'expert';
  }
});

test('права: администратор переключает любой поток, педагог потока (не куратор) — 404', opts, async () => {
  const a = await call('PATCH', `/api/curator/groups/${groupId}`, adminTg, { careful_mode: true });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal((await call('PATCH', `/api/curator/groups/${groupId}`, teacherTg, { careful_mode: false })).status, 404);
  const [g] = await db()<{ careful_mode: boolean }[]>`select careful_mode from groups where id = ${groupId}`;
  assert.equal(g.careful_mode, true);
  await call('PATCH', `/api/curator/groups/${groupId}`, adminTg, { careful_mode: false });
});

test('«Обращения»: тревожные автору обещаем только при «Бережном режиме» его потока', opts, async () => {
  const off = await call('GET', '/api/teacher/telegram', authorTg);
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(off.body.crisis_needed, false);
  await call('PATCH', `/api/curator/groups/${groupId}`, authorTg, { careful_mode: true });
  assert.equal((await call('GET', '/api/teacher/telegram', authorTg)).body.crisis_needed, true);
  await call('PATCH', `/api/curator/groups/${groupId}`, authorTg, { careful_mode: false });
});
