// Тревожный вопрос тьютору → куратору группы студента в Telegram (#88, docs/teacher-report.md, разд. 5а).
// Тьютор помечает обмен в журнале (ai_messages.reply_kind = 'crisis'); куратор раньше этого нигде не видел.
// Решение Светы 02.12 (вариант по умолчанию, уточнить у колледжа при сдаче): куратору — факт обмена: ФИО студента,
// группа, дата и время; текста вопроса нет (сервер его не выбирает: у распознанного сервером в журнале и нет —
// question = distress:<режим>, у помеченного ИИ — вопрос после фильтра ПД, для педагога). По умолчанию утром —
// «уважать личное время куратора»; окно «Когда присылать» куратор задаёт сам (users.notify_crisis_*, #97).
//
// Как отчёт (reportSend.ts): будильник раз в час → бронь строк crisis_alerts одной вставкой (on conflict do nothing)
// → по куратору в его окно одно сообщение на всё накопленное → статус. Повторный запуск второй раз не шлёт;
// временная ошибка — повтор до MAX_ATTEMPTS. Студенту ничего не ждёт: тьютор отвечает ему сразу (crisisText).
//
// CRISIS_ALERTS=off — выключить (экстренно); не задан или on — включено. Опечатка — включено и предупреждение
// в лог: это мера безопасности, ошибка в выключателе не должна её молча выключать (у отчёта — наоборот).

import type postgres from 'postgres';
import { env } from './env';
import { tutorMode } from './tutorAccess';
import { DEFAULT_CRISIS_WINDOW, inWindow, kzHour, windowOf } from './notifyWindow';
import { esc, MAX_ATTEMPTS, MIN_ROW_MS, SEND_TIMEOUT_MS, TG_LIMIT, type Sender } from './reportSend';

type Sql = postgres.Sql;
type Tx = postgres.TransactionSql;
export type Lang = 'ru' | 'kk';
export type CrisisMode = 'on' | 'off';

/** Бронируем тревожные обмены не старше этого: куратор — в окно не позже чем через сутки; запас — на сбои будильника */
export const LOOKBACK_MS = 3 * 86_400_000;
/** Куратор не подключил бота за неделю — строку закрываем (expired): неделю спустя «свяжитесь» уже не помощь */
export const EXPIRE_MS = 7 * 86_400_000;
/** Строк куратора за одну транзакцию; не влезло в сообщение — следующей транзакцией того же запуска */
const BATCH = 100;
/** Сообщений одному куратору за запуск — предохранитель от бесконечного цикла */
const MAX_MESSAGES = 5;
const NAME_MAX = 100;
const GROUPS_MAX = 150;

let warned: string | undefined;

export function crisisMode(): CrisisMode {
  const raw = env('CRISIS_ALERTS');
  if (raw === undefined) return 'on';
  const v = raw.trim().toLowerCase();
  if (v === 'off' || v === 'on') return v;
  if (warned !== raw) {
    warned = raw;
    console.warn(`CRISIS_ALERTS: неизвестное значение (${raw.length} симв.) — уведомления включены (ожидается on | off)`);
  }
  return 'on';
}

// ── Текст сообщения (без базы и без бота) ────────────────────

const T = {
  ru: {
    title: (n: number) => (n > 1 ? 'Тревожные вопросы тьютору' : 'Тревожный вопрос тьютору'),
    at: (d: string, t: string) => `${d} в ${t}`,
    more: (n: number, last: string) => `, всего ${n}, последний ${last}`,
    noName: 'Студент без ФИО',
    footer: 'Текста вопроса нет. Тьютор ответил бережно и посоветовал обратиться к куратору или близким. Свяжитесь со студентом.',
    cut: '…остальные — следующим сообщением',
  },
  kk: {
    title: (n: number) => (n > 1 ? 'Тьюторға алаңдатарлық сұрақтар' : 'Тьюторға алаңдатарлық сұрақ'),
    at: (d: string, t: string) => `${d}, ${t}`,
    more: (n: number, last: string) => `, барлығы ${n}, соңғысы ${last}`,
    noName: 'Аты-жөні жоқ студент',
    footer: 'Сұрақ мәтіні жоқ. Тьютор жұмсақ жауап беріп, кураторға немесе жақындарына жүгінуге кеңес берді. Студентпен байланысыңыз.',
    cut: '…қалғандары — келесі хабарламада',
  },
} as const;

