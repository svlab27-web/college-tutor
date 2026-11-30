// Лимиты запросов (#58, docs/ai-dialog.md разд. 6). Счётчики — в таблице rate_limits (миграция 008):
// функции Vercel без состояния, память между запросами не живёт.
//
// Ключ — user_id заведённого студента с согласиями (демо ИИ-диалог не получает).
// Не IP: в Telegram много людей за одним адресом.

import { db } from './db';

export type Limit = {
  /** имя лимита — часть ключа, например 'tutor_min' */
  name: string;
  /** сколько запросов разрешено в окне */
  max: number;
  /** длина окна, секунд */
  windowSec: number;
  /** сдвиг начала окна от UTC, секунд: сутки — по времени Казахстана (UTC+5, как kzDate) */
  offsetSec?: number;
};

// Казахстан с 1 марта 2024 — единый UTC+5 без летнего времени (см. kzDate в profile.ts)
export const KZ_OFFSET_SEC = 5 * 3600;

export type LimitResult =
  | { ok: true }
  | { ok: false; limit: string; retryAfter: number };

// ИИ-диалог: 5 в минуту и 40 в сутки (по времени Казахстана) на студента. Стартовые значения —
// правим по пилоту (стоимость считаем по ai_messages.cost_usd). Демо и студенты без согласий ИИ
// не получают вовсе — это проверяет /api/tutor до hitLimits, поэтому демо-лимита нет.
export const TUTOR_LIMITS: Limit[] = [
  { name: 'tutor_min', max: 5, windowSec: 60 },
  { name: 'tutor_day', max: 40, windowSec: 86_400, offsetSec: KZ_OFFSET_SEC },
];

export function windowStart(now: Date, windowSec: number, offsetSec = 0): Date {
  const ms = windowSec * 1000;
  const off = offsetSec * 1000;
  return new Date(Math.floor((now.getTime() + off) / ms) * ms - off);
}

/** Через сколько секунд откроется следующее окно (не меньше 1). */
export function secondsLeft(now: Date, windowSec: number, offsetSec = 0): number {
  const end = windowStart(now, windowSec, offsetSec).getTime() + windowSec * 1000;
  return Math.max(1, Math.ceil((end - now.getTime()) / 1000));
}

/**
 * Засчитать запрос по лимитам по порядку. Первый превышенный лимит останавливает проверку:
 * отказ по минутному лимиту не тратит суточный. Отказанный запрос в своём окне засчитан —
 * перебор не продлевает окно, но и не «бесплатен».
 */
export async function hitLimits(who: string, limits: Limit[], now = new Date()): Promise<LimitResult> {
  const sql = db();
  for (const l of limits) {
    const key = `${l.name}:${who}`;
    const start = windowStart(now, l.windowSec, l.offsetSec);
    const [{ count }] = await sql<{ count: number }[]>`
      insert into rate_limits (key, window_start, count) values (${key}, ${start}, 1)
      on conflict (key, window_start) do update set count = rate_limits.count + 1
      returning count`;
    // прошлые окна этого ключа больше не нужны
    await sql`delete from rate_limits where key = ${key} and window_start < ${start}`;
    if (count > l.max) return { ok: false, limit: l.name, retryAfter: secondsLeft(now, l.windowSec, l.offsetSec) };
  }
  return { ok: true };
}
