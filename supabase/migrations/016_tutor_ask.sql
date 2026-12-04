-- 016: Тьютор спрашивает сам (A10, docs/ai-ask.md).
-- mode 'ask' — личный вопрос шага (answer_type open): Тьютор откликается на ответ участника, уточняет
-- (reply_kind 'question'), принимает ('confirm') или сохраняет как есть (status 'fallback').
-- Принятый ответ — попытка в attempts (answer.text), отдельной таблицы нет.

alter table ai_messages drop constraint ai_messages_mode_check;
alter table ai_messages add constraint ai_messages_mode_check
  check (mode in ('hint','explain','check','chat','term','ask'));

-- Счёт уточнений на шаге (routes/ask.ts, clarifyCount) — по пользователю, уроку и шагу
create index if not exists ai_messages_ask_step on ai_messages (user_id, lesson_id, step_id, created_at) where mode = 'ask';
