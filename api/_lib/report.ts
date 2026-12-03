// Отчёт педагогу (docs/teacher-report.md): факты из журнала за период по паре «группа × предмет».
// Только SQL и подсчёты — без ИИ, без рейтингов, без догадок о причинах, без текстов вопросов к тьютору
// и без кризисных обменов (они — куратору, #88). Имена — только у студентов с действующим согласием.

import type postgres from 'postgres';
import { checkAnswer, parseNumbers, stepsOf, textExpected, textMistake, type Step } from './lessons';
import { CONSENT_DOC_VERSION, kzDate, profileStatus } from './profile';

type Sql = postgres.Sql | postgres.TransactionSql;
type Obj = Record<string, unknown>;

export type ReportKind = 'day' | 'week';

/** «Застрял»: столько неверных ответов подряд на шаге, и шаг за период так и не пройден */
export const STUCK_WRONG_IN_ROW = 3;
/** Массовая ошибка: один и тот же неверный ответ у стольких разных студентов… */
export const MASS_MIN_STUDENTS = 3;
/** …и не меньше такой доли ответивших на шаг (оба условия сразу) */
export const MASS_MIN_SHARE = 0.2;
/** «Не отвечали на задания» — столько дней и больше (только в недельном) */
export const INACTIVE_DAYS = 5;

const DAY_MS = 86_400_000;
const KZ_MS = 5 * 3_600_000; // Казахстан — фиксированный UTC+5 (как kzDate)
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Так help.ts записывает «сообщить об ошибке в ФИО» (curator.ts читает так же) — это куратору */
const NAME_ERROR_PREFIX = 'Ошибка в ФИО:';

export interface Period {
  kind: ReportKind;
  /** первый день периода по Казахстану, YYYY-MM-DD (для недели — понедельник) */
  start: string;
  /** границы в UTC: [from, to) */
  from: Date;
  to: Date;
}

/** Полночь даты YYYY-MM-DD по Казахстану, в UTC */
function kzMidnight(date: string): Date {
  return new Date(Date.parse(`${date}T00:00:00Z`) - KZ_MS);
}

/** Понедельник недели, в которую входит дата (YYYY-MM-DD) */
export function mondayOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const shift = (d.getUTCDay() + 6) % 7; // пн = 0
  return new Date(d.getTime() - shift * DAY_MS).toISOString().slice(0, 10);
}

/** Период отчёта по дате: день — эта дата целиком; неделя — пн–вс недели, куда входит дата. */
export function periodOf(kind: ReportKind, date: string): Period {
  // 2026-02-30 Date.parse принимает и уводит на 2 марта — дата должна вернуться той же строкой
  const parsed = Date.parse(`${date}T00:00:00Z`);
  if (!DATE.test(date) || Number.isNaN(parsed) || new Date(parsed).toISOString().slice(0, 10) !== date) {
    throw new RangeError('bad date');
  }
  const start = kind === 'week' ? mondayOf(date) : date;
  const from = kzMidnight(start);
  return { kind, start, from, to: new Date(from.getTime() + (kind === 'week' ? 7 : 1) * DAY_MS) };
}

/**
 * Какой отчёт готовить в момент now (cron утром): в понедельник — прошлая неделя, в остальные дни — вчера.
 * Считается от даты по Казахстану, а не от часового пояса сервера.
 */
export function dueReport(now: Date): Period {
  const today = kzDate(now);
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
  const isMonday = new Date(`${today}T00:00:00Z`).getUTCDay() === 1;
  return isMonday ? periodOf('week', yesterday) : periodOf('day', yesterday);
}

/**
 * Недельный отчёт, который ещё можно дослать (#97): прошлая неделя — всю текущую неделю, не только в понедельник.
 * Окно сотрудника или сбой Telegram в понедельник не должны терять недельный отчёт. В понедельник = dueReport.
 */
export function lastWeekReport(now: Date): Period {
  const today = kzDate(now);
  const t = Date.parse(`${today}T00:00:00Z`);
  const sinceMonday = (new Date(t).getUTCDay() + 6) % 7;
  return periodOf('week', new Date(t - (sinceMonday + 1) * DAY_MS).toISOString().slice(0, 10));
}

// ── Чистые подсчёты (тестируются без базы) ───────────────────

export interface AttemptRow {
  user_id: string;
  lesson_id: string;
  step_id: string;
  answer: Obj;
  is_correct: boolean | null;
  is_independent: boolean;
  created_at: Date;
}

