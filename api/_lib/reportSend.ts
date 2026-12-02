// Утренняя отправка отчёта педагогу в Telegram (docs/teacher-report.md, разд. 4–5; PR 3).
// Одно сообщение на педагога и период: разделы по его парам «группа × предмет», только числа — имён нет.
// Надёжность: бронь строк report_deliveries одной вставкой (on conflict do nothing) → отправка с бюджетом
// времени → статус. Повторный запуск не шлёт второй раз; брошенное (pending / временно failed) дошлёт.
//
// Кому включено (как тьютор, 009):
//   REPORTS_ACCESS=off    — никому, строк не пишем;
//   REPORTS_ACCESS=groups — педагогам групп с groups.reports_enabled (по умолчанию: отметок нет → никому);
//   REPORTS_ACCESS=all    — всем педагогам;
//   не задан — groups; опечатка — off и предупреждение в лог.

import type postgres from 'postgres';
import { env } from './env';
import { kzDate } from './profile';
import { buildReport, dueReport, type Period, type Report } from './report';

type Sql = postgres.Sql;
type Tx = postgres.Sql | postgres.TransactionSql;
export type Lang = 'ru' | 'kk';
export type ReportsMode = 'off' | 'groups' | 'all';

/** После стольких неудачных попыток строку больше не трогаем (остаётся failed) */
export const MAX_ATTEMPTS = 5;
/** Telegram: предел длины текста сообщения */
export const TG_LIMIT = 4096;
/** Сколько пунктов каждого вида показывать в разделе группы; остальное — «и ещё N» */
const TOP = 3;

let warned: string | undefined;

export function reportsMode(): ReportsMode {
  const raw = env('REPORTS_ACCESS');
  if (raw === undefined) return 'groups';
  const v = raw.trim().toLowerCase();
  if (v === 'off' || v === 'all' || v === 'groups') return v;
  if (warned !== raw) {
    warned = raw;
    console.warn(`REPORTS_ACCESS: неизвестное значение (${raw.length} симв.) — отчёты выключены (ожидается off | groups | all)`);
  }
  return 'off';
}

// ── Текст сообщения (без базы и без бота) ────────────────────

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const T = {
  ru: {
    day: (d: string) => `📊 Отчёт за ${d}`,
    week: (a: string, b: string) => `📊 Неделя ${a}–${b}`,
    active: (n: number, m: number) => `Занимались: ${n} из ${m}`,
    stuck: 'Застряли',
    terms: 'Термины',
    resolved: (n: number) => `прояснили ${n}`,
    mass: 'Массовая ошибка',
    of: (n: number, m: number) => `${n} из ${m}`,
    help: (n: number) => `Обращения: ${n}`,
    inactive: (d: number, n: number, never: number) => `Не отвечали ${d}+ дней: ${n}${never ? ` (ни разу — ${never})` : ''}`,
    unresolved: 'Не прояснили',
    more: (n: number) => `и ещё ${n}`,
    noConsent: (n: number) => `Без согласия (только в числах): ${n}`,
    cut: '…полностью — в отчёте',
    button: 'Открыть отчёт',
    step: 'шаг',
  },
  kk: {
    day: (d: string) => `📊 ${d} есебі`,
    week: (a: string, b: string) => `📊 Апта ${a}–${b}`,
    active: (n: number, m: number) => `Оқығандар: ${m} ішінен ${n}`,
    stuck: 'Тұрып қалғандар',
    terms: 'Терминдер',
    resolved: (n: number) => `түсінгендер ${n}`,
    mass: 'Жаппай қате',
    of: (n: number, m: number) => `${m} ішінен ${n}`,
    help: (n: number) => `Өтініштер: ${n}`,
    inactive: (d: number, n: number, never: number) => `${d}+ күн жауап бермегендер: ${n}${never ? ` (бірде-бір рет — ${never})` : ''}`,
    unresolved: 'Түсінбегендер',
    more: (n: number) => `тағы ${n}`,
    noConsent: (n: number) => `Келісімсіз (тек санмен): ${n}`,
    cut: '…толығы — есепте',
    button: 'Есепті ашу',
    step: 'қадам',
  },
} as const;

