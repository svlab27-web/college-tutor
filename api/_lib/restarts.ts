// «Пройти урок заново» и «Пройти курс заново» (эксперт, план 07.12, п. 17; как «Начать день заново» в Спринте Обучалки).
// Сброс удаляет ответы участника по урокам: attempts, progress, hint_events — пустеют звёзды, медали и тетрадь.
// Журнал Тьютора (ai_messages) не трогаем. Таблица lesson_restarts (019) помнит, что сброс был:
//   days         — дни занятий из удалённых ответов: серия дней не обнуляется (getLessons);
//   restarted_at — уточнения личного вопроса считаются заново с момента сброса (routes/ask.ts).
// До применения 019 серия и уточнения — как раньше, а сброс ничего не удаляет (503 not_ready).
// Прошлый проход не теряется (021, решение Светланы 07.12): перед удалением засчитанные ответы копируются
// в lesson_pass_answers с номером прохода — тетрадь показывает их ниже текущих. До 021 — удаление без копии, как раньше.

import type postgres from 'postgres';
import { HttpError } from './http';
import { missingTable } from './lessonFiles';

type Sql = postgres.Sql | postgres.TransactionSql;

/** Удалить ответы участника по урокам (все версии урока — ids), запомнив дни занятий. Одной транзакцией. */
export async function restartLessons(sql: postgres.Sql, userId: string, lessonIds: string[]): Promise<void> {
  if (!lessonIds.length) return;
  // проверка до транзакции: упавший запрос оборвал бы её
  const keep = await hasPassTable(sql);
  try {
    await sql.begin(async (tx) => {
      // два сброса одного участника подряд не должны получить один номер прохода
      await tx`select pg_advisory_xact_lock(hashtext(${'restart:' + userId}))`;
      // строка сброса — первой: без таблицы 019 запрос падает до удаления, ответы целы
      await tx`
        insert into lesson_restarts (user_id, lesson_id, days)
        select ${userId}, l.id,
               coalesce((select array_agg(distinct ((a.created_at at time zone 'UTC') + interval '5 hours')::date)
                           from attempts a where a.user_id = ${userId} and a.lesson_id = l.id), '{}')
          from lessons l where l.id = any(${lessonIds}::uuid[])`;
      // прошлый проход — в тетрадь: по шагу последний засчитанный ответ (как notebookOf), по всем версиям урока;
      // номер — следующий по уроку (subject_id, slug); нет ответов — нет и прохода
      if (keep) await tx`
        insert into lesson_pass_answers (user_id, subject_id, slug, pass_no, step_id, answer, answered_at)
        select ${userId}, x.subject_id, x.slug,
               coalesce((select max(p.pass_no) from lesson_pass_answers p
                          where p.user_id = ${userId} and p.subject_id = x.subject_id and p.slug = x.slug), 0) + 1,
               x.step_id, x.answer, x.created_at
          from (select distinct on (l.subject_id, l.slug, a.step_id) l.subject_id, l.slug, a.step_id, a.answer, a.created_at
                  from attempts a join lessons l on l.id = a.lesson_id
                 where a.user_id = ${userId} and a.lesson_id = any(${lessonIds}::uuid[]) and a.is_correct
                 order by l.subject_id, l.slug, a.step_id, a.created_at desc) x`;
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

/** Таблица прошлых проходов (021) уже есть. */
export async function hasPassTable(sql: Sql): Promise<boolean> {
  const [r] = await sql<{ ok: boolean }[]>`select to_regclass('lesson_pass_answers') is not null as ok`;
  return !!r?.ok;
}

export type PassRows = { pass: number; at: string; rows: { step_id: string; answer: unknown }[] };

/** Прошлые проходы урока (subject_id, slug) участника, по возрастанию номера; до 021 — пусто. */
export async function pastPasses(sql: Sql, userId: string, subject: string, slug: string, stepIds: string[]): Promise<PassRows[]> {
  if (!stepIds.length) return [];
  let rows: { pass_no: number; step_id: string; answer: unknown; archived_at: Date }[];
  try {
    rows = await sql<{ pass_no: number; step_id: string; answer: unknown; archived_at: Date }[]>`
      select pass_no, step_id, answer, archived_at from lesson_pass_answers
       where user_id = ${userId} and subject_id = ${subject} and slug = ${slug} and step_id = any(${stepIds}::text[])
       order by pass_no, step_id`;
  } catch (e) {
    if (missingTable(e)) return [];
    throw e;
  }
  const out: PassRows[] = [];
  for (const r of rows) {
    let p = out[out.length - 1];
    if (!p || p.pass !== r.pass_no) out.push((p = { pass: r.pass_no, at: new Date(r.archived_at).toISOString(), rows: [] }));
    p.rows.push({ step_id: r.step_id, answer: r.answer });
  }
  return out;
}
