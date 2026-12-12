// Уроки, ответы, прогресс (#6) — минимум к показу 16.10, контракт в docs/api.md, п. 2.
//
// GET  /api/lessons?lang=          — уроки (студенту — опубликованные) в порядке плана + прогресс
// GET  /api/lessons/:id?lang=      — урок без эталонов + прогресс; checks / free_input — у пройденных шагов
// POST /api/answer                 — проверить ответ на сервере; попытку и прогресс пишем,
//                                    только если can_save_progress (согласия есть)
//
// Незаведённый Telegram (демо) получает уроки и проверку, но в базу ничего не пишется.
// Студент видит только предметы своей группы, если в ней назначен педагог с предметом (api/_lib/groupSubjects.ts);
// урок чужого предмета — 404, как неопубликованный. Сотрудник — все уроки. В режиме «эксперт» — только курсы
// потоков с действующим «доступ до» и без педагога (курса) в потоке — ничего.

import type postgres from 'postgres';
import { db } from '../db';
import { accessEnded } from '../courseLinks';
import { isExpert } from '../edition';
import { studentSubjects } from '../groupSubjects';
import { HttpError, json } from '../http';
import {
  afterSolved,
  BadAnswer,
  BrowserCheck,
  checkAnswer,
  drillMisses,
  hiddenFeedback,
  kzDate,
  lessonAchievement,
  lessonMedal,
  lukSeries,
  medalOf,
  starsOf,
  publicLesson,
  publicStep,
  REPEAT_AT,
  stepsOf,
  streakOf,
  summarize,
  variantIndex,
  type LessonProgress,
  type Lang,
  type ReadMarks,
  type Step,
} from '../lessons';
import { applyFiles, filesOf, missingTable } from '../lessonFiles';
import { pastPasses, restartDays } from '../restarts';
import { HIDDEN_TEXT, typedPii } from '../pii';
import { ASK_PII_MESSAGE, askHelp, followupOf, followupPending, isHelpRequest } from '../ask';
import { isPersonal, notebookEntry } from '../personal';
import { loadPiiDict } from '../piiDict';
import { consentVersion, cleanLanguage, profileStatus, todayInKazakhstan } from '../profile';
import { readJson, requireIdentity } from '../session';
import { say } from '../terms';
import { tutorAllowed } from '../tutorAccess';
import type { CourseLesson } from '../tutor';
import { consentFlags, findUser, type UserRow } from '../users';

type Sql = postgres.Sql | postgres.TransactionSql;
type Obj = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

// jsonb хранит ключи в своём порядке — сравниваем ответы без учёта порядка ключей
const canon = (o: Obj) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));

export interface Viewer {
  telegramUserId: number;
  user: UserRow | undefined;
  staff: boolean;
  canSave: boolean;
  /** Доступ закончился (#108 ②) — только при viewer(…, { allowEnded: true }); тьютор ставит и для тревожного вопроса:
   *  уроки ищем по всем потокам, включая истёкшие (заготовка тревожного доходит всегда) */
  ended?: boolean;
}

export async function viewer(sql: Sql, req: Request, opts: { allowEnded?: boolean } = {}): Promise<Viewer> {
  const identity = requireIdentity(req);
  const user = await findUser(sql, identity.telegramUserId);
  let canSave = false;
  if (user) {
    const flags = await consentFlags(sql, user.id, consentVersion());
    canSave = profileStatus({
      fullName: user.full_name,
      birth: { date: user.birth_date, year: user.birth_year },
      ...flags,
      today: todayInKazakhstan(),
    }).canSaveProgress;
  }
  const staff = user?.role === 'teacher' || user?.role === 'admin';
  // #108 ②: «доступ до» прошёл во всех потоках — уроки, ответы и тьютор закрыты, прогресс остаётся в базе
  const ended = !!user && !staff && (await accessEnded(sql, user.id));
  if (ended && !opts.allowEnded) throw new HttpError(403, 'access_ended', say('accessEnded'));
  // Эксперт: демо нет — уроки только ученикам потока (иначе второй аккаунт или посторонний обходит покупку и «доступ до»)
  if (!user && isExpert()) throw new HttpError(403, 'not_registered', say('notRegistered'));
  return { telegramUserId: identity.telegramUserId, user, staff, canSave, ...(ended ? { ended } : {}) };
}

// Вариант самостоятельной задачи — по записи студента; в демо — по Telegram
const seedOf = (v: Viewer) => v.user?.id ?? `tg:${v.telegramUserId}`;

export function langOf(req: Request, body?: Obj): Lang {
  if (isExpert()) return 'ru'; // эксперт — только русский, и для старого экрана с ?lang=kk (решение Светланы 04.12)
  return cleanLanguage(body?.lang ?? new URL(req.url).searchParams.get('lang')) ?? 'ru';
}

export interface LessonRow {
  id: string;
  subject_id: string;
  subject_title: string | null; // subjects.title / title_kk (012) — null, если предмета в subjects нет
  subject_title_kk: string | null;
  subject_position: number | null;
  subject_character: Obj | null; // персонаж курса (022) — null: Тьютор
  slug: string;
  title: string;
  is_published: boolean;
  content: Obj;
  translation: Obj | null;
}

