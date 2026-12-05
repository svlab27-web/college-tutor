-- 016: Тьютор спрашивает сам (A10, docs/ai-ask.md).
-- mode 'ask' — личный вопрос шага (answer_type open): Тьютор откликается на ответ участника, уточняет
-- (reply_kind 'question'), даёт подсказку на «не знаю» ('explain'), принимает ('confirm') или сохраняет как есть
-- (status 'fallback'). Принятый ответ — попытка в attempts (answer.text), отдельной таблицы нет.
-- status 'pending' — request_id занят, пока идёт запрос (ИИ отвечает): повтор того же нажатия ждёт первый
-- и не вызывает ИИ второй раз. По окончании строка заменяется итоговой в одной транзакции.
--
-- Применять СТРОГО ДО кода PR #119 и отдельно, по слову Светы: номер 016 меньше уже применённых 017 и 018
-- (сделана раньше них), автоматический порядок по номеру её пропустит. Без 'ask' в проверке запись журнала
-- падает: сервер вернёт 500.
--
-- Откат: сначала убрать строки mode = 'ask' и status = 'pending' (иначе старые проверки не встанут):
--   delete from ai_messages where mode = 'ask' or status = 'pending';
--   drop index if exists ai_messages_ask_step;
--   alter table ai_messages drop constraint ai_messages_mode_check;
--   alter table ai_messages add constraint ai_messages_mode_check
--     check (mode in ('hint','explain','check','chat','term'));
--   alter table ai_messages drop constraint ai_messages_status_check;
--   alter table ai_messages add constraint ai_messages_status_check
--     check (status in ('ok','refused','fallback','error','limit','blocked'));

-- not valid + validate: проверка старых строк — без долгой блокировки записи в журнал
alter table ai_messages drop constraint ai_messages_mode_check;
alter table ai_messages add constraint ai_messages_mode_check
  check (mode in ('hint','explain','check','chat','term','ask')) not valid;
alter table ai_messages validate constraint ai_messages_mode_check;

alter table ai_messages drop constraint ai_messages_status_check;
alter table ai_messages add constraint ai_messages_status_check
  check (status in ('ok','refused','fallback','error','limit','blocked','pending')) not valid;
alter table ai_messages validate constraint ai_messages_status_check;

-- Счёт уточнений на шаге (routes/ask.ts, clarifyCount) — по пользователю, уроку и шагу
create index if not exists ai_messages_ask_step on ai_messages (user_id, lesson_id, step_id, created_at) where mode = 'ask';
