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
  paid: boolean; // платная ссылка (023): участник входит только по оплате (paid.ts), автор — как раньше
}

export async function findLink(sql: Sql, token: string, lock = false): Promise<CourseLinkRow | undefined> {
  const [row] = lock
    ? await sql<CourseLinkRow[]>`
        select c.token, c.group_id, g.title as group_title, c.max_joins, c.joins, c.access_days, c.paid,
               (c.revoked_at is not null) as revoked
          from course_links c join groups g on g.id = c.group_id
         where c.token = ${token} for update of c`
    : await sql<CourseLinkRow[]>`
        select c.token, c.group_id, g.title as group_title, c.max_joins, c.joins, c.access_days, c.paid,
               (c.revoked_at is not null) as revoked
          from course_links c join groups g on g.id = c.group_id
         where c.token = ${token}`;
  return row;
}

/** Почему по ссылке не войти; null — можно. viaPay — вход по оплате (paid.ts): предел входов не действует. */
export function closed(link: CourseLinkRow | undefined, viaPay = false): JoinResult | null {
  if (!link) return { status: 'invalid' };
  if (link.revoked) return { status: 'revoked' };
  if (viaPay) return null;
  if (link.paid) return { status: 'paid_only' }; // платный курс: по самой ссылке не войти, только кнопкой из сообщения об оплате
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

/**
 * Вступить в поток по ссылке — в открытой транзакции, ссылка уже проверена и заблокирована.
 * periods — сколько сроков access_days сразу (оплачено несколько заказов до входа, paid.ts);
 * viaPay — вход по оплате: в предел входов ссылки (joins) не считаем.
 */
export async function addMember(tx: postgres.TransactionSql, link: CourseLinkRow, userId: string, periods = 1, viaPay = false): Promise<boolean> {
  const days = link.access_days === null ? null : link.access_days * Math.max(1, periods);
  const added = await tx`
    insert into group_members (group_id, user_id, role, course_link, access_until)
    values (${link.group_id}, ${userId}, 'student', ${link.token},
            -- до конца N-го дня от сегодняшнего по Казахстану (UTC+5) — как продление в кабинете (routes/courseLink.ts)
            case when ${days}::int is null then null
                 else ((((now() at time zone 'UTC') + interval '5 hours')::date + ${days}::int + 1)::timestamp
                       at time zone 'UTC') - interval '5 hours' end)
    on conflict (group_id, user_id) do nothing`;
  if (!added.count) return false;
  if (!viaPay) await tx`update course_links set joins = joins + 1 where token = ${link.token}`;
  return true;
}

/** Автор (куратор) этого потока — сотрудник может пройти свой курс участником (решение Эльвиры 05.12). */
export async function isAuthorOf(sql: Sql, groupId: string, userId: string): Promise<boolean> {
  const [row] = await sql`
    select 1 from staff_assignments where group_id = ${groupId} and user_id = ${userId} and role = 'curator'`;
  return !!row;
}

/** Автор вступает в свой поток участником: место в пределе входов не занимает, «доступ до» — без срока. */
export async function addAuthor(tx: postgres.TransactionSql, link: CourseLinkRow, userId: string): Promise<void> {
  await tx`
    insert into group_members (group_id, user_id, role, course_link)
    values (${link.group_id}, ${userId}, 'student', ${link.token})
    on conflict (group_id, user_id) do nothing`;
}

/**
 * Автор открыл ссылку своего курса: смотрит курс глазами участника, кабинет остаётся (меню бота без ссылки).
 * Нет года рождения или согласия — та же анкета, что у участника (course); всё есть — сразу в поток.
 * Сотрудник чужого потока — как раньше, already_registered.
 */
async function joinAsAuthor(sql: postgres.Sql, user: { id: string }, token: string, ready: boolean): Promise<JoinResult> {
  return sql.begin(async (tx) => {
    const link = await findLink(tx, token, true);
    if (!link || link.revoked || !(await isAuthorOf(tx, link.group_id, user.id))) return { status: 'already_registered' };
    const group = { id: link.group_id, title: link.group_title };
    const [mine] = await tx`select 1 from group_members where group_id = ${link.group_id} and user_id = ${user.id}`;
    if (!ready) return { status: 'course', group };
    if (mine) return { status: 'already_yours', group };
    await addAuthor(tx, link, user.id);
    return { status: 'joined', group };
  });
}

/**
 * Участник уже в базе (вошёл раньше по этой или другой ссылке курса) открыл ссылку курса — добавляем в поток
 * без анкеты: ФИО, год и согласие уже есть. Сотрудника — только автора этого потока (joinAsAuthor).
 * ready — у пользователя есть год рождения и действующее согласие (для автора: иначе сначала анкета).
 */
export async function joinCourseAsUser(sql: postgres.Sql, user: { id: string; role: string }, token: string, ready = true): Promise<JoinResult> {
  if (!isExpert()) return { status: 'invalid' };
  if (user.role !== 'student') return joinAsAuthor(sql, user, token, ready);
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
  birthYear: number | null; // эксперт: null — дату рождения не спрашиваем (06.12)
  birthDate: string | null;
  language: 'ru' | 'kk' | null;
  consentVersion: string;
}

/**
 * Анкета нового участника по ссылке курса: запись участника, поток, согласие — одной транзакцией.
 * Возвращает id участника и итог; при отказе ничего не пишет.
 * contact — вход по оплате (startapp=p_<#Contact.ID#>, paid.ts): ссылка курса берётся из оплаты, оплата
 * привязывается к новому участнику, срок — по числу оплаченных заказов.
 */
export async function registerByCourse(
  sql: postgres.Sql,
  token: string,
  r: Registration,
  contact?: string,
): Promise<{ userId: string | null; join: JoinResult }> {
  try {
    return await sql.begin(async (tx) => {
      let periods = 1;
      if (contact) {
        const [pay] = await tx<{ course_link: string; paid_count: number; used_count: number; user_id: string | null }[]>`
          select course_link, paid_count, used_count, user_id from paid_access where contact_id = ${contact} for update`;
        if (!pay) return { userId: null, join: { status: 'not_paid' } };
        if (pay.user_id) return { userId: null, join: { status: 'used' } };
        token = pay.course_link;
        periods = pay.paid_count - pay.used_count;
      }
      const link = await findLink(tx, token, true);
      const no = closed(link, !!contact);
      // Платная ссылка без оплаты — только автору этого потока (проверка ниже); остальным отказ
      if (no && no.status !== 'paid_only') return { userId: null, join: no };
      const [taken] = await tx<{ id: string; role: string }[]>`select id, role from users where telegram_user_id = ${r.telegramUserId}`;
      if (taken) {
        // Автор этого потока прислал анкету участника: согласие — ему, ФИО из кабинета не меняем
        if (taken.role === 'student' || !(await isAuthorOf(tx, link!.group_id, taken.id))) {
          return { userId: null, join: { status: 'already_registered' } };
        }
        if (r.birthYear !== null) await tx`update users set birth_year = ${r.birthYear}, birth_date = ${r.birthDate} where id = ${taken.id}`;
        await tx`
          insert into consents (user_id, telegram_user_id, kind, doc_version, granted_via)
          values (${taken.id}, ${r.telegramUserId}, 'personal_data', ${r.consentVersion}, 'telegram')`;
        await addAuthor(tx, link!, taken.id);
        return { userId: taken.id, join: { status: 'joined', group: { id: link!.group_id, title: link!.group_title } } };
      }
      if (no) return { userId: null, join: no };
      const [{ id }] = await tx<{ id: string }[]>`
        insert into users (telegram_user_id, full_name, full_name_source, birth_year, birth_date, role, ui_language)
        values (${r.telegramUserId}, ${r.fullName}, 'self', ${r.birthYear}, ${r.birthDate}, 'student', ${r.language})
        returning id`;
      await addMember(tx, link!, id, periods, !!contact);
      if (contact) {
        await tx`
          update paid_access set user_id = ${id}, used_count = paid_count, claimed_at = coalesce(claimed_at, now())
           where contact_id = ${contact}`;
      }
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