const stepKey = (r: { lesson_id: string; step_id: string }) => `${r.lesson_id}|${r.step_id}`;

/**
 * Кто застрял на каком шаге: STUCK_WRONG_IN_ROW неверных подряд и ни одного верного за период.
 * Самостоятельные считаем тоже — по шагу, вариант не важен. Строки — в любом порядке.
 */
export function stuckOf(rows: AttemptRow[]): Map<string, Set<string>> {
  const byUserStep = new Map<string, AttemptRow[]>();
  for (const r of rows) {
    const k = `${r.user_id}|${stepKey(r)}`;
    (byUserStep.get(k) ?? byUserStep.set(k, []).get(k)!).push(r);
  }
  const out = new Map<string, Set<string>>();
  for (const list of byUserStep.values()) {
    if (list.some((r) => r.is_correct === true)) continue;
    list.sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
    let run = 0;
    let best = 0;
    for (const r of list) {
      run = r.is_correct === false ? run + 1 : 0;
      best = Math.max(best, run);
    }
    if (best < STUCK_WRONG_IN_ROW) continue;
    const k = stepKey(list[0]);
    (out.get(k) ?? out.set(k, new Set()).get(k)!).add(list[0].user_id);
  }
  return out;
}

export interface AnswerPart {
  part: 'choice' | 'number' | 'part' | 'text';
  /** как в common_mistakes.pattern: номер варианта или число строкой; NOT_NUMBER — в поле числа не число;
   *  text — нормализованный ответ словом (как в attempts) */
  value: string;
}

/** Вместо нечислового текста из поля числа: сам текст студента в отчёт не берём */
export const NOT_NUMBER = 'не число';

/** Части ответа студента для сравнения: номер варианта, число (через parseNumbers), вторая часть. */
export function answerParts(answer: Obj | null | undefined): AnswerPart[] {
  if (!answer || typeof answer !== 'object') return [];
  const out: AnswerPart[] = [];
  if (typeof answer.choice === 'number') out.push({ part: 'choice', value: String(answer.choice) });
  if (typeof answer.text === 'string' && answer.text) out.push({ part: 'text', value: answer.text });
  for (const p of ['number', 'part'] as const) {
    if (answer[p] === undefined || answer[p] === null) continue;
    const n = parseNumbers(answer[p])[0];
    out.push({ part: p, value: n !== undefined ? String(n) : NOT_NUMBER });
  }
  return out;
}

export interface MassError {
  lesson_id: string;
  step_id: string;
  part: AnswerPart['part'];
  value: string;
  /** разных студентов с этим неверным ответом */
  students: number;
  /** разных студентов, ответивших на шаг */
  answered: number;
}

/**
 * Неверные части ответа — по эталону шага, тем же checkAnswer, что проверял студента (вариант 0:
 * самостоятельные в массовые не идут). У составного ответа is_correct — на весь ответ и не говорит,
 * какая часть неверна: верный вариант при неверном числе — не ошибка в варианте.
 * Шаг не найден или ответ не разобрать — ни одной части (лучше промолчать, чем показать верное ошибкой).
 */
export function wrongPartsOf(step: Step | undefined, answer: Obj | null | undefined): AnswerPart[] {
  const parts = answerParts(answer);
  if (!step || !answer || !parts.length) return [];
  const compound = step.number_part !== undefined;
  const input = compound ? answer : step.answer_type === 'choice' ? answer.choice : step.answer_type === 'text' ? answer.text : answer.number;
  try {
    const r = checkAnswer(step, 0, input, 'ru');
    if (r.correct) return [];
    return r.parts ? parts.filter((p) => r.parts![p.part] === false) : parts.slice(0, 1);
  } catch {
    return [];
  }
}

/**
 * Массовые ошибки: по первой попытке каждого студента на шаге; один и тот же неверный ответ —
 * у ≥ MASS_MIN_STUDENTS студентов И у ≥ MASS_MIN_SHARE ответивших. Самостоятельные не считаем:
 * вариант у каждого свой, а в attempts хранится только номер. Кто начал шаг раньше периода, отсекает
 * buildReport (первая попытка — первая вообще). wrongParts — какие части ответа неверны (wrongPartsOf).
 */
