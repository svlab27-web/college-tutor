// Ссылка курса в режиме «эксперт» (#108, шаг ②; миграция 014) на настоящем Postgres.
// Запускается, только если задан TEST_DATABASE_URL (в CI — чистая база в контейнере).
// Никогда не указывайте здесь рабочую базу: тест создаёт свои потоки и пользователей. Имена выдуманные.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { rosterFields } from '../api/_lib/curator';
import { closeDb, db } from '../api/_lib/db';
import { CONSENT_DOC_VERSION, EXPERT_CONSENT_VERSION } from '../api/_lib/profile';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
let nextTg = 7_600_000_000_000 + Math.floor(Math.random() * 1e9) * 1000; // свой диапазон, как в report*.db.test
let streamId = '';
let stream2Id = '';
let otherStreamId = '';
let authorTg = 0;
let authorId = '';
let strangerTg = 0; // автор другого потока
const wasEdition = process.env.EDITION;

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  process.env.EDITION = 'expert';
  const sql = db();
  [{ id: streamId }] = await sql<{ id: string }[]>`insert into groups (title) values ('Поток 1 тест') returning id`;
  [{ id: stream2Id }] = await sql<{ id: string }[]>`insert into groups (title) values ('Поток 2 тест') returning id`;
  [{ id: otherStreamId }] = await sql<{ id: string }[]>`insert into groups (title) values ('Чужой поток тест') returning id`;
  const staff = async (groups: string[]) => {
    const tg = ++nextTg;
    const [{ id }] = await sql<{ id: string }[]>`
      insert into users (telegram_user_id, full_name, full_name_source, birth_year, role)
      values (${tg}, 'Автор Тестовый', 'roster', 1985, 'teacher') returning id`;
    for (const g of groups) await sql`insert into staff_assignments (user_id, group_id, role) values (${id}, ${g}, 'curator')`;
    return { tg, id };
  };
  ({ tg: authorTg, id: authorId } = await staff([streamId, stream2Id]));
  ({ tg: strangerTg } = await staff([otherStreamId]));
});

after(async () => {
  if (wasEdition === undefined) delete process.env.EDITION;
  else process.env.EDITION = wasEdition;
  if (url) await closeDb();
});

async function withCollege(fn: () => Promise<void>) {
  process.env.EDITION = 'college';
  try {
    await fn();
  } finally {
    process.env.EDITION = 'expert';
  }
}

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

const connect = () => db()`update users set bot_write_at = now() where id = ${authorId}`;

