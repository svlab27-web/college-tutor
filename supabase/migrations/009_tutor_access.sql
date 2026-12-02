-- 009_tutor_access — выключатель ИИ-тьютора (docs/ai-dialog.md, «Кому включён тьютор»).
-- Применять после 008. Затем: NOTIFY pgrst, 'reload schema';
-- Только добавляет: прежний api/ с ней работает как раньше.
--
-- По роадмапу колледжа тьютор доходит до реальных студентов только после проверки ИИ на 100 случаях
-- (≥95% принятых, 0 критических). До этого — «только тестовая группа». Режим задаёт переменная
-- окружения TUTOR_ACCESS (off / groups / all, по умолчанию groups), а какие группы — эта отметка.
-- Отметку ставит администратор колледжа (позже — в кабинете), пока — SQL:
--   update groups set tutor_enabled = true where title = 'Тест ИС-00';

alter table groups add column if not exists tutor_enabled boolean not null default false;
