-- 008_tutor_limits — основа ИИ-диалога (docs/ai-dialog.md, разд. 6 и 10): лимиты запросов (#58)
-- и новые значения в журнале ai_messages.
-- Применять после 007. Затем: NOTIFY pgrst, 'reload schema';
-- Как и в 001–007: RLS включён, политик нет — доступ только через api/.
-- Миграция только добавляет и расширяет: ни одна колонка и ни одна строка не удаляется.

-- ── 1. Журнал ИИ-диалога ─────────────────────────────────────
-- mode 'term'      — «Что значит …?» у термина шага;
-- status 'blocked' — вопрос не отправлен во внешний ИИ: фильтр нашёл личные данные (#65).
--                    В question тогда пишем только причину (например, 'pii:phone'), не текст студента.
alter table ai_messages drop constraint ai_messages_mode_check;
alter table ai_messages add constraint ai_messages_mode_check
  check (mode in ('hint','explain','check','chat','term'));
alter table ai_messages drop constraint ai_messages_status_check;
alter table ai_messages add constraint ai_messages_status_check
  check (status in ('ok','refused','fallback','error','limit','blocked'));

-- Повтор того же нажатия (request_id от клиента) не вызывает ИИ второй раз — как в attempts.
alter table ai_messages add column request_id uuid;
create unique index ai_messages_request on ai_messages (user_id, request_id) where request_id is not null;

-- Прогон проверки ИИ на 100 случаях (docs/ai-dialog.md, разд. 8): метка прогона, у живых вопросов — пусто.
alter table ai_messages add column run_id text;

-- Версия правил тьютора: каждая правка правил — новая версия; результаты 100 случаев привязаны к ней.
alter table ai_messages add column prompt_version text;

-- answer — только то, что ПОКАЗАЛИ студенту (повтор request_id отдаёт его же). Ответ ИИ, которого студент
-- не увидел (поймана выдача готового ответа или личные данные), — отдельно, для проверки педагогом.
alter table ai_messages add column ai_raw text;

-- Вид ответа тьютора (question / explain / confirm / redirect / crisis): crisis — пометка для куратора.
alter table ai_messages add column reply_kind text
  constraint ai_messages_reply_kind check (reply_kind in ('question','explain','confirm','redirect','crisis'));
create index ai_messages_crisis on ai_messages (created_at) where reply_kind = 'crisis';

-- ── 2. Лимиты запросов (#58) ─────────────────────────────────
-- Счётчик на окно: key = '<лимит>:<кто>' (кто — user_id студента; демо ИИ не получает),
-- window_start — начало окна (минута; сутки — по времени Казахстана, UTC+5). Функции Vercel без состояния, поэтому в базе:
-- insert … on conflict do update … returning count — один запрос, без гонок (api/_lib/rateLimit.ts).
-- Старые окна ключа удаляются при следующем обращении к нему.
create table rate_limits (
  key          text not null,
  window_start timestamptz not null,
  count        int  not null default 0 constraint rate_limits_count check (count >= 0),
  primary key (key, window_start)
);

alter table rate_limits enable row level security;
