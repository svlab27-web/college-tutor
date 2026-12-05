// «Новый поток» в кабинете автора (эксперт; 63540: создать поток было нельзя, только SQL-ом) на настоящем Postgres.
// Запускается, только если задан TEST_DATABASE_URL (в CI — чистая база в контейнере).
// Никогда не указывайте здесь рабочую базу: тест создаёт свои потоки и пользователей. Имена выдуманные.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
let nextTg = 7_850_000_000_000 + Math.floor(Math.random() * 1e9) * 1000; // свой диапазон, как в course-link.db.test
const run = String(Date.now()).slice(-7);
const course = `ng-c-${run}`; // курс с опубликованным уроком
const draft = `ng-d-${run}`; // курс без опубликованных уроков — выбрать нельзя
const other = `ng-o-${run}`; // чужой курс: опубликован, но автор его не ведёт
let helperTg = 0; // куратор-помощник без своего курса (назначил администратор)
let authorTg = 0;
let authorId = '';
let teacherTg = 0; // только педагог чужого потока: не автор
let adminTg = 0; // администратор установки без потоков (первый автор на пустой установке)
const wasEdition = process.env.EDITION;

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  process.env.EDITION = 'expert';
  const sql = db();
  for (const [s, pub] of [[course, true], [draft, false], [other, true]] as const) {
    await sql`insert into subjects (id, title) values (${s}, ${'Курс ' + s})`;
    await sql`
      insert into lessons (subject_id, slug, title, version, content, language, is_published)
      values (${s}, 'u1', 'Урок', 1, ${sql.json({ subject: s, slug: 'u1', steps: [] } as never)}, 'ru', ${pub})`;
  }
  const user = async (name: string) => {
    const tg = ++nextTg;
    const [{ id }] = await sql<{ id: string }[]>`
      insert into users (telegram_user_id, full_name, full_name_source, birth_year, role)
      values (${tg}, ${name}, 'roster', 1985, 'teacher') returning id`;
    return { tg, id };
  };
  const [{ id: g }] = await sql<{ id: string }[]>`insert into groups (title) values (${'Старый поток ' + run}) returning id`;
  ({ tg: authorTg, id: authorId } = await user('Авторова Тестовая'));
  await sql`insert into staff_assignments (user_id, group_id, role) values (${authorId}, ${g}, 'curator')`;
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${authorId}, ${g}, 'teacher', ${course})`; // автор ведёт свой курс
  const h = await user('Помощникова Тестовая');
  helperTg = h.tg;
  await sql`insert into staff_assignments (user_id, group_id, role) values (${h.id}, ${g}, 'curator')`;
  const t = await user('Педагогов Тестовый');
  teacherTg = t.tg;
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${t.id}, ${g}, 'teacher', ${course})`;
  const a = await user('Админова Тестовая');
  adminTg = a.tg;
  await sql`insert into staff_roles (user_id, role) values (${a.id}, 'admin')`;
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
  return { status: res.status, body: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

const groupsByTitle = (title: string) => db()<{ id: string }[]>`select id from groups where lower(title) = lower(${title})`;

test('college: «Нового потока» нет — адрес 404, в ответе кабинета флага нет', opts, async () => {
  process.env.EDITION = 'college';
  try {
    assert.equal((await call('POST', '/api/curator/groups', authorTg, { title: `Колледж ${run}`, subject_id: course })).status, 404);
    const r = await call('GET', '/api/curator/groups', authorTg);
    assert.equal(r.body.can_create_group, undefined);
    assert.equal(r.body.courses, undefined);
    assert.equal((await groupsByTitle(`Колледж ${run}`)).length, 0);
  } finally {
    process.env.EDITION = 'expert';
  }
});

test('кнопка — автору (куратор потока или администратор), курсы — с опубликованными уроками; педагогу — нет', opts, async () => {
  const ids = async (tg: number) => {
    const r = await call('GET', '/api/curator/groups', tg);
    assert.equal(r.body.can_create_group, true);
    return (r.body.courses as { id: string }[]).map((c) => c.id);
  };
  const a = await ids(authorTg); // автор — только свои курсы
  assert.ok(a.includes(course) && !a.includes(other) && !a.includes(draft));
  const ad = await ids(adminTg); // администратор установки — любой опубликованный
  assert.ok(ad.includes(course) && ad.includes(other) && !ad.includes(draft));
  const t = await call('GET', '/api/curator/groups', teacherTg);
  assert.equal(t.body.can_create_group, undefined);
  const no = await call('POST', '/api/curator/groups', teacherTg, { title: `Педагог ${run}`, subject_id: course });
  assert.equal(no.status, 403);
  assert.equal((await groupsByTitle(`Педагог ${run}`)).length, 0);
  assert.equal((await call('POST', '/api/curator/groups', ++nextTg, { title: `Чужой ${run}`, subject_id: course })).status, 403);
});

test('новый поток сразу рабочий: автор — куратор, курс привязан, тьютор включён, русский; ссылку курса можно выдать', opts, async () => {
  const title = `Поток январь ${run}`;
  const r = await call('POST', '/api/curator/groups', authorTg, { title: `  Поток   январь ${run} `, subject_id: course });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const g = r.body.group;
  assert.equal(g.title, title);
  assert.equal(g.curator, true);
  assert.equal(g.can_manage, true);
  assert.deepEqual(g.subjects, [course]);
  assert.equal(g.students, 0);
  assert.equal(g.careful_mode, false);
  const sql = db();
  const [row] = await sql<{ language: string; tutor_enabled: boolean }[]>`select language, tutor_enabled from groups where id = ${g.id}`;
  assert.deepEqual({ ...row }, { language: 'ru', tutor_enabled: true });
  const as = await sql<{ role: string; subject_id: string | null }[]>`
    select role, subject_id from staff_assignments where group_id = ${g.id} and user_id = ${authorId} order by role`;
  assert.deepEqual(as.map((x) => [x.role, x.subject_id]), [['curator', null], ['teacher', course]]);
  // в списке кабинета, и ссылку курса выдать можно (бот подключён)
  assert.ok((await call('GET', '/api/curator/groups', authorTg)).body.groups.some((x: { id: string }) => x.id === g.id));
  await sql`update users set bot_write_at = now() where id = ${authorId}`;
  const link = await call('POST', '/api/curator/course-link', authorTg, { group_id: g.id });
  assert.equal(link.status, 200, JSON.stringify(link.body));
});

test('куратор не становится автором чужого курса: чужой курс — 400; помощнику без своего курса кнопки нет', opts, async () => {
  const r = await call('POST', '/api/curator/groups', authorTg, { title: `Чужой курс ${run}`, subject_id: other });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'bad_course');
  assert.equal((await call('GET', '/api/curator/groups', helperTg)).body.can_create_group, undefined);
  const h = await call('POST', '/api/curator/groups', helperTg, { title: `Помощник ${run}`, subject_id: course });
  assert.equal(h.status, 400);
  assert.equal((await groupsByTitle(`Чужой курс ${run}`)).length + (await groupsByTitle(`Помощник ${run}`)).length, 0);
});