export function massErrorsOf(
  rows: AttemptRow[],
  wrongParts: (r: AttemptRow) => AnswerPart[] = (r) => answerParts(r.answer),
): MassError[] {
  const first = new Map<string, AttemptRow>(); // user|lesson|step → первая попытка
  for (const r of rows) {
    if (r.is_independent) continue;
    const k = `${r.user_id}|${stepKey(r)}`;
    const prev = first.get(k);
    if (!prev || r.created_at < prev.created_at) first.set(k, r);
  }
  const answered = new Map<string, Set<string>>();
  const wrong = new Map<string, { row: AttemptRow; part: AnswerPart; users: Set<string> }>();
  for (const r of first.values()) {
    const sk = stepKey(r);
    (answered.get(sk) ?? answered.set(sk, new Set()).get(sk)!).add(r.user_id);
    if (r.is_correct !== false) continue;
    for (const part of wrongParts(r)) {
      const wk = `${sk}|${part.part}|${part.value}`;
      const w = wrong.get(wk) ?? wrong.set(wk, { row: r, part, users: new Set() }).get(wk)!;
      w.users.add(r.user_id);
    }
  }
  const out: MassError[] = [];
  for (const w of wrong.values()) {
    const total = answered.get(stepKey(w.row))?.size ?? 0;
    if (w.users.size >= MASS_MIN_STUDENTS && total > 0 && w.users.size / total >= MASS_MIN_SHARE) {
      out.push({ lesson_id: w.row.lesson_id, step_id: w.row.step_id, part: w.part.part, value: w.part.value, students: w.users.size, answered: total });
    }
  }
  return out.sort((a, b) => b.students - a.students || a.lesson_id.localeCompare(b.lesson_id) || a.step_id.localeCompare(b.step_id));
}

// ── Сбор отчёта из базы ──────────────────────────────────────

/** В поимённых списках — только студенты с действующим согласием; остальные — числом hidden */
export interface ReportStudent {
  id: string;
  name: string;
}

export interface Report {
  group_id: string;
  subject_id: string;
  period: { kind: ReportKind; start: string; from: string; to: string };
  students_total: number;
  /** студентов без действующего согласия — их имён в отчёте нет */
  without_consent: number;
  /** count — все; students — с согласием; hidden — без согласия («без согласия: N») */
  active: { count: number; hidden: number; students: (ReportStudent & { steps_done: number; lessons_done: number })[] };
  stuck: { lesson_id: string; lesson: string; step_id: string; step: string; count: number; hidden: number; students: ReportStudent[] }[];
  terms: { term: string; stumbled: number; resolved: number }[];
  /** answer_hidden — ответ словом не из common_mistakes: свободный ввод студента в отчёт не берём, answer пустой (ревью Эльвиры 03.12) */
  mass_errors: (MassError & { lesson: string; step: string; answer: string; answer_hidden?: boolean; feedback: string | null })[];
  /** обращений «Нужна помощь» за период по урокам предмета — созданных, а не открытых сейчас: прошлый отчёт не меняется */
  help_requests: number;
  /** только у недельного */
  inactive?: { days: number; count: number; never: number; hidden: number; students: (ReportStudent & { last_at: string | null })[] };
  /** только у недельного: споткнулись и к концу недели не прояснили */
  terms_unresolved?: { term: string; students: number }[];
  /** было ли что сообщать (для «пустой день — не шлём») */
  empty: boolean;
}

interface LessonRow {
  id: string;
  title: string;
  content: Obj;
}

function stepOf(lessons: Map<string, LessonRow>, lessonId: string, stepId: string): Step | undefined {
  const l = lessons.get(lessonId);
  return l ? stepsOf(l.content).find((s) => s.id === stepId) : undefined;
}

// Ответ словом показываем, только если он из common_mistakes педагога: это его текст, а не ввод студента
function textPattern(step: Step | undefined, part: AnswerPart): string | null {
  const te = step?.answer_type === 'text' ? textExpected(step.expected) : null;
  if (!step || !te) return null;
  return (step.common_mistakes ?? []).find((m) => m && typeof m.pattern === 'string' && textMistake({ ...step, common_mistakes: [m] }, part.value, te) !== undefined)?.pattern ?? null;
}

function answerText(step: Step | undefined, part: AnswerPart): string {
  if (part.part === 'text') return textPattern(step, part) ?? '';
  if (part.part === 'choice') {
    const i = Number(part.value);
    const opt = step?.options?.[i];
    return opt !== undefined ? `${i + 1}) ${opt}` : `вариант ${i + 1}`;
  }
  return part.value;
}

