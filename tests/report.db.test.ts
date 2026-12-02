// Отчёт педагогу (buildReport, GET /api/teacher/report) на настоящем Postgres — docs/teacher-report.md.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { CONSENT_DOC_VERSION } from '../api/_lib/profile';
import { buildReport, periodOf } from '../api/_lib/report';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = Date.now().toString(36);
// свой диапазон Telegram ID: файлы тестов делят одну базу
let nextTg = 7_100_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;

const DAY = '2026-11-25';
const day = periodOf('day', DAY);
const at = (minutes: number) => new Date(day.from.getTime() + minutes * 60_000); // внутри дня
const before1 = new Date(day.from.getTime() - 60_000); // за минуту до начала дня

let groupId = '';
let otherGroupId = '';
let lessonId = '';
let termId = '';
const s: Record<string, string> = {};
const tg: Record<string, number> = {};

async function user(name: string, role: 'student' | 'teacher', birth = '2000-05-05') {
  const sql = db();
  const t = ++nextTg;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (full_name, full_name_source, birth_year, birth_date, role, telegram_user_id)
    values (${name}, 'roster', ${Number(birth.slice(0, 4))}, ${birth}, ${role}, ${t}) returning id`;
  return { id, tg: t };
}

async function attempt(userId: string, step: string, correct: boolean, answer: object, when: Date, independent = false) {
  await db()`insert into attempts (user_id, lesson_id, step_id, answer, is_correct, is_independent, created_at)
             values (${userId}, ${lessonId}, ${step}, ${db().json(answer as never)}, ${correct}, ${independent}, ${when})`;
}

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  const sql = db();
  [{ id: groupId }] = await sql<{ id: string }[]>`insert into groups (title) values (${'Отчёт ' + run}) returning id`;
  [{ id: otherGroupId }] = await sql<{ id: string }[]>`insert into groups (title) values (${'Чужая ' + run}) returning id`;

  const content = {
    subject: 'python', slug: `01-report-${run}`, title: 'Скидка', skill: 'С', minutes: 5, status: 'approved', story: 'И',
    steps: [
      { id: 's1', title: 'Знак', prompt: 'Какой знак?', answer_type: 'choice', options: ['>', '>=', '<'], expected: 1,
        common_mistakes: [{ pattern: '0', feedback: 'Знак > не включает саму границу 1000 — проверь сумму ровно 1000.' }] },
      { id: 's2', title: 'Сумма', prompt: 'Сколько?', answer_type: 'number', expected: { value: 900, tolerance: 0 } },
      { id: 's4', title: 'Сами', prompt: 'Сами', answer_type: 'choice', options: ['a', 'b'], expected: 1, independent: true },
    ],
  };
  [{ id: lessonId }] = await sql<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values ('python', ${content.slug}, 'Скидка', 1, ${sql.json(content as never)}, 'ru', true) returning id`;
  const [{ id: topicId }] = await sql<{ id: string }[]>`
    insert into topics (subject_id, slug, title, source) values ('python', ${content.slug}, 'Скидка', 'file') returning id`;
  [{ id: termId }] = await sql<{ id: string }[]>`
    insert into topic_terms (topic_id, term, definition) values (${topicId}, 'граничное значение', 'Число на пороге') returning id`;

  // Студенты: Аня, Борис, Вера — с согласием; Гоша — без; Дина — ни разу не отвечала
  for (const [k, name] of [['a', 'Аня'], ['b', 'Борис'], ['v', 'Вера'], ['g', 'Гоша'], ['d', 'Дина']] as const) {
    const u = await user(`${name} ${run}`, 'student');
    s[k] = u.id;
    tg[k] = u.tg;
    await sql`insert into group_members (group_id, user_id, role) values (${groupId}, ${u.id}, 'student')`;
    if (k !== 'g') {
      await sql`insert into consents (user_id, telegram_user_id, kind, doc_version, granted_via)
                values (${u.id}, ${u.tg}, 'personal_data', ${CONSENT_DOC_VERSION}, 'telegram')`;
    }
  }

  // Сотрудники
  const teacher = await user(`Педагог ${run}`, 'teacher');
  const mathTeacher = await user(`Математик ${run}`, 'teacher');
  const curator = await user(`Куратор ${run}`, 'teacher');
  const stranger = await user(`Чужой ${run}`, 'teacher');
  const methodist = await user(`Методист ${run}`, 'teacher');
  Object.assign(tg, { teacher: teacher.tg, math: mathTeacher.tg, curator: curator.tg, stranger: stranger.tg, methodist: methodist.tg });
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${teacher.id}, ${groupId}, 'teacher', 'python')`;
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${mathTeacher.id}, ${groupId}, 'teacher', 'math')`;
  await sql`insert into staff_assignments (user_id, group_id, role) values (${curator.id}, ${groupId}, 'curator')`;
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${stranger.id}, ${otherGroupId}, 'teacher', 'python')`;
  await sql`insert into staff_roles (user_id, role) values (${methodist.id}, 'methodist')`;

  // Попытки дня
  // Аня: застряла на s1 (3 неверных подряд, «>»), s2 решила
  await attempt(s.a, 's1', false, { choice: 0 }, at(10));
  await attempt(s.a, 's1', false, { choice: 0 }, at(11));
  await attempt(s.a, 's1', false, { choice: 2 }, at(12));
  await attempt(s.a, 's2', true, { number: '900' }, at(13));
  // Борис и Гоша: первая попытка «>», потом верно → массовая ошибка «>» = 3 из 3 (Аня, Борис, Гоша)
  await attempt(s.b, 's1', false, { choice: 0 }, at(20));
  await attempt(s.b, 's1', true, { choice: 1 }, at(21));
  await attempt(s.g, 's1', false, { choice: 0 }, at(30));
  await attempt(s.g, 's1', true, { choice: 1 }, at(31));
  // Вера: только самостоятельная, неверно 3 раза — «застряла» (по шагу), в массовые не идёт
  await attempt(s.v, 's4', false, { choice: 0 }, at(40), true);
  await attempt(s.v, 's4', false, { choice: 0 }, at(41), true);
  await attempt(s.v, 's4', false, { choice: 0 }, at(42), true);
  // Попытка до начала дня — не в отчёте
  await attempt(s.b, 's2', false, { number: '5' }, before1);

  // Термины: Аня споткнулась и прояснила; Борис споткнулся (не прояснил); кризисная запинка Веры — не считается
  await sql`insert into learning_events (user_id, lesson_id, step_id, term_id, kind, confidence, source, created_at)
            values (${s.a}, ${lessonId}, 's1', ${termId}, 'term_stumble', 0.9, 'ai', ${at(50)}),
                   (${s.a}, ${lessonId}, 's1', ${termId}, 'term_resolved', null, 'script', ${at(51)}),
                   (${s.b}, ${lessonId}, 's1', ${termId}, 'term_stumble', 0.8, 'ai', ${at(52)})`;
  const [{ id: crisisMsg }] = await sql<{ id: string }[]>`
    insert into ai_messages (user_id, lesson_id, step_id, mode, question, status, reply_kind, created_at)
    values (${s.v}, ${lessonId}, 's1', 'chat', 'distress:chat', 'refused', 'crisis', ${at(53)}) returning id`;
  await sql`insert into learning_events (user_id, lesson_id, step_id, term_id, kind, confidence, source, ai_message_id, created_at)
            values (${s.v}, ${lessonId}, 's1', ${termId}, 'term_stumble', 0.9, 'ai', ${crisisMsg}, ${at(54)})`;

  // Обращения: по уроку предмета — считается; без урока («ошибка в ФИО») — нет
  await sql`insert into help_requests (user_id, group_id, lesson_id, text, created_at) values (${s.a}, ${groupId}, ${lessonId}, 'Не понимаю', ${at(60)})`;
  await sql`insert into help_requests (user_id, group_id, text, created_at) values (${s.b}, ${groupId}, 'Ошибка в ФИО', ${at(61)})`;
});

after(async () => {
  if (url) await closeDb();
});

function initData(telegramId: number) {
  const f = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: telegramId, first_name: 'Т' }) };
  return new URLSearchParams({ ...f, hash: signInitData(f, BOT_TOKEN) }).toString();
}
async function get(path: string, telegramId: number) {
  const res = await route(new Request(`http://localhost${path}`, { headers: { 'x-telegram-init-data': initData(telegramId) } }));
  return { status: res.status, body: (await res.json()) as any };
}

