# База данных (Supabase)

Владелец зоны: @Ehai1911 · ревью: @svlab27-web
Статус: миграции 001–006 применены в Supabase-проекте `college-tutor` · 15.10.2026

## Коротко

- Одна база **Postgres в Supabase**, схема `public`.
- **Браузер в базу не ходит.** Mini App и кабинет обращаются только к `api/` (Vercel Functions), а `api/` ходит в базу ключом `service_role`.
- **RLS включён на всех таблицах, политик нет** → для ключей `anon` / `authenticated` всё закрыто. Права проверяет `api/`.
- **Схема меняется только миграциями** из `supabase/migrations/`, через PR.
- **Эталоны ответов, тесты и решения** лежат в базе, но `api/` их никогда не отдаёт в браузер.

## 1. Настройка проекта (один раз)

1. supabase.com → New project
   - Name: `college-tutor`
   - Region: **Central EU (Frankfurt)** или **South Asia (Mumbai)** — ближе к Казахстану
   - Пароль базы — сразу в менеджер паролей, в чат и в код не пишем
2. Пригласить второго участника: Organization → Team → Invite.
3. SQL Editor → выполнить по порядку все файлы из `supabase/migrations/` (см. раздел 6):
   - `001_init.sql`
   - `002_fio_consents_ai.sql`
   - `003_lesson_languages.sql`
   - (только dev) `supabase/seed.sql`
   - `NOTIFY pgrst, 'reload schema';` — иначе API Supabase не видит новые таблицы
4. Project Settings → API:
   - **Project URL** → `SUPABASE_URL`
   - вкладка *Legacy API keys* → **`service_role`** (`eyJ…`) → `SUPABASE_SERVICE_ROLE_KEY`
     (новый ключ `sb_secret_…` с supabase-js как Bearer не работает)
5. Ключи вписать **только** в Vercel → Settings → Environment Variables (Production + Preview).
6. Проверка: `select count(*) from subjects;` → 2.

## 2. Модель данных

```mermaid
erDiagram
    subjects ||--o{ lessons : "содержит"
    groups ||--o{ group_members : ""
    users ||--o{ group_members : ""
    groups ||--o{ invites : "приглашения"
    users ||--o{ attempts : "ответы"
    lessons ||--o{ attempts : ""
    users ||--o{ progress : ""
    lessons ||--o{ progress : ""
    users ||--o{ hint_events : "подсказки"
    lessons ||--o{ hint_events : ""
    users ||--o{ help_requests : "нужна помощь"
    groups ||--o{ help_requests : ""
    users ||--o{ consents : "согласия"
    users ||--o{ ai_messages : "диалог с AI"
    lessons ||--o{ ai_messages : ""
    lessons ||--o{ lesson_translations : "переводы"
    users ||--o{ staff_roles : "роль на колледж"
    users ||--o{ staff_assignments : "роль в группе"
    groups ||--o{ staff_assignments : ""
    subjects ||--o{ topics : "темы педагогов"
    topics ||--o{ topic_terms : "термины"
    users ||--o{ learning_events : "журнал"
    topic_terms ||--o{ learning_events : "споткнулся"
    groups ||--o{ group_tasks : "задания"
    topics ||--o{ group_tasks : ""
```