// Название предмета на языке студента: kk — title_kk, если есть; иначе русское; иначе id
export function subjectTitle(row: Pick<LessonRow, 'subject_id' | 'subject_title' | 'subject_title_kk'>, lang: Lang): string {
  return (lang === 'kk' ? row.subject_title_kk : null) ?? row.subject_title ?? row.subject_id;
}

// Порядок плана семестра: предмет (position из subjects.json), неделя, номер в неделе, slug (#49: week / order в уроке)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 999);
function byPlan(a: LessonRow, b: LessonRow): number {
  return (
    (a.subject_position ?? 999) - (b.subject_position ?? 999) ||
    a.subject_id.localeCompare(b.subject_id) ||
    num(a.content.week) - num(b.content.week) ||
    num(a.content.order) - num(b.content.order) ||
    a.slug.localeCompare(b.slug)
  );
}

// Последняя версия каждого урока; перевод — только утверждённый
// Предметы участника (сотрудник видит все — null); в списке уроков считаем один раз и отдаём в loadLessons и soonLessons
const subjectsOf = (sql: Sql, v: Viewer) => (!v.staff && v.user ? studentSubjects(sql, v.user.id, v.ended === true) : Promise.resolve(null));
async function loadLessons(sql: Sql, v: Viewer, lang: Lang, id?: string, subjects?: string[] | null): Promise<LessonRow[]> {
  const only = subjects !== undefined ? subjects : await subjectsOf(sql, v);
  const rows = await sql<LessonRow[]>`
    select l.id, l.subject_id, s.title as subject_title, s.title_kk as subject_title_kk, s.position as subject_position,
           to_jsonb(s) -> 'character' as subject_character, -- 022; до миграции колонки нет — null
           l.slug, l.title, l.is_published, l.content,
           (select t.content from lesson_translations t
             where t.lesson_id = l.id and t.language = ${lang} and t.status = 'approved') as translation
      from (select distinct on (subject_id, slug) * from lessons order by subject_id, slug, version desc) l
      left join subjects s on s.id = l.subject_id
     where (${v.staff} or l.is_published)
       and (${only === null} or l.subject_id = any(${only ?? []}::text[]))
       and (${id ?? null}::uuid is null or l.id = ${id ?? null}::uuid)`;
  return [...rows].sort(byPlan);
}

// Эксперт, карта курса (ТЗ п. 6, 06.12): неопубликованный урок — остров «скоро» с замком. Участнику отдаём только
// название, порядок и значок: без id и шагов, открыть такой урок нельзя (loadLessons его не вернёт). Автор курса
// неопубликованные уроки и так видит в общем списке (is_published: false).
const strOrNull = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
// letters — звуки, которые урок даёт прочитать по одному (шаги read в режиме letters): вместе с house.sounds из них собирается сундучок (курс чтения)
const isPlain = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
export function lettersOf(content: Obj): string {
  const out = new Set<string>();
  for (const s of Array.isArray(content.steps) ? content.steps : []) {
    const r = isPlain(s) ? s.read : null;
    if (isPlain(r) && r.mode === 'letters' && Array.isArray(r.items))
      for (const it of r.items) if (isPlain(it) && typeof it.text === 'string' && /^[a-z]$/.test(it.text)) out.add(it.text);
  }
  return [...out].join('');
}
// intro — «Знакомство» без номера острова; house — звуки и слова урока для дома из кубиков (курс чтения)
export function islandOf(content: Obj): { icon: string | null; short: string | null; short_acc: string | null; intro?: true; house?: Obj; letters?: string } {
  const letters = lettersOf(content);
  return { icon: strOrNull(content.icon), short: strOrNull(content.short), short_acc: strOrNull(content.short_acc),
    ...(content.intro === true ? { intro: true as const } : {}), ...(content.house && typeof content.house === 'object' && !Array.isArray(content.house) ? { house: content.house as Obj } : {}), ...(letters ? { letters } : {}) };
}
async function soonLessons(sql: Sql, v: Viewer, only: string[] | null): Promise<Obj[]> {
  if (!isExpert() || v.staff || !v.user || !only?.length) return [];
  const rows = await sql<{ subject_id: string; slug: string; title: string; content: Obj }[]>`
    select l.subject_id, l.slug, l.title, l.content
      from (select distinct on (subject_id, slug) * from lessons order by subject_id, slug, version desc) l
     where not l.is_published and l.subject_id = any(${only}::text[])
     order by l.subject_id, l.slug`;
  return rows.map((r) => ({
    subject: r.subject_id,
    slug: r.slug,
    title: typeof r.content.title === 'string' ? r.content.title : r.title,
    week: r.content.week ?? null,
    order: r.content.order ?? null,
    ...islandOf(r.content),
  }));
}

export function contentOf(row: LessonRow): { content: Obj; language: Lang } {
  return row.translation ? { content: row.translation, language: 'kk' } : { content: row.content, language: 'ru' };
}

/**
 * Краткое содержание курса для Тьютора (п. 4 плана 07.12): опубликованные уроки предмета этого урока по порядку
 * плана, у каждого поле summary от автора курса. Участнику не показываем, уходит только в запрос к ИИ (tutor.ts,
 * courseText). Перевод без summary — берём из основного файла. Ни у одного урока нет summary — пустой список.
 */