test('администратор без потоков создаёт первый поток — и становится его куратором', opts, async () => {
  const r = await call('POST', '/api/curator/groups', adminTg, { title: `Первый ${run}`, subject_id: course });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.group.curator, true);
});

test('отказы без записи: плохое название, курс без уроков или чужой, повтор названия (без учёта регистра) — 409', opts, async () => {
  for (const title of ['', '   ', 'x'.repeat(61), '<b>Поток</b>', 42]) {
    const r = await call('POST', '/api/curator/groups', authorTg, { title, subject_id: course });
    assert.equal(r.status, 400, JSON.stringify(title));
    assert.equal(r.body.error, 'bad_title');
  }
  for (const subject_id of [draft, 'nope', undefined, 7]) {
    const r = await call('POST', '/api/curator/groups', authorTg, { title: `Курс ${run} ${String(subject_id)}`, subject_id });
    assert.equal(r.status, 400, String(subject_id));
    assert.equal(r.body.error, 'bad_course');
    assert.equal((await groupsByTitle(`Курс ${run} ${String(subject_id)}`)).length, 0);
  }
  const dup = await call('POST', '/api/curator/groups', authorTg, { title: `ПОТОК ЯНВАРЬ ${run}`, subject_id: course });
  assert.equal(dup.status, 409);
  assert.equal((await groupsByTitle(`Поток январь ${run}`)).length, 1);
});

test('два нажатия разом — один поток, второй ответ 409, без 500', opts, async () => {
  const title = `Разом ${run}`;
  const rs = await Promise.all([1, 2].map(() => call('POST', '/api/curator/groups', authorTg, { title, subject_id: course })));
  assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409]);
  assert.equal((await groupsByTitle(title)).length, 1);
});

test('кабинет: кнопка «Новый поток» у эксперта — рядом с выбором потока и на пустом кабинете; после создания — сразу этот поток', () => {
  const js = readFileSync(resolve(__dirname, '..', '..', 'app', 'teacher.js'), 'utf8');
  assert.match(js, /LIVE\.canCreate=!!r\.can_create_group;LIVE\.courses=r\.courses\|\|\[\];/);
  assert.match(js, /\$\{T\.noGroups\}<\/div>\$\{newGroupCard\(true\)\}/);
  assert.match(js, /if\(!LIVE\|\|!LIVE\.canCreate\|\|!\(window\.Ed&&window\.Ed\.expert\)\)return '';/);
  assert.match(js, /api\('POST','\/curator\/groups',\{title:ti\.value,subject_id:co\.value\}\)/);
  assert.match(js, /LIVE\.gid=g\.id;LIVE\.st\[g\.id\]=\[\];NG=\{open:false\}.*render\(\);toast\(NG_T\.done\);\n\s*loadLive\(\)\.then\(render\)\.catch\(\(\)=>\{\}\)/); // поток создан — форма не возвращается
  assert.match(js, /if\(e\.target\.id==='ng-title'\)NG\.title=e\.target\.value/); // набранное не теряется при перерисовке
  assert.match(js, /if\(\/\^ng\(open\|cancel\|save\)\$\/\.test\(a\)\)\{ngAct\(a,b\);return\}/);
  const texts = /const NG_T=\{[\s\S]*?\};/.exec(js);
  assert.ok(texts);
  assert.ok(!texts[0].includes('—'), 'без длинных тире в текстах автора');
});
