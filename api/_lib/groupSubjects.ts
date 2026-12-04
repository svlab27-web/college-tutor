// Предметы группы — уроки только своего предмета (подготовка к пробе с преподавателем английского, решение Светы 04.12).
//
// Предметы группы = предметы её педагогов (staff_assignments, role = 'teacher', subject_id). Отдельной таблицы
// «группа × предмет» нет: назначили педагога английского в группу — у её студентов вкладка «Английский».
// Педагогов в группе нет — ограничения нет, как раньше (все опубликованные уроки): нынешние группы не меняются,
// пока им не назначат педагога. Уволенный педагог (users.disabled_at) предмет у группы не отнимает — назначение
// остаётся, пока его не снимут.

import type postgres from 'postgres';
import { isExpert } from './edition';

type Sql = postgres.Sql | postgres.TransactionSql; // как в routes/lessons.ts

/**
 * Предметы студента: его группы × их педагоги. null — ограничения нет (нет группы или педагогов в его группах).
 *
 * Режим «эксперт» (#108 ②, ревью Эльвиры 63174): поток = курс, «доступ до» — на поток. Берём только потоки
 * с действующим доступом (истёк курс А — его уроки закрыты, даже если курс Б открыт), а без педагога
 * (курса) в потоке — ничего, не «все уроки школы». withEnded — для заготовки тревожного после срока (tutor.ts).
 * В колледже условия по access_until нет вовсе — запрос прежний и не зависит от миграции 014 (ревью Эльвиры 63182).
 */
export async function studentSubjects(sql: Sql, userId: string, withEnded = false): Promise<string[] | null> {
  const rows = await sql<{ subject_id: string }[]>`
    select distinct a.subject_id
      from group_members m
      join staff_assignments a on a.group_id = m.group_id and a.role = 'teacher'
     where m.user_id = ${userId} and m.role = 'student'
       ${isExpert() && !withEnded ? sql`and (m.access_until is null or m.access_until > now())` : sql``}`;
  if (rows.length) return rows.map((r) => r.subject_id);
  return isExpert() ? [] : null;
}

/** Предметы группы по её педагогам; null — педагогов нет, ограничения нет. */
export async function groupSubjects(sql: Sql, groupId: string): Promise<string[] | null> {
  const rows = await sql<{ subject_id: string }[]>`
    select distinct subject_id from staff_assignments where group_id = ${groupId} and role = 'teacher'`;
  return rows.length ? rows.map((r) => r.subject_id) : null;
}
