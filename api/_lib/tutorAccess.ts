// Кому включён ИИ-тьютор (docs/ai-dialog.md, «Кому включён тьютор»; миграция 009).
//   TUTOR_ACCESS=off    — никому: только подсказки урока (экстренный выключатель без правки ключей);
//   TUTOR_ACCESS=groups — студентам групп с groups.tutor_enabled (по умолчанию: до 100 случаев — тестовая группа);
//   TUTOR_ACCESS=all    — всем студентам с согласиями.
// Согласия проверяются отдельно (can_save_progress) — выключатель их не заменяет.

import type postgres from 'postgres';
import { env } from './env';

export type TutorMode = 'off' | 'groups' | 'all';

export function tutorMode(): TutorMode {
  const v = (env('TUTOR_ACCESS') ?? 'groups').toLowerCase();
  return v === 'off' || v === 'all' ? v : 'groups';
}

export async function tutorAllowed(sql: postgres.Sql | postgres.TransactionSql, userId: string): Promise<boolean> {
  const mode = tutorMode();
  if (mode === 'off') return false;
  if (mode === 'all') return true;
  const [row] = await sql<{ ok: boolean }[]>`
    select exists (
      select 1 from group_members gm join groups g on g.id = gm.group_id
       where gm.user_id = ${userId} and g.tutor_enabled) as ok`;
  return Boolean(row?.ok);
}
