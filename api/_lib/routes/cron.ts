// GET /api/cron/reports — утренний отчёт педагогам (docs/teacher-report.md, разд. 5).
// Вызывает будильник раз в час: GitHub Actions (.github/workflows/cron.yml, #97), запасной — Vercel Cron (vercel.json,
// 07:00 и 08:00 по Казахстану), на коробке — системный cron. Отчёт уходит в окно «Когда присылать» сотрудника.
// Доступ: Authorization: Bearer ${CRON_SECRET} — Vercel подставляет его сам; без него — 401.
// Ответ — только счётчики (без имён и текстов).

import { db } from '../db';
import { env, requireEnv } from '../env';
import { json, sameSecret } from '../http';
import { reportsMode, runReports, telegramSender } from '../reportSend';

/** Бюджет на рассылку: maxDuration функции — 60 с, остальное — запас на сборку и ответ */
export const BUDGET_MS = 45_000;

export async function getCronReports(req: Request): Promise<Response> {
  const auth = req.headers.get('authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!sameSecret(token, requireEnv('CRON_SECRET'))) return json(401, { error: 'unauthorized' });

  const started = Date.now();
  // Выключено — ни базы, ни Telegram (и BOT_TOKEN не нужен)
  if (reportsMode() === 'off') return json(200, { mode: 'off' });

  const result = await runReports(db(), {
    now: new Date(started),
    send: telegramSender(requireEnv('BOT_TOKEN')),
    appUrl: env('APP_URL'),
    deadline: started + BUDGET_MS,
  });
  return json(200, result);
}
