-- 021_lesson_passes — прошлые проходы урока в «Моей тетради» (эксперт, решение Светланы 07.12 после генпрогона).
-- Применять после 019 (с 020 не связана, порядок между ними любой). Затем: NOTIFY pgrst, 'reload schema';
-- Как и в 001–019: RLS включён, политик нет — доступ только через api/. Только добавляет таблицу.
--
-- «Пройти урок / курс заново» (019) удаляет ответы участника по уроку. Чтобы прошлый проход можно было сравнить
-- с новым, сброс перед удалением копирует сюда то, из чего собирается тетрадь: по каждому шагу последний засчитанный
-- ответ (attempts.answer). Номер прохода — по уроку (subject_id, slug): все версии урока — один урок, как в сбросе.
-- Тетрадь (GET /api/notebook и GET урока) показывает текущие ответы, а ниже — прошлые проходы.
-- Пустой проход (засчитанных ответов нет) не сохраняется.
-- До применения код работает как раньше: сброс удаляет ответы без копии, тетрадь — без прошлых проходов.
--
-- Откат: drop table lesson_pass_answers;  (прошлые проходы пропадут из тетради; ответы текущего прохода целы)

create table if not exists lesson_pass_answers (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id) on delete cascade,
  subject_id  text not null references subjects(id) on delete cascade,
  slug        text not null,
  pass_no     int  not null constraint lesson_pass_answers_no check (pass_no >= 1),
  step_id     text not null,
  answer      jsonb not null,
  answered_at timestamptz not null,               -- когда участник ответил (attempts.created_at)
  archived_at timestamptz not null default now(), -- когда нажал «Пройти заново»
  constraint lesson_pass_answers_one unique (user_id, subject_id, slug, pass_no, step_id)
);
create index if not exists lesson_pass_answers_user on lesson_pass_answers (user_id, subject_id, slug);
alter table lesson_pass_answers enable row level security;
