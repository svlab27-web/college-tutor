// Кабинет автора курса в браузере (режим «эксперт»; миграция 015, docs/web-login.md) на настоящем Postgres.
// Запускается, только если задан TEST_DATABASE_URL. Никогда не указывайте рабочую базу. Имена выдуманные.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { route } from '../api/_lib/router';
import { notifier } from '../api/_lib/routes/web';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const SECRET = 'test_secret_value';
const ORIGIN = 'http://localhost';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
let nextTg = 7_700_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;
let authorTg = 0;
let authorId = '';
let studentTg = 0;
const sent: { chat: number; text: string }[] = [];
const was = { edition: process.env.EDITION, send: notifier.send };

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  process.env.TG_WEBHOOK_SECRET = SECRET;
  process.env.EDITION = 'expert';
  notifier.send = async (chat, text) => void sent.push({ chat, text });
  const sql = db();
  const [{ id: g }] = await sql<{ id: string }[]>`insert into groups (title) values ('Поток веб тест') returning id`;
  authorTg = ++nextTg;
  [{ id: authorId }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, birth_year, role)
    values (${authorTg}, 'Автор Браузерный', 'roster', 1985, 'teacher') returning id`;
  await sql`insert into staff_assignments (user_id, group_id, role) values (${authorId}, ${g}, 'curator')`;
  studentTg = ++nextTg;
  await sql`insert into users (telegram_user_id, full_name, full_name_source, birth_year, role)
            values (${studentTg}, 'Участник Тестовый', 'self', 1990, 'student')`;
});

after(async () => {
  notifier.send = was.send;
  if (was.edition === undefined) delete process.env.EDITION;
  else process.env.EDITION = was.edition;
  if (url) await closeDb();
});

function initData(telegramId: number): string {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: telegramId, first_name: 'Тест', language_code: 'ru' }),
  };
  return new URLSearchParams({ ...fields, hash: signInitData(fields, BOT_TOKEN) }).toString();
}

interface Call { tg?: number; cookie?: string; origin?: string | null; site?: string; body?: unknown; base?: string }
async function call(method: string, path: string, o: Call = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36' };
  if (o.tg) headers['x-telegram-init-data'] = initData(o.tg);
  if (o.cookie) headers.cookie = `__Host-ct_web=${o.cookie}`;
  const origin = o.origin === undefined ? (method === 'GET' ? null : ORIGIN) : o.origin;
  if (origin) headers.origin = origin;
  if (o.site) headers['sec-fetch-site'] = o.site;
  const res = await route(new Request(`${o.base ?? ORIGIN}${path}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) }));
  return { status: res.status, body: (await res.json()) as any, cookie: res.headers.get('set-cookie') };
}

async function bot(tg: number, text: string) {
  const res = await route(new Request(`${ORIGIN}/api/bot`, {
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': SECRET, 'content-type': 'application/json' },
    body: JSON.stringify({ message: { chat: { id: tg, type: 'private' }, from: { id: tg }, text } }),
  }));
  return (await res.json()) as any;
}

