-- 018_lesson_files — материалы урока, которые загружает автор курса (E2a, решение Светланы 05.12:
-- «место для загрузки видео — в кабинете, независимо от того, кто загружает: мы или сам эксперт»).
-- Применять после 017 (016 — у PR #119). Затем: NOTIFY pgrst, 'reload schema';
-- Как и в 001–017: RLS включён, политик нет — доступ только через api/. Только добавляет таблицы.
--
-- Как в Обучалке и шаблоне «Свой мини-продукт» (lessonFiles.ts): файлы хранит Telegram, у нас — file_id.
--   1. Автор в кабинете у урока жмёт «Загрузить через бота» → lesson_file_await на 10 минут.
--   2. Присылает боту видео, документ, аудио или фото → строка в lesson_files.
--   3. Участник: до 20 МБ — прямо в уроке по подписанной ссылке на наш адрес (токен бота не уходит в браузер);
--      больше 20 МБ (Bot API их не отдаёт) — бот присылает файл в чат по кнопке, с защитой от пересылки.
-- Урок узнаём по (subject_id, slug), а не по id версии: новая версия урока (lessons:sync) файлы не теряет.
-- slot: 'step:<id шага>' — видео шага-видео (одно на шаг: файл или ссылка); 'lesson' — материалы для участников.
--
-- Откат (до первой загрузки): drop table lesson_file_sent, lesson_file_await, lesson_files;

create table if not exists lesson_files (
  id             uuid primary key default gen_random_uuid(),
  subject_id     text not null references subjects(id),
  slug           text not null,
  slot           text not null constraint lesson_files_slot check (slot = 'lesson' or slot ~ '^step:[A-Za-z0-9_-]{1,40}$'),
  kind           text not null constraint lesson_files_kind check (kind in ('video', 'document', 'audio', 'photo', 'link')),
  file_id        text,
  file_unique_id text,
  url            text,
  title          text not null default '' constraint lesson_files_title check (char_length(title) <= 200),
  file_name      text constraint lesson_files_name check (char_length(file_name) <= 255), -- имя файла с расширением, для скачивания
  mime           text,
  size           bigint,
  added_by       uuid references users(id) on delete set null,
  created_at     timestamptz not null default now(),
  constraint lesson_files_source check ((kind = 'link') = (url is not null) and (kind = 'link') = (file_id is null)),
  constraint lesson_files_link_slot check (kind <> 'link' or slot <> 'lesson')
);
-- если ранняя версия 018 уже применялась на тестовой базе
alter table lesson_files add column if not exists file_name text constraint lesson_files_name check (char_length(file_name) <= 255);
create index if not exists lesson_files_lesson on lesson_files (subject_id, slug);
-- у шага одно видео: новое заменяет прежнее
create unique index if not exists lesson_files_one_per_step on lesson_files (subject_id, slug, slot) where slot <> 'lesson';

create table if not exists lesson_file_await (
  telegram_user_id bigint primary key,
  user_id     uuid not null references users(id) on delete cascade,
  subject_id  text not null references subjects(id),
  slug        text not null,
  slot        text not null,
  until       timestamptz not null
);

-- Большой файл бот присылает участнику в чат один раз (повторно — по кнопке не чаще раза в минуту)
create table if not exists lesson_file_sent (
  user_id  uuid not null references users(id) on delete cascade,
  file_id  uuid not null references lesson_files(id) on delete cascade,
  sent_at  timestamptz not null default now(),
  primary key (user_id, file_id)
);

alter table lesson_files enable row level security;
alter table lesson_file_await enable row level security;
alter table lesson_file_sent enable row level security;
