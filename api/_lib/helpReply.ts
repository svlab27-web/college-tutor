// Ответ педагога на обращение «Нужна помощь» → участнику в Telegram от бота курса (разбор кабинета 12.12, п. 3).
// Отправка из кабинета: POST /api/curator/help/:id/reply (routes/curator.ts). Ответ сохраняем (help_replies, 025)
// только после того, как Telegram принял сообщение, и отмечаем обращение решённым.
// В сообщении: кто ответил, урок и шаг, вопрос участника (его собственный текст, в его же чат), ответ и как спросить
// ещё. Кнопка открывает приложение (APP_URL).

import { edition } from './edition';
import { stepOf } from './helpNotify';
import { esc } from './reportSend';

type Lang = 'ru' | 'kk';

export const REPLY_MAX = 1000;
/** Сколько участник ждёт Telegram при ответе из кабинета */
export const REPLY_SEND_MS = 10_000;
const QUESTION_MAX = 300;
const TITLE_MAX = 150;

const T = {
  college: {
    ru: { title: 'Куратор ответил на ваш вопрос', lesson: 'Урок', step: 'Шаг', question: 'Ваш вопрос',
      more: 'Остались вопросы? Нажмите «Нужна помощь» в уроке.', button: 'Открыть уроки' },
    kk: { title: 'Куратор сұрағыңызға жауап берді', lesson: 'Сабақ', step: 'Қадам', question: 'Сіздің сұрағыңыз',
      more: 'Сұрақтарыңыз қалды ма? Сабақта «Көмек керек» батырмасын басыңыз.', button: 'Сабақтарды ашу' },
  },
  expert: {
    ru: { title: 'Автор курса ответил на ваш вопрос', lesson: 'Урок', step: 'Шаг', question: 'Ваш вопрос',
      more: 'Остались вопросы? Нажмите «Нужна помощь» в уроке.', button: 'Открыть курс' },
    kk: { title: 'Курс авторы сұрағыңызға жауап берді', lesson: 'Сабақ', step: 'Қадам', question: 'Сіздің сұрағыңыз',
      more: 'Сұрақтарыңыз қалды ма? Сабақта «Көмек керек» батырмасын басыңыз.', button: 'Курсты ашу' },
  },
} as const;

const clip = (s: string, n: number) => (Array.from(s).length > n ? `${Array.from(s).slice(0, n - 1).join('')}…` : s);

export interface ReplyItem {
  lesson: string | null;
  /** текст обращения как в help_requests: «Шаг «…»: вопрос» или просто вопрос */
  question: string;
  answer: string;
}

/** Текст сообщения участнику (HTML Telegram) */
export function replyText(x: ReplyItem, lang: Lang): string {
  const t = T[edition()][lang];
  const step = stepOf(x.question);
  const q = (step ? x.question.replace(/^Шаг «.+?»: /, '') : x.question).trim();
  const lines = [`💬 <b>${t.title}</b>`];
  if (x.lesson) lines.push(`${t.lesson}: ${esc(clip(x.lesson, TITLE_MAX))}`);
  if (step) lines.push(`${t.step}: ${esc(clip(step, TITLE_MAX))}`);
  if (q) lines.push(`${t.question}: «${esc(clip(q, QUESTION_MAX))}»`);
  lines.push('', esc(x.answer), '', t.more);
  return lines.join('\n');
}

/** Кнопка web_app: приложение участника. Кривой адрес даёт исключение, вызывающий шлёт без кнопки */
export function replyButton(appUrl: string, lang: Lang) {
  return { text: T[edition()][lang].button, web_app: { url: new URL(appUrl).toString() } };
}