export interface CrisisItem {
  student_id: string;
  name: string | null;
  groups: string | null;
  first: Date;
  last: Date;
  count: number;
}

const KZ = 5 * 3_600_000;
const kz = (d: Date) => new Date(d.getTime() + KZ).toISOString();
const ddmm = (d: Date) => `${kz(d).slice(8, 10)}.${kz(d).slice(5, 7)}`;
const hhmm = (d: Date) => kz(d).slice(11, 16);
const clipText = (s: string, n: number) => (Array.from(s).length > n ? `${Array.from(s).slice(0, n - 1).join('')}…` : s);

/** Строка одного студента: ФИО (группы) — дата и время; несколько обменов — сколько и когда последний */
export function crisisLine(x: CrisisItem, lang: Lang): string {
  const t = T[lang];
  const name = `<b>${esc(clipText((x.name ?? '').trim() || t.noName, NAME_MAX))}</b>`;
  const groups = x.groups ? ` (${esc(clipText(x.groups, GROUPS_MAX))})` : '';
  const last = ddmm(x.last) === ddmm(x.first) ? hhmm(x.last) : t.at(ddmm(x.last), hhmm(x.last));
  return `${name}${groups} — ${t.at(ddmm(x.first), hhmm(x.first))}${x.count > 1 ? t.more(x.count, last) : ''}`;
}

/**
 * Текст сообщения и сколько студентов в него вошло (по порядку списка). Не влезло в TG_LIMIT — режем по студентам:
 * остальные останутся pending и уйдут следующим сообщением того же запуска.
 */
export function formatCrisis(items: CrisisItem[], lang: Lang, limit = TG_LIMIT): { text: string; used: number } {
  const t = T[lang];
  const lines = items.map((x) => crisisLine(x, lang));
  const head = `⚠️ <b>${t.title(items.length)}</b>`;
  const foot = ['', t.footer];
  const full = [head, ...lines, ...foot].join('\n');
  if (full.length <= limit) return { text: full, used: items.length };
  const out: string[] = [];
  let len = head.length + foot.join('\n').length + t.cut.length + 3;
  for (const l of lines) {
    if (out.length && len + l.length + 1 > limit) break;
    out.push(l);
    len += l.length + 1;
  }
  return { text: [head, ...out, ...(out.length < items.length ? [t.cut] : []), ...foot].join('\n'), used: out.length };
}

// ── Запуск по расписанию ─────────────────────────────────────

export interface CrisisResult {
  mode: CrisisMode;
  /** новых строк «обмен × куратор» */
  reserved: number;
  /** сообщений кураторам */
  sent: number;
  /** закрыто без отправки: сотрудник отключён, куратора сняли с группы студента */
  skipped: number;
  failed: number;
  /** Telegram ответил 403 — «не подключён», строки ждут переподключения */
  blocked: number;
  /** нет Telegram или бот не получил права писать — строки ждут «Подключить» (до EXPIRE_MS) */
  not_connected: number;
  /** ждали «Подключить» дольше EXPIRE_MS — закрыты */
  expired: number;
  /** не успели за бюджет — дошлёт следующий запуск */
  left: number;
  /** вне окна «Когда присылать» куратора — уйдут в начале окна */
  waiting: number;
  /** тревожных обменов за LOOKBACK_MS, у чьих групп нет куратора — никто не узнает (только число) */
  no_curator: number;
}

class OutOfTime extends Error {}

// not_connected / blocked — строки остаются pending (ждут «Подключить»); skipped — закрыты (отключён, не его студент)
type Outcome = { status: 'sent' | 'skipped' | 'failed' | 'blocked' | 'not_connected'; code?: string };

