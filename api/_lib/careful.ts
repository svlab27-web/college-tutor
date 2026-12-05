// «Бережный режим» автора курса (D6, миграция 017): groups.careful_mode.
// Режим эксперта: включён у потока участника → тревожный текст получает заготовку и пометку автору;
// выключен (по умолчанию) → тьютор отвечает как обычно. В колледже защита работает всегда (колонку не читаем).
// Пока 017 не применена — колонки нет: считаем режим выключенным, без ошибки 500.
import type postgres from 'postgres';
import { isExpert } from './edition';

type Sql = postgres.Sql | postgres.TransactionSql;
const undefinedColumn = (e: unknown) => (e as { code?: string })?.code === '42703';

/** Участник хотя бы в одном потоке с включённым режимом. */
export async function carefulOn(sql: Sql, userId: string): Promise<boolean> {
  try {
    const [row] = await sql<{ ok: boolean }[]>`
      select exists (select 1 from group_members gm join groups g on g.id = gm.group_id
                      where gm.user_id = ${userId} and gm.role = 'student' and g.careful_mode) as ok`;
    return Boolean(row?.ok);
  } catch (e) {
    if (undefinedColumn(e)) return false;
    throw e;
  }
}

/** Защита от тревожного текста для этого участника: колледж — всегда, эксперт — по «Бережному режиму». */
export async function carefulFor(sql: Sql, userId: string | null | undefined): Promise<boolean> {
  if (!isExpert()) return true;
  return userId ? carefulOn(sql, userId) : false;
}

/** Режим по потокам; null — колонки ещё нет (017 не применена). */
export async function carefulOf(sql: Sql, groupIds: string[]): Promise<Map<string, boolean> | null> {
  if (!groupIds.length) return new Map();
  try {
    const rows = await sql<{ id: string; careful_mode: boolean }[]>`
      select id, careful_mode from groups where id in ${sql(groupIds)}`;
    return new Map(rows.map((r) => [r.id, Boolean(r.careful_mode)]));
  } catch (e) {
    if (undefinedColumn(e)) return null;
    throw e;
  }
}

/**
 * Эксперт: автор — куратор хотя бы одного потока с «Бережным режимом» (и тьютором, если TUTOR_ACCESS=groups).
 * Только тогда ему обещаем тревожные уведомления на вкладке «Обращения». Колонки нет — false.
 */
export async function carefulCurator(sql: Sql, staffId: string, tutorAll: boolean): Promise<boolean> {
  try {
    const [row] = await sql<{ ok: boolean }[]>`
      select exists (select 1 from staff_assignments a join groups g on g.id = a.group_id
                      where a.user_id = ${staffId} and a.role = 'curator' and g.careful_mode
                        and (${tutorAll} or g.tutor_enabled)) as ok`;
    return Boolean(row?.ok);
  } catch (e) {
    if (undefinedColumn(e)) return false;
    throw e;
  }
}

/** Включить или выключить; false — колонки ещё нет. */
export async function setCareful(sql: Sql, groupId: string, on: boolean): Promise<boolean> {
  try {
    await sql`update groups set careful_mode = ${on} where id = ${groupId}`;
    return true;
  } catch (e) {
    if (undefinedColumn(e)) return false;
    throw e;
  }
}