export async function courseOutline(sql: Sql, row: Pick<LessonRow, 'subject_id' | 'slug'>, lang: Lang): Promise<CourseLesson[]> {
  const only = { telegramUserId: 0, user: undefined, staff: false, canSave: false };
  const rows = await loadLessons(sql, only, lang, undefined, [row.subject_id]);
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return rows
    .map((r) => {
      const { content } = contentOf(r);
      return { title: text(content.title) || r.title, summary: text(content.summary) || text(r.content.summary), current: r.slug === row.slug };
    })
    .filter((l) => l.summary);
}

async function solvedSteps(sql: Sql, userId: string, lessonId: string): Promise<Set<string>> {
  const rows = await sql<{ step_id: string }[]>`
    select distinct step_id from attempts where user_id = ${userId} and lesson_id = ${lessonId} and is_correct`;
  return new Set(rows.map((r) => r.step_id));
}

// Подсказки шага считаем до первого верного ответа: повтор пройденного уровня (вернулся в прошлый урок, промахнулся,
// открыл подсказку) звёзды и медаль урока не снижает (#147; решение Светланы 06.12). Один SQL на урок участника
// (lessonProgress), список уроков (getLessons) и кабинет (progress.ts), чтобы звёзды и медали совпадали.
// stepAttempts — попытки с моментом первого верного ответа по шагу (solved_at), alias x; hintsSolve — в group by шага.
export const stepAttempts = (sql: Sql, where: postgres.Fragment) =>
  sql`(select a.*, min(a.created_at) filter (where a.is_correct) over (partition by a.user_id, a.lesson_id, a.step_id) as solved_at
         from attempts a where ${where}) x`;
export const hintsSolve = (sql: Sql) =>
  sql`coalesce(max(x.hints_used) filter (where x.solved_at is null or x.created_at <= x.solved_at), 0)::int`;

export async function lessonProgress(sql: Sql, userId: string, lessonId: string, content: Obj): Promise<LessonProgress | null> {
  const steps = stepsOf(content);
  const rows = await sql<{ step_id: string; solved: boolean; first_correct: boolean | null; hints: number }[]>`
    select x.step_id, bool_or(x.is_correct) as solved,
           (array_agg(x.is_correct order by x.created_at))[1] as first_correct, ${hintsSolve(sql)} as hints
      from ${stepAttempts(sql, sql`a.user_id = ${userId} and a.lesson_id = ${lessonId}`)}
     group by x.step_id`;
  if (!rows.length) return null;
  const [p] = await sql<{ completed_at: Date | null }[]>`
    select completed_at from progress where user_id = ${userId} and lesson_id = ${lessonId}`;
  const solved = new Set(rows.filter((r) => r.solved).map((r) => r.step_id));
  const { completed, current } = summarize(steps, solved);
  const indep = steps.find((s) => s.independent);
  const ir = indep ? rows.find((r) => r.step_id === indep.id) : undefined;
  return {
    lesson_id: lessonId,
    steps_total: steps.length,
    completed_steps: completed.length,
    completed,
    current_step: current,
    completed_at: p?.completed_at ? new Date(p.completed_at).toISOString() : null,
    independent: { solved: Boolean(ir?.solved), first_try: ir ? Boolean(ir.first_correct) : null },
    hints_used: rows.reduce((n, r) => n + (r.hints || 0), 0),
    medal: medalOf({
      completed: Boolean(p?.completed_at),
      allFirstTry: steps.every((s) => rows.find((r) => r.step_id === s.id)?.first_correct === true),
      hints: rows.reduce((n, r) => n + (r.hints || 0), 0),
      independentFirstTry: ir ? Boolean(ir.first_correct) : null,
    }),
    stars: Object.fromEntries(
      steps.map((s) => {
        const r = rows.find((x) => x.step_id === s.id);
        return [s.id, r ? starsOf({ solved: Boolean(r.solved), firstCorrect: r.first_correct, hints: r.hints || 0 }) : 0];
      }),
    ),
  };
}