export async function runCrisisAlerts(
  sql: Sql,
  o: { now: Date; send: Sender; deadline: number; clock?: () => number },
): Promise<CrisisResult> {
  const clock = o.clock ?? Date.now;
  const mode = crisisMode();
  const res: CrisisResult = { mode, reserved: 0, sent: 0, skipped: 0, failed: 0, blocked: 0, not_connected: 0, expired: 0, left: 0, waiting: 0, no_curator: 0 };
  if (mode === 'off') return res;
  const since = new Date(o.now.getTime() - LOOKBACK_MS);

  // 1. Бронь: тревожный обмен студента (не прогон проверки ИИ) × куратор каждой его группы
  const reserved = await sql`
    insert into crisis_alerts (message_id, curator_id)
    select distinct m.id, a.user_id
      from ai_messages m
      join group_members gm on gm.user_id = m.user_id and gm.role = 'student'
      join staff_assignments a on a.group_id = gm.group_id and a.role = 'curator'
      join users cu on cu.id = a.user_id and cu.disabled_at is null
     where m.reply_kind = 'crisis' and m.run_id is null
       and m.created_at > ${since} and m.created_at <= ${o.now}
    on conflict (message_id, curator_id) do nothing`;
  res.reserved = reserved.count;

  // Не ушло за неделю от самого обмена (ждали «Подключить» или сбои) — закрываем: «свяжитесь» уже не помощь
  const expired = await sql`
    update crisis_alerts c set status = 'skipped', error = 'expired'
      from ai_messages m
     where m.id = c.message_id and m.created_at < ${new Date(o.now.getTime() - EXPIRE_MS)}
       and (c.status = 'pending' or (c.status = 'failed' and c.attempts < ${MAX_ATTEMPTS}))`;
  res.expired = expired.count;

  const [orphans] = await sql<{ n: number }[]>`
    select count(*)::int as n from ai_messages m
     where m.reply_kind = 'crisis' and m.run_id is null
       and m.created_at > ${since} and m.created_at <= ${o.now}
       and not exists (select 1 from group_members gm join staff_assignments a on a.group_id = gm.group_id and a.role = 'curator'
                          join users cu on cu.id = a.user_id and cu.disabled_at is null
                        where gm.user_id = m.user_id and gm.role = 'student')`;
  res.no_curator = orphans?.n ?? 0;
  if (res.no_curator) console.warn(`crisis alerts: ${res.no_curator} без куратора в группе`);

  // 2. Кураторы с неотправленным: подключённые — первыми (неподключённые не съедают бюджет), среди них давнее — первым
  const todo = await sql<{ curator_id: string; wfrom: number | null; wto: number | null; reachable: boolean }[]>`
    select c.curator_id, u.notify_crisis_from as wfrom, u.notify_crisis_to as wto,
           (u.telegram_user_id is not null and u.bot_write_at is not null) as reachable
      from crisis_alerts c join users u on u.id = c.curator_id
     where c.status = 'pending' or (c.status = 'failed' and c.attempts < ${MAX_ATTEMPTS})
     group by c.curator_id, u.notify_crisis_from, u.notify_crisis_to, u.telegram_user_id, u.bot_write_at
     order by (u.telegram_user_id is not null and u.bot_write_at is not null) desc, min(c.created_at), c.curator_id`;

  for (const row of todo) {
    // Некуда писать — строки ждут «Подключить» (до EXPIRE_MS), без транзакции и без попыток
    if (!row.reachable) {
      res.not_connected++;
      continue;
    }
    // Тревожное — сразу, если сейчас окно куратора (не «с начала окна», как отчёт); вне окна копится до его начала
    if (!inWindow(kzHour(o.now), windowOf(row.wfrom, row.wto, DEFAULT_CRISIS_WINDOW))) {
      res.waiting++;
      continue;
    }
    for (let i = 0; i < MAX_MESSAGES; i++) {
      if (o.deadline - clock() < MIN_ROW_MS) {
        res.left++;
        break;
      }
      let outcome: Outcome | null;
      try {
        outcome = await sql.begin(async (tx) => {
          await tx`set local idle_in_transaction_session_timeout = '60s'`;
          // давние обмены — первыми (по времени обмена, не брони: у одной брони время одно)
          const locked = await tx<Locked[]>`
            select c.id, c.message_id, m.user_id as student_id
              from crisis_alerts c join ai_messages m on m.id = c.message_id
             where c.curator_id = ${row.curator_id} and (c.status = 'pending' or (c.status = 'failed' and c.attempts < ${MAX_ATTEMPTS}))
             order by m.created_at, c.id
             limit ${BATCH}
             for update of c skip locked`;
          if (!locked.length) return null;
          // Куратора сняли с группы или студента перевели после брони — ему уже не шлём (ФИО — только своему куратору)
          const mine = new Set(
            (await tx<{ user_id: string }[]>`
              select distinct gm.user_id from group_members gm
                join staff_assignments a on a.group_id = gm.group_id and a.role = 'curator' and a.user_id = ${row.curator_id}
               where gm.role = 'student' and gm.user_id in ${tx(locked.map((r) => r.student_id))}`).map((r) => r.user_id),
          );
          const gone = locked.filter((r) => !mine.has(r.student_id)).map((r) => r.id);
          if (gone.length) {
            await tx`update crisis_alerts set status = 'skipped', error = 'not_curator', attempts = attempts + 1 where id in ${tx(gone)}`;
          }
          const rest = locked.filter((r) => mine.has(r.student_id));
          if (!rest.length) return { status: 'skipped', code: 'not_curator' } as Outcome;

          const { out, ids } = await deliver(tx, row.curator_id, rest, o, clock);
          if (out.status === 'not_connected' || out.status === 'blocked') {
            // Некуда писать (нет Telegram, нет права, 403) — строки ждут «Подключить», а не закрываются: подключится —
            // получит в своё окно; не подключится за EXPIRE_MS — «expired». В кабинете — «ждут отправки: N».
            await tx`update crisis_alerts set status = 'pending', error = ${out.code ?? null} where id in ${tx(ids)}`;
            if (out.status === 'blocked') {
              await tx`update users set bot_write_at = null where id = ${row.curator_id} and bot_write_at < now()`;
            }
            return out;
          }
          await tx`
            update crisis_alerts
               set status = ${out.status}, error = ${out.code ?? null}, attempts = attempts + 1,
                   sent_at = ${out.status === 'sent' ? new Date(clock()) : null}
             where id in ${tx(ids)}`;
          return out;
        });
      } catch (e) {
        if (e instanceof OutOfTime) {
          res.left++;
          break;
        }
        // Сбой на одном кураторе не останавливает остальных; строки — failed / internal, после MAX_ATTEMPTS выходят
        console.error('crisis alert failed', row.curator_id, e instanceof Error ? e.name : 'error');
        await sql`
          update crisis_alerts set status = 'failed', error = 'internal', attempts = attempts + 1
           where id in (select id from crisis_alerts
                         where curator_id = ${row.curator_id}
                           and (status = 'pending' or (status = 'failed' and attempts < ${MAX_ATTEMPTS}))
                         for update skip locked)`;
        res.failed++;
        break;
      }
      if (!outcome) break; // всё отправлено (или строки держит параллельный запуск)
      res[outcome.status]++;
      // дальше — только если ушло сообщение или были лишь чужие строки; ошибка / некуда писать — до следующего запуска
      if (outcome.status !== 'sent' && !(outcome.status === 'skipped' && outcome.code === 'not_curator')) break;
    }
  }
  return res;
}

