-- 013_crisis_alerts — тревожный вопрос тьютору → куратору в Telegram (#88, docs/teacher-report.md, разд. 5а).
-- Применять после 012. Затем: NOTIFY pgrst, 'reload schema';
-- Как и в 001–012: RLS включён, политик нет — доступ только через api/.
-- Только добавляет: прежний api/ с ней работает как раньше.

-- Одна строка на тревожный обмен (ai_messages.reply_kind = 'crisis') и куратора группы студента.
-- Строки бронирует будильник раз в час (api/_lib/crisisSend.ts); куратору уходит одно сообщение на всё,
-- что накопилось к его окну «Когда присылать» (users.notify_crisis_*, 011). Здесь — только ссылки, без текста;
-- текст вопроса куратору не шлём.
-- pending — ждёт окна или «Подключить» (нет Telegram, нет права писать, 403 — error с кодом; дольше недели — skipped /
-- expired); failed — временная ошибка Telegram, повторяем до 5 попыток; skipped — закрыто без отправки (сотрудник
-- отключён, куратора сняли с группы студента, expired).
create table if not exists crisis_alerts (
  id          uuid primary key default gen_random_uuid(),
  message_id  uuid not null references ai_messages(id) on delete cascade,
  curator_id  uuid not null references users(id) on delete cascade,
  status      text not null default 'pending'
              constraint crisis_alerts_status check (status in ('pending','sent','failed','skipped')),
  attempts    int  not null default 0 constraint crisis_alerts_attempts check (attempts >= 0),
  error       text,                      -- код ошибки Telegram, без токена и текста
  sent_at     timestamptz,
  created_at  timestamptz not null default now(),
  constraint crisis_alerts_once unique (message_id, curator_id)
);
create index if not exists crisis_alerts_todo on crisis_alerts (curator_id) where status in ('pending','failed');

alter table crisis_alerts enable row level security;