export interface Section {
  group: string;
  subject: string;
  report: Report;
  /** название урока на языке педагога (перевод, если утверждён); по умолчанию — из отчёта */
  lessonTitle?: (lessonId: string) => string | undefined;
}

const ddmm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function top<T>(list: T[], show: (x: T) => string, more: (n: number) => string): string {
  const head = list.slice(0, TOP).map(show).join('; ');
  return list.length > TOP ? `${head}; ${more(list.length - TOP)}` : head;
}

/** Строки раздела одной пары «группа × предмет». Каждая строка — с закрытыми тегами (резать можно по строкам). */
export function sectionLines(s: Section, lang: Lang): string[] {
  const t = T[lang];
  const r = s.report;
  const lesson = (id: string, fallback: string) => esc(s.lessonTitle?.(id) ?? fallback);
  const out = [`<b>${esc(s.subject)} · ${esc(s.group)}</b>`, t.active(r.active.count, r.students_total)];
  if (r.stuck.length) {
    out.push(`${t.stuck}: ${top(r.stuck, (x) => `«${lesson(x.lesson_id, x.lesson)}», ${t.step} «${esc(x.step)}» — ${x.count}`, t.more)}`);
  }
  if (r.terms.length) {
    out.push(`${t.terms}: ${top(r.terms, (x) => `«${esc(x.term)}» — ${x.stumbled} (${t.resolved(x.resolved)})`, t.more)}`);
  }
  for (const m of r.mass_errors.slice(0, TOP)) {
    const fb = m.feedback ? ` («${esc(m.feedback)}»)` : '';
    out.push(`${t.mass}: «${lesson(m.lesson_id, m.lesson)}», ${t.step} «${esc(m.step)}» — «${esc(m.answer)}», ${t.of(m.students, m.answered)}${fb}`);
  }
  if (r.mass_errors.length > TOP) out.push(`${t.mass}: ${t.more(r.mass_errors.length - TOP)}`);
  if (r.help_requests) out.push(t.help(r.help_requests));
  if (r.inactive) out.push(t.inactive(r.inactive.days, r.inactive.count, r.inactive.never));
  if (r.terms_unresolved?.length) {
    out.push(`${t.unresolved}: ${top(r.terms_unresolved, (x) => `«${esc(x.term)}» — ${x.students}`, t.more)}`);
  }
  return out;
}

/**
 * Текст сообщения: заголовок + разделы. За день пустые разделы пропускаем (все пустые → null, не шлём);
 * за неделю — шлём всегда. Длиннее TG_LIMIT — режем по целым строкам и дописываем «…полностью — в отчёте».
 */
export function formatReport(sections: Section[], period: Period, lang: Lang): string | null {
  const t = T[lang];
  const shown = period.kind === 'day' ? sections.filter((s) => !s.report.empty) : sections;
  if (!shown.length) return null;
  const header = period.kind === 'day' ? t.day(ddmm(period.start)) : t.week(ddmm(period.start), ddmm(addDays(period.start, 6)));
  const lines = [header];
  for (const s of shown) lines.push('', ...sectionLines(s, lang));
  return fitLines(lines, t.cut);
}

/** Целые строки, пока влезают в TG_LIMIT вместе с хвостом */
export function fitLines(lines: string[], tail: string, limit = TG_LIMIT): string {
  const full = lines.join('\n');
  if (full.length <= limit) return full;
  const out: string[] = [];
  let len = tail.length;
  for (const l of lines) {
    if (len + l.length + 1 > limit) break;
    out.push(l);
    len += l.length + 1;
  }
  return [...out, tail].join('\n');
}