type Locked = { id: string; message_id: string; student_id: string };

async function deliver(
  sql: Tx,
  curatorId: string,
  locked: Locked[],
  o: { send: Sender; deadline: number },
  clock: () => number,
): Promise<{ out: Outcome; ids: string[] }> {
  const all = locked.map((r) => r.id);
  const [u] = await sql<{ telegram_user_id: string | null; disabled: boolean; write_ok: boolean; lang: Lang }[]>`
    select telegram_user_id::text, (disabled_at is not null) as disabled, (bot_write_at is not null) as write_ok,
           coalesce(ui_language,
                    (select g.language from staff_assignments a join groups g on g.id = a.group_id
                      where a.user_id = u.id and a.role = 'curator' order by g.title limit 1), 'ru') as lang
      from users u where id = ${curatorId}`;
  // Нет Telegram, отключён или бот не получил права писать — некуда; в кабинете — «Подключить» (вкладка «Обращения»)
  if (!u || !u.telegram_user_id) return { out: { status: 'not_connected', code: 'no_telegram' }, ids: all };
  if (u.disabled) return { out: { status: 'skipped', code: 'disabled' }, ids: all };
  if (!u.write_ok) return { out: { status: 'not_connected', code: 'no_write_access' }, ids: all };

  // По студенту: его группы, где этот сотрудник — куратор; первый и последний обмен
  const items = await sql<CrisisItem[]>`
    select s.id as student_id, s.full_name as name,
           (select string_agg(g.title, ', ' order by g.title)
              from group_members gm join groups g on g.id = gm.group_id
             where gm.user_id = s.id and gm.role = 'student'
               and exists (select 1 from staff_assignments a where a.group_id = g.id and a.user_id = ${curatorId} and a.role = 'curator')) as groups,
           min(m.created_at) as first, max(m.created_at) as last, count(*)::int as count
      from ai_messages m join users s on s.id = m.user_id
     where m.id in ${sql(locked.map((r) => r.message_id))}
     group by s.id, s.full_name
     order by min(m.created_at), s.id`;
  const lang: Lang = u.lang === 'kk' ? 'kk' : 'ru';
  const { text, used } = formatCrisis(items, lang);
  const included = new Set(items.slice(0, used).map((x) => x.student_id));
  const ids = locked.filter((r) => included.has(r.student_id)).map((r) => r.id);

  if (o.deadline - clock() < SEND_TIMEOUT_MS) throw new OutOfTime();
  const r = await o.send({ chat_id: Number(u.telegram_user_id), text }, SEND_TIMEOUT_MS);
  if (r.ok) return { out: { status: 'sent' }, ids };
  // Ошибка отправки — на все взятые строки: одна попытка на всё, что сейчас положено куратору
  return { out: { status: r.permanent ? 'blocked' : 'failed', code: r.code }, ids: all };
}

