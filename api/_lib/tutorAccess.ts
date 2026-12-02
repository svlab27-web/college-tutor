// Кому включён ИИ-тьютор (docs/ai-dialog.md, «Кому включён тьютор»; миграция 009).
//   TUTOR_ACCESS=off    — никому: только подсказки урока (экстренный выключатель без правки ключей);
//   TUTOR_ACCESS=groups — студентам групп с groups.tutor_enabled (по умолчанию: до 100 случаев — тестовая группа);
//   TUTOR_ACCESS=all    — всем студентам с согласиями.
//   не задан — groups; любое другое значение (опечатка) — off и предупреждение в лог (ревью Эльвиры 02.12, п. 8):
//   ошибка в выключателе не должна включать тьютор шире задуманного.
// Согласия проверяются отдельно (can_save_progress) — выключатель их не заменяет.
// Выключатель уважает любой путь в ИИ: экран урока, /api/tutor, tutorExchange и прогон проверки ИИ (п. 5).

import type postgres from 'postgres';
import { env } from './env';

export type TutorMode = 'off' | 'groups' | 'all';

let warned: string | undefined;

export function tutorMode(): TutorMode {
  const raw = env('TUTOR_ACCESS');
  if (raw === undefined) return 'groups';
  const v = raw.trim().toLowerCase();
  if (v === 'off' || v === 'all' || v === 'groups') return v;
  if (warned !== raw) {
    warned = raw;
    // само значение не пишем: если по ошибке вставили ключ, он не попадёт в лог
    console.warn(`TUTOR_ACCESS: неизвестное значение (${raw.length} симв.) — тьютор выключен (ожидается off | groups | all)`);
  }
  return 'off';
}

export async function tutorAllowed(sql: postgres.Sql | postgres.TransactionSql, userId: string): Promise<boolean> {
  const mode = tutorMode();
  if (mode === 'off') return false;
  if (mode === 'all') return true;
  const [row] = await sql<{ ok: boolean }[]>`
    select exists (
      select 1 from group_members gm join groups g on g.id = gm.group_id
       where gm.user_id = ${userId} and gm.role = 'student' and g.tutor_enabled) as ok`;
  // только как студент группы (п. 9): педагог в group_members (role = teacher) тьютор не получает
  return Boolean(row?.ok);
}
