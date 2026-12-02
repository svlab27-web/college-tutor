-- 010_teacher_reports — отчёт педагогу (docs/teacher-report.md).
-- Применять после 009. Затем: NOTIFY pgrst, 'reload schema';
-- Как и в 001–009: RLS включён, политик нет — доступ только через api/.
-- Только добавляет: прежний api/ с ней работает как раньше.

-- Кому слать: отметка группы (как tutor_enabled, режим — REPORTS_ACCESS off / groups / all)
-- и выключатель на назначение педагога (одна пара «группа × предмет»).
alter table groups add column if not exists reports_enabled boolean not null default false;
alter table staff_assignments add column if not exists reports_on boolean not null default true;

-- Бот получил право писать сотруднику (requestWriteAccess в Mini App или /start). Без него
-- sendMessage вернёт 403 — такому педагогу не шлём, в кабинете «не подключено».
alter table users add column if not exists bot_write_at timestamptz;

-- Отправка отчёта: одна строка на педагога и период (сообщение одно — разделы по группам).
-- pending — забронировано, ещё не отправлено; failed — временная ошибка Telegram, повторяем до 5 попыток;
-- blocked — Telegram отказал навсегда (403); skipped — некуда слать (нет Telegram, отключён, нет права писать);
-- empty — за период нечего сообщить. Текст отчёта не храним — он пересобирается из журнала.
create table if not exists report_deliveries (
  id           uuid primary key default gen_random_uuid(),
  staff_id     uuid not null references users(id) on delete cascade,
  kind         text not null constraint report_deliveries_kind check (kind in ('day','week')),
  period_start date not null,
  status       text not null default 'pending'
               constraint report_deliveries_status check (status in ('pending','sent','empty','failed','blocked','skipped')),
  attempts     int  not null default 0 constraint report_deliveries_attempts check (attempts >= 0),
  error        text,                      -- код ошибки Telegram, без токена и текста
  sent_at      timestamptz,
  created_at   timestamptz not null default now(),
  constraint report_deliveries_once unique (staff_id, kind, period_start)
);
create index if not exists report_deliveries_todo on report_deliveries (kind, period_start) where status in ('pending','failed');

alter table report_deliveries enable row level security;