// ── Кто не получит (ревью Эльвиры #104, решение Светы 03.12) ──
// Куратор не подключил бота или в группе нет куратора — тревожный вопрос не узнает никто. Администратору колледжа —
// список: кураторы групп с тьютором без Telegram / без права писать (и сколько тревожных их ждёт) и группы с тьютором
// без действующего куратора (и сколько тревожных было за неделю). Имён студентов здесь нет — только сотрудники и группы.

export interface CrisisCoverage {
  mode: CrisisMode | 'tutor_off';
  curators: { id: string; name: string | null; groups: string[]; waiting: number; reason: 'no_telegram' | 'no_write_access' }[];
  groups: { id: string; title: string; crises: number }[];
}

export async function crisisCoverage(sql: Sql, now = new Date()): Promise<CrisisCoverage> {
  const mode = crisisMode();
  const tutor = tutorMode();
  if (mode === 'off') return { mode, curators: [], groups: [] };
  if (tutor === 'off') return { mode: 'tutor_off', curators: [], groups: [] };
  const all = tutor === 'all';
  const curators = await sql<{ id: string; name: string | null; groups: string[]; waiting: number; no_telegram: boolean }[]>`
    select u.id, u.full_name as name, (u.telegram_user_id is null) as no_telegram,
           array_agg(distinct g.title order by g.title) as groups,
           (select count(*)::int from crisis_alerts c where c.curator_id = u.id
              and (c.status = 'pending' or (c.status = 'failed' and c.attempts < ${MAX_ATTEMPTS}))) as waiting
      from staff_assignments a join users u on u.id = a.user_id join groups g on g.id = a.group_id
     where a.role = 'curator' and u.disabled_at is null and (u.telegram_user_id is null or u.bot_write_at is null)
       and (${all} or g.tutor_enabled)
     group by u.id
     order by waiting desc, u.full_name nulls last, u.id`;
  const groups = await sql<{ id: string; title: string; crises: number }[]>`
    select g.id, g.title,
           (select count(*)::int from ai_messages m join group_members gm on gm.user_id = m.user_id and gm.role = 'student'
             where gm.group_id = g.id and m.reply_kind = 'crisis' and m.run_id is null
               and m.created_at > ${new Date(now.getTime() - EXPIRE_MS)} and m.created_at <= ${now}) as crises
      from groups g
     where (${all} or g.tutor_enabled)
       and not exists (select 1 from staff_assignments a join users u on u.id = a.user_id
                        where a.group_id = g.id and a.role = 'curator' and u.disabled_at is null)
     order by g.title`;
  return {
    mode,
    curators: curators.map(({ no_telegram, ...c }) => ({ ...c, reason: no_telegram ? 'no_telegram' : 'no_write_access' })),
    groups,
  };
}
