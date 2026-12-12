// Платный курс эксперта: оплата в Акселе → веб-хук /api/aksel → кнопка startapp=p_<#Contact.ID#> (миграция 023, paid.ts).
// Запускается, только если задан TEST_DATABASE_URL (в CI — чистая база в контейнере).
// Никогда не указывайте здесь рабочую базу: тест создаёт свои потоки и пользователей. Имена и коды выдуманные.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { EXPERT_CONSENT_VERSION } from '../api/_lib/profile';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const SECRET = 'test_only_aksel_secret_0123456789';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
let nextTg = 7_700_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;
const rnd = () => Math.random().toString(36).slice(2, 10);
let streamId = '';
let paidLink = '';
let freeLink = '';
let authorTg = 0;
const saved = { EDITION: process.env.EDITION, AKSEL: process.env.AKSEL_WEBHOOK_SECRET, URL: process.env.COURSE_INFO_URL };

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  process.env.EDITION = 'expert';
  process.env.AKSEL_WEBHOOK_SECRET = SECRET;
  process.env.COURSE_INFO_URL = 'https://example.org/kurs';
  const sql = db();
  [{ id: streamId }] = await sql<{ id: string }[]>`insert into groups (title) values ('Платный поток тест') returning id`;
  const [{ id: freeId }] = await sql<{ id: string }[]>`insert into groups (title) values ('Бесплатный поток тест') returning id`;
  paidLink = `c_PaidTest${rnd()}${rnd()}`;
  freeLink = `c_FreeTest${rnd()}${rnd()}`;
  await sql`insert into course_links (token, group_id, max_joins, access_days, paid) values (${paidLink}, ${streamId}, 1, 30, true)`;
  await sql`insert into course_links (token, group_id, access_days) values (${freeLink}, ${freeId}, 30)`;
  authorTg = ++nextTg;
  const [{ id: authorId }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, birth_year, role)
    values (${authorTg}, 'Автор Тестовый', 'roster', 1985, 'teacher') returning id`;
  await sql`insert into staff_assignments (user_id, group_id, role) values (${authorId}, ${streamId}, 'curator')`;
});

after(async () => {
  for (const [k, v] of [['EDITION', saved.EDITION], ['AKSEL_WEBHOOK_SECRET', saved.AKSEL], ['COURSE_INFO_URL', saved.URL]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  if (url) await closeDb();
});

function initData(telegramId: number, startParam?: string): string {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: telegramId, first_name: 'Тест', language_code: 'ru' }),
  };
  if (startParam) fields.start_param = startParam;
  return new URLSearchParams({ ...fields, hash: signInitData(fields, BOT_TOKEN) }).toString();
}

async function call(method: string, path: string, tg: number, o: { startParam?: string; body?: unknown } = {}) {
  const res = await route(
    new Request(`http://localhost${path}`, {
      method,
      headers: { 'x-telegram-init-data': initData(tg, o.startParam), 'content-type': 'application/json' },
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
    }),
  );
  return { status: res.status, body: (await res.json()) as any };
}

async function hook(q: Record<string, string>, init: RequestInit = {}) {
  const res = await route(new Request(`http://localhost/api/aksel?${new URLSearchParams(q)}`, init));
  return { status: res.status, body: (await res.json()) as any };
}

const contact = () => `Ct${rnd()}${rnd()}${rnd()}`.slice(0, 22).padEnd(22, 'x');
const join = (tg: number, sp: string) =>
  call('POST', '/api/join', tg, { startParam: sp, body: { full_name: 'Покупатель Тестовый', consent: true, doc_version: EXPERT_CONSENT_VERSION } });

async function until(tg: number): Promise<Date | null> {
  const [row] = await db()<{ access_until: Date | null }[]>`
    select m.access_until from group_members m join users u on u.id = m.user_id
     where u.telegram_user_id = ${tg} and m.group_id = ${streamId}`;
  assert.ok(row, 'участник в платном потоке');
  return row.access_until;
}
const days = (d: Date | null) => Math.round(((d?.getTime() ?? 0) - Date.now()) / 86_400_000);

test('веб-хук: без секрета или с чужим — 403; без контакта, с бесплатной ссылкой — 400', opts, async () => {
  const c = contact();
  assert.equal((await hook({ token: c, course: paidLink })).status, 403);
  assert.equal((await hook({ secret: 'wrong_secret_wrong_secret_00000', token: c, course: paidLink })).status, 403);
  assert.equal((await hook({ secret: SECRET, token: 'short', course: paidLink })).status, 400);
  assert.equal((await hook({ secret: SECRET, token: c, course: freeLink })).status, 400);
  const [row] = await db()`select 1 from paid_access where contact_id = ${c}`;
  assert.equal(row, undefined);
});

