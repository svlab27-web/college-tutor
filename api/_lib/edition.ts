// Режим установки (#108, решение Светы 04.12): один код — два продукта.
//   EDITION=college — тьютор для колледжа: группы, кураторы, методист, план семестра (по умолчанию, всё как было);
//   EDITION=expert  — онлайн-школа эксперта: потоки, автор курса; колледжское скрыто (docs/edition.md).
//   не задан — college; любое другое значение (опечатка) — college и предупреждение в лог: прод колледжа
//   не должен сменить режим из-за ошибки в настройке.
// Режим читаем только здесь: когда появится общий сервер на много школ (#92), источник сменится в одном месте —
// на поле школы в базе (ревью Эльвиры 63038).
// SCHOOL_NAME — название школы эксперта (бренд вместо «Мой колледж»); в college не используется.

import { env } from './env';

export type Edition = 'college' | 'expert';

let warned: string | undefined;

export function edition(): Edition {
  const raw = env('EDITION');
  if (raw === undefined) return 'college';
  const v = raw.toLowerCase();
  if (v === 'college' || v === 'expert') return v;
  if (warned !== raw) {
    warned = raw;
    // само значение не пишем: если по ошибке вставили ключ, он не попадёт в лог
    console.warn(`EDITION: неизвестное значение (${raw.length} симв.) — режим college (ожидается college | expert)`);
  }
  return 'college';
}

export const isExpert = (): boolean => edition() === 'expert';

/** Название продукта для людей: «Мой колледж» или название школы эксперта (до 60 знаков, одной строкой). */
export function brand(): string {
  if (!isExpert()) return 'Мой колледж';
  const name = (env('SCHOOL_NAME') ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim(); // попадает в разметку экранов — без тегов
  return name ? Array.from(name).slice(0, 60).join('') : 'Онлайн-школа';
}

/** Что отдаём фронту: режим и название — в /api/me и /api/curator/groups. demo_skip — стрелка «→» для показа курса
 *  (TUTOR_DEMO_SKIP=1, только стенд): на следующий уровень без ответа, прогресс не пишется. */
export const editionInfo = () => ({
  edition: edition(),
  school_name: brand(),
  ...(courseInfoUrl() ? { course_url: courseInfoUrl() } : {}),
  ...(env('TUTOR_DEMO_SKIP') === '1' ? { demo_skip: true } : {}),
});

/** Страница курса (лендинг с оплатой) для экрана «без доступа» — COURSE_INFO_URL, только https и только у эксперта.
 *  Внутри Telegram цен и «Оплатить» нет — кнопка «Подробнее о курсе» ведёт на страницу (решение 25.11, правила Telegram). */
export function courseInfoUrl(): string | undefined {
  const u = env('COURSE_INFO_URL');
  if (!isExpert() || !u || !/^https:\/\/[^\s<>"']+$/i.test(u)) return undefined;
  return u.slice(0, 500);
}

/** Ссылка курса для участников в кабинете автора («Ссылка курса», «Посмотреть как ученик», «Отправить в Telegram»).
 *  У эксперта тьютор открывается из его бота (EXPERT_BOT_TOKEN) как приложение бота: t.me/<бот>/<приложение>.
 *  COURSE_APP_URL — этот адрес (только https://t.me/<бот>/<приложение>, только expert); не задан — как раньше,
 *  свой бот тьютора: t.me/<BOT_USERNAME>?startapp=…  Иначе «Посмотреть как ученик» уводит в свой (тестовый) бот. */
export function courseLinkUrl(token: string): string {
  const app = env('COURSE_APP_URL')?.trim().replace(/\/+$/, '');
  if (isExpert() && app && /^https:\/\/t\.me\/[A-Za-z0-9_]{5,32}\/[A-Za-z0-9_]{3,64}$/.test(app)) return `${app}?startapp=${token}`;
  return `https://t.me/${env('BOT_USERNAME') ?? 'tutornvl_bot'}?startapp=${token}`;
}
