// GET /api/curator/progress?group_id= — вкладка «Прогресс» у куратора (только чтение, #6 к показу).
// Доступ (api/_lib/staff.ts): куратор и педагог группы, методист, администратор колледжа; чужое — 404.
// Педагог (не куратор этой группы) видит только уроки своих предметов; остальные — предметы группы
// (её педагогов, api/_lib/groupSubjects.ts), а без педагогов в группе — все, как у студентов.
// Студенты × уроки: пройдено шагов, текущий шаг, последняя активность, попытки, подсказки,
// самостоятельная — решена / с первой попытки. Ответы студентов наружу не отдаём.
// Курс чтения: «Трудное» участника — его собственные отметки «✗ Ошибся» по звукам и словам (hardOf).

import { db } from '../db';
import { groupSubjects } from '../groupSubjects';
import { json } from '../http';
import { canManageSubject, filesOf, fmtSize, missingTable } from '../lessonFiles';
import { lessonMedal, levelsOf, medalOf, starsOf, stepsOf, type Medal, type StepStars } from '../lessons';
import { consentVersion, profileStatus, todayInKazakhstan } from '../profile';
import { requireIdentity } from '../session';
import { hintsSolve, stepAttempts } from './lessons';
import { requireGroup, requireStaff, staffGroups } from '../staff';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Звук или слово участника, где он сам отметил «✗ Ошибся»: n — сколько серий с ошибкой, ok — последняя отметка (true — прочитал верно). */
export type Hard = { text: string; n: number; ok: boolean };

/** Тексты карточек шагов read урока: «шаг» → [текст карточки 0, 1, …] — по ним разбираются отметки серии { ok: [...] }.
 *  Только шаги с кнопкой «✗ Ошибся» (звуки, слова, фразы): в диктанте, сборке слова, знакомстве и памятке её нет. */
const MISS_MODES = ['letters', 'word', 'phrase'];
export function readItemsOf(content: Obj): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const s of Array.isArray(content.steps) ? content.steps : []) {
    if (!isObj(s) || s.answer_type !== 'read' || typeof s.id !== 'string' || !isObj(s.read) || !Array.isArray(s.read.items)) continue;
    if (!MISS_MODES.includes(String(s.read.mode))) continue;
    out.set(s.id, s.read.items.map((it) => (isObj(it) && typeof it.text === 'string' ? it.text.trim() : '')));
  }
  return out;
}

/**
 * Курс чтения: «Трудное» в кабинете (разбор кабинета Эльвиры 12.12, п. 1). Каждая серия шага read пишет попытку
 * { ok: [...] } — по карточке шага: false, если участник нажал «✗ Ошибся». Считаем по тексту карточки во всех шагах
 * и уроках: n — серий с «Ошибся», ok — отметка последней серии. Строки — по времени, от старых к новым.
 * Сначала больше ошибок, при равенстве — ещё не прочитанное верно, дальше по алфавиту.
 */
export function hardOf(rows: { lesson_id: string; step_id: string; ok: unknown; only?: unknown }[], itemsOf: (lessonId: string, stepId: string) => string[] | undefined): Hard[] {
  const by = new Map<string, Hard>();
  for (const r of rows) {
    const items = itemsOf(r.lesson_id, r.step_id);
    if (!items || !Array.isArray(r.ok) || r.ok.length !== items.length) continue; // шаг сменился в новой версии урока
    // серия «Что далось вам сложнее всего»: читали только карточки only, остальные отметки перенесены из прошлой серии
    const only = Array.isArray(r.only) ? new Set(r.only) : null;
    r.ok.forEach((v, j) => {
      const text = items[j];
      if (!text || typeof v !== 'boolean' || (only && !only.has(j))) return;
      const h = by.get(text) ?? { text, n: 0, ok: true };
      if (!v) h.n++;
      h.ok = v;
      by.set(text, h);
    });
  }
  return [...by.values()].filter((h) => h.n > 0).sort((a, b) => b.n - a.n || Number(a.ok) - Number(b.ok) || a.text.localeCompare(b.text));
}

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
  // Подсказки — до первого верного ответа (повтор пройденного уровня звёзды и медаль не снижает), тем же SQL, что у участника
  const stepStats = await sql<{ user_id: string; lesson_id: string; step_id: string; solved: boolean; first_correct: boolean | null; hints: number }[]>`
    select x.user_id, x.lesson_id, x.step_id, coalesce(bool_or(x.is_correct), false) as solved,
           (array_agg(x.is_correct order by x.created_at))[1] as first_correct, ${hintsSolve(sql)} as hints
      from ${stepAttempts(sql, sql`exists (select 1 from group_members m where m.user_id = a.user_id and m.group_id = ${groupId} and m.role = 'student')`)}
     group by x.user_id, x.lesson_id, x.step_id`;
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

  // Курс чтения: отметки серий «Прочитал / Ошибся» участников группы → «Трудное» (hardOf). Тексты карточек — из той версии урока,
  // по которой отвечали: у прежней версии шаги могли смениться
  const marks = await sql<{ user_id: string; lesson_id: string; step_id: string; ok: unknown; only: unknown }[]>`
    select a.user_id, a.lesson_id, a.step_id, a.answer -> 'ok' as ok, a.answer -> 'only' as only
      from attempts a
      join group_members m on m.user_id = a.user_id and m.group_id = ${groupId} and m.role = 'student'
     where jsonb_typeof(a.answer -> 'ok') = 'array'
     order by a.created_at, a.id`;
  const markLessons = [...new Set(marks.map((r) => r.lesson_id))].filter((id) => !visible || visible.has(id));
  const itemsBy = new Map<string, Map<string, string[]>>();
  if (markLessons.length) {
    for (const l of await sql<{ id: string; content: Obj }[]>`select id, content from lessons where id = any(${markLessons}::uuid[])`) itemsBy.set(l.id, readItemsOf(l.content));
  }
  const hardOfUser = (userId: string) => hardOf(marks.filter((r) => r.user_id === userId), (lessonId, stepId) => itemsBy.get(lessonId)?.get(stepId));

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
        .map((f) => ({ id: f.id, slot: f.slot, kind: f.kind, title: f.title, url: f.url, size: f.size, size_text: fmtSize(f.size), note: f.note ?? '' })) })),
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
      ...((h) => (h.length ? { hard: h } : {}))(hardOfUser(s.id)),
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