export async function getLessons(req: Request): Promise<Response> {
  const sql = db();
  const v = await viewer(sql, req);
  const lang = langOf(req);
  const only = await subjectsOf(sql, v);
  const rows = await loadLessons(sql, v, lang, undefined, only);
  type ProgressRow = { lesson_id: string; completed_steps: number; current_step: string | null; completed_at: Date | null };
  type StepRow = { lesson_id: string; step_id: string; first_correct: boolean | null; hints: number; independent: boolean };
  let progress: ProgressRow[] = [];
  let stepRows: StepRow[] = [];
  let days: string[] = [];
  let marks = new Map<string, ReadMarks>();
  if (v.user) {
    marks = await readMarksOf(sql, v.user.id);
    progress = await sql<ProgressRow[]>`
      select lesson_id, completed_steps, current_step, completed_at from progress where user_id = ${v.user.id}`;
    // По шагу: первая попытка верна? сколько подсказок? — для значка урока
    stepRows = await sql<StepRow[]>`
      select x.lesson_id, x.step_id, (array_agg(x.is_correct order by x.created_at))[1] as first_correct,
             ${hintsSolve(sql)} as hints, bool_or(x.is_independent) as independent
        from ${stepAttempts(sql, sql`a.user_id = ${v.user.id}`)}
       group by x.lesson_id, x.step_id`;
    // Дни занятий по дате Казахстана (UTC+5) — для серии; 120 дней хватает с запасом
    days = (await sql<{ d: string }[]>`
      select distinct to_char((created_at at time zone 'UTC') + interval '5 hours', 'YYYY-MM-DD') as d
        from attempts where user_id = ${v.user.id} and created_at > now() - interval '120 days'`).map((r) => r.d);
    days.push(...(await restartDays(sql, v.user.id))); // «Пройти заново» удаляет ответы, а не дни занятий (019)
  }
  const lessons = rows.map((row) => {
    const { content, language } = contentOf(row);
    const p = progress.find((x) => x.lesson_id === row.id);
    const steps = stepsOf(content);
    const sr = stepRows.filter((x) => x.lesson_id === row.id);
    const hints = sr.reduce((n, x) => n + (x.hints || 0), 0);
    const ind = sr.find((x) => x.independent);
    const medal = lessonMedal(content); // эксперт: название и значок медали урока (главная, коллекция медалей)
    const achievement = isExpert() ? lessonAchievement(content) : null; // эксперт: достижение урока на экране «Награды»
    // курс чтения: урок пройден, а ошибок в тренировке REPEAT_AT и больше — «↻ Повторить» на карте курса
    const misses = isExpert() && p?.completed_at && content.win && typeof content.win === 'object' ? drillMisses(steps, marks.get(row.id) ?? {}) : null;
    return {
      id: row.id,
      subject: row.subject_id,
      subject_title: subjectTitle(row, lang),
      ...(isExpert() && row.subject_character ? { character: row.subject_character } : {}),
      slug: row.slug,
      title: typeof content.title === 'string' ? content.title : row.title,
      skill: content.skill ?? null,
      minutes: content.minutes ?? null,
      week: content.week ?? null,
      order: content.order ?? null,
      ...(isExpert() ? islandOf(content) : {}),
      language,
      is_published: row.is_published,
      steps_total: stepsOf(content).length,
      ...(medal ? { medal } : {}),
      ...(achievement ? { achievement } : {}),
      ...(misses !== null && misses >= REPEAT_AT ? { repeat: true } : {}),
      progress: p
        ? {
            completed_steps: p.completed_steps,
            current_step: p.current_step,
            completed_at: p.completed_at ? new Date(p.completed_at).toISOString() : null,
            hints_used: hints,
            first_try: ind ? ind.first_correct === true : null,
            medal: medalOf({
              completed: Boolean(p.completed_at),
              allFirstTry: steps.every((s) => sr.find((x) => x.step_id === s.id)?.first_correct === true),
              hints,
              independentFirstTry: ind ? ind.first_correct === true : null,
            }),
          }
        : null,
    };
  });
  const stats = v.user ? streakOf(days, kzDate(new Date())) : null;
  const soon = await soonLessons(sql, v, only);
  return json(200, { can_save_progress: v.canSave, stats, lessons, ...(isExpert() ? { soon } : {}) });
}

/**
 * Курс чтения (эксперт): последние отметки «Прочитал / Ошибся» по шагам read — { lesson_id: { step_id: [true, false, …] } }.
 * Ошибки тренировки и «↻ Повторить» на карте курса берутся отсюда, а не из телефона: переживают перезагрузку и смену телефона.
 * «Пройти заново» удаляет ответы урока (019) — отметки уходят вместе с ними.
 */
export async function readMarksOf(sql: Sql, userId: string, lessonIds?: string[]): Promise<Map<string, ReadMarks>> {
  const out = new Map<string, ReadMarks>();
  if (!isExpert()) return out;
  const rows = await sql<{ lesson_id: string; step_id: string; ok: unknown }[]>`
    select distinct on (lesson_id, step_id) lesson_id, step_id, answer -> 'ok' as ok from attempts
     where user_id = ${userId} and jsonb_typeof(answer -> 'ok') = 'array'
       ${lessonIds ? sql`and lesson_id = any(${lessonIds}::uuid[])` : sql``}
     order by lesson_id, step_id, created_at desc`;
  for (const r of rows) {
    if (!Array.isArray(r.ok) || !r.ok.every((v) => typeof v === 'boolean')) continue;
    const m = out.get(r.lesson_id) ?? {};
    m[r.step_id] = r.ok as boolean[];
    out.set(r.lesson_id, m);
  }
  return out;
}

function lessonIdFrom(req: Request): string {
  const id = new URL(req.url).pathname.split('/')[3] ?? '';
  if (!UUID.test(id)) throw new HttpError(404, 'lesson_not_found', 'Урок не найден.');
  return id;
}

export async function requireLesson(sql: Sql, v: Viewer, lang: Lang, id: unknown): Promise<LessonRow> {
  if (typeof id !== 'string' || !UUID.test(id)) throw new HttpError(404, 'lesson_not_found', 'Урок не найден.');
  const [row] = await loadLessons(sql, v, lang, id);
  if (!row) throw new HttpError(404, 'lesson_not_found', 'Урок не найден.');
  return row;
}

