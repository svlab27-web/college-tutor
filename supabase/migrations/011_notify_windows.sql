-- 011_notify_windows — «Когда присылать» (#97, docs/teacher-report.md, разд. 5).
-- Применять после 010. Затем: NOTIFY pgrst, 'reload schema';
-- Как и в 001–010: RLS включён, политик нет — доступ только через api/.
-- Только добавляет: прежний api/ с ней работает как раньше.

-- Окно сотрудника — часы по Казахстану, [from, to): отчёт по урокам и тревожные вопросы студентов (#88).
-- from = to — круглосуточно; from > to — через полночь (22 → 6). Не задано (null) — утро по умолчанию
-- (DEFAULT_WINDOW в api/_lib/notifyWindow.ts). Вне окна сообщения копятся и уходят в начале окна.
alter table users add column if not exists notify_report_from smallint;
alter table users add column if not exists notify_report_to   smallint;
alter table users add column if not exists notify_crisis_from smallint;
alter table users add column if not exists notify_crisis_to   smallint;

-- check с null внутри «пропускает» строку — поэтому is not null явно: задано только «с» без «до» — отказ
alter table users drop constraint if exists users_notify_report_window;
alter table users add constraint users_notify_report_window check (
  (notify_report_from is null and notify_report_to is null)
  or (notify_report_from is not null and notify_report_to is not null
      and notify_report_from between 0 and 23 and notify_report_to between 0 and 23));
alter table users drop constraint if exists users_notify_crisis_window;
alter table users add constraint users_notify_crisis_window check (
  (notify_crisis_from is null and notify_crisis_to is null)
  or (notify_crisis_from is not null and notify_crisis_to is not null
      and notify_crisis_from between 0 and 23 and notify_crisis_to between 0 and 23));
