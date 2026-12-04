-- 014_course_links — вход по ссылке курса в режиме «эксперт» (#108, шаг ②, docs/edition.md).
-- Применять после 013. Затем: NOTIFY pgrst, 'reload schema';
-- Как и в 001–013: RLS включён, политик нет — доступ только через api/.
-- Добавляет таблицу и колонки, расширяет check года рождения: прежний api/ с ней работает как раньше.
-- В режиме college ссылки курса не выдаются (api/).
--
-- В колледже студента заранее вносит куратор, у каждого своя одноразовая ссылка (004). У эксперта поток —
-- это покупатели курса: автор отправляет одну ссылку на поток, участник открывает её в Telegram и сам вводит
-- ФИО и дату (год) рождения, даёт согласие. Курсы экспертов — для взрослых: младше 18 по ссылке не записываем (api/).
--   1. Ссылка курса многоразовая, но с пределом входов (max_joins): утекла в общий чат — больше max_joins
--      чужих не войдёт; автор отзывает её (revoked_at) и выдаёт новую — прежние участники остаются.
--   2. У потока одна действующая ссылка.
--   3. «Доступ до» (access_days): после срока уроки и тьютор этого потока закрываются, прогресс остаётся;
--      автор продлевает участнику дату (group_members.access_until). Без срока — бессрочно.
--   4. Год рождения: у эксперта покупатели бывают старше 1950 года (ревью Эльвиры 63174) — нижняя граница
--      в базе 1900; какой год принимать, решает api/ (колледж — с 1950, эксперт — с 1920).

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

-- Как участник (студент) попал в поток и до какого числа у него доступ (null — бессрочно; в колледже всегда null)
alter table group_members
  add column if not exists course_link text references course_links(token) on delete set null,
  add column if not exists access_until timestamptz;

-- Год рождения (002, 004): нижняя граница 1950 → 1900. Только расширяет — прежние строки проходят.
-- Прежние check ищем по тексту, а не по имени: имя по умолчанию могло отличаться (…_check1). Повторный прогон — без ошибок.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'users'::regclass and contype = 'c'
              and (pg_get_constraintdef(oid) like '%birth_year >= 1950%' or pg_get_constraintdef(oid) like '%birth_date >= ''1950-01-01''%')
  loop
    execute format('alter table users drop constraint %I', c.conname);
  end loop;
end $$;
alter table users drop constraint if exists users_birth_year_check;
alter table users add constraint users_birth_year_check check (birth_year between 1900 and 2020);
alter table users drop constraint if exists users_birth_date_check;
alter table users add constraint users_birth_date_check check (birth_date between date '1900-01-01' and date '2020-12-31');