/**
 * A15: тетрадь участника — его собственные ответы на личные вопросы урока (answer_type "open"):
 * по каждому шагу последняя записанная попытка (ask: accept / fallback, или обычный ответ без ИИ).
 * Только самому участнику; автору курса ответы не показываем (A16 — без ответов участников).
 */
export async function notebookOf(sql: Sql, userId: string, lessonId: string, steps: Step[]): Promise<Record<string, string | Obj>> {
  const ids = notebookSteps(steps);
  if (!ids.length) return {};
  const rows = await sql<{ step_id: string; answer: unknown }[]>`
    select distinct on (step_id) step_id, answer from attempts
     where user_id = ${userId} and lesson_id = ${lessonId} and step_id = any(${ids}::text[]) and is_correct
     order by step_id, created_at desc`;
  return notebookFrom(rows, steps);
}
const notebookSteps = (steps: Step[]) => steps.filter((s) => s.answer_type === 'open' || isPersonal(s.answer_type)).map((s) => s.id);

/** Тетрадь из ответов по шагам (последний засчитанный ответ шага): текущий проход или прошлый (021). */
function notebookFrom(rows: { step_id: string; answer: unknown }[], steps: Step[]): Record<string, string | Obj> {
  const out: Record<string, string | Obj> = {};
  const typeOf = new Map(steps.map((s) => [s.id, s.answer_type]));
  for (const r of rows) {
    const type = typeOf.get(r.step_id);
    if (type === undefined) continue;
    if (isPersonal(type)) {
      const e = notebookEntry(type, r.answer); // A15б: темы, оценка, выбранная тема — объектом
      if (e) out[r.step_id] = e;
      continue;
    }
    if (type !== 'open') continue;
    const t = r.answer && typeof r.answer === 'object' ? (r.answer as { text?: unknown }).text : null;
    if (typeof t === 'string' && t.trim()) out[r.step_id] = t;
  }
  return out;
}

/**
 * Прошлые проходы урока в тетради (эксперт, 021, решение Светланы 07.12): «Пройти заново» не теряет ответы —
 * [{ pass: номер прохода, at: когда начат заново, notebook }] по возрастанию номера; пустые проходы не отдаём.
 * В колледже сброса нет — и запроса нет.
 */
export async function passesOf(sql: Sql, userId: string, row: Pick<LessonRow, 'subject_id' | 'slug'>, steps: Step[]): Promise<{ pass: number; at: string; notebook: Record<string, string | Obj> }[]> {
  if (!isExpert()) return [];
  const ps = await pastPasses(sql, userId, row.subject_id, row.slug, notebookSteps(steps));
  return ps.map((p) => ({ pass: p.pass, at: p.at, notebook: notebookFrom(p.rows, steps) })).filter((p) => Object.keys(p.notebook).length > 0);
}

export async function getLesson(req: Request): Promise<Response> {
  const sql = db();
  const v = await viewer(sql, req);
  const row = await requireLesson(sql, v, langOf(req), lessonIdFrom(req));
  const { content, language } = contentOf(row);
  const seed = seedOf(v);
  const solved = v.user ? await solvedSteps(sql, v.user.id, row.id) : new Set<string>();
  let lesson: Obj = {
    id: row.id,
    ...publicLesson(content, (s) => variantIndex(seed, row.id, s), solved),
    language,
    is_published: row.is_published,
    ...(isExpert() && row.subject_character ? { character: row.subject_character } : {}),
  };
  // E2a: видео и материалы, загруженные автором (018). Нет таблиц или сбой — урок как в файле.
  try {
    const files = await filesOf(sql, [{ subject: row.subject_id, slug: row.slug }]);
    if (files.length) lesson = applyFiles(lesson, files, v.telegramUserId);
  } catch (e) {
    if (!missingTable(e)) console.error('lesson files', (e as Error)?.message);
  }
  const progress = v.user ? await lessonProgress(sql, v.user.id, row.id, row.content) : null;
  // Последняя попытка по каждому шагу — для «Объясни мой ответ» на шаге, проверенном в прошлый раз (#79).
  // Самостоятельной нет: по ней тьютор закрыт.
  const lastAttempts: Record<string, { attempt_id: string; correct: boolean | null }> = {};
  if (v.user && v.canSave) {
    const rows = await sql<{ step_id: string; id: string; is_correct: boolean | null }[]>`
      select distinct on (step_id) step_id, id, is_correct from attempts
       where user_id = ${v.user.id} and lesson_id = ${row.id} and not is_independent
       order by step_id, created_at desc`;
    for (const r of rows) lastAttempts[r.step_id] = { attempt_id: r.id, correct: r.is_correct };
  }
  // tutor — показывать ли кнопки ИИ-тьютора: согласия есть и тьютор включён для группы студента (009)
  // Ошибка выключателя (например, api/ выложен раньше миграции 009) не ломает урок — только прячет тьютора
  let tutor = false;
  if (v.user && v.canSave) {
    try {
      tutor = await tutorAllowed(sql, v.user.id);
    } catch (e) {
      console.error('tutorAllowed', (e as Error)?.message);
    }
  }
  const notebook = v.user && v.canSave ? await notebookOf(sql, v.user.id, row.id, stepsOf(content)) : {};
  const passes = v.user && v.canSave ? await passesOf(sql, v.user.id, row, stepsOf(content)) : [];
  const recall = v.user && v.canSave ? await recallOf(sql, v, langOf(req), row, stepsOf(content)) : {};
  const readOk = v.user && v.canSave ? (await readMarksOf(sql, v.user.id, [row.id])).get(row.id) : undefined; // курс чтения: отметки серий
  return json(200, { can_save_progress: v.canSave, tutor, lesson, progress, last_attempts: lastAttempts, notebook, ...(readOk ? { read_ok: readOk } : {}), ...(passes.length ? { passes } : {}), ...(Object.keys(recall).length ? { recall } : {}) });
}

