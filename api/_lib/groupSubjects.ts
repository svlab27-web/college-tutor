// Предметы группы — уроки только своего предмета (подготовка к пробе с преподавателем английского, решение Светы 04.12).
//
// Предметы группы = предметы её педагогов (staff_assignments, role = 'teacher', subject_id). Отдельной таблицы
// «группа × предмет» нет: назначили педагога английского в группу — у её студентов вкладка «Английский».
// Педагогов в группе нет — ограничения нет, как раньше (все опубликованные уроки): нынешние группы не меняются,
// пока им не назначат педагога. Уволенный педагог (users.disabled_at) предмет у группы не отнимает — назначение
// остаётся, пока его не снимут.

import type postgres from 'postgres';

type Sql = postgres.Sql | postgres.TransactionSql; // как в routes/lessons.ts

/** Предметы студента: его группы × их педагоги. null — ограничения нет (нет группы или педагогов в его группах). */
export async function studentSubjects(sql: Sql, userId: string): Promise<string[] | null> {
  const rows = await sql<{ subject_id: string }[]>`
    select distinct a.subject_id
      from group_members m
      join staff_assignments a on a.group_id = m.group_id and a.role = 'teacher'
     where m.user_id = ${userId} and m.role = 'student'`;
  return rows.length ? rows.map((r) => r.subject_id) : null;
}

/** Предметы группы по её педагогам; null — педагогов нет, ограничения нет. */
export async function groupSubjects(sql: Sql, groupId: string): Promise<string[] | null> {
  const rows = await sql<{ subject_id: string }[]>`
    select distinct subject_id from staff_assignments where group_id = ${groupId} and role = 'teacher'`;
  return rows.length ? rows.map((r) => r.subject_id) : null;
}
