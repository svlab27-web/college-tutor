// Ссылка курса — вход в поток в режиме «эксперт» (#108, шаг ②; миграция 014, docs/edition.md).
// В колледже студента заранее вносит куратор (личная ссылка, invites.ts). У эксперта поток — покупатели курса:
// автор отправляет одну ссылку на поток, участник открывает её в Telegram и сам вводит ФИО и дату (год) рождения,
// даёт согласие. Курсы экспертов — для взрослых: младше 18 по ссылке не записываем (routes/me.ts, adults_only).
//
// Ссылка многоразовая, но с пределом входов: утекла в общий чат — больше max_joins чужих не войдёт; автор
// отзывает её и выдаёт новую, прежние участники остаются. «Доступ до»: срок от входа (access_days), автор продлевает.
// Пока участник не прислал анкету, в базу ничего не пишем: открыть ссылку — не значит согласиться.

import { randomInt } from 'node:crypto';
import type postgres from 'postgres';
import { isExpert } from './edition';
import { HttpError } from './http';
import type { JoinResult } from './invites';

type Sql = postgres.Sql | postgres.TransactionSql;

// startapp=c_<20 символов> — как личная ссылка (curator.ts), без похожих символов; ≈ 116 бит, не подобрать.
// Формат — course_links_token_format (014). Личная ссылка — i_, ссылка курса — c_: не путаются.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const TOKEN = /^c_[A-Za-z0-9_-]{16,62}$/;
export const MAX_JOINS_DEFAULT = 100;