/**
 * Ответы из другого урока под вопросом (эксперт, п. 9б генпрогона 06.12): шаг open с recall { lesson: slug урока этого
 * курса, steps: [id шагов open], title } — под вопросом «Какие 3 шага…» в Выводах участник видит свои шаги из Практики 2,
 * как «Ваши баллы» в Практике 3. По шагу — подпись (result_label, иначе заголовок) и ответ из тетради; ответов нет — пусто.
 */
export async function recallOf(sql: Sql, v: Viewer, lang: Lang, row: LessonRow, steps: Step[]): Promise<Record<string, { title: string; items: { label: string; text: string }[] }>> {
  const want = steps.filter((s) => s.answer_type === 'open' && isRecall(s.recall));
  if (!want.length || !v.user) return {};
  const all = await loadLessons(sql, v, lang);
  const out: Record<string, { title: string; items: { label: string; text: string }[] }> = {};
  for (const s of want) {
    const r = s.recall as { lesson: string; steps: string[]; title: string };
    const src = all.find((l) => l.subject_id === row.subject_id && l.slug === r.lesson && l.id !== row.id);
    if (!src) continue;
    const srcSteps = stepsOf(contentOf(src).content);
    const nb = await notebookOf(sql, v.user.id, src.id, srcSteps.filter((x) => r.steps.includes(x.id)));
    const items = r.steps.flatMap((id) => {
      const x = srcSteps.find((y) => y.id === id), t = nb[id];
      // Подпись: название шага («Шаг 1»); текст: только сам ответ, первая строка (ответ на уточнение Тьютора идёт с новой строки)
      const first = typeof t === 'string' ? t.split('\n').map((z) => z.trim()).find(Boolean) : undefined;
      if (!x || !first) return [];
      return [{ label: x.title, text: first }];
    });
    if (items.length) out[s.id] = { title: r.title, items };
  }
  return out;
}
const isRecall = (r: unknown): boolean =>
  !!r && typeof r === 'object' && typeof (r as Obj).lesson === 'string' && typeof (r as Obj).title === 'string' &&
  Array.isArray((r as Obj).steps) && ((r as Obj).steps as unknown[]).every((x) => typeof x === 'string');

/**
 * Тетрадь курса и награды (эксперт, п. 1 генпрогона 06.12): ответы участника по всем урокам одним запросом — экран
 * «Награды», как SCREENS.awards в закрытой v2. GET /api/notebook?lang= — { lessons: [{ id, steps, notebook, passes? }], luk_perfect }:
 * по уроку шаги с ответами в тетрадь (open и личные задания, как участник видит их в уроке) и его тетрадь; luk_perfect —
 * хоть одна серия «Лука» сбита вся с первого выстрела («Точно в цель»), null — в курсе нет «Лука».
 * Только самому участнику и только с согласиями, как тетрадь в GET урока; демо и без согласий — пусто.
 */
export async function getNotebook(req: Request): Promise<Response> {
  const sql = db();
  const v = await viewer(sql, req);
  const rows = await loadLessons(sql, v, langOf(req));
  const series = rows.map((row) => ({ row, ids: lukSeries(stepsOf(contentOf(row).content)) }));
  const anyLuk = series.some((x) => x.ids.length > 0);
  if (!v.user || !v.canSave) return json(200, { lessons: [], luk_perfect: anyLuk ? false : null });
  const userId = v.user.id;
  const first = await sql<{ lesson_id: string; step_id: string; first_correct: boolean | null }[]>`
    select lesson_id, step_id, (array_agg(is_correct order by created_at))[1] as first_correct
      from attempts where user_id = ${userId} group by lesson_id, step_id`;
  const hit = (lessonId: string, stepId: string) => first.some((f) => f.lesson_id === lessonId && f.step_id === stepId && f.first_correct === true);
  const seed = seedOf(v);
  const lessons: Obj[] = [];
  for (const row of rows) {
    const steps = stepsOf(contentOf(row).content).filter((s) => s.answer_type === 'open' || isPersonal(s.answer_type));
    if (!steps.length) continue;
    const passes = await passesOf(sql, userId, row, steps);
    lessons.push({ id: row.id, steps: steps.map((s) => publicStep(s, variantIndex(seed, row.id, s))), notebook: await notebookOf(sql, userId, row.id, steps), ...(passes.length ? { passes } : {}) });
  }
  const perfect = series.some((x) => x.ids.some((ids) => ids.every((id) => hit(x.row.id, id))));
  return json(200, { lessons, luk_perfect: anyLuk ? perfect : null });
}

