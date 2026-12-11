-- 022_subject_character — персонаж курса (эксперт): имя, картинки и приветствие вместо Тьютора в одном курсе.
-- Применять после 021. Затем: NOTIFY pgrst, 'reload schema';
-- Как и в 001–021: RLS включён, политик нет — доступ только через api/. Только добавляет колонку.
--
-- Заполняет lessons:sync / lessons:sql из content/subjects.json (поле character у предмета):
--   { "name": "…", "img": "/course/<папка>/", "hello": "…" }
-- img — папка с картинками поз персонажа (те же имена файлов, что в app/img/tutor/: welcome.webp, happy.webp …).
-- Картинки курса в репозиторий не кладём: их раздаёт сервер установки (Caddy) из своей папки.
-- До применения код работает как раньше: колонку читаем через to_jsonb(s), её нет — персонаж Тьютор.
--
-- Откат: alter table subjects drop column "character";  (во всех курсах снова Тьютор)

-- character — не зарезервированное слово Postgres (категория C), но в SQL везде пишем в кавычках: "character"
alter table subjects add column if not exists "character" jsonb;
