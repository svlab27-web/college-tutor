-- 020_lesson_file_notes — пояснение к файлу в «Материалах урока» (страница 1 урока, план 07.12).
-- Применять после 019. Затем: NOTIFY pgrst, 'reload schema';
-- Как и в 001–019: RLS включён, политик нет — доступ только через api/. Только добавляет колонку.
--
-- Автор курса в кабинете пишет к файлу короткое пояснение («что внутри и зачем»); участник в уроке раскрывает его по ▸.
-- До миграции код работает: filesOf читает note через to_jsonb (нет колонки — пустое пояснение),
-- сохранение пояснения отвечает 503 «Пояснения к файлам включатся после обновления сервера».
--
-- Откат: alter table lesson_files drop column note;

alter table lesson_files add column if not exists note text not null default ''
  constraint lesson_files_note check (char_length(note) <= 400);
