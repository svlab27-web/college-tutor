-- 012_subject_titles — предмет из базы: название на казахском.
-- Применять после 010 (от 011 не зависит). Затем: NOTIFY pgrst, 'reload schema';
-- Как и в 001–011: RLS включён, политик нет — доступ только через api/.
-- Только добавляет: прежний api/ с ней работает как раньше. Новый api/ без неё не работает —
-- сначала 012 на прод, потом слияние.
--
-- Источник предметов теперь content/subjects.json (id, title, title_kk, position): lessons:sync и lessons:sql
-- записывают их в subjects до уроков. Новый предмет преподаватель добавляет там же — без правки кода.
-- Названия ниже = прежние названия в коде тьютора (api/_lib/tutor.ts), чтобы текст правил ИИ не изменился.

alter table subjects add column if not exists title_kk text;

update subjects set title = 'Программирование на Python', title_kk = 'Python тілінде бағдарламалау'
 where id = 'python' and title_kk is null;
update subjects set title = 'Высшая математика', title_kk = 'Жоғары математика'
 where id = 'math' and title_kk is null;