const keyOf = (link: string) => link.match(/#login=([A-Za-z0-9_-]{43})$/)![1];
async function login(): Promise<string> {
  const link = await call('POST', '/api/web/link', { tg: authorTg });
  assert.equal(link.status, 200, JSON.stringify(link.body));
  const r = await call('POST', '/api/web/login', { body: { token: keyOf(link.body.url) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.cookie!.match(/^__Host-ct_web=([A-Za-z0-9_-]{43});/)![1];
}

test('college: адресов входа из браузера нет, cookie не смотрим', opts, async () => {
  process.env.EDITION = 'college';
  try {
    assert.equal((await call('POST', '/api/web/link', { tg: authorTg })).status, 404);
    assert.equal((await call('POST', '/api/web/login', { body: { token: 'x'.repeat(43) } })).status, 404);
    assert.equal((await call('GET', '/api/curator/groups', { cookie: 'a'.repeat(43) })).status, 401);
    const b = await bot(authorTg, '/cabinet');
    assert.ok(!JSON.stringify(b).includes('#login='));
  } finally {
    process.env.EDITION = 'expert';
  }
});

test('ссылка входа: только из Telegram и только автору; одноразовая, 5 минут', opts, async () => {
  const link = await call('POST', '/api/web/link', { tg: authorTg });
  assert.equal(link.status, 200);
  assert.match(link.body.url, /^http:\/\/localhost\/teacher\.html#login=[A-Za-z0-9_-]{43}$/);
  assert.equal((await call('POST', '/api/web/link', { tg: studentTg })).status, 403);
  const cookie = await login();
  assert.equal((await call('POST', '/api/web/link', { cookie })).status, 401); // браузер сам себе ссылок не выдаёт

  const key = keyOf(link.body.url);
  const sentBefore = sent.length;
  const r = await call('POST', '/api/web/login', { body: { token: key } });
  assert.equal(r.status, 200);
  assert.match(r.cookie!, /^__Host-ct_web=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict$/);
  assert.equal(sent.length, sentBefore + 1);
  assert.equal(sent.at(-1)!.chat, authorTg);
  assert.match(sent.at(-1)!.text, /^Вход в кабинет «.+» из браузера: \d\d\.\d\d \d\d:\d\d \(время Казахстана\), Chrome · macOS\./);
  assert.match(sent.at(-1)!.text, /\/logout_all/);
  // Второй раз тот же ключ — нет
  const again = await call('POST', '/api/web/login', { body: { token: key } });
  assert.deepEqual([again.status, again.body.error], [401, 'login_expired']);
  // Просроченный — нет
  const old = await call('POST', '/api/web/link', { tg: authorTg });
  await db()`update web_login_tokens set expires_at = now() - interval '1 second' where used_at is null`;
  assert.equal((await call('POST', '/api/web/login', { body: { token: keyOf(old.body.url) } })).status, 401);
  // С чужого сайта — нет; кривой ключ — 400
  const other = await call('POST', '/api/web/link', { tg: authorTg });
  assert.equal((await call('POST', '/api/web/login', { origin: 'https://evil.example', body: { token: keyOf(other.body.url) } })).status, 403);
  assert.equal((await call('POST', '/api/web/login', { body: { token: 'short' } })).status, 400);
  // В базе — только хэши
  const [{ n }] = await db()<{ n: number }[]>`select count(*)::int as n from web_login_tokens where token_hash = ${key}`;
  assert.equal(n, 0);
});

test('сессия: кабинет работает без Telegram; чужой сайт, без Origin на изменение, простой, срок, отключённый — нет', opts, async () => {
  const cookie = await login();
  const groups = await call('GET', '/api/curator/groups', { cookie });
  assert.equal(groups.status, 200, JSON.stringify(groups.body));
  assert.equal(groups.body.edition, 'expert');
  assert.equal((await call('GET', '/api/curator/groups', { cookie, origin: 'https://evil.example' })).status, 401);
  assert.equal((await call('GET', '/api/curator/groups', { cookie, site: 'cross-site' })).status, 401);
  assert.equal((await call('POST', '/api/web/logout-all', { cookie, origin: null })).status, 401); // изменение без Origin
  assert.equal((await call('GET', '/api/curator/groups', { cookie: 'b'.repeat(43) })).status, 401);

  // Без действий 2 часа — выход; 12 часов — выход
  await db()`update web_sessions set last_seen_at = now() - interval '2 hours 1 minute' where revoked_at is null`;
  assert.equal((await call('GET', '/api/curator/groups', { cookie })).status, 401);
  const c2 = await login();
  await db()`update web_sessions set expires_at = now() - interval '1 second' where revoked_at is null`;
  assert.equal((await call('GET', '/api/curator/groups', { cookie: c2 })).status, 401);
  // Сотрудника отключили — сессия больше не пускает
  const c3 = await login();
  await db()`update users set disabled_at = now() where id = ${authorId}`;
  assert.equal((await call('GET', '/api/curator/groups', { cookie: c3 })).status, 401);
  await db()`update users set disabled_at = null where id = ${authorId}`;
  assert.equal((await call('GET', '/api/curator/groups', { cookie: c3 })).status, 200);
});

test('выйти здесь и везде; бот: /cabinet и /logout_all', opts, async () => {
  const a = await login();
  const out = await call('POST', '/api/web/logout', { cookie: a });
  assert.equal(out.status, 200);
  assert.match(out.cookie!, /^__Host-ct_web=; Path=\/; Max-Age=0;/);
  assert.equal((await call('GET', '/api/curator/groups', { cookie: a })).status, 401);

  const b = await login();
  const c = await login();
  const all = await call('POST', '/api/web/logout-all', { tg: authorTg });
  assert.equal(all.status, 200);
  assert.ok(all.body.closed >= 2);
  for (const k of [b, c]) assert.equal((await call('GET', '/api/curator/groups', { cookie: k })).status, 401);

  const msg = await bot(authorTg, '/cabinet');
  const btn = msg.reply_markup.inline_keyboard[0][0];
  assert.match(btn.url, /^http:\/\/localhost\/teacher\.html#login=[A-Za-z0-9_-]{43}$/);
  assert.match(msg.text, /одноразовая, действует 5 минут/);
  const viaBot = await call('POST', '/api/web/login', { body: { token: keyOf(btn.url) } });
  assert.equal(viaBot.status, 200);
  const d = viaBot.cookie!.match(/^__Host-ct_web=([A-Za-z0-9_-]{43});/)![1];
  assert.match((await bot(authorTg, '/logout_all')).text, /все входы в кабинет из браузеров закрыты/);
  assert.equal((await call('GET', '/api/curator/groups', { cookie: d })).status, 401);
  assert.match((await bot(studentTg, '/cabinet')).text, /^Кабинет — для автора курса/);
  assert.ok(!(await bot(studentTg, '/cabinet')).reply_markup);
});

test('сменил Telegram — прежние вход и ссылка не оживают; повторный вход закрывает прежнюю сессию', opts, async () => {
  const sql = db();
  // Повторный вход в том же браузере: прежняя сессия закрыта
  const first = await login();
  const link = await call('POST', '/api/web/link', { tg: authorTg });
  const again = await call('POST', '/api/web/login', { cookie: first, body: { token: keyOf(link.body.url) } });
  assert.equal(again.status, 200);
  assert.equal((await call('GET', '/api/curator/groups', { cookie: first })).status, 401);

  // Telegram отвязали и привязали другой: сессия и неоткрытая ссылка прежнего Telegram — нет
  const live = await login();
  const pending = await call('POST', '/api/web/link', { tg: authorTg });
  const newTg = ++nextTg;
  await sql`update users set telegram_user_id = ${newTg} where id = ${authorId}`;
  try {
    assert.equal((await call('GET', '/api/curator/groups', { cookie: live })).status, 401);
    assert.equal((await call('POST', '/api/web/login', { body: { token: keyOf(pending.body.url) } })).status, 401);
    // Тот же Telegram вернули — прежняя сессия снова пускает (это тот же человек); закрыть её — дело админки (ниже)
  } finally {
    await sql`update users set telegram_user_id = ${authorTg} where id = ${authorId}`;
  }
});

test('админка: отключить сотрудника и «новая ссылка с отвязкой» закрывают его входы из браузера', opts, async () => {
  const sql = db();
  const adminTg = ++nextTg;
  const [{ id: adminId }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, birth_year, role)
    values (${adminTg}, 'Админ Браузерный', 'roster', 1980, 'admin') returning id`;
  await sql`insert into staff_roles (user_id, role) values (${adminId}, 'admin')`;

  const a = await login();
  const relink = await call('POST', `/api/admin/staff/${authorId}/invite`, { tg: adminTg, body: { relink: true } });
  assert.equal(relink.status, 200, JSON.stringify(relink.body));
  await sql`update users set telegram_user_id = ${authorTg} where id = ${authorId}`; // снова вошёл тем же Telegram
  assert.equal((await call('GET', '/api/curator/groups', { cookie: a })).status, 401);

  const b = await login();
  const dis = await call('POST', `/api/admin/staff/${authorId}/disable`, { tg: adminTg });
  assert.equal(dis.status, 200, JSON.stringify(dis.body));
  await sql`update users set disabled_at = null, telegram_user_id = ${authorTg} where id = ${authorId}`; // вернули
  assert.equal((await call('GET', '/api/curator/groups', { cookie: b })).status, 401);
});

test('по cookie — только кабинет: уроки с ответами, тьютор, анкета, согласие, обращения — нет', opts, async () => {
  const cookie = await login();
  assert.equal((await call('GET', '/api/me', { cookie })).status, 200);
  assert.equal((await call('GET', '/api/lessons', { cookie })).status, 200);
  for (const [m, p, body] of [
    ['POST', '/api/me', {}],
    ['POST', '/api/answer', { lesson_id: 'x', step_id: 'y', answer: '1' }],
    ['POST', '/api/tutor', { lesson_id: 'x', question: 'привет' }],
    ['POST', '/api/consent', {}],
    ['POST', '/api/help', { text: 'помогите' }],
    ['POST', '/api/join', {}],
  ] as const) {
    assert.equal((await call(m, p, { cookie, body })).status, 401, `${m} ${p}`);
  }
});

test('свой сервер за Caddy: внутри http://, браузер шлёт Origin https:// из APP_URL — вход работает', opts, async () => {
  const was = process.env.APP_URL;
  process.env.APP_URL = 'https://tutor.example.kz/';
  try {
    const link = await call('POST', '/api/web/link', { tg: authorTg, base: 'http://127.0.0.1:3000' });
    assert.match(link.body.url, /^https:\/\/tutor\.example\.kz\/teacher\.html#login=/);
    const r = await call('POST', '/api/web/login', { base: 'http://127.0.0.1:3000', origin: 'https://tutor.example.kz', body: { token: keyOf(link.body.url) } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const cookie = r.cookie!.match(/^__Host-ct_web=([A-Za-z0-9_-]{43});/)![1];
    const out = await call('POST', '/api/web/logout-all', { base: 'http://127.0.0.1:3000', origin: 'https://tutor.example.kz', cookie });
    assert.equal(out.status, 200);
    // Чужой сайт — по-прежнему нет
    const other = await call('POST', '/api/web/link', { tg: authorTg, base: 'http://127.0.0.1:3000' });
    assert.equal((await call('POST', '/api/web/login', { base: 'http://127.0.0.1:3000', origin: 'https://evil.example', body: { token: keyOf(other.body.url) } })).status, 403);
  } finally {
    if (was === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = was;
  }
});

test('одна ссылка, два входа одновременно — пускает ровно один', opts, async () => {
  const link = await call('POST', '/api/web/link', { tg: authorTg });
  const token = keyOf(link.body.url);
  const rs = await Promise.all([1, 2, 3].map(() => call('POST', '/api/web/login', { body: { token } })));
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 401, 401]);
  const [{ n }] = await db()<{ n: number }[]>`
    select count(*)::int as n from web_sessions where user_id = ${authorId} and created_at > now() - interval '10 seconds'`;
  assert.ok(n >= 1);
});
