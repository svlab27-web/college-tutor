// GET /api/teacher/report?group_id=&subject_id=&period=day|week&date=YYYY-MM-DD — вкладка «Отчёт» (docs/teacher-report.md).
// Доступ: педагог — только свои пары «группа × предмет»; методист и администратор — любые; куратор без
// назначения педагогом и чужое — 404 (как в api/_lib/staff.ts). date — день отчёта (для недели — любой день
// недели, берётся её понедельник); по умолчанию — вчера / прошлая неделя по Казахстану.

import { carefulCurator } from '../careful';
import { isExpert } from '../edition';
import { db } from '../db';
import { HttpError, json } from '../http';
import { kzDate } from '../profile';
import { buildReport, dueReport, periodOf, type ReportKind } from '../report';
import { crisisMode } from '../crisisSend';
import { MAX_ATTEMPTS, reportsMode } from '../reportSend';
import { tutorMode } from '../tutorAccess';
import { DEFAULT_CRISIS_WINDOW, DEFAULT_WINDOW, parseWindow, windowOf } from '../notifyWindow';
import { readJson, requireIdentity } from '../session';
import { requireGroup, requireStaff, staffGroups } from '../staff';
import { helpAlertsOn } from '../helpNotify';

const SUBJECT = /^[a-z][a-z0-9_-]{0,40}$/;

export async function getTeacherReport(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const q = new URL(req.url).searchParams;
  const groupId = await requireGroup(sql, staff, q.get('group_id'), 'read');

  const subjectId = q.get('subject_id') ?? '';
  if (!SUBJECT.test(subjectId)) throw new HttpError(400, 'bad_subject', 'Не указан предмет.');
  if (staff.admin || staff.methodist) {
    const [known] = await sql`select 1 from subjects where id = ${subjectId}`; // несуществующий предмет — 404, не пустой отчёт
    if (!known) throw new HttpError(404, 'report_not_found', 'Отчёт не найден.');
  } else {
    const mine = (await staffGroups(sql, staff)).find((g) => g.id === groupId);
    if (!mine || !mine.subjects.includes(subjectId)) throw new HttpError(404, 'report_not_found', 'Отчёт не найден.');
  }

  const p = q.get('period') ?? 'day';
  if (p !== 'day' && p !== 'week') throw new HttpError(400, 'bad_period', 'Период — day или week.');
  const kind: ReportKind = p;
  const date = q.get('date');
  let period;
  try {
    if (date) period = periodOf(kind, date);
    else {
      const due = dueReport(new Date());
      period = kind === due.kind ? due : periodOf(kind, kind === 'week' ? dateDaysAgo(7) : dateDaysAgo(1));
    }
  } catch {
    throw new HttpError(400, 'bad_date', 'Дата — в виде ГГГГ-ММ-ДД.');
  }

  return json(200, await buildReport(sql, { groupId, subjectId, period }));
}

function dateDaysAgo(days: number): string {
  return kzDate(new Date(Date.now() - days * 86_400_000));
}

// GET  /api/teacher/telegram — подключены ли отчёты в Telegram (docs/teacher-report.md, разд. 5, «Бот должен иметь право писать»).
//   needed    — отчёт этому сотруднику сейчас положен: то же условие, что бронь в runReports (REPORTS_ACCESS не off,
//               назначение педагогом с предметом, отчёты группы включены или all, reports_on). Методисту и куратору — нет;
//               пока отчёты не включены — плашки нет, чтобы не обещать «приходят» впустую;
//   crisis_needed — сотрудник куратор группы, где тьютор может работать (TUTOR_ACCESS, tutor_enabled), и CRISIS_ALERTS
//               не off: ему придут тревожные вопросы студентов (#88) — карточка на вкладке «Обращения»;
//               у эксперта — ещё и «Бережный режим» в этом потоке (D6, groups.careful_mode; нет колонки — false);
//   crisis_waiting — сколько тревожных ждут отправки этому сотруднику (в т. ч. пока он не нажал «Подключить»);
//   help_on: «Нужна помощь» бот пересылает педагогам потока (helpNotify.ts, HELP_ALERTS не off): карточка на «Обращениях»;
//   connected — бот может писать: users.bot_write_at (ответ 403 при отправке его сбрасывает, reportSend.ts).
// POST /api/teacher/telegram — педагог разрешил боту писать (Telegram.WebApp.requestWriteAccess → true).
//   Проверить это на сервере нельзя; если разрешения на деле нет — следующая отправка получит 403 и снова «не подключены».
// В ответе ещё windows — «Когда присылать» (#97): { report, crisis } — { from, to, custom }, часы по Казахстану;
//   custom: false — сотрудник не задавал, действует утро по умолчанию (DEFAULT_WINDOW).
// POST /api/teacher/notify { report?, crisis? } — своё окно: { from, to } (часы 0–23) или null — вернуть утро.