| Таблица | Что хранит | Ключевые поля |
|---|---|---|
| `subjects` | Предметы: из `content/subjects.json` (`lessons:sync`) | `id` = имя папки уроков (`python`, `math`, …); `title`, `title_kk` (012), `position` — порядок вкладок |
| `lessons` | Урок целиком из `content/*.json` на основном языке | `subject_id`, `slug`, `version`, `language` (003, по умолчанию `ru`), `content` (jsonb), `is_published`, `approved_by` |
| `lesson_translations` | Урок на другом языке — из `*.kk.json` (003) | `(lesson_id, language)`, `content` (jsonb), `status` = `draft` / `review` / `approved`, `approved_by` |
| `lesson_files` | Видео и файлы урока от автора (018, только expert) | `(subject_id, slug)` — урок по всем версиям, `slot` = `step:<id>` / `lesson`, `kind` = `video` / `document` / `audio` / `photo` / `link`, `file_id` Telegram или `url`, `title`, `size`, `added_by` |
| `lesson_file_await` / `lesson_file_sent` | Ожидание файла от сотрудника в боте (10 минут); когда участнику последний раз прислали файл в чат (018) | `telegram_user_id` сотрудника → урок и `slot`, `until`; `(user_id, file_id)`, `sent_at` |
| `lesson_restarts` | Сбросы «Пройти урок / курс заново» (019, только expert): ответы урока удалены, а дни занятий и момент сброса — здесь | `user_id`, `lesson_id`, `restarted_at`, `days` (date[], дата Казахстана — для серии дней в `GET /api/lessons`) |
| `lesson_pass_answers` | Прошлые проходы урока в «Моей тетради» (021, только expert): перед сбросом — по шагу последний засчитанный ответ, с номером прохода | `user_id`, `subject_id`, `slug` (урок — все его версии), `pass_no`, `step_id`, `answer` (jsonb, как `attempts.answer`), `answered_at`, `archived_at` |
| `groups` | Учебные группы | `title`, `language` (`ru` / `kk`), `tutor_enabled` — включён ли ИИ-тьютор группе (009), `careful_mode` — «Бережный режим» потока у эксперта (017, по умолчанию `false`; в колледже не читается) |
| `users` | Студенты и преподаватели; куратор создаёт заранее, Telegram привязывается при первом входе (004) | `telegram_user_id` (уникальный, пусто до первого входа), `role`, `full_name` + `full_name_source`, `birth_date` (004, если колледж даёт) / `birth_year`, `delete_after`, `ui_language` (003), `disabled_at` — уволенный сотрудник (007), настройки напоминаний |
| `group_members` | Кто в какой группе и в какой роли | `(group_id, user_id)`, `role` = `student` / `teacher`, `invite_token` — по какой ссылке вступил (004) |
| `invites` | Личная одноразовая ссылка студента или сотрудника (004; `staff` — 007) | `token` = `start_param`, `user_id` — чья ссылка, `group_id`, `role`, `expires_at`, `revoked_at`, `created_by`, `used_by` / `used_at` |
| `attempts` | Каждый ответ студента | `answer` (jsonb), `is_correct`, `hints_used`, `is_independent`, `request_id`, `language` (003) |
| `progress` | Где студент в уроке | `(user_id, lesson_id)`, `current_step`, `completed_steps`, `completed_at` |
| `hint_events` | Каждая взятая подсказка | `level` 1–3, `source` = `script` / `ai` |
| `help_requests` | Обращения «нужна помощь» | `text`, `status` = `new` / `resolved` |
| `consents` | Согласия на обработку ПД и родительские (002, 005) | `kind`, `doc_version`, `granted_via` (`telegram` — сам студент; `paper` / `college_list` — согласие родителя, отмечает куратор), `parent_name`, `document_ref` — где бумага, `telegram_user_id` (след после удаления студента; у согласия родителя может быть пусто), `revoked_at` |
| `ai_messages` | Журнал AI-тьютора (002) | `question`, `answer` (что показали студенту), `material_ref`, `status`, токены и `cost_usd`, `review_verdict` преподавателя, `language` (003), `topic_id` (007), `request_id`, `run_id`, `prompt_version`, `ai_raw`, `reply_kind` (008) |
| `rate_limits` | Лимиты запросов (008, #58) | `key` = `<лимит>:<user_id>`, `window_start` (минута; сутки — по времени РК), `count` |
| `staff_roles` | Роль на весь колледж (007) | `(user_id, role)`: `methodist` — всё на чтение, `admin` — администратор колледжа (сотрудники и группы) |
| `staff_assignments` | Роль сотрудника в группе (007) | `user_id`, `group_id`, `role` = `teacher` (с `subject_id`) / `curator` (без) |
| `topics` | Тема педагога — основа этапа А (007) | `subject_id`, `source` = `file` / `editor`, `status` = `draft` / `approved` / `archived`, `content` (jsonb), `author_id`, `approved_by` |
| `topic_terms` | Термины темы отдельными записями (007) | `topic_id`, `term` (один раз в теме без учёта регистра), `definition` |
| `learning_events` | Журнал для отчёта педагогу (007) | `user_id`, тема или урок, `term_id`, `kind` = `term_stumble` / `term_resolved` / `step_stuck`, `confidence` 0–1, `source` |
| `group_tasks` | Задание группе со сроком (007) | `group_id`, тема или урок (ровно одно), `assigned_by`, `due_at`, `cancelled_at` |

## 3. Основные сценарии

### Вход студента (#5)
1. Куратор один раз вносит группу (лучше списком колледжа): студенты в `users` без `telegram_user_id` — ФИО (`full_name_source = 'roster'`), год рождения — и `group_members`.
2. На каждого студента — **личная одноразовая ссылка** (`invites.user_id`), выдаётся лично: «Скопировать» или QR в кабинете. Общей ссылки группы для реальных студентов нет (решение 14.10.2026).
3. Студент открывает `t.me/tutornvl_bot?startapp=<token>`. `api/` проверяет подпись `initData` (HMAC по `BOT_TOKEN`) и свежесть `auth_date`.
   **Никогда** не доверяем `initDataUnsafe` и `username`.
4. В одной транзакции: ссылка не отозвана, не истекла, не использована → `users.telegram_user_id` = Telegram студента, ссылка помечена использованной. Подробно — в шапке `004_personal_invites.sql`.
   Повторное открытие своей ссылки просто открывает приложение. Ссылка утекла — куратор отзывает её и выдаёт новую.
5. ФИО и год рождения студент не вводит и не меняет — ошибку исправляет куратор («сообщить об ошибке»). Согласие на обработку ПД (`consents`) студент даёт сам. **Младше 18** без отметки куратора о согласии родителя — только демо без сохранения прогресса.

Telegram без личной ссылки → демо, в базу ничего не пишем. Преподавателя так же приглашает администратор колледжа — личной ссылкой со сроком.

### Выдача урока (#6)
- `api/` берёт `lessons.content` и **вырезает** поля `expected`, `tests`, `solution`, `common_mistakes` перед отправкой в браузер.
- Отдаются только уроки с `is_published = true`.

### Ответ студента (#6)
1. Браузер шлёт ответ + `request_id` (uuid, генерирует клиент).
2. `api/` сверяет с эталоном на сервере:
   - `choice` — индекс
   - `number` — `|ответ − value| ≤ tolerance`
   - `formula` — сравнение выражений (#8)
   - `code` — скрытые тесты (#7)
3. Пишет `attempts`. Повтор с тем же `request_id` не создаёт дубль (`unique (user_id, request_id)`).
4. Обновляет `progress`.

### Подсказка
- Каждая подсказка → строка в `hint_events`.
- В самостоятельной задаче (`independent: true`) `api/` подсказки не выдаёт.

### Вход сотрудника (#63, схема — 007)
Решение 17.10.2026: сотрудник входит, как студент, — по личной одноразовой ссылке, без логина и пароля. Кабинет открывается только в Telegram; на нескольких устройствах это один аккаунт.
1. Администратор колледжа заводит сотрудника в кабинете (`/api/admin/*`): `users` (`role` = `teacher`) + назначения, и выдаёт ссылку `invites.role = 'staff'` — без группы, срок не дольше 48 ч, лично. Мы заводим только первых администраторов (`scripts/staff-sql.ts`, решение 18.10.2026).
2. Сотрудник открывает ссылку → `api/` записывает Telegram в `users.telegram_user_id`, дальше кабинет открывается сразу.
3. Telegram, уже привязанный к студенту, ссылкой сотрудника не привязать (`already_registered`, `telegram_user_id` уникален); выдать ссылку сотрудника студенту база не даст.
4. Сброс (сменил Telegram, ссылка утекла): отзываем ссылки, `telegram_user_id` = null, новая ссылка. Увольнение: `users.disabled_at`; запись не удаляется (на неё ссылаются согласия родителей).

Роли: педагог — свои предметы в своих группах (`staff_assignments.role = 'teacher'` + `subject_id`), куратор — своя группа (`'curator'`), методист — всё на чтение, администратор колледжа — сотрудники, группы и всё, что у куратора, во всех группах (`staff_roles`). Ролей у человека может быть несколько. Последнего действующего администратора база не даёт ни отключить, ни лишить роли (`staff_keep_admin`). Права в `api/` — только по этим таблицам (`api/_lib/staff.ts`, таблица прав — docs/api.md, п. 2а).

### Кабинет преподавателя (#9)
- Сотрудник видит группы по `staff_assignments` (администратор и методист — все); 007 перенесла прежние `group_members.role = 'teacher'` в кураторы, а `users.role = 'admin'` — в `staff_roles`.
- «Кто застрял»: 2 неверные попытки подряд по одному шагу **или** ≥ 3 подсказки на шаг.

## 4. Права доступа

| Кто | Что видит | Где проверяется |
|---|---|---|
| Студент | Только свои `attempts`, `progress`, `hint_events`, `help_requests` | `api/`: `user_id` из проверенного `initData` |
| Куратор / педагог | Свою группу (педагог — только прогресс и обращения, уроки своих предметов) | `api/_lib/staff.ts`: `staff_assignments` |
| Методист | Все группы на чтение | `staff_roles.role = 'methodist'` |
| Администратор колледжа | Всё, плюс сотрудники и группы | `staff_roles.role = 'admin'` |
| Браузер напрямую | Ничего | RLS без политик |

`service_role` обходит RLS, поэтому **любой запрос в `api/` обязан фильтровать по пользователю**. Это пункт ревью для каждого PR в `api/`.

## 5. Уроки: из `content/` в базу

- Источник правды — JSON-файлы в `content/` (правятся через PR).
- После merge скрипт синхронизации делает upsert в `lessons` по `(subject_id, slug, version)`.
- Существенно изменили урок, а по нему уже есть попытки → поднимаем `version`, чтобы старые ответы ссылались на старую версию.
- `is_published` и `approved_by` ставим, когда преподаватель утвердил урок (`status: "approved"` в JSON).
- **Казахский (003, #15):** `NN-тема.kk.json` с тем же `slug` → `lesson_translations` для той же записи урока. Перевод принимается, только если структура совпадает с основным файлом; что должно совпадать и что переводится — в шапке `supabase/migrations/003_lesson_languages.sql`.
- Язык интерфейса студента: `users.ui_language` → если пусто, `language_code` из Telegram → `groups.language`. Нет перевода урока — показываем основной язык.

Скрипт синхронизации — `scripts/sync-lessons.ts` (#43), запуск — `docs/api.md`, п. 3.

## 6. Миграции

- Имя: `NNN_кратко.sql` — следующая свободная: `010_…sql`.
- **Применённую миграцию не меняем** — только новая сверху.
- Применяем: SQL Editor в Supabase → затем `NOTIFY pgrst, 'reload schema';`.
  Позже можно перейти на Supabase CLI (`supabase db push`).
- В описании PR пишем, применена ли миграция и в каком окружении.
- `seed.sql` — только для dev.

### Журнал применения

Новая строка — в том же PR, что и миграция; дату и окружение дописываем после применения.

| Миграция | Что делает | PR | Применена |
|---|---|---|---|
| `001_init.sql` | 10 базовых таблиц, RLS, предметы `python` / `math` | — (каркас) | 13.10.2026 · `college-tutor` |
| `002_fio_consents_ai.sql` | ФИО и срок хранения в `users`, `invites.full_name`, таблицы `consents` и `ai_messages` | #12 | 13.10.2026 · `college-tutor` |
| `003_lesson_languages.sql` | Уроки на двух языках: `lessons.language`, таблица `lesson_translations`, `users.ui_language`, `attempts.language`, `ai_messages.language` | #21 | 13.10.2026 · `college-tutor` |
| `004_personal_invites.sql` | Личная одноразовая ссылка: `invites.user_id` / `revoked_at` / `created_by`, формат токена, одна действующая ссылка на студента, `group_members.invite_token`, `users.birth_date`; ссылка преподавателя — только со сроком; `invites.full_name` удалён | #35 | 14.10.2026 · `college-tutor` |
| `005_parental_consent.sql` | Согласие родителя отмечает куратор: `consents.document_ref`, `recorded_by` обязателен (куратора не удалить), способ `college_list`, без Telegram студента; при удалении студента отметки о согласии родителя удаляются; одно действующее согласие студента на версию текста | #36 | 14.10.2026 · `college-tutor` |
| `006_curator.sql` | Под кабинет куратора (#9): одно действующее согласие родителя на студента (`consents_one_parental`), индексы `group_members (user_id)`, `help_requests` (открытые студента; группы по статусу и дате), `attempts (lesson_id, created_at)` | #44 | 15.10.2026 · `college-tutor` |
| `007_staff.sql` | Вход сотрудников по личной ссылке и роли (#63): `invites.role = 'staff'` (без группы, ≤ 48 ч), `users.disabled_at`, `staff_roles` (методист, администратор колледжа; последнего администратора не убрать — `staff_keep_admin`), `staff_assignments` (педагог с предметом / куратор), перенос `group_members.role = 'teacher'` в кураторы и `users.role = 'admin'` в `staff_roles`; основа этапа А: `topics`, `topic_terms`, `learning_events`, `group_tasks`, `ai_messages.topic_id`. Только добавляет — прежний `api/` с ней работает как раньше; применять до выкладки `api/` из того же PR | #66 | 20.10.2026 · `college-tutor` (перенесён 1 куратор, администраторов 0) |
| `008_tutor_limits.sql` | Основа ИИ-диалога (`docs/ai-dialog.md`): таблица `rate_limits` (лимиты #58); в `ai_messages` — `mode` += `term`, `status` += `blocked` (фильтр ПД #65), `request_id` (+ уникальный индекс на студента), `run_id` (прогон 100 случаев), `prompt_version`, `ai_raw` (ответ ИИ, не показанный студенту), `reply_kind` (+ индекс по `crisis` — пометка куратору). Только добавляет; применять до выкладки `api/` из #71 | #68 | 01.12.2026 · `college-tutor` (сначала пробно `begin; … rollback;`, проверка: `rate_limits` есть, 5 новых колонок) |
| `009_tutor_access.sql` | Выключатель ИИ-тьютора: `groups.tutor_enabled` (по умолчанию `false`); режим — `TUTOR_ACCESS` (off / groups / all). Только добавляет; до выкладки `api/` из того же PR — применить и включить тестовую группу (`update groups set tutor_enabled = true where title = 'Тест ИС-00'`), иначе тьютор пропадёт у тестового студента | #76 | — |
| `010_teacher_reports.sql` | Отчёт педагогу (`docs/teacher-report.md`): `groups.reports_enabled` (по умолчанию `false`; режим — `REPORTS_ACCESS` off / groups / all), `staff_assignments.reports_on` (по умолчанию `true`), `users.bot_write_at`, таблица `report_deliveries` (одна строка на педагога и период; pending / sent / empty / failed / blocked / skipped). Только добавляет | PR 2 отчёта | — |
| `011_notify_windows.sql` | «Когда присылать» (#97): `users.notify_report_from / _to` и `notify_crisis_from / _to` — часы по Казахстану 0–23, оба заданы или оба `null` (`null` — утро 07–09 по умолчанию). Только добавляет | #97 | 03.12.2026 · `college-tutor` (пробно `begin; … rollback;`, потом по-настоящему) |
| `012_subject_titles.sql` | Предмет из базы: `subjects.title_kk`; названия `python` / `math` = прежние из кода тьютора (правила ИИ не меняются). Источник предметов — `content/subjects.json`. Новый `api/` читает `title_kk` — применять **до** слияния | предмет из базы | 03.12.2026 · `college-tutor` (пробно `begin; … rollback;`, потом по-настоящему; названия сверены по md5) |
| `013_crisis_alerts.sql` | Тревожный вопрос тьютору → куратору в Telegram (#88, `docs/teacher-report.md`, разд. 5а): таблица `crisis_alerts` — строка на тревожный обмен (`ai_messages.reply_kind = 'crisis'`) и куратора группы студента; pending / sent / failed / blocked / skipped. Только добавляет; новый `api/` пишет в неё из будильника — применять **до** слияния | #88 | — |
| `018_lesson_files.sql` | Материалы урока от автора (E2a, только expert): `lesson_files` (видео шага — файл Telegram или ссылка; файлы для участников, до 10), `lesson_file_await` (бот ждёт файл 10 минут), `lesson_file_sent` (повторная отправка в чат не чаще раза в минуту). Только добавляет; до применения кабинет показывает «загрузка ещё не включена», урок открывается как раньше. Откат до первой загрузки: `drop table lesson_file_sent, lesson_file_await, lesson_files;` | E2a | — |
| `019_lesson_restarts.sql` | «Пройти урок / курс заново» (эксперт, план 07.12, п. 17): `lesson_restarts` — строка на урок при каждом сбросе (`POST /api/restart`): `days` — дни занятий из удалённых ответов (серия дней не обнуляется), `restarted_at` — с этого момента уточнения личного вопроса считаются заново (`ai_messages` не трогаем). Только добавляет; до применения сброс отвечает 503 и ничего не удаляет, серия и уточнения — как раньше. Откат: `drop table lesson_restarts;` (сброшенные ответы откат не вернёт, серия у сбросивших станет короче) | план 07.12, п. 17 | — (ждёт выката) |
| `021_lesson_passes.sql` | Прошлые проходы в «Моей тетради» (эксперт, решение Светланы 07.12): `lesson_pass_answers` — «Пройти урок / курс заново» перед удалением копирует сюда по каждому шагу последний засчитанный ответ, номер прохода — по уроку (`subject_id`, `slug`); пустой проход не сохраняется. Тетрадь (`GET /api/notebook`, `GET /api/lessons/:id`) отдаёт их полем `passes`. Не зависит от 020, применять после 019. Только добавляет; до применения сброс удаляет без копии, тетрадь без прошлых проходов. Откат: `drop table lesson_pass_answers;` (прошлые проходы пропадут из тетради) | решение 07.12 | — (ждёт выката) |
| `025_help_replies.sql` | Ответ педагога на «Нужна помощь» (`docs/teacher-report.md`, разд. 5в): таблица `help_replies` (обращение, кто ответил, текст до 1000 знаков, время). Строка пишется, только когда Telegram принял сообщение участнику. RLS без политик |
| `026_help_notified.sql` | Когда бот сообщил педагогам об обращении «Нужна помощь» (`docs/teacher-report.md`, разд. 5б): колонка `help_requests.notified_at`. Ставится, когда Telegram принял сообщение хотя бы одному педагогу; пауза в 10 минут для того же участника считается только от таких обращений |

`seed.sql` в `college-tutor` не применялся.

Перед применением новую миграцию прогоняем в SQL Editor внутри `begin; … rollback;` — проверка на реальной схеме без изменений в базе.

Перед 006 — дублей действующих согласий родителя быть не должно (иначе индекс не создастся):

```sql
select user_id, count(*) from consents
 where kind = 'parental' and revoked_at is null
 group by user_id having count(*) > 1;
```

Перед 007 — версия Postgres не ниже 15 (`unique nulls not distinct`) и сколько преподавателей перенесётся в кураторы:

```sql
select version();
select count(*) from group_members where role = 'teacher';
```

После 008 — проверка:

```sql
select to_regclass('public.rate_limits') is not null as rate_limits,
       (select count(*) from information_schema.columns
         where table_name = 'ai_messages'
           and column_name in ('request_id','run_id','prompt_version','ai_raw','reply_kind')) as new_columns; -- ожидается true, 5
```

## 7. Окружения и бэкапы

| | Сейчас (пилот) | Позже |
|---|---|---|
| Проекты | Один (dev = prod) | Два: `college-tutor-dev` и `college-tutor` |
| Тариф | Free: 500 МБ, проект засыпает после ~7 дней простоя | Pro ($25/мес), когда пойдут реальные группы |
| Бэкапы | Free без восстановления на точку → раз в неделю экспорт (Database → Backups / `pg_dump`) | Ежедневные бэкапы Pro |

## 8. Следующие миграции (черновик)

- ~~**003** — уроки на двух языках~~ — сделано и применено (#21).
- **004** — личная ссылка студента (#5) — #35.
- **005** — согласие родителя отмечает куратор — #36.
- ~~**006** — под кабинет: одно согласие родителя + индексы~~ — применено 15.10.2026 (#44).
- **007** — вход сотрудников и основа этапа А (#63). `api/` переходит на `staff_assignments` в том же PR. Следом: убрать строки `group_members.role = 'teacher'`.
- Учёт расходов на AI и дневной лимит — отдельная миграция не нужна: токены и стоимость пишутся в `ai_messages` (002), индекс `ai_messages_user_day` уже есть. Лимит считает `api/`.
- Согласия и год рождения — сделаны в 002.
- Срок хранения учебных данных и удаление по запросу — решить до пилота (поле `users.delete_after` уже есть, нужна процедура).

## Открытые вопросы

- [x] Чья учётка Supabase и регион — учётка Светы, Frankfurt (`eu-central-1`).
- [x] Язык — оба: интерфейс и уроки на русском и казахском (решение 13.10.2026, #15). В базе — миграция 003, применена.
- [x] Возраст студентов — колледж с 15 лет, родительские согласия нужны (`consents.kind = 'parental'`, 002).
- [x] ФИО — вводит сам студент при первом входе (`full_name_source = 'self'`).
- [x] AI-провайдер — DeepSeek; личные данные туда не уходят (решение 13.10.2026, `docs/decisions.md`).
- [ ] Дневной лимит расходов на AI на студента (считается по `ai_messages`).