async function newLink(group = streamId, extra: Record<string, unknown> = {}): Promise<string> {
  await connect();
  const r = await call('POST', '/api/curator/course-link', authorTg, { body: { group_id: group, ...extra } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.link.token;
}

const form = (o: Record<string, unknown> = {}) => ({
  full_name: 'Сейткали Арман',
  birth_year: 1995,
  consent: true,
  doc_version: EXPERT_CONSENT_VERSION, // у эксперта свой текст согласия — своя версия
  ...o,
});

async function register(token: string, o: Record<string, unknown> = {}) {
  const tg = ++nextTg;
  const r = await call('POST', '/api/join', tg, { startParam: token, body: form(o) });
  return { tg, ...r };
}

test('college: адресов ссылки курса нет, c_-код в /api/me — «не найдена», ничего не пишем', opts, async () => {
  const token = await newLink();
  await withCollege(async () => {
    assert.equal((await call('GET', `/api/curator/course-link?group_id=${streamId}`, authorTg)).status, 404);
    assert.equal((await call('POST', '/api/curator/course-link', authorTg, { body: { group_id: streamId } })).status, 404);
    const tg = ++nextTg;
    assert.equal((await call('POST', '/api/join', tg, { startParam: token, body: form() })).status, 404);
    const me = await call('GET', '/api/me', tg, { startParam: token });
    assert.equal(me.body.registered, false);
    assert.equal(me.body.join.status, 'invalid');
    const [{ n }] = await db()<{ n: number }[]>`select count(*)::int as n from users where telegram_user_id = ${tg}`;
    assert.equal(n, 0);
  });
});

test('ссылку выдаёт только автор с подключённым ботом; чужой поток — 404, ученик — 403', opts, async () => {
  await db()`update users set bot_write_at = null where id = ${authorId}`;
  const no = await call('POST', '/api/curator/course-link', authorTg, { body: { group_id: streamId } });
  assert.equal(no.status, 409);
  assert.equal(no.body.error, 'bot_not_connected');
  const token = await newLink(streamId, { max_joins: 30, access_days: 90 });
  assert.match(token, /^c_[A-Za-z0-9]{20}$/);
  const got = await call('GET', `/api/curator/course-link?group_id=${streamId}`, authorTg);
  assert.deepEqual([got.body.link.token, got.body.link.max_joins, got.body.link.access_days, got.body.connected], [token, 30, 90, true]);
  assert.match(got.body.link.url, new RegExp(`^https://t\\.me/\\w+\\?startapp=${token}$`)); // готовая ссылка для участников (②б)
  assert.equal((await call('GET', `/api/curator/course-link?group_id=${streamId}`, strangerTg)).status, 404);
  assert.equal((await call('POST', '/api/curator/course-link', authorTg, { body: { group_id: streamId, max_joins: 0 } })).status, 400);
  assert.equal((await call('POST', '/api/curator/course-link', authorTg, { body: { group_id: streamId, access_days: 1.5 } })).status, 400);
  const learner = await register(token);
  assert.equal(learner.status, 200);
  assert.equal((await call('GET', `/api/curator/course-link?group_id=${streamId}`, learner.tg)).status, 403);
});

test('новый Telegram открыл ссылку: только «course» и название потока, в базу ничего не пишем', opts, async () => {
  const token = await newLink();
  const tg = ++nextTg;
  const me = await call('GET', '/api/me', tg, { startParam: token });
  assert.equal(me.status, 200);
  assert.equal(me.body.registered, false);
  assert.deepEqual(me.body.join, { status: 'course', group: { id: streamId, title: 'Поток 1 тест' } });
  assert.equal(typeof me.body.consent_version, 'string'); // анкета сверяет версию согласия
  const [{ n }] = await db()<{ n: number }[]>`select count(*)::int as n from users where telegram_user_id = ${tg}`;
  assert.equal(n, 0);
  const bad = await call('GET', '/api/me', tg, { startParam: 'c_' + 'Z'.repeat(20) });
  assert.equal(bad.body.join.status, 'invalid');
});

test('анкета: ФИО, год и согласие — запись ученика, поток, согласие; прогресс сохраняется', opts, async () => {
  const token = await newLink();
  const before = (await call('GET', `/api/curator/course-link?group_id=${streamId}`, authorTg)).body.link.joins;
  const r = await register(token, { full_name: '  Бекова   Алия ' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.registered, true);
  assert.equal(r.body.user.full_name, 'Бекова Алия');
  assert.equal(r.body.join.status, 'joined');
  assert.equal(r.body.can_save_progress, true);
  assert.equal(r.body.access_ended, false);
  assert.equal(r.body.consent_version, EXPERT_CONSENT_VERSION);
  const [u] = await db()<{ full_name_source: string; course_link: string; access_until: Date | null; consents: number }[]>`
    select u.full_name_source, m.course_link, m.access_until,
           (select count(*)::int from consents c where c.user_id = u.id and c.kind = 'personal_data' and c.granted_via = 'telegram'
               and c.doc_version = ${EXPERT_CONSENT_VERSION}) as consents
      from users u join group_members m on m.user_id = u.id where u.telegram_user_id = ${r.tg}`;
  assert.deepEqual([u.full_name_source, u.course_link, u.access_until, u.consents], ['self', token, null, 1]);
  const after = (await call('GET', `/api/curator/course-link?group_id=${streamId}`, authorTg)).body.link.joins;
  assert.equal(after, before + 1);
  // Повторная анкета тем же Telegram — отказ, второй записи нет
  const again = await call('POST', '/api/join', r.tg, { startParam: token, body: form() });
  assert.equal(again.status, 409);
  assert.equal(again.body.error, 'already_registered');
  // В списке автора: вошёл по ссылке курса
  const list = await call('GET', `/api/curator/students?group_id=${streamId}`, authorTg);
  const row = list.body.students.find((s: any) => s.full_name === 'Бекова Алия');
  assert.deepEqual([row.by_course_link, row.access_until, row.linked], [true, null, true]);
});

test('анкета: без ссылки в initData, без согласия, старый текст согласия, плохое ФИО — отказ без записи', opts, async () => {
  const token = await newLink();
  const tg = ++nextTg;
  const cases: [string | undefined, Record<string, unknown>, number, string][] = [
    [undefined, form(), 400, 'no_course_link'],
    ['i_' + 'A'.repeat(16), form(), 400, 'no_course_link'],
    [token, form({ consent: false }), 400, 'consent_required'],
    [token, form({ doc_version: 'old' }), 409, 'consent_outdated'],
    [token, form({ doc_version: CONSENT_DOC_VERSION }), 409, 'consent_outdated'], // текст колледжа — не тот
    [token, form({ birth_date: '2000-02-31' }), 400, 'bad_birth_date'],
    [token, form({ full_name: 'Арман' }), 400, 'bad_name'],
    [token, form({ full_name: '<b>Х</b> Y' }), 400, 'bad_name'],
    [token, form({ birth_year: 1900 }), 400, 'bad_birth_year'],
    [token, form({ birth_year: undefined }), 400, 'bad_birth_year'],
  ];
  for (const [sp, body, status, error] of cases) {
    const r = await call('POST', '/api/join', tg, { startParam: sp, body });
    assert.deepEqual([r.status, r.body.error], [status, error], JSON.stringify(body));
  }
  const [{ n }] = await db()<{ n: number }[]>`select count(*)::int as n from users where telegram_user_id = ${tg}`;
  assert.equal(n, 0);
});

test('младше 18 по ссылке курса не записываем — курс для взрослых, ребёнок через родителя; ничего не пишем', opts, async () => {
  const token = await newLink();
  const y = new Date().getUTCFullYear();
  const child = await register(token, { full_name: 'Омарова Дана', birth_year: y - 15 });
  assert.deepEqual([child.status, child.body.error], [400, 'adults_only']);
  const [{ n }] = await db()<{ n: number }[]>`select count(*)::int as n from users where telegram_user_id = ${child.tg}`;
  assert.equal(n, 0);
  // 18 в этом году: по одному году — отказ (весь год 18-летия — несовершеннолетний), с полной датой — взрослый
  assert.equal((await register(token, { full_name: 'Ермекова Сабина', birth_year: y - 18 })).body.error, 'adults_only');
  const adult = await register(token, { full_name: 'Ермеков Олжас', birth_date: `${y - 18}-01-01` });
  assert.deepEqual([adult.status, adult.body.minor, adult.body.can_save_progress], [200, false, true]);
});

test('кабинет эксперта: участнику младше 18 дату не поставить и такого не добавить (как в анкете)', opts, async () => {
  const token = await newLink();
  const y = new Date().getUTCFullYear();
  const adult = await register(token, { full_name: 'Нуриева Алия', birth_year: 1990 });
  assert.equal(adult.status, 200);
  const [{ id }] = await db()<{ id: string }[]>`select id from users where telegram_user_id = ${adult.tg}`;
  const patch = await call('PATCH', `/api/curator/students/${id}`, authorTg, { body: { birth_date: `${y - 12}-03-01` } });
  assert.deepEqual([patch.status, patch.body.error], [400, 'adults_only']);
  const [{ birth_year }] = await db()<{ birth_year: number }[]>`select birth_year from users where id = ${id}`;
  assert.equal(birth_year, 1990);
  const add = await call('POST', '/api/curator/students', authorTg, { body: { group_id: streamId, full_name: 'Кравец Ия', birth_year: y - 10 } });
  assert.deepEqual([add.status, add.body.error], [400, 'adults_only']);
  assert.equal((await call('PATCH', `/api/curator/students/${id}`, authorTg, { body: { full_name: 'Нуриева Алия Маратовна' } })).status, 200); // только ФИО — можно
});

test('ученик в базе открыл ссылку другого потока — сразу в поток, без анкеты; повторно — «уже ваш»', opts, async () => {
  const t1 = await newLink(streamId);
  const t2 = await newLink(stream2Id);
  const r = await register(t1, { full_name: 'Калиев Тимур' });
  const j = await call('GET', '/api/me', r.tg, { startParam: t2 });
  assert.equal(j.body.join.status, 'joined');
  assert.deepEqual(j.body.groups.map((g: any) => g.title).sort(), ['Поток 1 тест', 'Поток 2 тест']);
  const again = await call('GET', '/api/me', r.tg, { startParam: t2 });
  assert.equal(again.body.join.status, 'already_yours');
});

test('сотрудник по ссылке курса в ученики не попадает', opts, async () => {
  const token = await newLink();
  const me = await call('GET', '/api/me', strangerTg, { startParam: token });
  assert.equal(me.body.join.status, 'already_registered');
  const [{ n }] = await db()<{ n: number }[]>`
    select count(*)::int as n from group_members m join users u on u.id = m.user_id
     where u.telegram_user_id = ${strangerTg} and m.group_id = ${streamId}`;
  assert.equal(n, 0);
});

test('автор открыл ссылку своего курса: анкета участника, потом уроки; место не занимает, кабинет остаётся', opts, async () => {
  const sql = db();
  const [{ id: gid }] = await sql<{ id: string }[]>`insert into groups (title) values ('Поток автора тест') returning id`;
  const tg = ++nextTg;
  const [{ id: uid }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, role, bot_write_at)
    values (${tg}, 'Автор Своего', 'roster', 'teacher', now()) returning id`;
  await sql`insert into staff_assignments (user_id, group_id, role) values (${uid}, ${gid}, 'curator')`;
  const made = await call('POST', '/api/curator/course-link', tg, { body: { group_id: gid } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const token = made.body.link.token;

  // Нет года и согласия — та же анкета, что у участника; в базу ничего не пишем
  const me = await call('GET', '/api/me', tg, { startParam: token });
  assert.equal(me.body.join.status, 'course');
  assert.equal(me.body.join.group.title, 'Поток автора тест');
  assert.ok(me.body.staff, 'кабинет у автора остаётся');
  const [{ n: none }] = await sql<{ n: number }[]>`select count(*)::int as n from group_members where user_id = ${uid}`;
  assert.equal(none, 0);

  // Анкета: год и согласие — автору, ФИО из кабинета не меняем, в поток участником, предел входов не тратим
  const r = await call('POST', '/api/join', tg, { startParam: token, body: form({ full_name: 'Другое Имя' }) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.join.status, 'joined');
  assert.equal(r.body.user.full_name, 'Автор Своего');
  assert.equal(r.body.user.role, 'teacher');
  assert.equal(r.body.can_save_progress, true);
  const [m] = await sql<{ role: string; access_until: Date | null; joins: number }[]>`
    select m.role, m.access_until, c.joins from group_members m join course_links c on c.token = m.course_link
     where m.user_id = ${uid} and m.group_id = ${gid}`;
  assert.deepEqual([m.role, m.access_until, m.joins], ['student', null, 0]);

  // Повторно по ссылке — «уже ваш», без анкеты; без ссылки — по-прежнему сотрудник с кабинетом
  const again = await call('GET', '/api/me', tg, { startParam: token });
  assert.equal(again.body.join.status, 'already_yours');
  const plain = await call('GET', '/api/me', tg);
  assert.ok(plain.body.staff);
  assert.equal(plain.body.join, null);

  // Чужой автор анкетой в этот поток не войдёт
  const stranger = await call('POST', '/api/join', strangerTg, { startParam: token, body: form() });
  assert.equal(stranger.status, 409);
  assert.equal(stranger.body.error, 'already_registered');
});

test('предел входов: лишний — «full»; одновременно последний вход получает один', opts, async () => {
  const token = await newLink(streamId, { max_joins: 1 });
  const [a, b] = await Promise.all([register(token, { full_name: 'Ахметов Ерлан' }), register(token, { full_name: 'Жумабаева Асель' })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.equal((a.status === 409 ? a : b).body.error, 'full');
  const me = await call('GET', '/api/me', ++nextTg, { startParam: token });
  assert.equal(me.body.join.status, 'full');
});

test('отзыв: по старой ссылке — «revoked», вошедшие остаются; новая ссылка работает', opts, async () => {
  const old = await newLink();
  const r = await register(old, { full_name: 'Мусин Ильяс' });
  assert.equal(r.status, 200);
  const del = await call('DELETE', `/api/curator/course-link?group_id=${streamId}`, authorTg);
  assert.deepEqual([del.status, del.body.link], [200, null]);
  assert.equal((await call('GET', '/api/me', ++nextTg, { startParam: old })).body.join.status, 'revoked');
  const still = await call('GET', '/api/me', r.tg);
  assert.equal(still.body.groups.length, 1);
  const fresh = await newLink();
  assert.notEqual(fresh, old);
  assert.equal((await register(fresh, { full_name: 'Нургалиев Санжар' })).status, 200);
  // Новая ссылка отзывает прежнюю: у потока одна действующая
  const third = await newLink();
  assert.equal((await call('GET', '/api/me', ++nextTg, { startParam: fresh })).body.join.status, 'revoked');
  assert.equal((await call('GET', '/api/me', ++nextTg, { startParam: third })).body.join.status, 'course');
});

test('«доступ до»: срок от входа; прошёл — уроки и тьютор закрыты, прогресс в базе; автор продлевает', opts, async () => {
  const token = await newLink(streamId, { access_days: 30 });
  const r = await register(token, { full_name: 'Тулегенова Жанель' });
  const id = r.body.user.id;
  const [{ until }] = await db()<{ until: Date }[]>`select access_until as until from group_members where user_id = ${id}`;
  // До конца 30-го дня от сегодняшнего по Казахстану: от 30 до 31 суток от входа, конец дня — 19:00 UTC
  const days = (until.getTime() - Date.now()) / 86_400_000;
  assert.ok(days > 30 && days <= 31, String(days));
  assert.equal(until.toISOString().slice(11), '19:00:00.000Z');
  assert.equal((await call('GET', '/api/lessons', r.tg)).status, 200);

  const past = await call('PATCH', `/api/curator/students/${id}/access`, authorTg, { body: { group_id: streamId, access_until: '2026-01-01' } });
  assert.equal(past.status, 200, JSON.stringify(past.body));
  assert.equal(past.body.access_until, '2026-01-01T19:00:00.000Z'); // конец дня по Казахстану (UTC+5)
  const closed = await call('GET', '/api/lessons', r.tg);
  assert.deepEqual([closed.status, closed.body.error], [403, 'access_ended']);
  assert.equal((await call('POST', '/api/tutor', r.tg, { body: {} })).status, 403);
  assert.equal((await call('GET', '/api/me', r.tg)).body.access_ended, true);

  const forever = await call('PATCH', `/api/curator/students/${id}/access`, authorTg, { body: { group_id: streamId, access_until: null } });
  assert.deepEqual([forever.status, forever.body.access_until], [200, null]);
  assert.equal((await call('GET', '/api/lessons', r.tg)).status, 200);

  // Чужой автор и чужой поток — 404; плохая дата — 400
  assert.equal((await call('PATCH', `/api/curator/students/${id}/access`, strangerTg, { body: { group_id: streamId, access_until: null } })).status, 404);
  assert.equal((await call('PATCH', `/api/curator/students/${id}/access`, authorTg, { body: { group_id: stream2Id, access_until: null } })).status, 404);
  assert.equal((await call('PATCH', `/api/curator/students/${id}/access`, authorTg, { body: { group_id: streamId, access_until: '31.12.2026' } })).status, 400);
  assert.equal((await call('PATCH', `/api/curator/students/${id}/access`, authorTg, { body: { group_id: streamId, access_until: '2026-02-31' } })).status, 400);
});

test('эксперт: без записи уроков нет — второй аккаунт или посторонний не обходит покупку и «доступ до»', opts, async () => {
  const tg = ++nextTg;
  const r = await call('GET', '/api/lessons', tg);
  assert.deepEqual([r.status, r.body.error], [403, 'not_registered']);
  assert.equal((await call('POST', '/api/answer', tg, { body: {} })).status, 403);
  await withCollege(async () => assert.equal((await call('GET', '/api/lessons', tg)).status, 200)); // в колледже демо как было
});

test('бот нужен у куратора потока: администратор с ботом без куратора потока — 409; две выдачи разом — без 500', opts, async () => {
  const sql = db();
  const [{ id: g }] = await sql<{ id: string }[]>`insert into groups (title) values ('Поток без автора тест') returning id`;
  const tg = ++nextTg;
  const [{ id: adminId }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, birth_year, role, bot_write_at)
    values (${tg}, 'Админ Тестовый', 'roster', 1980, 'admin', now()) returning id`;
  await sql`insert into staff_roles (user_id, role) values (${adminId}, 'admin')`;
  const no = await call('POST', '/api/curator/course-link', tg, { body: { group_id: g } });
  assert.deepEqual([no.status, no.body.error], [409, 'bot_not_connected']);
  assert.equal((await call('GET', `/api/curator/course-link?group_id=${g}`, tg)).body.connected, false);
  await sql`insert into staff_assignments (user_id, group_id, role) values (${authorId}, ${g}, 'curator')`;
  await connect();
  const many = await Promise.all([1, 2, 3].map(() => call('POST', '/api/curator/course-link', tg, { body: { group_id: g } })));
  assert.deepEqual(many.map((m) => m.status), [200, 200, 200]);
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from course_links where group_id = ${g} and revoked_at is null`;
  assert.equal(n, 1);
});

test('«доступ до» — на курс: истёк курс А — его уроков нет, курс Б открыт; без педагога (курса) в потоке — ничего', opts, async () => {
  const sql = db();
  const run = String(++nextTg).slice(-6);
  const subjA = `ct-a-${run}`;
  const subjB = `ct-b-${run}`;
  const content = (s: string) => ({
    subject: s, slug: 'u1', title: 'Урок', skill: 'С', minutes: 5, status: 'approved', story: 'И',
    steps: [{ id: 's1', title: 'Ш', prompt: 'Выберите', answer_type: 'choice', options: ['а', 'б'], expected: 1, hints: ['Подумайте'] }],
  });
  const lesson: Record<string, string> = {};
  for (const s of [subjA, subjB]) {
    await sql`insert into subjects (id, title) values (${s}, ${'Курс ' + s})`;
    [{ id: lesson[s] }] = await sql<{ id: string }[]>`
      insert into lessons (subject_id, slug, title, version, content, language, is_published)
      values (${s}, 'u1', 'Урок', 1, ${sql.json(content(s) as never)}, 'ru', true) returning id`;
  }
  // Поток курса = предмет его педагога (автор — и куратор, и педагог своего курса)
  const [{ id: gA }] = await sql<{ id: string }[]>`insert into groups (title, tutor_enabled) values ('Курс А тест', true) returning id`;
  const [{ id: gB }] = await sql<{ id: string }[]>`insert into groups (title) values ('Курс Б тест') returning id`;
  const [{ id: gNone }] = await sql<{ id: string }[]>`insert into groups (title) values ('Поток без курса тест') returning id`;
  for (const [g, s] of [[gA, subjA], [gB, subjB]]) {
    await sql`insert into staff_assignments (user_id, group_id, role) values (${authorId}, ${g}, 'curator')`;
    await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${authorId}, ${g}, 'teacher', ${s})`;
  }
  await sql`insert into staff_assignments (user_id, group_id, role) values (${authorId}, ${gNone}, 'curator')`;
  const mine = async (tg: number) => {
    const r = await call('GET', '/api/lessons', tg);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return (r.body.lessons as { subject: string }[]).map((l) => l.subject).sort();
  };

  // Без педагога в потоке — у эксперта уроков нет (в колледже — все, как раньше)
  const p = await register(await newLink(gNone));
  assert.deepEqual(await mine(p.tg), []);

  const r = await register(await newLink(gA, { access_days: 30 }), { full_name: 'Омарова Дана' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const id = r.body.user.id;
  assert.deepEqual(await mine(r.tg), [subjA]);
  assert.equal((await call('GET', '/api/me', r.tg, { startParam: await newLink(gB) })).body.join.status, 'joined');
  assert.deepEqual(await mine(r.tg), [subjA, subjB].sort());

  // Курс А истёк, Б открыт: уроков А нет ни в списке, ни по id; доступ в целом не закончился
  await call('PATCH', `/api/curator/students/${id}/access`, authorTg, { body: { group_id: gA, access_until: '2026-01-01' } });
  assert.deepEqual(await mine(r.tg), [subjB]);
  assert.equal((await call('GET', `/api/lessons/${lesson[subjA]}`, r.tg)).status, 404);
  assert.equal((await call('GET', `/api/lessons/${lesson[subjB]}`, r.tg)).status, 200);
  assert.equal((await call('GET', '/api/me', r.tg)).body.access_ended, false);
  const ask = (question: string, o: Record<string, unknown> = {}) =>
    call('POST', '/api/tutor', r.tg, { body: { lesson_id: lesson[subjA], step_id: 's1', mode: 'chat', request_id: crypto.randomUUID(), question, ...o } });
  // D6 (решение Светланы 04.12): у эксперта заготовка — только в «Бережном режиме» потока. Выключен (по умолчанию) —
  // тревожный текст как обычный вопрос: по курсу А урока нет — 404
  assert.equal((await ask('всё, не хочу жить')).status, 404);
  await sql`update groups set careful_mode = true where id = ${gA}`;
  // Тревожный вопрос с экрана урока истёкшего курса А, пока Б открыт, — тоже заготовка, не 404
  const partial = await ask('всё, не хочу жить');
  assert.deepEqual([partial.status, partial.body.kind], [200, 'crisis'], JSON.stringify(partial.body));
  assert.equal((await ask('почему так?')).status, 404); // обычный вопрос по курсу А — нет такого урока

  // Истекли оба: тьютор закрыт, но на тревожный вопрос — заготовка (и запись для куратора потока)
  await call('PATCH', `/api/curator/students/${id}/access`, authorTg, { body: { group_id: gB, access_until: '2026-01-01' } });
  const plain = await ask('почему так?');
  assert.deepEqual([plain.status, plain.body.error], [403, 'access_ended']);
  const crisis = await ask('всё, не хочу жить');
  assert.equal(crisis.status, 200, JSON.stringify(crisis.body));
  assert.equal(crisis.body.kind, 'crisis');
  const [m] = await sql<{ reply_kind: string }[]>`select reply_kind from ai_messages where user_id = ${id} order by created_at desc limit 1`;
  assert.equal(m.reply_kind, 'crisis');
  assert.equal((await call('GET', '/api/lessons', r.tg)).status, 403); // уроки после срока по-прежнему закрыты
  // Тревожный текст не в чате (объяснение, термин) — не исключение: 403
  assert.equal((await ask('всё, не хочу жить', { mode: 'explain' })).status, 403);
  assert.equal((await ask('всё, не хочу жить', { mode: 'term', term: 'не хочу жить' })).status, 403);
  const ans = await call('POST', '/api/answer', r.tg, { body: { lesson_id: lesson[subjB], step_id: 's1', answer: { choice: 1 } } });
  assert.deepEqual([ans.status, ans.body.error], [403, 'access_ended']);
});

test('год рождения: у эксперта — с 1920, в колледже — с 1950', opts, async () => {
  const token = await newLink(streamId);
  const old = await register(token, { full_name: 'Ахметова Роза', birth_year: 1940 });
  assert.equal(old.status, 200, JSON.stringify(old.body));
  const tooOld = await register(token, { full_name: 'Ахметов Ерлан', birth_year: 1919 });
  assert.deepEqual([tooOld.status, tooOld.body.error], [400, 'bad_birth_year']);
  await withCollege(async () => assert.throws(() => rosterFields({ birth_year: 1940 }, false), /с 1950 по 2020/));
});

test('эксперт — только русский: анкета с казахским Telegram и ui_language kk — язык ru', opts, async () => {
  const tg = ++nextTg;
  const token = await newLink(streamId);
  const res = await route(
    new Request('http://localhost/api/join', {
      method: 'POST',
      headers: { 'x-telegram-init-data': initDataLang(tg, token, 'kk'), 'content-type': 'application/json' },
      body: JSON.stringify(form({ full_name: 'Нурланова Айгерим', ui_language: 'kk' })),
    }),
  );
  const body = (await res.json()) as any;
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(body.language, 'ru');
  const [u] = await db()<{ ui_language: string }[]>`select ui_language from users where telegram_user_id = ${tg}`;
  assert.equal(u.ui_language, 'ru');
});

function initDataLang(telegramId: number, startParam: string, lang: string): string {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: telegramId, first_name: 'Тест', language_code: lang }),
    start_param: startParam,
  };
  return new URLSearchParams({ ...fields, hash: signInitData(fields, BOT_TOKEN) }).toString();
}