test('платную ссылку курса нельзя открыть без оплаты — paid_only; автор входит участником', opts, async () => {
  const me = await call('GET', '/api/me', ++nextTg, { startParam: paidLink });
  assert.equal(me.body.join.status, 'paid_only');
  assert.equal((await join(nextTg, paidLink)).status, 409);
  const a = await call('GET', '/api/me', authorTg, { startParam: paidLink });
  assert.equal(a.body.join.status, 'course'); // у автора нет согласия — сначала анкета, как раньше
  assert.equal(a.body.course_url, 'https://example.org/kurs');
});

test('оплата → кнопка: анкета, поток со сроком 30 дней; предел входов ссылки не мешает', opts, async () => {
  const c = contact();
  assert.equal((await call('GET', '/api/me', ++nextTg, { startParam: `p_${c}` })).body.join.status, 'not_paid');
  const h = await hook({ secret: SECRET, token: c, course: paidLink, order: 'ord-1', email: 'buyer@example.org' });
  assert.deepEqual(h.body, { ok: true, result: 'created' });
  const tg = nextTg;
  const me = await call('GET', '/api/me', tg, { startParam: `p_${c}` });
  assert.equal(me.body.join.status, 'course');
  const j = await join(tg, `p_${c}`);
  assert.equal(j.status, 200);
  assert.equal(j.body.join.status, 'joined');
  assert.ok(Math.abs(days(await until(tg)) - 31) <= 1);
  // Второй покупатель: max_joins = 1, но вход по оплате предел не считает
  const c2 = contact();
  await hook({ secret: SECRET, token: c2, course: paidLink, order: 'ord-2' });
  const j2 = await join(++nextTg, `p_${c2}`);
  assert.equal(j2.body.join.status, 'joined');
  // Той же оплатой другой Telegram не войдёт
  assert.equal((await call('GET', '/api/me', ++nextTg, { startParam: `p_${c}` })).body.join.status, 'used');
  assert.equal((await join(nextTg, `p_${c}`)).status, 409);
  // Повтор кнопки — already_yours
  assert.equal((await call('GET', '/api/me', tg, { startParam: `p_${c}` })).body.join.status, 'already_yours');
});

test('повтор того же заказа ничего не меняет; новый заказ продлевает срок ещё на 30 дней', opts, async () => {
  const c = contact();
  await hook({ secret: SECRET, token: c, course: paidLink, order: 'A' });
  assert.equal((await hook({ secret: SECRET, token: c, course: paidLink, order: 'A' })).body.result, 'exists');
  const tg = ++nextTg;
  await join(tg, `p_${c}`);
  const first = await until(tg);
  const h = await hook({ secret: SECRET, token: c, course: paidLink, order: 'B' }, {});
  assert.equal(h.body.result, 'renewed');
  const me = await call('GET', '/api/me', tg, { startParam: `p_${c}` });
  assert.equal(me.body.join.status, 'extended');
  assert.equal(Math.round(((await until(tg))!.getTime() - first!.getTime()) / 86_400_000), 30);
  assert.equal((await call('GET', '/api/me', tg, { startParam: `p_${c}` })).body.join.status, 'already_yours');
});

test('две оплаты до входа — сразу два срока; веб-хук принимает POST с JSON', opts, async () => {
  const c = contact();
  const post = (order: string) =>
    hook({}, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ secret: SECRET, token: c, course: paidLink, order }) });
  assert.equal((await post('X1')).body.result, 'created');
  assert.equal((await post('X2')).body.result, 'renewed');
  const tg = ++nextTg;
  await join(tg, `p_${c}`);
  assert.ok(Math.abs(days(await until(tg)) - 61) <= 1);
});

test('участник в базе (вошёл по другой ссылке) открывает кнопку оплаты — в поток без анкеты', opts, async () => {
  const tg = ++nextTg;
  const j = await join(tg, freeLink);
  assert.equal(j.body.join.status, 'joined');
  const c = contact();
  await hook({ secret: SECRET, token: c, course: paidLink, order: 'Z' });
  const me = await call('GET', '/api/me', tg, { startParam: `p_${c}` });
  assert.equal(me.body.join.status, 'joined');
  assert.ok(Math.abs(days(await until(tg)) - 31) <= 1);
});
