// Кабинет куратора (#9): кто может работать с группой и студентом, личные ссылки.
// Решение 14.10.2026 (docs/decisions.md): студентов заводит куратор, у каждого — своя
// одноразовая ссылка, согласие родителя отмечает куратор по документам колледжа.
//
// Кто к какой группе и студенту имеет доступ — api/_lib/staff.ts (роли из 007, #63).
// Личность — только из проверенного initData (session.ts), telegram_user_id наружу не отдаём.

import { randomInt } from 'node:crypto';
import type postgres from 'postgres';
import { isExpert } from './edition';
import { HttpError } from './http';

export { UUID } from './staff';

// Личная ссылка студента: startapp=i_<16 символов>. Без похожих символов (0/O, 1/l/I),
// чтобы код можно было продиктовать; 16 знаков из 56 — около 93 бит, не подобрать.
// Формат проходит invites_token_format (004): ^[A-Za-z0-9_-]{16,64}$
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
export const STUDENT_INVITE_DAYS = 30;

export function newInviteToken(): string {
  let code = '';
  for (let i = 0; i < 16; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return `i_${code}`;
}

// Новая личная ссылка: прежняя действующая отзывается (у студента одна — invites_one_active)
export async function issueInvite(
  tx: postgres.TransactionSql,
  studentId: string,
  groupId: string,
  createdBy: string,
): Promise<{ token: string; expires_at: string }> {
  await tx`
    update invites set revoked_at = now()
     where user_id = ${studentId} and used_at is null and revoked_at is null`;
  const token = newInviteToken();
  const [row] = await tx<{ expires_at: string }[]>`
    insert into invites (token, group_id, role, user_id, expires_at, created_by)
    values (${token}, ${groupId}, 'student', ${studentId},
            now() + make_interval(days => ${STUDENT_INVITE_DAYS}), ${createdBy})
    returning expires_at`;
  return { token, expires_at: new Date(row.expires_at).toISOString() };
}

// Проверка ФИО и даты от куратора. Возвращает только заданные поля.
export interface RosterFields {
  full_name?: string;
  birth_date?: string | null;
  birth_year?: number;
}

const NAME = /^[\p{L}][\p{L}\p{M}' .-]{1,118}[\p{L}.]$/u;
/** Знаки, которых в ФИО быть не может: смайлики, цифры и прочее (подсказка в ошибке, прогон 13.12) */
const NAME_JUNK = /[^\p{L}\p{M}' .\s-]/u;

// Год рождения: в колледже — с 1950 (студенты и взрослые на курсах); у эксперта покупатели бывают и старше
// (ревью Эльвиры 63174) — с 1920. Верх — 2020 у обоих (check в базе: 002, 004, расширены в 014).
export const birthMinYear = () => (isExpert() ? 1920 : 1950);
export const birthRangeText = () => `с ${birthMinYear()} по 2020`;

export function rosterFields(body: Record<string, unknown>, required: boolean): RosterFields {
  const out: RosterFields = {};
  // Эксперт: дату рождения не спрашиваем и не храним (решение Светланы 06.12) — только ФИО
  if (isExpert()) body = Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'birth_date' && k !== 'birth_year'));
  if ('full_name' in body || required) {
    const name = typeof body.full_name === 'string' ? body.full_name.trim().replace(/\s+/g, ' ') : '';
    if (!NAME.test(name) || !name.includes(' ')) {
      const junk = NAME_JUNK.test(name) ? ' Уберите смайлики, цифры и другие значки.' : '';
      throw new HttpError(400, 'bad_name', `ФИО: фамилия и имя буквами, до 120 символов.${junk}`);
    }
    out.full_name = name;
  }
  if ('birth_date' in body && body.birth_date !== null && body.birth_date !== '') {
    const d = typeof body.birth_date === 'string' ? body.birth_date : '';
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`) : null;
    if (!parsed || isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== d || d < `${birthMinYear()}-01-01` || d > '2020-12-31') {
      throw new HttpError(400, 'bad_birth_date', `Дата рождения: ГГГГ-ММ-ДД, ${birthRangeText()} год.`);
    }
    out.birth_date = d;
    out.birth_year = Number(d.slice(0, 4));
  } else if ('birth_year' in body) {
    const y = Number(body.birth_year);
    if (!Number.isInteger(y) || y < birthMinYear() || y > 2020) {
      throw new HttpError(400, 'bad_birth_year', `Год рождения: ${birthRangeText()}.`);
    }
    out.birth_year = y;
    out.birth_date = null;
  }
  if (required && out.birth_year === undefined && !isExpert()) {
    throw new HttpError(400, 'birth_required', 'Укажите дату рождения (или хотя бы год) — от неё зависит согласие родителя.');
  }
  return out;
}
