// GET /api/cron/reports — тревожные вопросы кураторам (#88, crisisSend.ts) и утренний отчёт педагогам (docs/teacher-report.md, разд. 5, 8).
// Вызывает будильник раз в час: GitHub Actions (.github/workflows/cron.yml, #97), запасной — Vercel Cron (vercel.json,
// 07:00 и 08:00 по Казахстану), на коробке — системный cron. Отчёт уходит в окно «Когда присылать» сотрудника.
// Доступ: Authorization: Bearer ${CRON_SECRET} — Vercel подставляет его сам; без него — 401.
// Ответ — только счётчики (без имён и текстов): отчёт + crisis. Тревожные — первыми и независимо от REPORTS_ACCESS
// (выключатель у них свой — CRISIS_ALERTS).

import { db } from '../db';
import { env, requireEnv } from '../env';
import { json, sameSecret } from '../http';
import { crisisMode, runCrisisAlerts } from '../crisisSend';
import { reportsMode, runReports, telegramSender } from '../reportSend';

/** Бюджет на рассылку: maxDuration функции — 60 с, остальное — запас на сборку и ответ */
export const BUDGET_MS = 45_000;
/** Тревожным — первые 20 с бюджета: их мало, и они важнее отчёта */
export const CRISIS_BUDGET_MS = 20_000;

export async function getCronReports(req: Request): Promise<Response> {
  const auth = req.headers.get('authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!sameSecret(token, requireEnv('CRON_SECRET'))) return json(401, { error: 'unauthorized' });

  const started = Date.now();
  const now = new Date(started);
  const r = await cronRun({
    crisis: crisisMode() === 'off' ? null : () => runCrisisAlerts(db(), { now, send: telegramSender(requireEnv('BOT_TOKEN')), deadline: started + CRISIS_BUDGET_MS }),
    // Отчёт выключен — ни базы, ни Telegram для отчёта
    reports: reportsMode() === 'off' ? null : () => runReports(db(), { now, send: telegramSender(requireEnv('BOT_TOKEN')), appUrl: env('APP_URL'), deadline: started + BUDGET_MS }),
  });
  return json(r.ok ? 200 : 500, r.body);
}

/**
 * Тревожные, потом отчёт — независимо друг от друга: сбой одного (нет миграции, база) не отменяет другой.
 * Был сбой — 500 (будильник в GitHub Actions покраснеет), но что могло уйти — ушло. В ответе только счётчики.
 */
export async function cronRun(run: { crisis: (() => Promise<object>) | null; reports: (() => Promise<object>) | null }): Promise<{ ok: boolean; body: object }> {
  let ok = true;
  const safe = async (name: string, f: () => Promise<object>) => {
    try {
      return await f();
    } catch (e) {
      ok = false;
      console.error(`cron ${name} failed`, e instanceof Error ? e.name : 'error');
      return { error: 'internal' };
    }
  };
  const crisis = run.crisis ? await safe('crisis', run.crisis) : { mode: 'off' };
  const reports = run.reports ? await safe('reports', run.reports) : { mode: 'off' };
  return { ok, body: { ...reports, crisis } };
}
