// GET /api/curator/progress?group_id= — вкладка «Прогресс» у куратора (только чтение, #6 к показу).
// Доступ (api/_lib/staff.ts): куратор и педагог группы, методист, администратор колледжа; чужое — 404.
// Педагог (не куратор этой группы) видит только уроки своих предметов; остальные — предметы группы
// (её педагогов, api/_lib/groupSubjects.ts), а без педагогов в группе — все, как у студентов.
// Студенты × уроки: пройдено шагов, текущий шаг, последняя активность, попытки, подсказки,
// самостоятельная — решена / с первой попытки. Ответы студентов наружу не отдаём.

import { db } from '../db';
import { groupSubjects } from '../groupSubjects';
import { json } from '../http';
import { canManageSubject, filesOf, fmtSize, missingTable } from '../lessonFiles';
import { lessonMedal, levelsOf, medalOf, starsOf, stepsOf, type Medal, type StepStars } from '../lessons';
import { consentVersion, profileStatus, todayInKazakhstan } from '../profile';
import { requireIdentity } from '../session';
import { requireGroup, requireStaff, staffGroups } from '../staff';

export async function getCuratorProgress(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const groupId = await requireGroup(sql, staff, new URL(req.url).searchParams.get('group_id'), 'read');
  const mine = (await staffGroups(sql, staff)).find((g) => g.id === groupId);
  const onlySubjects = staff.admin || staff.methodist || mine?.curator ? await groupSubjects(sql, groupId) : (mine?.subjects ?? []);

  // Куратор видит и неопубликованные уроки — как в /api/lessons
  const all = await sql<{ id: string; subject: string; slug: string; title: string; content: Record<string, unknown> }[]>`
    select id, subject_id as subject, slug, title, content
      from (select distinct on (subject_id, slug) * from lessons order by subject_id, slug, version desc) l`;
  const rows = onlySubjects ? all.filter((l) => onlySubjects.includes(l.subject)) : all;
  // Попытки бывают и по прежним версиям урока — фильтр по предмету, а не по id последней версии
  const visible = onlySubjects
    ? new Set((await sql<{ id: string }[]>`select id from lessons where subject_id in ${sql(onlySubjects.length ? onlySubjects : [''])}`).map((l) => l.id))
    : null;
  // Порядок плана семестра — как в /api/lessons: предмет, неделя, номер в неделе, slug
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 999);
  const lessons = [...rows].sort(
    (a, b) =>
      a.subject.localeCompare(b.subject) ||
      num(a.content.week) - num(b.content.week) ||
      num(a.content.order) - num(b.content.order) ||
      a.slug.localeCompare(b.slug),
  );

  const students = await sql<
    { id: string; full_name: string | null; birth_date: string | null; birth_year: number | null; consent: boolean; parental: boolean }[]
  >`
    select u.id, u.full_name, u.birth_date::text, u.birth_year,
           exists (select 1 from consents c where c.user_id = u.id and c.kind = 'personal_data'
                     and c.doc_version = ${consentVersion()} and c.revoked_at is null) as consent,
           exists (select 1 from consents c where c.user_id = u.id and c.kind = 'parental'
                     and c.revoked_at is null) as parental
      from group_members m join users u on u.id = m.user_id and u.role = 'student'
     where m.group_id = ${groupId} and m.role = 'student'
     order by u.full_name nulls last, u.created_at`;

  const stats = await sql<
    {
      user_id: string;
      lesson_id: string;
      attempts: number;
      hints_used: number;
      last_activity: Date;
      ind_solved: boolean | null;
      ind_first: boolean | null;
      completed_steps: number | null;
      current_step: string | null;
      completed_at: Date | null;
    }[]
  >`
    select a.user_id, a.lesson_id, count(*)::int as attempts, coalesce(sum(a.hints_used), 0)::int as hints_used,
           max(a.created_at) as last_activity,
           bool_or(a.is_correct) filter (where a.is_independent) as ind_solved,
           (array_agg(a.is_correct order by a.created_at) filter (where a.is_independent))[1] as ind_first,
           p.completed_steps, p.current_step, p.completed_at
      from attempts a
      join group_members m on m.user_id = a.user_id and m.group_id = ${groupId} and m.role = 'student'
      left join progress p on p.user_id = a.user_id and p.lesson_id = a.lesson_id
     group by a.user_id, a.lesson_id, p.completed_steps, p.current_step, p.completed_at`;

  // A16: по шагу — решён ли, первая попытка, подсказки → звёзды и медаль (карта урока в кабинете).
  // Только факты прохождения, ответов участников здесь нет.
  const stepStats = await sql<{ user_id: string; lesson_id: string; step_id: string; solved: boolean; first_correct: boolean | null; hints: number }[]>`
    select a.user_id, a.lesson_id, a.step_id, coalesce(bool_or(a.is_correct), false) as solved,
           (array_agg(a.is_correct order by a.created_at))[1] as first_correct,
           coalesce(max(a.hints_used) filter (where not a.replay), 0)::int as hints -- повтор после верного ответа звёзды не снижает
      from (select x.user_id, x.lesson_id, x.step_id, x.is_correct, x.hints_used, x.created_at,
                   coalesce(bool_or(x.is_correct) over (partition by x.user_id, x.lesson_id, x.step_id order by x.created_at rows between unbounded preceding and 1 preceding), false) as replay
              from attempts x
              join group_members m on m.user_id = x.user_id and m.group_id = ${groupId} and m.role = 'student') a
     group by a.user_id, a.lesson_id, a.step_id`;
  // Один проход: попытки по «участник|урок» → шаг; шаги урока — один раз на урок
  const byId = new Map(lessons.map((l) => [l.id, { steps: stepsOf(l.content) }]));
  const statsOf = new Map<string, Map<string, (typeof stepStats)[number]>>();
  for (const r of stepStats) {
    const k = `${r.user_id}|${r.lesson_id}`;
    if (!statsOf.has(k)) statsOf.set(k, new Map());
    statsOf.get(k)!.set(r.step_id, r);
  }
  const mapOf = (userId: string, lessonId: string, completedAt: Date | null): { stars: Record<string, StepStars>; medal: Medal } | null => {
    const l = byId.get(lessonId);
    if (!l) return null; // попытки по прежней версии урока — шаги могли смениться, карту не рисуем
    const steps = l.steps;
    const rs = [...(statsOf.get(`${userId}|${lessonId}`)?.values() ?? [])];
    const at = (id: string) => statsOf.get(`${userId}|${lessonId}`)?.get(id);
    const indep = steps.find((s) => s.independent);
    const hints = rs.reduce((n, r) => n + (r.hints || 0), 0);
    return {
      stars: Object.fromEntries(steps.map((s) => { const r = at(s.id); return [s.id, r ? starsOf({ solved: r.solved, firstCorrect: r.first_correct, hints: r.hints || 0 }) : 0]; })),
      medal: medalOf({
        completed: Boolean(completedAt),
        allFirstTry: steps.every((s) => at(s.id)?.first_correct === true),
        hints,
        independentFirstTry: indep ? Boolean(at(indep.id)?.first_correct) : null,
      }),
    };
  };

  // E2a: материалы урока для кабинета (что загружено). Нет таблиц (018 не применена) — files_ready: false, загрузку прячем.
  let files: Awaited<ReturnType<typeof filesOf>> = [];
  let filesReady = true;
  try {
    files = await filesOf(sql, lessons.map((l) => ({ subject: l.subject, slug: l.slug })));
  } catch (e) {
    if (!missingTable(e)) throw e;
    filesReady = false;
  }

  // Загружать может автор курса (педагог предмета) или администратор; куратору кнопки не показываем
  const canUpload = new Map<string, boolean>();
  if (filesReady) for (const s of new Set(lessons.map((l) => l.subject))) canUpload.set(s, await canManageSubject(sql, staff, s));

  const medalOfLesson = (c: Record<string, unknown>) => { const m = lessonMedal(c); return m ? { medal: m } : {}; };
  const today = todayInKazakhstan();
  return json(200, {
    group_id: groupId,
    files_ready: filesReady,
    lessons: lessons.map((l) => ({ id: l.id, subject: l.subject, slug: l.slug, title: l.title, steps_total: stepsOf(l.content).length, levels: levelsOf(stepsOf(l.content)),
      ...medalOfLesson(l.content), // эксперт: медаль урока из файла урока вместо золота, серебра и бронзы
      can_upload: canUpload.get(l.subject) === true,
      files: files.filter((f) => f.subject_id === l.subject && f.slug === l.slug)
        .map((f) => ({ id: f.id, slot: f.slot, kind: f.kind, title: f.title, url: f.url, size: f.size, size_text: fmtSize(f.size) })) })),
    students: students.map((s) => ({
      id: s.id,
      full_name: s.full_name,
      can_save_progress: profileStatus({
        fullName: s.full_name,
        birth: { date: s.birth_date, year: s.birth_year },
        hasConsent: s.consent,
        hasParentalConsent: s.parental,
        today,
      }).canSaveProgress,
      lessons: Object.fromEntries(
        stats
          .filter((r) => r.user_id === s.id && (!visible || visible.has(r.lesson_id)))
          .map((r) => [
            r.lesson_id,
            {
              completed_steps: r.completed_steps ?? 0,
              current_step: r.current_step,
              completed_at: r.completed_at ? new Date(r.completed_at).toISOString() : null,
              last_activity: new Date(r.last_activity).toISOString(),
              attempts: r.attempts,
              hints_used: r.hints_used,
              independent: { solved: Boolean(r.ind_solved), first_try: r.ind_first === null ? null : Boolean(r.ind_first) },
              ...(mapOf(s.id, r.lesson_id, r.completed_at) ?? {}),
            },
          ]),
      ),
    })),
  });
}
