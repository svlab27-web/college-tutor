// «Пройти урок заново» и «Пройти курс заново» (эксперт, план 07.12, п. 17; как «Начать день заново» в Спринте Обучалки).
// Сброс удаляет ответы участника по урокам: attempts, progress, hint_events — пустеют звёзды, медали и тетрадь.
// Журнал Тьютора (ai_messages) не трогаем. Таблица lesson_restarts (019) помнит, что сброс был:
//   days         — дни занятий из удалённых ответов: серия дней не обнуляется (getLessons);
//   restarted_at — уточнения личного вопроса считаются заново с момента сброса (routes/ask.ts).
// До применения 019 серия и уточнения — как раньше, а сброс ничего не удаляет (503 not_ready).

import type postgres from 'postgres';
import { HttpError } from './http';
import { missingTable } from './lessonFiles';

type Sql = postgres.Sql | postgres.TransactionSql;

/** Удалить ответы участника по урокам (все версии урока — ids), запомнив дни занятий. Одной транзакцией. */
export async function restartLessons(sql: postgres.Sql, userId: string, lessonIds: string[]): Promise<void> {
  if (!lessonIds.length) return;
  try {
    await sql.begin(async (tx) => {
      // строка сброса — первой: без таблицы 019 запрос падает до удаления, ответы целы
      await tx`
        insert into lesson_restarts (user_id, lesson_id, days)
        select ${userId}, l.id,
               coalesce((select array_agg(distinct ((a.created_at at time zone 'UTC') + interval '5 hours')::date)
                           from attempts a where a.user_id = ${userId} and a.lesson_id = l.id), '{}')
          from lessons l where l.id = any(${lessonIds}::uuid[])`;
      await tx`delete from attempts where user_id = ${userId} and lesson_id = any(${lessonIds}::uuid[])`;
      await tx`delete from progress where user_id = ${userId} and lesson_id = any(${lessonIds}::uuid[])`;
      await tx`delete from hint_events where user_id = ${userId} and lesson_id = any(${lessonIds}::uuid[])`;
    });
  } catch (e) {
    if (missingTable(e)) throw new HttpError(503, 'not_ready', 'Обновление ещё не закончено. Попробуйте позже.');
    throw e;
  }
}

/** Дни занятий (дата Казахстана) из сброшенных ответов — для серии дней; до 019 — пусто. */
export async function restartDays(sql: Sql, userId: string): Promise<string[]> {
  try {
    const rows = await sql<{ d: string }[]>`
      select distinct to_char(x, 'YYYY-MM-DD') as d
        from lesson_restarts r, unnest(r.days) as x
       where r.user_id = ${userId} and x > (now() - interval '120 days')::date`;
    return rows.map((r) => r.d);
  } catch (e) {
    if (missingTable(e)) return [];
    throw e;
  }
}

/**
 * Запрос, которому нужен момент последнего сброса урока: f(true) — с lesson_restarts, до 019 — f(false), как раньше.
 * Только вне транзакции: упавший запрос оборвал бы её.
 */
export async function withRestarts<T>(f: (on: boolean) => Promise<T>): Promise<T> {
  try {
    return await f(true);
  } catch (e) {
    if (!missingTable(e)) throw e;
    return f(false);
  }
}

/** Момент последнего сброса урока участником (null — не сбрасывал или 019 ещё нет). */
export const lastRestart = (sql: Sql, on: boolean, userId: string, lessonId: string) =>
  on
    ? sql`(select max(r.restarted_at) from lesson_restarts r where r.user_id = ${userId} and r.lesson_id = ${lessonId})`
    : sql`null::timestamptz`;
