-- 025_help_replies: ответ педагога на обращение «Нужна помощь» (разбор кабинета 12.12, п. 3; docs/teacher-report.md, разд. 5в).
-- Применять после 024. Как и в 001–024: RLS включён, политик нет, доступ только через api/.
-- Только добавляет таблицу: прежний api/ работает как раньше.
--
-- Педагог пишет ответ на вкладке «Обращения», бот присылает его участнику в Telegram. Строка пишется только
-- после того, как Telegram принял сообщение: в кабинете видно, что ответ дошёл до чата участника.
-- Ответов на одно обращение может быть несколько. Удаляется вместе с обращением и участником.

create table if not exists help_replies (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references help_requests(id) on delete cascade,
  staff_id    uuid references users(id) on delete set null,
  text        text not null check (char_length(text) between 1 and 1000),
  created_at  timestamptz not null default now()
);

create index if not exists help_replies_request on help_replies (request_id, created_at);

alter table help_replies enable row level security;
