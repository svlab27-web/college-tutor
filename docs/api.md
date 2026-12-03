# Сервер (`api/`) — план для #5 и #6

Владелец зоны: @Ehai1911 · ревью: @svlab27-web
Статус: каркас — #34, вход студента (#5) — в работе · 13.10.2026

## Коротко

- Сервер — **TypeScript, обработчики вида `Request → Response`**, не привязанные к платформе: те же файлы работают как Vercel Function (прототип) и как обычный Node-сервер `server/index.ts` (продакшен на своём сервере в РК, `docs/production.md`).
- База — **через `DATABASE_URL` и postgres.js**, без supabase-js (решение из #33): переезд с Supabase на свой PostgreSQL — замена адреса, а не переписывание. Модуль базы один — `api/_lib/db.ts`.
- Mini App ходит **только** в `/api/*` и в каждом запросе передаёт `initData` Telegram в заголовке `X-Telegram-Init-Data`. Сервер проверяет подпись и по ней узнаёт студента.
- Правильные ответы, тесты и варианты **никогда не уходят в браузер** — проверка и запись результата только на сервере.
- В обычном браузере (без Telegram) прототип продолжает работать как демо на localStorage — для показа.

## 0. Что нужно до первой строки кода

1. **Vercel:** Root Directory уже корень репозитория (`./`), `app` — Output Directory; это же записано в `vercel.json`. Функции из корневой `api/` Vercel видит — проверено на превью #34 (`/api/health`).
2. **Переменные окружения в Vercel** (Production + Preview), см. `.env.example`:
   - `DATABASE_URL` — Supabase → **Connect** → **Transaction pooler** (порт 6543, IPv4). Прямая строка `db.<ref>.supabase.co` работает только по IPv6 — Vercel её не видит. В postgres.js — `prepare: false`;
   - `BOT_TOKEN`, `TG_WEBHOOK_SECRET` — есть;
   - `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` — есть (DeepSeek, `docs/decisions.md`);
   - `APP_URL` (кнопка бота), `BOT_USERNAME` (по умолчанию `tutornvl_bot`).
   Вписывает владелец Vercel; значения в чат и код не пишем.
3. **Лимит Hobby — 12 функций.** Одна функция `api/index.ts` на все `/api/*` (`vercel.json`: rewrite `/api/<путь>` → `/api?__path=<путь>`, функция восстанавливает путь), включая вебхук бота `/api/bot`. Общий код — в `api/_lib/` (файлы с `_` функциями не считаются).

## 1. Вход (#5)

```
Куратор заводит группу (лучше списком колледжа): ФИО, год рождения, отметка о согласии родителя
        → каждому студенту — личная одноразовая ссылка (кабинет: «Скопировать» / QR)
Студент → t.me/tutornvl_bot?startapp=<код своей ссылки>
        → Mini App открывается, в initData есть start_param = код
        → GET /api/me  (заголовок X-Telegram-Init-Data)
        → сервер: проверка подписи → ссылка привязывает Telegram к заведённому студенту
        → ответ: кто я, роль, группы, язык, что ещё нужно (согласие, согласие родителя)
```

**Проверка `initData`** (`api/_lib/auth.ts`):
- `secret = HMAC_SHA256(key="WebAppData", data=BOT_TOKEN)`;
- строка проверки — все поля кроме `hash`, по алфавиту, `key=value` через `\n`;
- `HMAC_SHA256(secret, строка) == hash` (сравнение за постоянное время);
- `auth_date` не старше 24 часов и не из будущего;
- `initDataUnsafe` и `username` для личности **не используем** — только `user.id` из проверенной строки.

**Личная ссылка** (миграция `004_personal_invites.sql`, #35; решение 14.10.2026): одна ссылка — один заранее заведённый студент (`invites.user_id`), одноразовая, у студента одна действующая ссылка. Код = `start_param` целиком, 16–64 символа `A-Z a-z 0-9 _ -`. Вход — одна транзакция (`api/_lib/invites.ts`): статусы `joined`, `already_yours` (своя ссылка повторно), `used` (ссылкой вошёл другой Telegram; название группы ему не показываем), `already_registered` (этот Telegram уже у другого студента, в том числе если две ссылки открыты одновременно), `expired`, `revoked`, `invalid`. Ссылка преподавателя — всегда со сроком. Утекла — куратор отзывает и выдаёт новую. Общей ссылки группы для реальных студентов нет. Преподавателя так же приглашает администратор колледжа. Демо-параметры `startapp=student` / `teacher` приглашениями не считаются; Telegram без личной ссылки — демо, в базу ничего не пишем.

**Ссылку перехватили — «отвязать Telegram»** (кабинет #9, кнопка — @svlab27-web). Если по ссылке студента вошёл чужой Telegram, «Новая ссылка» не поможет: студент уже привязан к чужому Telegram, а настоящий студент без входа не может даже написать куратору (403).

`POST /api/curator/students/:id/unlink` — только куратор группы этого студента (`staff_assignments.role = 'curator'`, 007) или администратор колледжа. В одной транзакции:
- `users.telegram_user_id = null` — чужой Telegram больше не видит данные студента;
- все действующие ссылки студента отзываются (`invites.revoked_at = now()`);
- согласие на обработку ПД, данное с отвязанного Telegram, отзывается (`revoked_at`) — его давал, возможно, не студент; согласие родителя (отметка куратора) остаётся;
- прогресс и попытки остаются — они привязаны к `user_id`.

Ответ — `{ ok: true }`; дальше куратор выдаёт новую ссылку («Новая ссылка» / QR), студент входит и заново даёт согласие. В лог — кто, когда и какого студента отвязал (без Telegram ID).

**Первый вход:**
- ФИО и год рождения вносит **куратор** — студент их не вводит и не меняет (`POST /api/me` с ними → 409); ошибка — «сообщить об ошибке» (`POST /api/help`, `kind = name_error`);
- согласие на обработку ПД → `POST /api/consent` (`kind = personal_data`, текущая `doc_version`, `granted_via = telegram`, копия `telegram_user_id`); устаревшая версия текста → 409, показать заново;
- **младше 18** без согласия родителя — только демо без сохранения прогресса. Год, в котором исполняется 18, считаем несовершеннолетним — безопаснее;
- **согласие родителя отмечает куратор** по документам колледжа (миграция `005_parental_consent.sql`, #36): бумага или список, собранный при зачислении (`document_ref` — где лежит). Можно до первого входа студента. Из Telegram студента не принимаем.

**Бот** (`POST /api/bot`, вебхук с проверкой `X-Telegram-Bot-Api-Secret-Token`):
- ответ уходит прямо в ответе на вебхук — без исходящих запросов и без токена бота в коде обработчика;
- `/start <код>` → кнопка `t.me/tutornvl_bot?startapp=<код>` (тогда код придёт в `initData` подписанным);
- `/start` → кнопка `web_app` на `APP_URL`; `/help` → коротко, как пользоваться;
- в группах бот молчит; Telegram повторяет запрос при любом ответе, кроме 200, — поэтому на непонятное 200 без действия.
- Вебхук ставим после merge входа: `setWebhook` на `https://<домен>/api/bot` с `secret_token` (команда — в `docs/production.md`, п. 6).

## 2. Уроки, ответы, прогресс (#6)

| Метод | Путь | Что делает |
|---|---|---|
| GET | `/api/health` | Жив ли сервер и доступна ли база (#34) |
| GET | `/api/me` | Профиль, роль, группы, язык, что не заполнено. По `start_param` — вступление в группу |
| POST | `/api/me` | Язык интерфейса (ФИО и год — только куратор) |
| POST | `/api/consent` | Согласие на обработку ПД |
| POST | `/api/bot` | Вебхук Telegram |
| GET | `/api/lessons` | Опубликованные уроки + прогресс студента |
| GET | `/api/lessons/:id?lang=kk` | Урок без серверных полей; язык: `kk` из `lesson_translations` (если `approved`), иначе основной |
| POST | `/api/answer` | Проверить ответ, записать `attempts`, обновить `progress` |
| POST | `/api/hint` | Следующая подсказка (лестница 1→2→3), запись в `hint_events`; в самостоятельной задаче — отказ |
| POST | `/api/tutor` | ИИ-диалог по шагу: «Объясни мой ответ», вопрос, «Что значит …?» — только со согласиями; контракт — `docs/ai-dialog.md`, разд. 9 |
| POST | `/api/help` | Обращение куратору: «ошибка в ФИО» — сразу; «нужна помощь» — когда есть согласия (иначе 403) → `help_requests` (+ уведомление в Telegram, позже) |

**Что вырезается из урока перед отправкой в браузер:** `expected`, `tests`, `solution`, `number_part.expected`, `variants`, `free_input`, `common_mistakes.pattern`. Остаётся то, что студент видит: тексты, `options`, `hints` (выдаются по одной через `/api/hint`), `checks` (таблица кассы и так показывает ожидаемое).

**`POST /api/answer`** — тело `{ lesson_id, step_id, answer, request_id }`:
- `choice` — индекс; `number` — `|ответ − value| ≤ tolerance` с тем же разбором чисел, что в прототипе (пробелы, ₸, м², кв.м…); `number_part` — обе части должны быть верны;
- самостоятельная задача: вариант выбирает **сервер** (детерминированно по студенту и уроку), браузер получает только тексты своего варианта;
- `request_id` (uuid от клиента) + `unique (user_id, request_id)` — повтор запроса не создаёт дубль;
- ответ: `{ correct, feedback, progress }`, где `feedback` — из `success` / `common_mistakes` / общий;
- пишем `attempts.language` и `is_independent`; прогресс сохраняем, только если `can_save_progress` (согласия есть);
- в прототипной фазе результаты из браузерной проверки помечаем отдельно (решение по #7).

### Минимум к показу 16.10 — контракт

Отличия от плана выше (договорились 15.10, уточнено по ревью #48): `/api/hint` пока нет — `hints` приходят в уроке целиком, лестницу по одной держит фронт. `checks` (таблица проверки) и `free_input` (код, формулы) выдают ответ шага, поэтому приходят **только после верного ответа**: в ответе `POST /api/answer` (поле `reveal`) и потом в `GET /api/lessons/:id` у пройденных шагов; `free_input` — без `solution`, проверяется в браузере и в прогресс не идёт, в самостоятельной не приходит вовсе. AI-подсказок нет.

Кто: любой с проверенным `initData`. Незаведённый Telegram (демо) получает уроки и проверку ответа, но ничего не сохраняется. Сохраняем попытки и прогресс, только если `can_save_progress` (как в `/api/me`). Студенту — только опубликованные уроки (`is_published`); куратору и админу — все, с `is_published: false`.

Язык: `?lang=kk` → перевод из `lesson_translations`, если он `approved`; иначе основной текст. Какой язык отдан — в поле `language`.

**`GET /api/lessons?lang=ru`**

```json
{
  "can_save_progress": true,
  "lessons": [
    {
      "id": "8b0e…", "subject": "python", "slug": "01-skidka-v-kafe",
      "title": "Почини скидку в студенческом кафе", "skill": "Условия и граничные значения",
      "minutes": 10, "week": 4, "order": 1, "language": "ru", "is_published": true, "steps_total": 4,
      "progress": { "completed_steps": 1, "current_step": "s2", "completed_at": null }
    }
  ]
}
```

`progress` — `null`, если студент урок не начинал или прогресс не сохраняется.

**`GET /api/lessons/:id?lang=ru`** — урок без серверных полей + прогресс:

```json
{
  "can_save_progress": true,
  "lesson": {
    "id": "8b0e…", "subject": "python", "slug": "01-skidka-v-kafe", "title": "…", "skill": "…",
    "minutes": 10, "story": "…", "material": "…", "language": "ru", "is_published": true,
    "steps": [
      { "id": "s1", "title": "…", "prompt": "…", "answer_type": "choice", "options": ["…", "…"],
        "hints": ["намёк", "вопрос", "пример"], "simple": "…" },
      { "id": "s3", "title": "…", "prompt": "…", "code": "…", "answer_type": "choice", "options": [">", ">=", "<", "=="],
        "hints": ["…"],
        "checks": [{ "input": 999, "expect": 999 }], "free_input": [{ "prompt": "…", "answer_type": "code", "starter_code": "…", "tests": [{ "call": "…", "expect": 900 }] }] },
      { "id": "s4", "title": "…", "independent": true, "prompt": "текст выбранного сервером варианта",
        "answer_type": "choice", "options": ["…"], "number_part": { "label": "Сумма за заказ…, ₸" }, "hints": [] }
    ]
  },
  "progress": {
    "lesson_id": "8b0e…", "steps_total": 4, "completed_steps": 2, "completed": ["s1", "s2"],
    "current_step": "s3", "completed_at": null,
    "independent": { "solved": false, "first_try": null }
  }
}
```

Вырезано: `expected`, `number_part.expected`, `solution`, `variants`, `common_mistakes`; `checks` и `free_input` — у ещё не пройденных шагов (в примере s3 уже пройден). В самостоятельной задаче `prompt` / `options` / `number_part.label` — уже выбранного варианта. Список уроков — в порядке плана: предмет, `week`, `order`.

**`POST /api/answer`** — тело:

```json
{ "lesson_id": "8b0e…", "step_id": "s4", "request_id": "c1f5…-uuid", "hints_used": 0, "lang": "ru",
  "answer": { "choice": 1, "number": "1 700 ₸" } }
```

`answer`: `choice` — индекс варианта (число); `number` — строка или число (`"1 700 ₸"`, `"10,5 м²"`, `"0,125"`; запятая — всегда десятичный знак, тысячи — только пробелами; две запятые или запятая с точкой — «введите число»); шаг `choice` с `number_part` — `{ "choice": 1, "number": "1700" }`; шаг `number` с `number_part` — `{ "number": "3", "part": "5" }`. `request_id` — uuid, новый на каждое нажатие «Проверить»: повтор того же запроса возвращает прежний результат, тот же `request_id` с другим ответом или шагом — `409 request_reused`. `hints_used` — сколько подсказок открыто на этом шаге (0–3).

Ответ `200`:

```json
{
  "correct": false,
  "parts": { "choice": true, "number": false },
  "feedback": "Пока не так. Возьмите подсказку — готовый ответ не дадим.",
  "saved": true,
  "progress": { "lesson_id": "8b0e…", "steps_total": 4, "completed_steps": 3, "completed": ["s1", "s2", "s3"],
                "current_step": "s4", "completed_at": null, "independent": { "solved": false, "first_try": false } }
}
```

`attempt_id` — id записанной попытки (только при `saved: true`): по нему «Объясни мой ответ» (`POST /api/tutor`, `mode: explain`). `parts` — только у шагов с `number_part`: `{ choice, number }` или `{ number, part }`. `reveal` — `{ checks?, free_input? }`, только при `correct: true`. `saved: false` и `progress: null` — демо или нет согласий. Самостоятельная у заведённого студента без согласий — `correct: null` и текст «проверим, когда включится сохранение» (чтобы нельзя было перебрать ответ до согласия); демо проверяется как обычно. Ошибки: `400 bad_answer` (не тот формат), `404 lesson_not_found` / `step_not_found`, `409 request_reused`, `422 browser_check` (тип ответа проверяется в браузере: `formula`, `code`).

**Ответ словом / фразой** (`answer_type: "text"`, язык и не только): `answer` — строка до 200 знаков. В уроке `expected: { "accept": ["an apple", "one apple"], "case"?: false, "punct"?: false }`. Сервер сравнивает без учёта регистра (и `ё` = `е`), лишних пробелов, знаков по краям (`. , ! ? ; : …` кавычки, скобки) и вида апострофа / кавычек (`’ ‘ ʼ` → `'`, `« » “ ”` → `"`; одинарные кавычки вокруг всего ответа снимаются), дефисов (`‐ ‑ ‒ –` → `-`) и невидимых знаков (нулевой ширины, мягкий перенос); `ё` = `е` всегда; знаки внутри фразы важны. Слово из латинских и кириллических букв сразу («an аpple» с русской «а») — неверно, но с подсказкой «проверьте раскладку». В «Объясни мой ответ» ответ словом уходит в ИИ, только если в нём нет похожего на личные данные (та же проверка, что у вопроса в чате, со словарём фамилий; иначе — «данные скрыты»). `case: true` — регистр важен, `punct: true` — знаки по краям тоже. Опечатки не прощаем (язык): артикли, сокращения, синонимы педагог перечисляет в `accept`. `common_mistakes.pattern` сравнивается так же. В `attempts.answer` — `{ "text": "<нормализованный ответ, до 100 знаков>" }`. `lessons:check`: `accept` непустой, без повторов после нормализации, частая ошибка не совпадает с верным ответом.

**`GET /api/curator/progress?group_id=`** — вкладка «Прогресс» (только чтение, доступ как у `/api/curator/students`):

```json
{
  "group_id": "…",
  "lessons": [{ "id": "8b0e…", "subject": "python", "slug": "01-skidka-v-kafe", "title": "…", "steps_total": 4 }],
  "students": [
    { "id": "…", "full_name": "Иванов Петр", "can_save_progress": false,
      "lessons": {
        "8b0e…": { "completed_steps": 2, "current_step": "s3", "completed_at": null,
                   "last_activity": "2026-10-16T09:12:00Z", "attempts": 5, "hints_used": 3,
                   "independent": { "solved": false, "first_try": null } }
      } }
  ]
}
```

`lessons` у студента — только начатые уроки. `first_try` — самостоятельная решена с первой попытки (`null` — ещё не пробовал).

## 2а. Кабинет куратора (#9, часть 1)

Доступ — по ролям 007 (#63, `api/_lib/staff.ts`), `users.role = 'admin'` и `group_members.role = 'teacher'` для прав больше не читаются:

| Кто | Список, ссылки, согласия, ФИО, отвязка | Прогресс, обращения | «Решено» в обращении |
|---|---|---|---|
| Куратор группы (`staff_assignments.role = 'curator'`) | своя группа | своя группа | да |
| Педагог группы (`'teacher'` + предмет) | — | своя группа; в прогрессе — только уроки своих предметов | да |
| Методист (`staff_roles.role = 'methodist'`) | — | все группы | — |
| Администратор колледжа (`staff_roles.role = 'admin'`) | все группы | все группы | да |

Чужая или несуществующая группа / студент — одинаково 404. Личность — только из `initData`; `telegram_user_id` наружу не отдаём. Отключённый сотрудник (`disabled_at`) — как незнакомый Telegram. Код: `api/_lib/staff.ts`, `api/_lib/routes/curator.ts`, тесты — `tests/curator.db.test.ts`, `tests/staff-api.db.test.ts`.

| Метод | Путь | Что делает |
|---|---|---|
| GET | `/api/curator/groups` | Мои группы (администратор и методист — все): `curator`, `subjects` (где я педагог), `can_manage`, `students`, `linked`; в ответе ещё `admin`, `methodist` |
| GET | `/api/curator/students?group_id=` | Список группы: ФИО, дата/год рождения, `minor`, `linked` (вошёл), `has_consent`, `parental` (`document_ref`), действующая `invite` (`token`, `expires_at`), `needs`, `name_errors`, `open_help` |
| POST | `/api/curator/students` | Завести студента `{ group_id, full_name, birth_date \| birth_year }` → сразу личная ссылка |
| POST | `/api/curator/students/bulk` | Список группы разом `{ group_id, students: [...] }`, до 100; всё или ничего — ошибки и повторы (в списке и с группой) по номерам строк. Разбор файла (Excel, CSV, Word) и правка — в браузере (`app/roster-import.js`) |
| PATCH | `/api/curator/students/:id` | Исправить ФИО / дату рождения; закрывает обращения «ошибка в ФИО» |
| POST | `/api/curator/students/:id/invite` | Новая личная ссылка (`i_` + 16 символов без похожих, срок 30 дней); прежняя отзывается |
| POST | `/api/curator/students/:id/parental` | Отметить согласие родителя `{ parent_name, document_ref, source: paper \| college_list }`; повторно — 409 |
| DELETE | `/api/curator/students/:id/parental` | Снять отметку (ошиблись студентом) — `revoked_at` |
| POST | `/api/curator/students/:id/unlink` | «Отвязать Telegram» — как описано в п. 1; в лог — кто кого отвязал, без Telegram ID |
| GET | `/api/curator/help?group_id=&status=new\|all` | Обращения группы (`POST /api/help`): `id`, `student_id`, `full_name`, `lesson_id`, `lesson_title`, `kind` (`help` / `name_error`, префикс «Ошибка в ФИО:» срезан), `text`, `status`, `created_at`, `resolved_at`; новые сверху, до 200 |
| PATCH | `/api/curator/help/:id` | `{ status: "resolved" \| "new" }` — «решено» / вернуть; только обращения своих групп (админ — любые), иначе 404. «Ошибка в ФИО» закрывается и сама, когда куратор исправил ФИО |

Дату рождения куратор видит (он её вносил); студенту она не отдаётся. Дальше (часть 2): прогресс и «кто застрял», задания со сроком, ответы на обращения, КТП → черновики AI, выгрузка в Excel.

## 2б. Сотрудники и группы — кабинет администратора колледжа (#63)

Решение 18.10.2026: после передачи колледж заводит сотрудников и группы сам, без нас. Мы заводим только первых администраторов — `npm run --silent staff:sql -- --admin="Фамилия Имя" > admin.sql` (SQL для SQL Editor / psql, ссылка — в терминал). Советуем двух администраторов: если уйдут оба, айтишник колледжа восстанавливает доступ тем же скриптом — `--recover="Фамилия Имя"` (отвязывает прежний Telegram, снимает «отключён», возвращает роль, новая ссылка).

**Вход сотрудника** — как у студента: `GET /api/me` со `start_param` = код ссылки `invites.role = 'staff'` (без группы, одноразовая, 48 ч). Ответ `join`: `{ status: "joined", staff: true }`; дальше `/api/me` отдаёт `staff: { admin, methodist, groups: [{ id, title, language, curator, subjects }] }` — по нему интерфейс показывает вкладки. Telegram, привязанный к студенту, ссылкой сотрудника не привязать (`already_registered`).

Только `staff_roles.role = 'admin'`, иначе 403 `admin_only`. Код: `api/_lib/routes/admin.ts`, тесты — `tests/staff-api.db.test.ts`, `tests/staff-sql.db.test.ts`.

| Метод | Путь | Что делает |
|---|---|---|
| GET | `/api/admin/staff` | Сотрудники: `full_name`, `admin`, `methodist`, `assignments` (`id`, `group_id`, `group_title`, `role`, `subject_id`), `linked`, `disabled`, действующая `invite`; `admins_active` — сколько действующих администраторов (меньше 2 — интерфейс предупреждает) |
| POST | `/api/admin/staff` | Завести `{ full_name, admin?, methodist?, assignments?: [{ group_id, role: curator \| teacher, subject_id? }] }` → `staff` + `invite` (`token`, `expires_at`, 48 ч) |
| PATCH | `/api/admin/staff/:id` | `{ full_name?, admin?, methodist? }` |
| POST | `/api/admin/staff/:id/assignments` | Назначить `{ group_id, role, subject_id? }` — педагогу предмет обязателен; повтор — 409 `already_assigned` |
| DELETE | `/api/admin/staff/:id/assignments/:assignment_id` | Снять назначение |
| POST | `/api/admin/staff/:id/invite` | Новая ссылка, прежние отзываются. Уже вошёл — 409 `already_linked`; `{ relink: true }` — сменил Telegram: прежний отвязывается. Себя отвязать нельзя (400 `self`) |
| POST | `/api/admin/staff/:id/disable` | Уволен: `disabled_at`, Telegram отвязан, ссылки отозваны; запись остаётся (история согласий). Себя — 400 `self` |
| POST | `/api/admin/staff/:id/enable` | Вернуть; войдёт по новой ссылке |
| GET | `/api/admin/groups` | Все группы: `students`, `staff` (`user_id`, `full_name`, `role`, `subject_id`) + список `subjects` для назначений |
| POST | `/api/admin/groups` | `{ title, language?: ru \| kk }`; такое название уже есть — 409 |
| PATCH | `/api/admin/groups/:id` | `{ title?, language? }` |

Последнего действующего администратора нельзя ни отключить, ни лишить роли — база не даст (007, `staff_keep_admin`), ответ 409 `last_admin`. В журнал — кто кому выдал ссылку / кого отключил, без самой ссылки и Telegram ID.

## 3. Уроки из `content/` в базу

`scripts/sync-lessons.ts` (проверка — `scripts/lessons.ts`):

- `npm run lessons:check` — только проверка файлов, без базы. В CI — через тест `tests/lessons.test.ts` (проверяет настоящие файлы `content/`): схема `content/lesson.schema.json` + смысл (индекс ответа в пределах вариантов, у самостоятельной задачи нет подсказок, подсказок ≤ 3, id шагов не повторяются), имя файла ↔ `subject`/`slug`/`language`, перевод `.kk.json` совпадает с основным по «нетекстовым» полям (правила в шапке `003`).
- `npm run lessons:sync` — проверка + запись в базу из `DATABASE_URL`, одной транзакцией. Ошибка в любом файле — в базу ничего.
  - урок = одна запись `lessons (subject_id, slug, version = 1)`; повторный запуск обновляет её, `id` не меняется — попытки и прогресс не теряются; без изменений — ничего не пишет;
  - `is_published = status = 'approved'` (утверждает преподаватель), `approved_by` из файла; перевод — `lesson_translations` со своим статусом;
  - уроки, которых нет в `content/`, не удаляются (на них ссылаются попытки) — скрипт только сообщает.
- **План семестра (КТП)** — `content/plans/<slug>.json` (не урок, в `lessons` не пишется): недели по порядку, у каждой тема, часы, «знать», «уметь» и `lessons` — slug уроков. У урока из плана поля `week` и `order` (место в неделе) обязаны совпадать с планом — по ним приложение показывает уроки в порядке КТП (`order by (content->>'week')::int, (content->>'order')::int`). `lessons:check` проверяет: урок из плана существует, недели без пропусков, сумма часов = `hours_total`, урок с `week` не потерян из плана. Читаемый документ для преподавателя — `python3 scripts/plan-doc.py .` → `docs/plan-python-1-semestr.md`. В базу план пока не пишем — понадобится таблица для вкладки «Уроки» в кабинете.
- **Тесты кода** (`tests[].call`): выражение Python, которое вычисляется после запуска кода студента, результат сравнивается с `expect` через `==`. Особое значение `__stdout__` — весь вывод программы на экран (для заданий без функций, неделя 1).
- В `options` бывает перенос строки `\n` — это код из нескольких строк: показывать моноширинным блоком.

Запуск на базе прототипа (строку Transaction pooler не вставлять в чат и не сохранять в файлы — её спросит терминал, на экран не выводится; работает и в bash, и в zsh):

```bash
printf "Строка подключения: " && read -rs DATABASE_URL && echo && export DATABASE_URL && npm run lessons:sync; unset DATABASE_URL
```

**Без строки подключения — через Supabase SQL Editor** (так загружены уроки 16.10). `DATABASE_URL` в Vercel помечена Sensitive — посмотреть её нельзя; сбрасывать пароль базы ради загрузки — риск уронить прод. Вместо этого:

```bash
npm run --silent lessons:sql > lessons.sql
```

```bash
LANG=en_US.UTF-8 pbcopy < lessons.sql
```

→ Supabase → SQL Editor → New query → Cmd+V → Run. Затем проверка: `npm run --silent lessons:sql -- --verify > verify.sql`, тем же путём → ответ «всё совпадает: N из N». Копировать **только как UTF-8**: без `LANG` macOS вставит русский текст кракозябрами. SQL делает ровно то же, что `syncLessons` (тест `tests/lessons-sql.db.test.ts`).

Уроки Python 01–08 утверждены (`approved`, Светлана Петухова, 16.10.2026) — после sync студенты их видят; урок математики — `review`, переводы — `draft` (на kk студент видит русский текст). Утверждать — только через файл: sync ставит `is_published` по `status` и снимет публикацию, поставленную в базе вручную. Автозапуск после merge (GitHub Action с секретом `DATABASE_URL`) — когда понадобится.

## 4. Безопасность — чек-лист ревью для каждого PR в `api/`

- [ ] Личность — только из проверенного `initData`
- [ ] Каждый запрос к базе фильтрует по `user_id` студента (или по группам преподавателя)
- [ ] Серверные поля урока не попадают в ответ
- [ ] Ключи только из `process.env`, ничего в логах; `telegram_user_id` наружу не отдаём
- [ ] Лимит запросов на студента (ответы, подсказки, AI)
- [ ] Ошибки — понятный текст для студента, подробности — только в логах
- [ ] Тест на настоящем Postgres в CI, если меняется работа с базой

## 5. Порядок PR

| # | PR | Статус |
|---|---|---|
| 1 | Каркас: `vercel.json`, `package.json` (Node 24), `api/_lib` (база, `initData`, маршрутизатор), `GET /api/health`, `server/index.ts`, CI | #34 |
| — | Миграции: `004` личная ссылка студента, `005` согласие родителя отмечает куратор | #35, #36 |
| 2 | **#5**: `GET/POST /api/me`, вход по личной ссылке, согласие, обращения (`/api/help`), бот `/start` | #37 |
| 3 | Синхронизация уроков + загрузка 2 уроков (ru + kk draft) | — |
| 4 | **#6**: уроки, ответы, подсказки, прогресс | после 2, 3 |
| 5 | Интерфейс ходит в API внутри Telegram (зона @svlab27-web), вкладка «Преподавателю» по роли | после 4 |
| 6 | **#9** API кабинета: список группы (ФИО, год), выдача и отзыв личных ссылок («Скопировать» / QR, кто уже вошёл), «отвязать Telegram», отметки о согласии родителей, прогресс и «кто застрял», задания со сроком, план занятий (КТП → черновики AI → утверждение), ответы на обращения, «кто не заходил», выгрузка в Excel; затем **#7** проверка Python | после 4 |

## Открытые вопросы

- [x] Root Directory в Vercel — уже корень репо, переключать не нужно (Светлана)
- [x] Ключи в Vercel — вписаны; осталось `DATABASE_URL` (Transaction pooler)
- [x] Младше 18 без родительского согласия — только демо без сохранения
- [x] Приглашения — личная одноразовая ссылка каждому студенту, данные вносит куратор (004, решение 14.10.2026)
- [x] Согласие родителя — отмечает куратор по документам колледжа (005)
- [ ] Текст согласия на обработку ПД (`doc_version`) — от заказчиков; сейчас `draft-2026-10`
- [ ] Отзыв согласия «через бота» — добавить команду или убрать из текста
- [x] Администратор продакшен-сервера — Эльвира; кто заменяет — решить