export function newCourseToken(): string {
  let code = '';
  for (let i = 0; i < 20; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return `c_${code}`;
}

export function isCourseToken(value: string | undefined): value is string {
  return value !== undefined && TOKEN.test(value);
}

/** Ссылки курса — только в режиме «эксперт». В колледже адресов кабинета нет (404). */
export function requireExpert(): void {
  if (!isExpert()) throw new HttpError(404, 'not_found', 'Нет такого адреса.');
}

export interface CourseLinkRow {
  token: string;
  group_id: string;
  group_title: string;
  max_joins: number;
  joins: number;
  access_days: number | null;
  revoked: boolean;
}

async function findLink(sql: Sql, token: string, lock = false): Promise<CourseLinkRow | undefined> {
  const [row] = lock
    ? await sql<CourseLinkRow[]>`
        select c.token, c.group_id, g.title as group_title, c.max_joins, c.joins, c.access_days,
               (c.revoked_at is not null) as revoked
          from course_links c join groups g on g.id = c.group_id
         where c.token = ${token} for update of c`
    : await sql<CourseLinkRow[]>`
        select c.token, c.group_id, g.title as group_title, c.max_joins, c.joins, c.access_days,
               (c.revoked_at is not null) as revoked
          from course_links c join groups g on g.id = c.group_id
         where c.token = ${token}`;
  return row;
}

/** Почему по ссылке не войти; null — можно. */
function closed(link: CourseLinkRow | undefined): JoinResult | null {
  if (!link) return { status: 'invalid' };
  if (link.revoked) return { status: 'revoked' };
  if (link.joins >= link.max_joins) return { status: 'full' };
  return null;
}

/**
 * Ссылку курса открыл Telegram, которого нет в базе: только смотрим, ничего не пишем.
 * course — можно вступить: экран попросит ФИО, год рождения и согласие (POST /api/join).
 */
export async function previewCourse(sql: Sql, token: string): Promise<JoinResult> {
  if (!isExpert()) return { status: 'invalid' };
  const link = await findLink(sql, token);
  return closed(link) ?? { status: 'course', group: { id: link!.group_id, title: link!.group_title } };
}

/** Вступить в поток по ссылке — в открытой транзакции, ссылка уже проверена и заблокирована. */
async function addMember(tx: postgres.TransactionSql, link: CourseLinkRow, userId: string): Promise<boolean> {
  const added = await tx`
    insert into group_members (group_id, user_id, role, course_link, access_until)
    values (${link.group_id}, ${userId}, 'student', ${link.token},
            -- до конца N-го дня от сегодняшнего по Казахстану (UTC+5) — как продление в кабинете (routes/courseLink.ts)
            case when ${link.access_days}::int is null then null
                 else ((((now() at time zone 'UTC') + interval '5 hours')::date + ${link.access_days}::int + 1)::timestamp
                       at time zone 'UTC') - interval '5 hours' end)
    on conflict (group_id, user_id) do nothing`;
  if (!added.count) return false;
  await tx`update course_links set joins = joins + 1 where token = ${link.token}`;
  return true;
}

/**
 * Участник уже в базе (вошёл раньше по этой или другой ссылке курса) открыл ссылку курса — добавляем в поток
 * без анкеты: ФИО, год и согласие уже есть. Сотрудника ссылкой курса в участники не записываем.
 */
export async function joinCourseAsUser(sql: postgres.Sql, user: { id: string; role: string }, token: string): Promise<JoinResult> {
  if (!isExpert()) return { status: 'invalid' };
  if (user.role !== 'student') return { status: 'already_registered' };
  return sql.begin(async (tx) => {
    const link = await findLink(tx, token, true);
    const group = link ? { id: link.group_id, title: link.group_title } : undefined;
    if (link) {
      const [mine] = await tx`select 1 from group_members where group_id = ${link.group_id} and user_id = ${user.id}`;
      if (mine) return { status: 'already_yours', group };
    }
    const no = closed(link);
    if (no) return no;
    await addMember(tx, link!, user.id);
    return { status: 'joined', group };
  });
}

export interface Registration {
  telegramUserId: number;
  fullName: string;
  birthYear: number;
  birthDate: string | null;
  language: 'ru' | 'kk' | null;
  consentVersion: string;
}

/**
 * Анкета нового участника по ссылке курса: запись участника, поток, согласие — одной транзакцией.
 * Возвращает id участника и итог; при отказе ничего не пишет.
 */
export async function registerByCourse(
  sql: postgres.Sql,
  token: string,
  r: Registration,
): Promise<{ userId: string | null; join: JoinResult }> {
  try {
    return await sql.begin(async (tx) => {
      const link = await findLink(tx, token, true);
      const no = closed(link);
      if (no) return { userId: null, join: no };
      const [taken] = await tx`select 1 from users where telegram_user_id = ${r.telegramUserId}`;
      if (taken) return { userId: null, join: { status: 'already_registered' } };
      const [{ id }] = await tx<{ id: string }[]>`
        insert into users (telegram_user_id, full_name, full_name_source, birth_year, birth_date, role, ui_language)
        values (${r.telegramUserId}, ${r.fullName}, 'self', ${r.birthYear}, ${r.birthDate}, 'student', ${r.language})
        returning id`;
      await addMember(tx, link!, id);
      await tx`
        insert into consents (user_id, telegram_user_id, kind, doc_version, granted_via)
        values (${id}, ${r.telegramUserId}, 'personal_data', ${r.consentVersion}, 'telegram')`;
      return { userId: id, join: { status: 'joined', group: { id: link!.group_id, title: link!.group_title } } };
    });
  } catch (error) {
    // Тот же Telegram прислал анкету дважды разом: вторая транзакция упёрлась в unique (telegram_user_id)
    if ((error as { code?: string }).code === '23505') return { userId: null, join: { status: 'already_registered' } };
    throw error;
  }
}

/**
 * Доступ закончился во всех потоках участника (дата «доступ до» прошла везде): уроки и тьютор закрыты целиком.
 * Хоть один поток бессрочный / не истёк — false; уроки и тогда только курсов действующих потоков
 * (groupSubjects.ts, studentSubjects). В колледже access_until всегда null.
 */
export async function accessEnded(sql: Sql, userId: string): Promise<boolean> {
  if (!isExpert()) return false; // в колледже «доступ до» не ставят — без лишнего запроса
  const [row] = await sql<{ ended: boolean | null }[]>`
    select bool_and(access_until is not null and access_until <= now()) as ended
      from group_members where user_id = ${userId} and role = 'student'`;
  return row?.ended === true;
}
