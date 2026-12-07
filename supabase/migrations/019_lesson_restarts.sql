-- 019_lesson_restarts — «Пройти урок заново» и «Пройти курс заново» (эксперт, план 07.12, п. 17; как в Спринте Обучалки).
-- Применять после 018. Как и в 001–018: RLS включён, политик нет — доступ только через api/. Только добавляет таблицу.
--
-- Сброс (POST /api/restart) удаляет ответы участника по уроку: attempts, progress, hint_events. Две вещи при этом
-- должны остаться, и их хранит эта таблица (строка на урок при каждом сбросе):
--   days         — дни занятий из удалённых ответов (дата Казахстана): серия дней в панели не обнуляется,
--                  серия = дни подряд, а не ответы (routes/lessons.ts, getLessons);
--   restarted_at — с этого момента Тьютор считает уточнения личного вопроса заново: журнал ai_messages не трогаем,
--                  а уточнения первого прохода не должны съедать уточнения второго (routes/ask.ts, clarifyCount).
-- До применения код работает как раньше: серия без days, уточнения без restarted_at, а сброс отвечает
-- «обновление ещё не закончено» и ничего не удаляет.
--
-- Откат: drop table lesson_restarts;  (сброшенные ответы откат не вернёт; серия у сбросивших станет короче)

create table if not exists lesson_restarts (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users(id) on delete cascade,
  lesson_id    uuid not null references lessons(id) on delete cascade,
  restarted_at timestamptz not null default now(),
  days         date[] not null default '{}'
);
create index if not exists lesson_restarts_user on lesson_restarts (user_id, lesson_id, restarted_at);

alter table lesson_restarts enable row level security;
