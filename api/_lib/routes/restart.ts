// POST /api/restart — «Пройти урок заново» / «Пройти курс заново» (эксперт, план 07.12, п. 17; как в Спринте Обучалки).
// Тело: { lesson_id } — один урок (все его версии), или { subject } — все уроки курса.
// Только свои ответы: участник определяется по initData, чужого id в запросе нет. Урок или курс — только те,
// что участник видит (как в списке уроков); иначе 404. Серия дней остаётся (api/_lib/restarts.ts).
// В колледже сброса нет: там ответы — данные для отчёта педагогу.

import { db } from '../db';
import { isExpert } from '../edition';
import { studentSubjects } from '../groupSubjects';
import { HttpError, json } from '../http';
import { restartLessons } from '../restarts';
import { readJson } from '../session';
import { requireLesson, viewer } from './lessons';

export async function postRestart(req: Request): Promise<Response> {
  if (!isExpert()) throw new HttpError(404, 'not_found', 'Не найдено.');
  const sql = db();
  const v = await viewer(sql, req);
  const body = await readJson(req);
  const hasLesson = body.lesson_id !== undefined, hasSubject = body.subject !== undefined;
  if (hasLesson === hasSubject) throw new HttpError(400, 'bad_request', 'Обновите приложение и попробуйте ещё раз.');

  let ids: string[];
  if (hasLesson) {
    const row = await requireLesson(sql, v, 'ru', body.lesson_id);
    ids = (await sql<{ id: string }[]>`select id from lessons where subject_id = ${row.subject_id} and slug = ${row.slug}`).map((r) => r.id);
  } else {
    const subject = typeof body.subject === 'string' ? body.subject : '';
    const only = v.staff || !v.user ? null : await studentSubjects(sql, v.user.id);
    if (!subject || (only !== null && !only.includes(subject))) throw new HttpError(404, 'subject_not_found', 'Курс не найден.');
    ids = (await sql<{ id: string }[]>`select id from lessons where subject_id = ${subject}`).map((r) => r.id);
    if (!ids.length) throw new HttpError(404, 'subject_not_found', 'Курс не найден.');
  }
  // Ответы пишутся только у заведённого участника; без записи сбрасывать нечего
  if (v.user) await restartLessons(sql, v.user.id, ids);
  return json(200, { ok: true });
}
