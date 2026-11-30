// Лимиты запросов (#58, docs/ai-dialog.md разд. 6). Счётчики — в таблице rate_limits (миграция 008):
// функции Vercel без состояния, память между запросами не живёт.
//
// Ключ — из проверенного initData: user_id заведённого студента или tg:<Telegram ID> у демо.
// Не IP: в Telegram много людей за одним адресом.

import { db } from './db';

export type Limit = {
  /** имя лимита — часть ключа, например 'tutor_min' */
  name: string;
  /** сколько запросов разрешено в окне */
  max: number;
  /** длина окна, секунд */
  windowSec: number;
};

export type LimitResult =
  | { ok: true }
  | { ok: false; limit: string; retryAfter: number };

// ИИ-диалог: 5 в минуту и 40 в сутки на студента; демо без сохранения — 10 в сутки.
// Стартовые значения — правим по пилоту (стоимость считаем по ai_messages.cost_usd).
export const TUTOR_LIMITS: Limit[] = [
  { name: 'tutor_min', max: 5, windowSec: 60 },
  { name: 'tutor_day', max: 40, windowSec: 86_400 },
];
export const TUTOR_DEMO_LIMITS: Limit[] = [
  { name: 'tutor_min', max: 5, windowSec: 60 },
  { name: 'tutor_demo_day', max: 10, windowSec: 86_400 },
];

export function windowStart(now: Date, windowSec: number): Date {
  const ms = windowSec * 1000;
  return new Date(Math.floor(now.getTime() / ms) * ms);
}

/** Через сколько секунд откроется следующее окно (не меньше 1). */
export function secondsLeft(now: Date, windowSec: number): number {
  const end = windowStart(now, windowSec).getTime() + windowSec * 1000;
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
    const start = windowStart(now, l.windowSec);
    const [{ count }] = await sql<{ count: number }[]>`
      insert into rate_limits (key, window_start, count) values (${key}, ${start}, 1)
      on conflict (key, window_start) do update set count = rate_limits.count + 1
      returning count`;
    // прошлые окна этого ключа больше не нужны
    await sql`delete from rate_limits where key = ${key} and window_start < ${start}`;
    if (count > l.max) return { ok: false, limit: l.name, retryAfter: secondsLeft(now, l.windowSec) };
  }
  return { ok: true };
}