async function telegramStatus(sql: ReturnType<typeof db>, staffId: string) {
  const mode = reportsMode();
  const all = mode === 'all';
  const tutor = tutorMode();
  const [r] = await sql<{ needed: boolean; crisis_needed: boolean; crisis_waiting: number; connected: boolean; rf: number | null; rt: number | null; cf: number | null; ct: number | null }[]>`
    select (${mode !== 'off'} and exists (
              select 1 from staff_assignments a join groups g on g.id = a.group_id
               where a.user_id = u.id and a.role = 'teacher' and a.subject_id is not null and a.reports_on
                 and (${all} or g.reports_enabled))) as needed,
           (${crisisMode() !== 'off' && tutor !== 'off'} and exists (
              select 1 from staff_assignments a join groups g on g.id = a.group_id
               where a.user_id = u.id and a.role = 'curator' and (${tutor === 'all'} or g.tutor_enabled))) as crisis_needed,
           (select count(*)::int from crisis_alerts c where c.curator_id = u.id
             and (c.status = 'pending' or (c.status = 'failed' and c.attempts < ${MAX_ATTEMPTS}))) as crisis_waiting,
           (u.bot_write_at is not null) as connected,
           u.notify_report_from as rf, u.notify_report_to as rt, u.notify_crisis_from as cf, u.notify_crisis_to as ct
      from users u where u.id = ${staffId}`;
  // D6: у эксперта тревожные приходят только из потоков с «Бережным режимом» — без него карточку не обещаем
  if (r.crisis_needed && isExpert()) r.crisis_needed = await carefulCurator(sql, staffId, tutor === 'all');
  const win = (from: number | null, to: number | null, def = DEFAULT_WINDOW) => ({ ...windowOf(from, to, def), custom: from != null && to != null });
  return {
    needed: r.needed,
    crisis_needed: r.crisis_needed,
    crisis_waiting: r.crisis_waiting,
    help_on: helpAlertsOn(),
    connected: r.connected,
    windows: { report: win(r.rf, r.rt), crisis: win(r.cf, r.ct, DEFAULT_CRISIS_WINDOW), default: DEFAULT_WINDOW, crisis_default: DEFAULT_CRISIS_WINDOW },
  };
}

export async function getTeacherTelegram(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  return json(200, await telegramStatus(sql, staff.id));
}

export async function postTeacherTelegram(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  await sql`update users set bot_write_at = now() where id = ${staff.id}`;
  return json(200, await telegramStatus(sql, staff.id));
}

export async function postTeacherNotify(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const body = await readJson(req);
  const report = parseWindow(body.report);
  const crisis = parseWindow(body.crisis);
  if (report === undefined && crisis === undefined) throw new HttpError(400, 'bad_window', 'Нечего сохранять.');
  // Только своё окно: строка сотрудника по его Telegram, без id в запросе
  if (report !== undefined) {
    await sql`update users set notify_report_from = ${report?.from ?? null}, notify_report_to = ${report?.to ?? null} where id = ${staff.id}`;
  }
  if (crisis !== undefined) {
    await sql`update users set notify_crisis_from = ${crisis?.from ?? null}, notify_crisis_to = ${crisis?.to ?? null} where id = ${staff.id}`;
  }
  return json(200, await telegramStatus(sql, staff.id));
}