// Шаблоны common_mistakes — как в checkAnswer: у шага-выбора — номер варианта (и при выборе с числом),
// у числового — число. Число на шаге-выборе с шаблонами вариантов не сравниваем.
function mistakeFeedback(step: Step | undefined, part: AnswerPart): string | null {
  if (!step || part.part === 'part' || part.value === NOT_NUMBER) return null;
  if (part.part === 'text') {
    const te = step.answer_type === 'text' ? textExpected(step.expected) : null;
    const f = te ? textMistake(step, part.value, te) : undefined;
    return f === undefined ? null : clipFeedback(f);
  }
  if (part.part === 'number' && step.answer_type !== 'number') return null;
  const m = (step?.common_mistakes ?? []).find((x) => x && x.pattern === part.value && typeof x.feedback === 'string');
  if (!m) return null;
  return clipFeedback(m.feedback);
}

function clipFeedback(feedback: string): string {
  const f = feedback.trim();
  const chars = Array.from(f); // по символам, не по UTF-16: эмодзи не режем пополам
  return chars.length > 60 ? `${chars.slice(0, 59).join('').trimEnd()}…` : f;
}

// Скрытые ответы словом на одном шаге — одной строкой: иначе в отчёте две одинаковые «одинаковый ответ словом».
// У каждого студента на шаге одна первая попытка — студенты разных групп не пересекаются, числа складываются.
function mergeHidden(out: Report['mass_errors'], m: Report['mass_errors'][number]): Report['mass_errors'] {
  const same = m.answer_hidden ? out.find((x) => x.answer_hidden && x.lesson_id === m.lesson_id && x.step_id === m.step_id) : undefined;
  if (same) same.students += m.students;
  else out.push(m);
  return out;
}