export async function postAnswer(req: Request): Promise<Response> {
  const sql = db();
  const v = await viewer(sql, req);
  const body = await readJson(req);
  const lang = langOf(req, body);
  const row = await requireLesson(sql, v, lang, body.lesson_id);
  const { content, language } = contentOf(row);
  const step = stepsOf(content).find((s) => s.id === body.step_id);
  if (typeof body.step_id !== 'string' || !step) throw new HttpError(404, 'step_not_found', 'Шаг урока не найден.');
  if (typeof body.request_id !== 'string' || !REQUEST_ID.test(body.request_id)) {
    throw new HttpError(400, 'bad_request_id', 'Обновите приложение и попробуйте ещё раз.');
  }
  const requestId = body.request_id;
  // Ответ на уточнение автора (followup шага open) — дописывается в строку тетради шага (docs/ai-ask.md)
  const followup = body.followup === true;
  if (followup && (step.answer_type !== 'open' || !followupOf(step))) throw new HttpError(400, 'no_followup', 'У этого шага нет уточнения. Обновите приложение.');

  const variant = variantIndex(seedOf(v), row.id, step);
  let result;
  try {
    result = checkAnswer(step, variant, body.answer, language);
  } catch (e) {
    if (e instanceof BadAnswer) throw new HttpError(400, 'bad_answer', 'Не удалось прочитать ответ. Попробуйте ещё раз.');
    if (e instanceof BrowserCheck) throw new HttpError(422, 'browser_check', 'Этот ответ проверяется в приложении.');
    throw e;
  }
  const { stored: checked, typed, ...check } = result;
  // «Не знаю», «подскажите» на личном вопросе — не ответ и без ИИ (как в mode ask, решение Светы 04.12): подсказка и тот же
  // вопрос (или уточнение автора), в тетрадь не пишем
  if (step.answer_type === 'open' && isHelpRequest(String(checked.text))) {
    return json(200, { correct: null, help: true, feedback: askHelp(step, language, undefined, followup), saved: false, progress: null });
  }
  // Таблица проверки и «напиши код» — только после верного ответа (они выдают ответ шага)
  const reveal = check.correct ? afterSolved(step) : undefined;

  if (!v.user || !v.canSave) {
    // Заведённый студент без согласий не должен перебирать самостоятельную: после согласия первая
    // записанная попытка засчиталась бы «с первой попытки». Демо (Telegram не заведён) — проверяем.
    if (v.user && step.independent) {
      return json(200, { correct: null, feedback: hiddenFeedback(language), saved: false, progress: null });
    }
    return json(200, { ...check, ...(reveal ? { reveal } : {}), saved: false, progress: null });
  }

  // Ответ словом с личными данными (паспорт, телефон, ИИН, фамилия из словаря) в attempts не пишем — только метку,
  // как вопрос в чате (pii:…). Сначала проверка (верно ли, разбор), потом фильтр — по ответу целиком, до обрезки
  // до 100 знаков (иначе хвост телефона или ИИН ушёл бы в базу). Верный ответ и частая ошибка педагога — текст урока,
  // не личное: их храним как есть, даже если похожи («мне 16 лет» в уроке перевода). Ревью #103, п. 1.
  const pii = typed && !typed.lessonText && typedPii(typed.full, await loadPiiDict());
  // Личный вопрос (open): ответ с личными данными не прячем целиком, а просим убрать — как в mode ask (ревью Светы к #119)
  if (pii && (step.answer_type === 'open' || isPersonal(step.answer_type))) throw new HttpError(400, 'pii_in_answer', ASK_PII_MESSAGE[language]);
  const userId = v.user.id;
  const text = followup ? await followupText(sql, userId, row.id, step, String(checked.text), requestId) : null;
  const stored = pii ? { ...HIDDEN_TEXT } : text !== null ? { text } : checked;

  const hints = step.independent ? 0 : Math.min(3, Math.max(0, Number.isInteger(body.hints_used) ? (body.hints_used as number) : 0));
  const outcome = await saveAttempt(sql, { userId, row, step, stored, correct: check.correct, hints, requestId, language });
  // attempt_id — для «Объясни мой ответ» (POST /api/tutor, mode = explain); text — строка тетради после уточнения
  return json(200, { ...check, ...(reveal ? { reveal } : {}), ...(text !== null ? { text } : {}), saved: true, attempt_id: outcome.attemptId, progress: outcome.progress });
}

/**
 * Ответ на уточнение автора (followup шага open, docs/ai-ask.md) — общее для POST /api/answer и mode ask. Строка тетради
 * шага остаётся строкой: ответ на уточнение дописывается к записанному ответу через перевод строки (в самих ответах
 * переводов строк нет: open сжимает пробелы). Берём последний записанный ответ, кроме попытки этого же нажатия:
 * повтор request_id собирает тот же текст. Ответа ещё нет — 400; на уточнение уже ответили — 409.
 */
