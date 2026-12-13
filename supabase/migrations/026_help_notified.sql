-- 026_help_notified: когда бот сообщил педагогам об обращении «Нужна помощь» (helpNotify.ts; docs/teacher-report.md, разд. 5б).
-- Применять после 025. Как и в 001–025: RLS включён, политик нет, доступ только через api/.
-- Только добавляет колонку: прежний api/ работает как раньше.
--
-- notified_at ставится, когда Telegram принял сообщение хотя бы одному педагогу. Пауза в 10 минут для того же
-- участника считается только от таких обращений: если по прошлому сообщение не ушло (педагог не подключён,
-- Telegram не ответил), следующее обращение снова сообщается педагогам (замечание Эльвиры 13.12).

alter table help_requests add column if not exists notified_at timestamptz;
create index if not exists help_requests_notified on help_requests (user_id, created_at) where notified_at is not null;
