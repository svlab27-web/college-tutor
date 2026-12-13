// Кабинет автора курса — ссылка курса и «доступ до» (#108, шаг ②; 014, api/_lib/courseLinks.ts). Только режим «эксперт».
// GET    /api/curator/course-link?group_id=…  — действующая ссылка потока (или null) и подключён ли бот у автора
// POST   /api/curator/course-link             — { group_id, max_joins?, access_days? } — новая ссылка; прежняя отзывается
// DELETE /api/curator/course-link?group_id=…  — отозвать ссылку (прежние участники остаются)
// PATCH  /api/curator/students/:id/access     — { group_id, access_until: 'YYYY-MM-DD' | null } — продлить / бессрочно
//
// Права — как у списка участников: куратор потока (автор) или администратор (staff.ts, 'manage').
// Ссылку курса выдаём, только если у потока есть куратор (автор) с подключённым ботом (users.bot_write_at, 010):
// тревожные вопросы участников уходят кураторам потока в Telegram — без бота они не дойдут никому.

import { MAX_JOINS_DEFAULT, newCourseToken, requireExpert } from '../courseLinks';
import { UUID } from '../curator';
import { db } from '../db';
import { courseLinkUrl } from '../edition';
import { HttpError, json } from '../http';
import { readJson, requireIdentity } from '../session';
import { requireGroup, requireStaff } from '../staff';

interface LinkOut {
  token: string;
  max_joins: number;
  joins: number;
  access_days: number | null;
  created_at: string;
  url?: string; // готовая ссылка для участников: t.me/<бот>/<приложение>?startapp=c_… (edition.ts, courseLinkUrl)
}

const courseUrl = courseLinkUrl; // t.me/<бот>/<приложение> эксперта (COURSE_APP_URL) или свой бот тьютора — edition.ts

const intIn = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

async function activeLink(groupId: string): Promise<LinkOut | null> {
  const [row] = await db()<LinkOut[]>`
    select token, max_joins, joins, access_days, created_at
      from course_links where group_id = ${groupId} and revoked_at is null`;
  return row ? { ...row, created_at: new Date(row.created_at).toISOString(), url: courseUrl(row.token) } : null;
}

// Тревожные вопросы участников уходят кураторам потока (crisisSend.ts) — значит, бот нужен у куратора потока,
// а не у того, кто выдаёт ссылку (администратор может не быть куратором). Хоть один куратор с ботом — можно.
async function connected(groupId: string): Promise<boolean> {
  const [row] = await db()<{ ok: boolean }[]>`
    select exists (
      select 1 from staff_assignments a join users u on u.id = a.user_id
       where a.group_id = ${groupId} and a.role = 'curator' and u.disabled_at is null and u.bot_write_at is not null) as ok`;
  return !!row?.ok;
}

async function author(req: Request, groupId: unknown) {
  requireExpert();
  const identity = requireIdentity(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  return { staff, groupId: await requireGroup(sql, staff, groupId, 'manage') };
}

export async function getCourseLink(req: Request): Promise<Response> {
  const { groupId } = await author(req, new URL(req.url).searchParams.get('group_id'));
  return json(200, { link: await activeLink(groupId), connected: await connected(groupId) });
}

export async function postCourseLink(req: Request): Promise<Response> {
  requireExpert();
  const body = await readJson(req);
  const { staff, groupId } = await author(req, body.group_id);
  const createdBy = staff.id;
  const maxJoins = body.max_joins ?? MAX_JOINS_DEFAULT;
  if (!intIn(maxJoins, 1, 1000)) throw new HttpError(400, 'bad_max_joins', 'Сколько участников может войти: от 1 до 1000.');
  const accessDays = body.access_days ?? null;
  if (accessDays !== null && !intIn(accessDays, 1, 3650)) {
    throw new HttpError(400, 'bad_access_days', 'Доступ: от 1 до 3650 дней или без срока.');
  }
  if (!(await connected(groupId))) {
    throw new HttpError(
      409,
      'bot_not_connected',
      'Сначала разрешите боту курса писать вам: кнопка «Разрешить боту писать мне» в карточке «Ссылка курса». Это делает автор курса, куратор потока.',
    );
  }
  await db().begin(async (tx) => {
    await tx`select 1 from groups where id = ${groupId} for update`; // две выдачи разом — по очереди, без 500 на one_active
    await tx`update course_links set revoked_at = now() where group_id = ${groupId} and revoked_at is null`;
    await tx`
      insert into course_links (token, group_id, max_joins, access_days, created_by)
      values (${newCourseToken()}, ${groupId}, ${maxJoins as number}, ${accessDays as number | null}, ${createdBy})`;
  });
  return json(200, { link: await activeLink(groupId), connected: true });
}

export async function deleteCourseLink(req: Request): Promise<Response> {
  const { groupId } = await author(req, new URL(req.url).searchParams.get('group_id'));
  await db()`update course_links set revoked_at = now() where group_id = ${groupId} and revoked_at is null`;
  return json(200, { link: null, connected: await connected(groupId) });
}

export async function patchStudentAccess(req: Request): Promise<Response> {
  requireExpert();
  const id = new URL(req.url).pathname.split('/')[4] ?? '';
  if (!UUID.test(id)) throw new HttpError(404, 'student_not_found', 'Участник не найден в ваших потоках.');
  const body = await readJson(req);
  const { groupId } = await author(req, body.group_id);
  const until = body.access_until;
  const real = (d: string) => !isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d; // не 2026-02-31
  if (until !== null && (typeof until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(until) || !real(until))) {
    throw new HttpError(400, 'bad_access_until', 'Доступ до: дата ГГГГ-ММ-ДД или без срока.');
  }
  // Включительно: доступ до конца этого дня по времени Казахстана (UTC+5, как todayInKazakhstan)
  const [row] = await db()<{ access_until: string | null }[]>`
    update group_members
       set access_until = case when ${until}::date is null then null
                               else ((${until}::date + 1)::timestamp at time zone 'UTC') - interval '5 hours' end
     where group_id = ${groupId} and user_id = ${id} and role = 'student'
     returning access_until`;
  if (!row) throw new HttpError(404, 'student_not_found', 'Участник не найден в ваших потоках.');
  return json(200, { access_until: row.access_until ? new Date(row.access_until).toISOString() : null });
}