test('отчёт за день: занимались, застряли, термины, массовая ошибка, обращения', opts, async () => {
  const r = await buildReport(db(), { groupId, subjectId: 'python', period: day, today: DAY });
  assert.equal(r.students_total, 5);
  assert.equal(r.without_consent, 1); // Гоша
  assert.equal(r.active.count, 4); // Аня, Борис, Вера, Гоша
  assert.equal(r.active.students.filter((x) => x.name === null).length, 1); // имя Гоши не отдаём
  assert.equal(r.active.students.find((x) => x.id === s.a)?.steps_done, 1);

  const s1 = r.stuck.find((x) => x.step_id === 's1');
  assert.deepEqual(s1?.students.map((x) => x.id), [s.a]);
  const s4 = r.stuck.find((x) => x.step_id === 's4');
  assert.deepEqual(s4?.students.map((x) => x.id), [s.v]); // самостоятельная — по шагу

  assert.deepEqual(r.terms, [{ term: 'граничное значение', stumbled: 2, resolved: 1 }]); // кризисная запинка Веры не считается

  assert.equal(r.mass_errors.length, 1);
  const m = r.mass_errors[0];
  assert.deepEqual([m.step_id, m.answer, m.students, m.answered], ['s1', '1) >', 3, 3]);
  assert.match(m.feedback ?? '', /^Знак > не включает/);
  assert.ok((m.feedback ?? '').length <= 60);

  assert.equal(r.help_new, 1);
  assert.equal(r.empty, false);
  assert.equal(r.inactive, undefined);
});