export async function followupText(sql: Sql, userId: string, lessonId: string, step: Step, answer: string, requestId: string): Promise<string> {
  const [prev] = await sql<{ answer: Obj }[]>`
    select answer from attempts
     where user_id = ${userId} and lesson_id = ${lessonId} and step_id = ${step.id} and is_correct
       and request_id is distinct from ${requestId}
     order by created_at desc limit 1`;
  const first = prev && typeof prev.answer.text === 'string' ? prev.answer.text : '';
  if (!first.trim()) throw new HttpError(400, 'followup_first', 'Сначала ответьте на вопрос шага.');
  if (!followupPending(first)) throw new HttpError(409, 'followup_done', 'Ответ на уточнение уже записан. Обновите урок.');
  return `${first}\n${answer}`;
}

/**
 * Попытка + прогресс урока в одной транзакции — общее для POST /api/answer и тьютора, который спрашивает сам
 * (mode ask, A10: принятый ответ на личный вопрос пишет сервер). Повтор request_id — прежняя попытка.
 */
export async function saveAttempt(
  sql: postgres.Sql,
  a: { userId: string; row: LessonRow; step: Step; stored: Obj; correct: boolean; hints: number; requestId: string; language: Lang },
): Promise<{ attemptId: string; correct: boolean; progress: LessonProgress }> {
  const { userId, row, step, stored, hints, requestId, language } = a;
  const check = { correct: a.correct };
  return sql.begin(async (tx) => {
    // Ответы одного студента по одному уроку — по очереди, чтобы прогресс не считался по устаревшим попыткам
    await tx`select pg_advisory_xact_lock(hashtextextended(${`${userId}:${row.id}`}, 0))`;
    const inserted = await tx<{ id: string }[]>`
      insert into attempts (user_id, lesson_id, step_id, answer, is_correct, hints_used, is_independent, request_id, language)
      values (${userId}, ${row.id}, ${step.id}, ${tx.json(stored as never)}, ${check.correct},
              ${hints}, ${Boolean(step.independent)}, ${requestId}, ${language})
      on conflict (user_id, request_id) do nothing
      returning id`;
    if (!inserted.length) {
      // Повтор того же нажатия: отвечаем по записанной попытке. Тот же request_id для другого
      // шага или с другим ответом — ошибка клиента, а не новая попытка.
      const [prev] = await tx<{ id: string; lesson_id: string; step_id: string; answer: Obj; is_correct: boolean }[]>`
        select id, lesson_id, step_id, answer, is_correct from attempts where user_id = ${userId} and request_id = ${requestId}`;
      if (!prev || prev.lesson_id !== row.id || prev.step_id !== step.id || canon(prev.answer) !== canon(stored)) {
        throw new HttpError(409, 'request_reused', 'Обновите приложение и попробуйте ещё раз.');
      }
      return { attemptId: prev.id, correct: prev.is_correct, progress: (await lessonProgress(tx, userId, row.id, row.content))! };
    }
    // Прогресс считаем по основному тексту урока (структура перевода с ним совпадает, 003)
    const p = (await lessonProgress(tx, userId, row.id, row.content))!;
    await tx`
      insert into progress (user_id, lesson_id, current_step, completed_steps, completed_at, updated_at)
      values (${userId}, ${row.id}, ${p.current_step}, ${p.completed_steps},
              ${p.current_step === null ? new Date() : null}, now())
      on conflict (user_id, lesson_id) do update
        set current_step = excluded.current_step,
            completed_steps = excluded.completed_steps,
            completed_at = coalesce(progress.completed_at, excluded.completed_at),
            updated_at = now()`;
    // Термин прояснён (docs/ai-dialog.md, разд. 7): студент спотыкался на термине на этом шаге,
    // а теперь ответил верно — term_resolved для каждого такого термина, один раз после последней «запинки»
    if (check.correct) await resolveTerms(tx, userId, row.id, step.id);
    return { attemptId: inserted[0].id, correct: check.correct, progress: (await lessonProgress(tx, userId, row.id, row.content))! };
  });
}

/**
 * term_resolved после верного ответа на шаг: по каждому термину, на котором студент споткнулся на этом шаге
 * (term_stumble) и который ещё не отмечен прояснённым после последней запинки. Источник — 'script'.
 */
export async function resolveTerms(sql: Sql, userId: string, lessonId: string, stepId: string): Promise<number> {
  const rows = await sql`
    insert into learning_events (user_id, topic_id, lesson_id, step_id, term_id, kind, source)
    select s.user_id, s.topic_id, s.lesson_id, s.step_id, s.term_id, 'term_resolved', 'script'
      from (select distinct on (term_id) user_id, topic_id, lesson_id, step_id, term_id, created_at
              from learning_events
             where user_id = ${userId} and lesson_id = ${lessonId} and step_id = ${stepId}
               and kind = 'term_stumble' and term_id is not null
             order by term_id, created_at desc) s
     where not exists (
       select 1 from learning_events r
        where r.user_id = s.user_id and r.lesson_id = s.lesson_id and r.step_id = s.step_id
          and r.term_id = s.term_id and r.kind = 'term_resolved' and r.created_at >= s.created_at)
    returning id`;
  return rows.length;
}
