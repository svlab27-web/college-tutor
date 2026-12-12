-- 023_paid_access — платный курс эксперта: доступ после оплаты в Акселе (docs/edition.md, «Оплата через Аксель»).
-- Применять после 022. Как и в 001–022: RLS включён, политик нет — доступ только через api/.
-- Только добавляет таблицу и колонку: прежний api/ работает как раньше.
--
-- Как в Спринте (obuchalka-miniapps, access.ts): после оплаты Аксель вызывает веб-хук /api/aksel
-- с номером контакта покупателя #Contact.ID# (одинаковый во всех узлах сценария) и номером заказа.
-- В сообщении «Оплата прошла» кнопка t.me/<бот>/<приложение>?startapp=p_#Contact.ID# — по ней покупатель
-- входит в поток платной ссылки курса (course_links.paid) со сроком access_days. Повторная оплата (новый заказ)
-- продлевает доступ ещё на access_days.
--   1. Платная ссылка курса (paid) по своему c_-коду участника не впускает — только по оплате (p_…).
--      Автор потока входит по ней участником, как раньше («Посмотреть как ученик»).
--   2. Оплата привязывается к первому Telegram, открывшему кнопку; другой Telegram с тем же кодом — «used».
--   3. paid_count — сколько заказов оплачено, used_count — сколько из них уже стало сроком доступа.

alter table course_links add column if not exists paid boolean not null default false;

create table if not exists paid_access (
  contact_id   text primary key
               constraint paid_access_contact_format check (contact_id ~ '^[A-Za-z0-9_-]{16,62}$'),
  course_link  text not null references course_links(token) on delete cascade,
  email        text constraint paid_access_email_len check (email is null or length(email) <= 200),
  orders       text[] not null default '{}',
  paid_count   int  not null default 1 constraint paid_access_paid_count check (paid_count between 1 and 1000),
  used_count   int  not null default 0,
  user_id      uuid references users(id) on delete set null,
  paid_at      timestamptz not null default now(),
  claimed_at   timestamptz,
  constraint paid_access_used_count check (used_count between 0 and paid_count)
);
create index if not exists paid_access_user on paid_access (user_id) where user_id is not null;

alter table paid_access enable row level security;
