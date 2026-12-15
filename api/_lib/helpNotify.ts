// «Нужна помощь» → педагогам потока в Telegram сразу (разбор кабинета Эльвиры 12.12, п. 2; до этого обращение
// было видно только в кабинете).
// Кому: куратор потока (у эксперта это автор курса) и педагог потока по предмету урока, то есть те, кто может
// ответить в «Обращениях» (доступ answer). Только не отключённые, с Telegram и с разрешением боту писать
// (users.bot_write_at, кнопка «Подключить»).
// Что: имя, поток, урок и шаг. Текста обращения в Telegram нет, как у тревожных (решение Светланы 02.12):
// он в кабинете, кнопка ведёт на вкладку «Обращения» нужного потока.
// С 22:00 до 8:00 по Казахстану сообщение приходит без звука. Тот же участник снова в течение REPEAT_MS после
// обращения, о котором бот уже сообщил (help_requests.notified_at, 026): второе сообщение не шлём, обращение и так
// видно в кабинете. Если по прошлому сообщение не ушло никому, о следующем сообщаем (замечание Эльвиры 13.12).
// Проверка паузы, отправка и отметка идут под замком участника, в одной транзакции: два нажатия почти разом
// дают одно сообщение (ревью Эльвиры к #189). Второе ждёт, пока первое закончит; если по первому не ушло
// никому, о втором сообщаем (ревью Эльвиры к #193).
// Участник ждёт отправку не дольше SEND_MS, ошибки Telegram ему не показываем: обращение уже сохранено.
// 403: бот больше не может писать, сбрасываем bot_write_at, в кабинете снова «Подключить» (как отчёт и тревожные).
// HELP_ALERTS=off выключает; не задан или другое значение: включено.

import type postgres from 'postgres';
import { edition } from './edition';
import { env } from './env';
import { kzHour } from './notifyWindow';
import { esc, type Sender } from './reportSend';
import { crisisWords } from './terms';

type Sql = postgres.Sql;
type Lang = 'ru' | 'kk';

/** Повторное обращение того же участника в эти 10 минут после сообщённого: без второго сообщения */
export const REPEAT_MS = 10 * 60_000;
/** Сколько участник ждёт Telegram (сообщения педагогам уходят одновременно) */
export const SEND_MS = 4_000;
/** Сколько второе нажатие ждёт, пока первое закончит отправку (дольше SEND_MS с запасом), потом ошибка в лог */
export const LOCK_WAIT_MS = SEND_MS + 2_000;
/** Предохранитель: педагогов одного потока больше не бывает */
const MAX_TO = 10;
const NAME_MAX = 100;
const TITLE_MAX = 150;
const NAME_ERROR_PREFIX = 'Ошибка в ФИО:'; // так help.ts записывает «сообщить об ошибке»: о ней бот не пишет

const T = {
  college: {
    ru: { asks: 'просит помощи', group: 'Группа', lesson: 'Урок', step: 'Шаг',
      where: 'Текст обращения читайте в кабинете, на вкладке «Обращения».', button: 'Открыть обращения' },
    kk: { asks: 'көмек сұрайды', group: 'Топ', lesson: 'Сабақ', step: 'Қадам',
      where: 'Өтініш мәтінін кабинеттен, «Өтініштер» бөлімінен оқыңыз.', button: 'Өтініштерді ашу' },
  },
  expert: {
    ru: { asks: 'просит помощи', group: 'Поток', lesson: 'Урок', step: 'Шаг',
      where: 'Текст обращения читайте в кабинете, на вкладке «Обращения».', button: 'Открыть обращения' },
    kk: { asks: 'көмек сұрайды', group: 'Ағын', lesson: 'Сабақ', step: 'Қадам',
      where: 'Өтініш мәтінін кабинеттен, «Өтініштер» бөлімінен оқыңыз.', button: 'Өтініштерді ашу' },
  },
} as const;

export function helpAlertsOn(): boolean {
  return env('HELP_ALERTS')?.trim().toLowerCase() !== 'off';
}

/** Ночь по Казахстану: с 22:00 до 8:00 без звука */
export const quietHour = (now: Date): boolean => {
  const h = kzHour(now);
  return h >= 22 || h < 8;
};

/** Шаг из текста обращения: участник пишет из шага, app/learn.js ставит в начало «Шаг «…»: » */
export function stepOf(text: string): string | null {
  const m = /^Шаг «(.+?)»: /.exec(text);
  return m ? m[1] : null;
}

const clip = (s: string, n: number) => (Array.from(s).length > n ? `${Array.from(s).slice(0, n - 1).join('')}…` : s);

export interface HelpItem {
  name: string | null;
  group: string | null;
  lesson: string | null;
  step: string | null;
}

/** Текст сообщения педагогу (HTML Telegram): имя, поток, урок и шаг; текста обращения нет */
export function helpText(x: HelpItem, lang: Lang): string {
  const t = T[edition()][lang];
  const name = esc(clip((x.name ?? '').trim() || crisisWords(lang).noName, NAME_MAX));
  const lines = [`🙋 <b>${name}</b> ${t.asks}`];
  if (x.group) lines.push(`${t.group}: ${esc(clip(x.group, TITLE_MAX))}`);
  if (x.lesson) {
    lines.push(`${t.lesson}: ${esc(clip(x.lesson, TITLE_MAX))}`);
    if (x.step) lines.push(`${t.step}: ${esc(clip(x.step, TITLE_MAX))}`);
  }
  lines.push('', t.where);
  return lines.join('\n');
}

