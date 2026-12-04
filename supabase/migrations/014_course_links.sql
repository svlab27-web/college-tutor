-- 014_course_links — вход по ссылке курса в режиме «эксперт» (#108, шаг ②, docs/edition.md).
-- Применять после 013. Затем: NOTIFY pgrst, 'reload schema';
-- Как и в 001–013: RLS включён, политик нет — доступ только через api/.
-- Только добавляет: прежний api/ с ней работает как раньше. В режиме college ссылки курса не выдаются (api/).
--
-- В колледже ученика заранее вносит куратор, у каждого своя одноразовая ссылка (004). У эксперта поток —
-- это покупатели курса: автор отправляет одну ссылку на поток, ученик открывает её в Telegram и сам вводит
-- ФИО и год рождения, даёт согласие. Младше 18 — как в колледже: согласие родителя отмечает автор курса.
--   1. Ссылка курса многоразовая, но с пределом входов (max_joins): утекла в общий чат — больше max_joins
--      чужих не войдёт; автор отзывает её (revoked_at) и выдаёт новую — прежние ученики остаются.
--   2. У потока одна действующая ссылка.
--   3. «Доступ до» (access_days): после срока уроки и тьютор закрываются, прогресс остаётся; автор продлевает
--      ученику дату (group_members.access_until). Без срока — бессрочно.

create table if not exists course_links (
  token        text primary key
               constraint course_links_token_format check (token ~ '^c_[A-Za-z0-9_-]{16,62}$'),
  group_id     uuid not null references groups(id) on delete cascade,
  max_joins    int  not null default 100 constraint course_links_max_joins check (max_joins between 1 and 1000),
  joins        int  not null default 0,
  access_days  int  constraint course_links_access_days check (access_days is null or access_days between 1 and 3650),
  created_by   uuid references users(id) on delete set null,
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz,
  constraint course_links_joins check (joins between 0 and max_joins)
);
create unique index if not exists course_links_one_active on course_links (group_id) where revoked_at is null;

alter table course_links enable row level security;

-- Как ученик попал в поток и до какого числа у него доступ (null — бессрочно; в колледже всегда null)
alter table group_members
  add column if not exists course_link text references course_links(token) on delete set null,
  add column if not exists access_until timestamptz;
