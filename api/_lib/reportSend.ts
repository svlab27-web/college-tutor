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
import { isExpert } from './edition';
import { env } from './env';
import { kzDate } from './profile';
import { mayDeliver, windowOf } from './notifyWindow';
import { buildReport, dueReport, lastWeekReport, periodOf, type Period, type ReportKind, type Report } from './report';

type Sql = postgres.Sql;
type Tx = postgres.Sql | postgres.TransactionSql;
export type Lang = 'ru' | 'kk';
export type ReportsMode = 'off' | 'groups' | 'all';

/** После стольких неудачных попыток строку больше не трогаем (остаётся failed) */
export const MAX_ATTEMPTS = 5;
/** Таймаут одной отправки в Telegram — не сжимаем: короткий таймаут = «Telegram принял, ответ не дошёл» = дубль */
export const SEND_TIMEOUT_MS = 10_000;
/** Строку начинаем, только если до конца бюджета не меньше этого: сборка отчёта + полный таймаут отправки */
export const MIN_ROW_MS = 12_000;

/** Не хватило времени перед отправкой — строку не трогаем (откат), дошлёт следующий запуск */
class OutOfTime extends Error {}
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
    sameText: 'одинаковые ответы словом не из частых ошибок урока',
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
    sameText: 'сабақтың жиі қателерінде жоқ бірдей сөзбен жауаптар',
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
    const answer = m.answer_hidden ? t.sameText : `«${esc(m.answer)}»`;
    out.push(`${t.mass}: «${lesson(m.lesson_id, m.lesson)}», ${t.step} «${esc(m.step)}» — ${answer}, ${t.of(m.students, m.answered)}${fb}`);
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

/** silent: без звука (disable_notification): обращение ночью, helpNotify.ts */
export type Sender = (msg: { chat_id: number; text: string; button?: { text: string; web_app: { url: string } }; silent?: boolean }, timeoutMs: number) => Promise<SendResult>;

/**
 * Разбор ответа Telegram: 403 (бот заблокирован / чат не открыт) и 400 «chat not found» — навсегда (blocked);
 * другой 400 — ошибка в нашем запросе (например, разметка): failed с кодом 400_request, повторим до MAX_ATTEMPTS
 * и увидим в error; 429, 5xx, сеть — временно, повторим. В error пишем только код — без токена и текста.
 */
export function classify(status: number | 'network', description = ''): SendResult {
  if (status === 200) return { ok: true };
  if (status === 'network') return { ok: false, permanent: false, code: 'network' };
  if (status === 400) {
    return /chat not found|user not found|peer_id_invalid/i.test(description)
      ? { ok: false, permanent: true, code: '400' }
      : { ok: false, permanent: false, code: '400_request' };
  }
  return { ok: false, permanent: status === 403, code: String(status) };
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
          ...(msg.silent ? { disable_notification: true } : {}),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 400) {
        const body = (await res.json().catch(() => ({}))) as { description?: unknown };
        return classify(400, typeof body.description === 'string' ? body.description : '');
      }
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
  /** вне окна «Когда присылать» сотрудника — уйдут в начале окна (#97) */
  waiting: number;
}

