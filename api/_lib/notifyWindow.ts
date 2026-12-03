// «Когда присылать» (#97): окно сотрудника для сообщений бота — отчёт по урокам и тревожные вопросы (#88).
// Решение Светы 02.12: уважаем личное время — по умолчанию только утром; сотрудник сам расширяет окно
// («днём и ночью» или «рабочий день закончился»). Вне окна сообщения копятся и уходят в начале окна.
// Будильник раз в час (GitHub Actions / системный cron на коробке) — docs/teacher-report.md, разд. 5.

import { HttpError } from './http';

/** Часы по Казахстану (UTC+5), [from, to). from = to — круглосуточно; from > to — через полночь (22 → 6). */
export interface NotifyWindow {
  from: number;
  to: number;
}

/** Утро по умолчанию: 07:00–09:00 — как прежние утренние запуски (07:00 и повтор в 08:00), до первых пар */
export const DEFAULT_WINDOW: NotifyWindow = { from: 7, to: 9 };
/**
 * Тревожные вопросы (#88): по слову Светы 02.12 по умолчанию тоже утро. Отдельная константа — чтобы #88
 * мог поменять её (вопрос к колледжу при сдаче: «как быстро и что ночью»), не трогая отчёт.
 */
export const DEFAULT_CRISIS_WINDOW: NotifyWindow = DEFAULT_WINDOW;

const H = 3_600_000;
const DAY = 24 * H;
const KZ = 5 * H;

export const kzHour = (now: Date): number => (now.getUTCHours() + 5) % 24;

export function inWindow(hour: number, w: NotifyWindow): boolean {
  if (w.from === w.to) return true;
  return w.from < w.to ? hour >= w.from && hour < w.to : hour >= w.from || hour < w.to;
}

/** Столбцы users.notify_*_from / _to → окно; не задано — утро по умолчанию */
export function windowOf(from: number | null | undefined, to: number | null | undefined, def = DEFAULT_WINDOW): NotifyWindow {
  return from == null || to == null ? def : { from, to };
}

/**
 * Начало окна, идущего сейчас (последний час from не позже now), — мс UTC; не окно — null.
 * Круглосуточное 8 → 8 начинается в 08:00; ночное 22 → 6 в 00:30 началось вчера в 22:00.
 */
export function windowStart(now: Date, w: NotifyWindow): number | null {
  if (!inWindow(kzHour(now), w)) return null;
  const kz = now.getTime() + KZ;
  let start = Math.floor(kz / DAY) * DAY + w.from * H;
  if (start > kz) start -= DAY;
  return start - KZ;
}

/**
 * Можно ли слать сообщение, ставшее положенным в dueAt (для отчёта — полночь после периода): сейчас окно,
 * и оно началось не раньше dueAt. Иначе отчёт «за вчера» уходил бы первым ночным запуском (00:07) всем,
 * у кого окно круглосуточное или через полночь, — а обещано «в начале выбранного времени».
 */
export function mayDeliver(now: Date, w: NotifyWindow, dueAt: number): boolean {
  const start = windowStart(now, w);
  return start !== null && start >= dueAt;
}

const isHour = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 23;

/**
 * Тело запроса → окно: { from, to } — часы 0–23; null — вернуть утро по умолчанию; undefined — не менять.
 * Остальное — 400.
 */
export function parseWindow(x: unknown): NotifyWindow | null | undefined {
  if (x === undefined) return undefined;
  if (x === null) return null;
  if (typeof x === 'object' && !Array.isArray(x)) {
    const { from, to } = x as Record<string, unknown>;
    if (isHour(from) && isHour(to)) return { from, to };
  }
  throw new HttpError(400, 'bad_window', 'Время — целые часы от 0 до 23.');
}
