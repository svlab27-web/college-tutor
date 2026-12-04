-- 015_web_sessions — вход в кабинет автора курса из браузера (режим «эксперт», #108; docs/web-login.md).
-- Применять после 014. Затем: NOTIFY pgrst, 'reload schema';
-- Как и в 001–014: RLS включён, политик нет — доступ только через api/. Только добавляет таблицы.
--
-- Решение Светланы 04.12: «полноценный продукт, круче Спринта». Без паролей:
--   1. Автор в Telegram (бот: /cabinet или кнопка «В браузере» в кабинете) получает одноразовую ссылку
--      teacher.html#login=<ключ> на 5 минут. В базе — только sha256 ключа; сам ключ — во фрагменте адреса
--      (не уходит на сервер при открытии страницы, не попадает в логи и Referer).
--   2. Браузер меняет ключ на сессию: cookie __Host- (HttpOnly, Secure, SameSite=Strict) — скрипт страницы её
--      не прочитает. В базе — только sha256. Сессия — 12 часов, без действий — 2 часа; выйти можно здесь
--      или везде сразу (/logout_all в боте). О каждом входе бот пишет автору в Telegram.
--   3. Ключ и сессия привязаны к Telegram, с которого выданы: сменил Telegram (отвязали, отключили и вернули) —
--      прежние входы не оживают (ревью 04.12).

create table if not exists web_login_tokens (
  token_hash  text primary key constraint web_login_tokens_hash check (token_hash ~ '^[0-9a-f]{64}$'),
  user_id     uuid not null references users(id) on delete cascade,
  telegram_user_id bigint not null,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);

create table if not exists web_sessions (
  id            uuid primary key default gen_random_uuid(),
  token_hash    text not null unique constraint web_sessions_hash check (token_hash ~ '^[0-9a-f]{64}$'),
  user_id       uuid not null references users(id) on delete cascade,
  telegram_user_id bigint not null,
  user_agent    text constraint web_sessions_ua check (char_length(user_agent) <= 200),
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  expires_at    timestamptz not null,
  revoked_at    timestamptz
);
create index if not exists web_sessions_user_active on web_sessions (user_id) where revoked_at is null;
create index if not exists web_login_tokens_user_open on web_login_tokens (user_id) where used_at is null;

alter table web_login_tokens enable row level security;
alter table web_sessions enable row level security;