export async function runReports(
  sql: Sql,
  o: { now: Date; send: Sender; appUrl?: string; deadline: number; clock?: () => number },
): Promise<RunResult> {
  const clock = o.clock ?? Date.now;
  const mode = reportsMode();
  const res: RunResult = { mode, reserved: 0, sent: 0, empty: 0, skipped: 0, failed: 0, blocked: 0, left: 0, waiting: 0 };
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

  // 2. К отправке: новые и временно неудачные — за этот отчёт, за прошлый дневной (у узкого окна одна попытка
  //    в день: сорвалась — дошлём в окно следующего дня) и недельный, пока идёт неделя (понедельник мог выпасть
  //    из окна или сорваться). Окно «Когда присылать» (#97): вне окна или до его начала строка ждёт.
  const week = lastWeekReport(o.now);
  const prev = dueReport(new Date(o.now.getTime() - 86_400_000));
  const prevDay = prev.kind === 'day' ? prev.start : null; // во вторник «вчера» — понедельник: там недельный
  const todo = await sql<{ id: string; staff_id: string; kind: ReportKind; period_start: string; wfrom: number | null; wto: number | null }[]>`
    select d.id, d.staff_id, d.kind, d.period_start::text as period_start,
           u.notify_report_from as wfrom, u.notify_report_to as wto
      from report_deliveries d join users u on u.id = d.staff_id
     where ((d.kind = ${period.kind} and d.period_start = ${period.start}::date)
            or (d.kind = 'day' and d.period_start = ${prevDay}::date)
            or (d.kind = 'week' and d.period_start = ${week.start}::date))
       and (d.status = 'pending' or (d.status = 'failed' and d.attempts < ${MAX_ATTEMPTS}))
     order by d.created_at, d.id`;

  for (const row of todo) {
    const rowPeriod = periodOf(row.kind, row.period_start);
    if (!mayDeliver(o.now, windowOf(row.wfrom, row.wto), rowPeriod.to.getTime())) {
      res.waiting++;
      continue;
    }
    if (o.deadline - clock() < MIN_ROW_MS) {
      res.left++;
      continue;
    }
    // Строка заблокирована (for update skip locked) на всё время сборки и отправки: параллельный запуск
    // её пропустит, а после фиксации увидит итоговый статус. Упадём до фиксации — откат, строка остаётся
    // pending / failed; ошибку записываем ниже отдельным запросом (если Telegram уже принял — педагог может
    // получить дубль: «хотя бы один раз», а не «ни разу»).
    let outcome: Outcome | null;
    try {
      outcome = await sql.begin(async (tx) => {
        // Функцию убили посреди транзакции — Postgres сам снимет блокировку строки
        await tx`set local idle_in_transaction_session_timeout = '60s'`;
        const [locked] = await tx`
          select id from report_deliveries
           where id = ${row.id} and (status = 'pending' or (status = 'failed' and attempts < ${MAX_ATTEMPTS}))
           for update skip locked`;
        if (!locked) return null;
        const out = await deliver(tx, row.staff_id, rowPeriod, all, o, clock);
        await tx`
          update report_deliveries
             set status = ${out.status}, error = ${out.code ?? null}, attempts = attempts + 1,
                 sent_at = ${out.status === 'sent' ? new Date(clock()) : null}
           where id = ${row.id}`;
        // Telegram ответил «писать нельзя» — права больше нет: кабинет покажет «Подключить» (PR 4)
        // now() — начало этой транзакции (до отправки): «Подключить», нажатое во время отправки, не затираем
        if (out.status === 'blocked') {
          await tx`update users set bot_write_at = null where id = ${row.staff_id} and bot_write_at < now()`;
        }
        return out;
      });
    } catch (e) {
      if (e instanceof OutOfTime) {
        res.left++;
        continue;
      }
      // Сбой на одной строке (база, сборка отчёта, кривой APP_URL) не должен останавливать остальных педагогов:
      // отдельным запросом — failed / internal / attempts + 1, после MAX_ATTEMPTS строка выходит из очереди.
      // skip locked: если сбой общий (пулер), а строку сейчас шлёт параллельный запуск — её не трогаем
      console.error('report delivery failed', row.id, e instanceof Error ? e.name : 'error');
      await sql`
        update report_deliveries set status = 'failed', error = 'internal', attempts = attempts + 1
         where id = (select id from report_deliveries
                      where id = ${row.id} and (status = 'pending' or (status = 'failed' and attempts < ${MAX_ATTEMPTS}))
                      for update skip locked)`;
      res.failed++;
      continue;
    }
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

  const pairs = await sql<{ group_id: string; group_title: string; group_language: Lang; subject_id: string; subject_title: string; subject_title_kk: string | null }[]>`
    select g.id as group_id, g.title as group_title, g.language as group_language,
           a.subject_id, coalesce(s.title, a.subject_id) as subject_title, s.title_kk as subject_title_kk
      from staff_assignments a
      join groups g on g.id = a.group_id
      left join subjects s on s.id = a.subject_id
     where a.user_id = ${staffId} and a.role = 'teacher' and a.subject_id is not null and a.reports_on
       and (${all} or g.reports_enabled)
     order by s.position nulls last, s.title, g.title`;
  if (!pairs.length) return { status: 'skipped', code: 'reports_off' };

  const lang: Lang = isExpert() ? 'ru' : (u.ui_language ?? (pairs[0].group_language === 'kk' ? 'kk' : 'ru')); // Эксперт — только русский (решение Светланы 04.12)
  const kkTitles = lang === 'kk' ? await approvedKkTitles(sql) : new Map<string, string>();
  const today = kzDate(new Date(clock()));
  const sections: Section[] = [];
  for (const p of pairs) {
    const report = await buildReport(sql, { groupId: p.group_id, subjectId: p.subject_id, period, today });
    sections.push({ group: p.group_title, subject: (lang === 'kk' ? p.subject_title_kk : null) ?? p.subject_title, report, lessonTitle: (id) => kkTitles.get(id) });
  }
  const text = formatReport(sections, period, lang);
  if (!text) return { status: 'empty' };

  const button = o.appUrl ? reportButton(o.appUrl, period, lang) : undefined;
  // Сборка затянулась — не шлём с урезанным таймаутом (дубль), отдаём строку следующему запуску
  if (o.deadline - clock() < SEND_TIMEOUT_MS) throw new OutOfTime();
  const r = await o.send({ chat_id: Number(u.telegram_user_id), text, button }, SEND_TIMEOUT_MS);
  if (r.ok) return { status: 'sent' };
  return { status: r.permanent ? 'blocked' : 'failed', code: r.code };
}

async function approvedKkTitles(sql: Tx): Promise<Map<string, string>> {
  const rows = await sql<{ lesson_id: string; title: string | null }[]>`
    select lesson_id, content->>'title' as title from lesson_translations where language = 'kk' and status = 'approved'`;
  return new Map(rows.filter((r) => r.title).map((r) => [r.lesson_id, r.title as string]));
}
