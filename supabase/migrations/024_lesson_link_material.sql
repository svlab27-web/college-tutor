-- 024_lesson_link_material — ссылка в «Материалах урока» (slot 'lesson', kind 'link') — например, папка бонусов автора на Google Диске.
-- Участник видит её кнопкой «Открыть» (PR #186: lessonMaterial отдаёт url только https). Миграция 018 это запрещала.
-- Применять после 023. Только снимает ограничение: прежний api/ работает как раньше.
alter table lesson_files drop constraint if exists lesson_files_link_slot;