export async function buildReport(
  sql: Sql,
  o: { groupId: string; subjectId: string; period: Period; today?: string },
): Promise<Report> {
  const { groupId, subjectId, period } = o;
  const today = o.today ?? kzDate(new Date());

  const studentRows = await sql<
    { id: string; full_name: string | null; birth_date: string | null; birth_year: number | null; consent: boolean; parental: boolean }[]
  >`
    select u.id, u.full_name, u.birth_date::text, u.birth_year,
           exists (select 1 from consents c where c.user_id = u.id and c.kind = 'personal_data'
                     and c.doc_version = ${CONSENT_DOC_VERSION} and c.revoked_at is null) as consent,
           exists (select 1 from consents c where c.user_id = u.id and c.kind = 'parental' and c.revoked_at is null) as parental
      from group_members m join users u on u.id = m.user_id and u.role = 'student'
     where m.group_id = ${groupId} and m.role = 'student'
     order by u.full_name nulls last, u.created_at`;
  const students = new Map<string, string | null>(); // id → имя; null — без согласия
  for (const s of studentRows) {
    const ok = profileStatus({
      fullName: s.full_name,
      birth: { date: s.birth_date, year: s.birth_year },
      hasConsent: s.consent,
      hasParentalConsent: s.parental,
      today,
    }).canSaveProgress;
    students.set(s.id, ok ? s.full_name : null);
  }
  // Поимённо — только с согласием: id без согласия педагог сопоставил бы с ФИО в /api/curator/progress
  const named = <T extends { id: string }>(list: T[]) => {
    const out: (T & { name: string })[] = [];
    for (const x of list) {
      const name = students.get(x.id);
      if (name) out.push({ ...x, name });
    }
    return { students: out, hidden: list.length - out.length };
  };
  const ids = [...students.keys()];
  const noIds = ids.length ? ids : ['00000000-0000-0000-0000-000000000000'];

  // Все версии уроков предмета: попытки бывают и по старым версиям
  const lessonRows = await sql<LessonRow[]>`select id, title, content from lessons where subject_id = ${subjectId}`;
  const lessons = new Map(lessonRows.map((l) => [l.id, l]));
  const lessonIds = lessonRows.length ? lessonRows.map((l) => l.id) : ['00000000-0000-0000-0000-000000000000'];

  const attempts = await sql<AttemptRow[]>`
    select user_id, lesson_id, step_id, answer, is_correct, is_independent, created_at
      from attempts
     where user_id in ${sql(noIds)} and lesson_id in ${sql(lessonIds)}
       and created_at >= ${period.from} and created_at < ${period.to}`;

  // Занимались: хотя бы один ответ за период
  const activeIds = [...new Set(attempts.map((a) => a.user_id))];
  const stepsDone = new Map<string, Set<string>>();
  for (const a of attempts) {
    if (a.is_correct !== true) continue;
    (stepsDone.get(a.user_id) ?? stepsDone.set(a.user_id, new Set()).get(a.user_id)!).add(stepKey(a));
  }
  const lessonsDone = await sql<{ user_id: string; n: number }[]>`
    select user_id, count(*)::int as n from progress
     where user_id in ${sql(noIds)} and lesson_id in ${sql(lessonIds)}
       and completed_at >= ${period.from} and completed_at < ${period.to}
     group by user_id`;
  const lessonsDoneBy = new Map(lessonsDone.map((r) => [r.user_id, r.n]));

  // Шаги, начатые раньше периода: первая попытка была тогда — в массовые ошибки этого периода не идут
  const earlier = await sql<{ user_id: string; lesson_id: string; step_id: string }[]>`
    select distinct user_id, lesson_id, step_id from attempts
     where user_id in ${sql(noIds)} and lesson_id in ${sql(lessonIds)}
       and not is_independent and created_at < ${period.from}`;
  const startedBefore = new Set(earlier.map((r) => `${r.user_id}|${stepKey(r)}`));

  // Застряли: по попыткам (работает и без тьютора) + step_stuck от тьютора
  const stuck = stuckOf(attempts);
  const solved = new Set(attempts.filter((a) => a.is_correct === true).map((a) => `${a.user_id}|${stepKey(a)}`));
  const tutorStuck = await sql<{ user_id: string; lesson_id: string; step_id: string }[]>`
    select distinct user_id, lesson_id, step_id from learning_events
     where kind = 'step_stuck' and user_id in ${sql(noIds)} and lesson_id in ${sql(lessonIds)}
       and created_at >= ${period.from} and created_at < ${period.to}`;
  for (const e of tutorStuck) {
    if (solved.has(`${e.user_id}|${stepKey(e)}`)) continue;
    const k = stepKey(e);
    (stuck.get(k) ?? stuck.set(k, new Set()).get(k)!).add(e.user_id);
  }

  // Термины: запинки за период (без связанных с кризисным обменом); «прояснил» — term_resolved после
  // ПОСЛЕДНЕЙ запинки студента за период: снова споткнулся после «прояснил» — значит, не прояснил
  const termRows = await sql<{ term: string; user_id: string; resolved: boolean }[]>`
    with s as (
      select t.term, e.term_id, e.user_id, max(e.created_at) as last_at
        from learning_events e
        join topic_terms t on t.id = e.term_id
        left join ai_messages m on m.id = e.ai_message_id
       where e.kind = 'term_stumble' and e.user_id in ${sql(noIds)}
         and (e.lesson_id in ${sql(lessonIds)} or e.lesson_id is null)
         and e.created_at >= ${period.from} and e.created_at < ${period.to}
         and (m.reply_kind is distinct from 'crisis')
         and exists (select 1 from topics p where p.id = t.topic_id and p.subject_id = ${subjectId})
       group by t.term, e.term_id, e.user_id)
    select s.term, s.user_id,
           exists (select 1 from learning_events r
                    where r.user_id = s.user_id and r.term_id = s.term_id and r.kind = 'term_resolved'
                      and r.created_at >= s.last_at and r.created_at < ${period.to}) as resolved
      from s`;
  const terms = new Map<string, { stumbled: Set<string>; resolved: Set<string> }>();
  for (const r of termRows) {
    const t = terms.get(r.term) ?? terms.set(r.term, { stumbled: new Set(), resolved: new Set() }).get(r.term)!;
    t.stumbled.add(r.user_id);
    if (r.resolved) t.resolved.add(r.user_id);
  }

  // Обращения за период — только по урокам этого предмета; «Ошибка в ФИО» — куратору, даже с уроком.
  // Статус не смотрим: прошлый отчёт не должен меняться после ответа, а созданное и закрытое в тот же
  // день — тоже обращение.
  const [{ help_requests }] = await sql<{ help_requests: number }[]>`
    select count(*)::int as help_requests from help_requests
     where user_id in ${sql(noIds)} and lesson_id in ${sql(lessonIds)}
       and text not like ${NAME_ERROR_PREFIX + '%'}
       and created_at >= ${period.from} and created_at < ${period.to}`;

  const report: Report = {
    group_id: groupId,
    subject_id: subjectId,
    period: { kind: period.kind, start: period.start, from: period.from.toISOString(), to: period.to.toISOString() },
    students_total: students.size,
    without_consent: [...students.values()].filter((n) => n === null).length,
    active: (() => {
      const a = named(activeIds.map((id) => ({ id, steps_done: stepsDone.get(id)?.size ?? 0, lessons_done: lessonsDoneBy.get(id) ?? 0 })));
      return { count: activeIds.length, hidden: a.hidden, students: a.students.sort((x, y) => x.name.localeCompare(y.name)) };
    })(),
    stuck: [...stuck.entries()]
      .map(([k, users]) => {
        const [lessonId, stepId] = k.split('|');
        const n = named([...users].map((id) => ({ id })));
        return {
          lesson_id: lessonId,
          lesson: lessons.get(lessonId)?.title ?? '',
          step_id: stepId,
          step: stepOf(lessons, lessonId, stepId)?.title ?? stepId,
          count: users.size,
          hidden: n.hidden,
          students: n.students,
        };
      })
      .sort((a, b) => b.count - a.count),
    terms: [...terms.entries()]
      .map(([term, t]) => ({ term, stumbled: t.stumbled.size, resolved: t.resolved.size }))
      .sort((a, b) => b.stumbled - a.stumbled || a.term.localeCompare(b.term)),
    mass_errors: massErrorsOf(
      attempts.filter((a) => !startedBefore.has(`${a.user_id}|${stepKey(a)}`)),
      (r) => wrongPartsOf(stepOf(lessons, r.lesson_id, r.step_id), r.answer),
    ).map((m) => {
      const step = stepOf(lessons, m.lesson_id, m.step_id);
      const part: AnswerPart = { part: m.part, value: m.value };
      const answer = answerText(step, part);
      const hidden = m.part === 'text' && !answer;
      return {
        ...m,
        // свободный ввод студента не уходит ни в кабинет, ни в Telegram: value — тоже
        ...(hidden ? { value: '', answer_hidden: true } : {}),
        lesson: lessons.get(m.lesson_id)?.title ?? '',
        step: step?.title ?? m.step_id,
        answer,
        feedback: mistakeFeedback(step, part),
      };
    })
      .reduce(mergeHidden, [] as Report['mass_errors'])
      .sort((a, b) => b.students - a.students), // после слияния — снова по числу студентов (в Telegram — первые TOP)
    help_requests,
    empty: false,
  };

  if (period.kind === 'week') {
    // Последний ответ на задание или вопрос тьютору (без прогонов проверки ИИ) — до конца недели
    const last = await sql<{ user_id: string; last_at: Date | null }[]>`
      select u.id as user_id,
             greatest(
               (select max(a.created_at) from attempts a where a.user_id = u.id and a.lesson_id in ${sql(lessonIds)} and a.created_at < ${period.to}),
               (select max(m.created_at) from ai_messages m where m.user_id = u.id and m.run_id is null
                   and m.lesson_id in ${sql(lessonIds)} and m.created_at < ${period.to})
             ) as last_at
        from users u where u.id in ${sql(noIds)}`;
    const border = period.to.getTime() - INACTIVE_DAYS * DAY_MS;
    const inactive = last
      .filter((r) => students.has(r.user_id) && (!r.last_at || new Date(r.last_at).getTime() < border))
      .map((r) => ({ id: r.user_id, last_at: r.last_at ? new Date(r.last_at).toISOString() : null }));
    const n = named(inactive);
    report.inactive = {
      days: INACTIVE_DAYS,
      count: inactive.length,
      never: inactive.filter((x) => x.last_at === null).length,
      hidden: n.hidden,
      students: n.students.sort((a, b) => (a.last_at ?? '').localeCompare(b.last_at ?? '')),
    };
    report.terms_unresolved = [...terms.entries()]
      .map(([term, t]) => ({ term, students: [...t.stumbled].filter((u) => !t.resolved.has(u)).length }))
      .filter((t) => t.students > 0)
      .sort((a, b) => b.students - a.students);
  }

  report.empty =
    report.active.count === 0 &&
    report.stuck.length === 0 &&
    report.terms.length === 0 &&
    report.help_requests === 0 &&
    !(report.inactive && report.inactive.count > 0);
  return report;
}
