// GET /api/teacher/report?group_id=&subject_id=&period=day|week&date=YYYY-MM-DD — вкладка «Отчёт» (docs/teacher-report.md).
// Доступ: педагог — только свои пары «группа × предмет»; методист и администратор — любые; куратор без
// назначения педагогом и чужое — 404 (как в api/_lib/staff.ts). date — день отчёта (для недели — любой день
// недели, берётся её понедельник); по умолчанию — вчера / прошлая неделя по Казахстану.

import { db } from '../db';
import { HttpError, json } from '../http';
import { kzDate } from '../profile';
import { buildReport, dueReport, periodOf, type ReportKind } from '../report';
import { requireIdentity } from '../session';
import { requireGroup, requireStaff, staffGroups } from '../staff';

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