test('неделя: «не отвечали на задания» — с «ни разу»', opts, async () => {
  const r = await buildReport(db(), { groupId, subjectId: 'python', period: periodOf('week', DAY), today: DAY });
  assert.equal(r.period.start, '2026-11-23');
  // Неделя кончается 30.11 00:00 по Казахстану; граница «5 дней» — 25.11 00:00. Ответы 25.11 днём — позже неё,
  // поэтому неактивна только Дина, которая не отвечала ни разу.
  assert.deepEqual(r.inactive?.students.map((x) => x.id), [s.d]);
  assert.equal(r.inactive?.never, 1);
  assert.deepEqual(r.terms_unresolved, [{ term: 'граничное значение', students: 1 }]);
});

test('пустой день: нечего сообщать', opts, async () => {
  const r = await buildReport(db(), { groupId, subjectId: 'python', period: periodOf('day', '2026-11-20'), today: DAY });
  assert.equal(r.active.count, 0);
  assert.equal(r.empty, true);
});

test('права: педагог предмета и методист — да; другой предмет, куратор, чужая группа — 404', opts, async () => {
  const q = `/api/teacher/report?group_id=${groupId}&subject_id=python&period=day&date=${DAY}`;
  const ok = await get(q, tg.teacher);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.active.count, 4);
  assert.equal((await get(q, tg.methodist)).status, 200);
  assert.equal((await get(q, tg.math)).status, 404);
  assert.equal((await get(q, tg.curator)).status, 404);
  assert.equal((await get(q, tg.stranger)).status, 404);
  assert.equal((await get(q, tg.a)).status, 403); // студент — не сотрудник
});

test('неверные параметры: дата и предмет', opts, async () => {
  assert.equal((await get(`/api/teacher/report?group_id=${groupId}&subject_id=python&date=25.11.2026`, tg.teacher)).status, 400);
  assert.equal((await get(`/api/teacher/report?group_id=${groupId}&subject_id=`, tg.teacher)).status, 400);
});
