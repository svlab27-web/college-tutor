// Словарь для фильтра личных данных (#65): ФИО студентов и сотрудников, названия групп — из базы.
// Живёт только на сервере, в браузер не уходит. Кеш в памяти на 10 минут: на Vercel функция
// между запросами может жить или не жить — и так, и так правильно, просто реже ходим в базу.

import { db } from './db';
import { compileDict, type CompiledDict } from './pii';

const TTL_MS = 10 * 60 * 1000;
let cache: { at: number; dict: CompiledDict } | undefined;

export async function loadPiiDict(now = Date.now()): Promise<CompiledDict> {
  if (cache && now - cache.at < TTL_MS) return cache.dict;
  const sql = db();
  const names = await sql<{ full_name: string }[]>`select full_name from users where full_name is not null`;
  const groups = await sql<{ title: string }[]>`select title from groups`;
  const dict = compileDict({ names: names.map((r) => r.full_name), groups: groups.map((r) => r.title) });
  cache = { at: now, dict };
  return dict;
}

/** Для тестов: сбросить кеш. */
export function resetPiiDict(): void {
  cache = undefined;
}