/** Кнопка web_app (не startapp: /api/me принимает start_param за приглашение) */
export function reportButton(appUrl: string, period: Period, lang: Lang) {
  const u = new URL(appUrl);
  u.searchParams.set('view', 'report');
  u.searchParams.set('period', period.kind);
  u.searchParams.set('date', period.start);
  return { text: T[lang].button, web_app: { url: u.toString() } };
}

// ── Отправка ─────────────────────────────────────────────────

export type SendResult = { ok: true } | { ok: false; permanent: boolean; code: string };

export type Sender = (msg: { chat_id: number; text: string; button?: ReturnType<typeof reportButton> }, timeoutMs: number) => Promise<SendResult>;

/**
 * Разбор ответа Telegram: 403 (бот заблокирован / чат не открыт) и 400 (чат не найден) — навсегда;
 * 429, 5xx, сеть — временно, повторим. В error пишем только код — без токена и текста.
 */
export function classify(status: number | 'network'): SendResult {
  if (status === 200) return { ok: true };
  if (status === 'network') return { ok: false, permanent: false, code: 'network' };
  return { ok: false, permanent: status === 403 || status === 400, code: String(status) };
}

export function telegramSender(token: string, fetchImpl: typeof fetch = fetch): Sender {
  return async (msg, timeoutMs) => {
    try {
      const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: msg.chat_id,
          text: msg.text,
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          ...(msg.button ? { reply_markup: { inline_keyboard: [[msg.button]] } } : {}),
        }),
        signal: AbortSignal.timeout(Math.max(1000, timeoutMs)),
      });
      await res.body?.cancel().catch(() => undefined);
      return classify(res.status);
    } catch {
      return classify('network');
    }
  };
}

// ── Запуск по расписанию ─────────────────────────────────────

export interface RunResult {
  mode: ReportsMode;
  kind?: Period['kind'];
  period_start?: string;
  reserved: number;
  sent: number;
  empty: number;
  skipped: number;
  failed: number;
  blocked: number;
  /** не успели за бюджет — дошлёт следующий запуск */
  left: number;
}

export async function runReports(
  sql: Sql,
  o: { now: Date; send: Sender; appUrl?: string; deadline: number; clock?: () => number },
): Promise<RunResult> {
  const clock = o.clock ?? Date.now;
  const mode = reportsMode();
  const res: RunResult = { mode, reserved: 0, sent: 0, empty: 0, skipped: 0, failed: 0, blocked: 0, left: 0 };
  if (mode === 'off') return res; // ни строк, ни вызовов Telegram
  const period = dueReport(o.now);
  res.kind = period.kind;
  res.period_start = period.start;
  const all = mode === 'all';

  // 1. Бронь: одна строка на педагога, у кого есть назначение в группе с включёнными отчётами
  const reserved = await sql`
    insert into report_deliveries (staff_id, kind, period_start)
    select distinct a.user_id, ${period.kind}, ${period.start}::date
      from staff_assignments a join groups g on g.id = a.group_id
     where a.role = 'teacher' and a.subject_id is not null and (${all} or g.reports_enabled)
    on conflict (staff_id, kind, period_start) do nothing`;
  res.reserved = reserved.count;

  // 2. К отправке: новые и временно неудачные
  const todo = await sql<{ id: string; staff_id: string }[]>`
    select id, staff_id from report_deliveries
     where kind = ${period.kind} and period_start = ${period.start}::date
       and (status = 'pending' or (status = 'failed' and attempts < ${MAX_ATTEMPTS}))
     order by created_at, id`;

  for (const row of todo) {
    if (clock() >= o.deadline) {
      res.left++;
      continue;
    }
    // Строка заблокирована (for update skip locked) на всё время сборки и отправки: параллельный запуск
    // её пропустит, а после фиксации увидит итоговый статус. Упадём до фиксации — откат, строка остаётся
    // pending / failed и дошлётся следующим запуском (если Telegram уже принял — педагог получит дубль:
    // «хотя бы один раз», а не «ни разу»).
    const outcome = await sql.begin(async (tx) => {
      const [locked] = await tx`
        select id from report_deliveries
         where id = ${row.id} and (status = 'pending' or (status = 'failed' and attempts < ${MAX_ATTEMPTS}))
         for update skip locked`;
      if (!locked) return null;
      const out = await deliver(tx, row.staff_id, period, all, o, clock);
      await tx`
        update report_deliveries
           set status = ${out.status}, error = ${out.code ?? null}, attempts = attempts + 1,
               sent_at = ${out.status === 'sent' ? new Date(clock()) : null}
         where id = ${row.id}`;
      return out;
    });
    if (outcome) res[outcome.status]++;
  }
  return res;
}