/** Кнопка web_app: кабинет открывается на «Обращениях» этого потока (app/teacher.js, ?view=help&group=) */
export function helpButton(appUrl: string, groupId: string | null, lang: Lang) {
  const u = new URL(appUrl);
  u.searchParams.set('view', 'help');
  if (groupId) u.searchParams.set('group', groupId);
  return { text: T[edition()][lang].button, web_app: { url: u.toString() } };
}

export interface HelpNotifyResult {
  /** off: выключено (HELP_ALERTS); repeat: о недавнем обращении того же участника бот уже сообщил; skip: не «нужна помощь» или без потока */
  status: 'off' | 'repeat' | 'skip' | 'done';
  /** кому положено: подключённые педагоги потока */
  to: number;
  sent: number;
  failed: number;
  /** Telegram ответил 403 / «chat not found»: bot_write_at сброшен */
  blocked: number;
}

export async function notifyHelp(sql: Sql, requestId: string, o: { send: Sender; appUrl?: string; now?: Date }): Promise<HelpNotifyResult> {
  const res: HelpNotifyResult = { status: 'done', to: 0, sent: 0, failed: 0, blocked: 0 };
  if (!helpAlertsOn()) return { ...res, status: 'off' };
  const now = o.now ?? new Date();

  const [h] = await sql<{
    user_id: string; group_id: string | null; name: string | null; group_title: string | null;
    lesson_title: string | null; subject_id: string | null; text: string; created_at: Date;
  }[]>`
    select h.user_id, h.group_id, u.full_name as name, g.title as group_title, l.title as lesson_title, l.subject_id, h.text, h.created_at
      from help_requests h
      join users u on u.id = h.user_id
      left join groups g on g.id = h.group_id
      left join lessons l on l.id = h.lesson_id
     where h.id = ${requestId}`;
  if (!h || !h.group_id || h.text.startsWith(NAME_ERROR_PREFIX)) return { ...res, status: 'skip' };
  // Пауза REPEAT_MS: под замком участника ищем обращение, о котором бот уже сообщил. Замок держим до конца
  // отправки: второе нажатие ждёт первое и видит итог. Ушло хотя бы одному: ставим notified_at, от него пауза.
  // Не ушло никому или сбой (откат): отметки нет, о следующем обращении сообщаем.
  // Окно в обе стороны: при двух нажатиях разом второе обращение может прийти сюда раньше первого.
  return await sql.begin(async (tx) => {
    // Функцию убили посреди отправки: Postgres сам снимет замок; ждать первое нажатие дольше LOCK_WAIT_MS не будем
    await tx`set local idle_in_transaction_session_timeout = '60s'`;
    await tx.unsafe(`set local lock_timeout = '${LOCK_WAIT_MS}ms'`);
    await tx`select pg_advisory_xact_lock(hashtext(${'help_notify:' + h.user_id}))`;
    const [busy] = await tx`
      select 1 from help_requests p
       where p.user_id = ${h.user_id} and p.id <> ${requestId} and p.notified_at is not null
         and p.created_at > ${h.created_at}::timestamptz - ${REPEAT_MS / 1000} * interval '1 second'
         and p.created_at < ${h.created_at}::timestamptz + ${REPEAT_MS / 1000} * interval '1 second'
       limit 1`;
    if (busy) return { ...res, status: 'repeat' as const };

    const to = await tx<{ id: string; tg: string; ui_language: string | null }[]>`
      select distinct u.id, u.telegram_user_id::text as tg, u.ui_language
        from staff_assignments a
        join users u on u.id = a.user_id
       where a.group_id = ${h.group_id}
         and (a.role = 'curator' or (a.role = 'teacher' and a.subject_id = ${h.subject_id}))
         and u.disabled_at is null and u.telegram_user_id is not null and u.bot_write_at is not null
         and u.id <> ${h.user_id}
       limit ${MAX_TO}`;
    res.to = to.length;

    const item: HelpItem = { name: h.name, group: h.group_title, lesson: h.lesson_title, step: stepOf(h.text) };
    const silent = quietHour(now);
    const blocked: string[] = [];
    await Promise.all(to.map(async (r) => {
      const lang: Lang = edition() === 'college' && r.ui_language === 'kk' ? 'kk' : 'ru';
      let button: ReturnType<typeof helpButton> | undefined;
      try {
        button = o.appUrl ? helpButton(o.appUrl, h.group_id, lang) : undefined;
      } catch {
        button = undefined; // кривой APP_URL: сообщение уходит без кнопки
      }
      const sent = await o.send({ chat_id: Number(r.tg), text: helpText(item, lang), button, silent }, SEND_MS);
      if (sent.ok) {
        res.sent++;
      } else if (sent.permanent) {
        res.blocked++;
        blocked.push(r.id);
      } else {
        res.failed++;
        console.warn(`help notify: ${sent.code}`);
      }
    }));
    // 403: бот больше не может писать. now() здесь означает начало транзакции: «Подключить», нажатое во время отправки, не затираем
    for (const id of blocked) await tx`update users set bot_write_at = null where id = ${id} and bot_write_at < now()`;
    if (res.sent > 0) await tx`update help_requests set notified_at = now() where id = ${requestId}`;
    return res;
  });
}