type Outcome = { status: 'sent' | 'empty' | 'skipped' | 'failed' | 'blocked'; code?: string };

async function deliver(
  sql: Tx,
  staffId: string,
  period: Period,
  all: boolean,
  o: { send: Sender; appUrl?: string; deadline: number },
  clock: () => number,
): Promise<Outcome> {
  const [u] = await sql<{ telegram_user_id: string | null; disabled: boolean; write_ok: boolean; ui_language: Lang | null }[]>`
    select telegram_user_id::text, (disabled_at is not null) as disabled, (bot_write_at is not null) as write_ok, ui_language
      from users where id = ${staffId}`;
  // Нет Telegram, отключён или бот не получил права писать (requestWriteAccess, PR 4) — не шлём
  if (!u || !u.telegram_user_id) return { status: 'skipped', code: 'no_telegram' };
  if (u.disabled) return { status: 'skipped', code: 'disabled' };
  if (!u.write_ok) return { status: 'skipped', code: 'no_write_access' };

  const pairs = await sql<{ group_id: string; group_title: string; group_language: Lang; subject_id: string; subject_title: string }[]>`
    select g.id as group_id, g.title as group_title, g.language as group_language,
           a.subject_id, coalesce(s.title, a.subject_id) as subject_title
      from staff_assignments a
      join groups g on g.id = a.group_id
      left join subjects s on s.id = a.subject_id
     where a.user_id = ${staffId} and a.role = 'teacher' and a.subject_id is not null and a.reports_on
       and (${all} or g.reports_enabled)
     order by s.position nulls last, s.title, g.title`;
  if (!pairs.length) return { status: 'skipped', code: 'reports_off' };

  const lang: Lang = u.ui_language ?? (pairs[0].group_language === 'kk' ? 'kk' : 'ru');
  const kkTitles = lang === 'kk' ? await approvedKkTitles(sql) : new Map<string, string>();
  const today = kzDate(new Date(clock()));
  const sections: Section[] = [];
  for (const p of pairs) {
    const report = await buildReport(sql, { groupId: p.group_id, subjectId: p.subject_id, period, today });
    sections.push({ group: p.group_title, subject: p.subject_title, report, lessonTitle: (id) => kkTitles.get(id) });
  }
  const text = formatReport(sections, period, lang);
  if (!text) return { status: 'empty' };

  const r = await o.send(
    { chat_id: Number(u.telegram_user_id), text, button: o.appUrl ? reportButton(o.appUrl, period, lang) : undefined },
    Math.min(10_000, o.deadline - clock()),
  );
  if (r.ok) return { status: 'sent' };
  return { status: r.permanent ? 'blocked' : 'failed', code: r.code };
}

async function approvedKkTitles(sql: Tx): Promise<Map<string, string>> {
  const rows = await sql<{ lesson_id: string; title: string | null }[]>`
    select lesson_id, content->>'title' as title from lesson_translations where language = 'kk' and status = 'approved'`;
  return new Map(rows.filter((r) => r.title).map((r) => [r.lesson_id, r.title as string]));
}
