// Кабинет куратора (#9), часть 1 — список группы, личные ссылки, согласие родителя.
//
// Права — по ролям из 007 (api/_lib/staff.ts): список, ссылки, согласия — куратор группы и
// администратор колледжа; прогресс и обращения — ещё педагог группы и методист (только чтение).
//
// GET   /api/curator/groups                         — мои группы (у администратора и методиста — все) со счётчиками и ролями
// GET   /api/curator/students?group_id=…            — список группы: ФИО, возраст, согласия, ссылка, вход
// POST  /api/curator/students                       — завести студента { group_id, full_name, birth_date | birth_year } + ссылка
// POST  /api/curator/students/bulk                  — список группы разом { group_id, students: [...] } (до 100), всё или ничего
// PATCH /api/curator/students/:id                   — исправить ФИО / дату рождения (закрывает «ошибку в ФИО»)
// POST  /api/curator/students/:id/invite            — новая личная ссылка, прежняя отзывается
// POST  /api/curator/students/:id/parental          — отметить согласие родителя { parent_name, document_ref, source? }
// DELETE /api/curator/students/:id/parental         — снять отметку (ошиблись студентом)
// POST  /api/curator/students/:id/unlink            — «отвязать Telegram», если ссылку перехватили (docs/api.md, п. 1)
// GET   /api/curator/help?group_id=…&status=new|all  — обращения группы: «нужна помощь» и «ошибка в ФИО», новые сверху
// PATCH /api/curator/help/:id                       — { status: 'resolved' | 'new' } — отметить «решено» / вернуть
// PATCH /api/curator/groups/:id                     — { careful_mode: boolean } — «Бережный режим» потока (эксперт, D6)
// POST  /api/curator/groups                         — { title, subject_id } — новый поток автора (эксперт): автор — куратор, курс привязан
//
// Дату рождения куратор видит — он её вносил. Студенту дата не отдаётся (me.ts).

import { db } from '../db';
import { HttpError, json } from '../http';
import { issueInvite, rosterFields, UUID } from '../curator';
import { consentVersion, isMinor, profileStatus, todayInKazakhstan } from '../profile';
import { readJson, requireIdentity } from '../session';
import { groupAccessSql, requireGroup, requireStaff, requireStudent, staffGroups } from '../staff';
import { carefulOf, setCareful } from '../careful';
import { editionInfo, isExpert } from '../edition';
import { GROUP_TITLE } from './admin';

// Эксперт: участники только взрослые (решение Светланы 04.12) — и при правке данных в кабинете, как в анкете (POST /api/join)
function adultsOnly(f: { birth_year?: number; birth_date?: string | null }): void {
  if (!isExpert() || f.birth_year === undefined) return;
  if (isMinor({ date: f.birth_date ?? null, year: f.birth_year }, todayInKazakhstan()) !== false) {
    throw new HttpError(400, 'adults_only', 'Курс для взрослых (18+). Если 18 исполняется в этом году, укажите полную дату рождения.');
  }
}

const NAME_ERROR_PREFIX = 'Ошибка в ФИО:'; // так help.ts записывает «сообщить об ошибке»

function studentId(req: Request): string {
  const id = new URL(req.url).pathname.split('/')[4] ?? '';
  if (!UUID.test(id)) throw new HttpError(404, 'student_not_found', 'Студент не найден в ваших группах.');
  return id;
}

interface StudentRow {
  id: string;
  full_name: string | null;
  birth_year: number | null;
  birth_date: string | null;
  linked: boolean;
  has_consent: boolean;
  parental_document: string | null;
  parental_at: string | null;
  invite_token: string | null;
  invite_expires_at: string | null;
  invite_expired: boolean;
  name_errors: number;
  open_help: number;
  access_until: string | null;
  by_course_link: boolean;
}

function studentOut(s: StudentRow, today: string) {
  const status = profileStatus({
    fullName: s.full_name,
    birth: { date: s.birth_date, year: s.birth_year },
    hasConsent: s.has_consent,
    hasParentalConsent: s.parental_document !== null,
    today,
  });
  return {
    id: s.id,
    full_name: s.full_name,
    birth_date: s.birth_date,
    birth_year: s.birth_year,
    minor: status.minor,
    linked: s.linked, // вошёл по личной ссылке (Telegram привязан)
    has_consent: s.has_consent,
    parental: s.parental_document ? { document_ref: s.parental_document, at: s.parental_at } : null,
    invite: s.invite_token
      ? { token: s.invite_token, expires_at: s.invite_expires_at, expired: s.invite_expired }
      : null,
    needs: status.needs,
    can_save_progress: status.canSaveProgress,
    name_errors: s.name_errors,
    open_help: s.open_help,
    access_until: s.access_until ? new Date(s.access_until).toISOString() : null, // #108 ②: «доступ до» (null — бессрочно)
    by_course_link: s.by_course_link, // вошёл по ссылке курса и сам заполнил анкету
  };
}

async function loadStudents(groupId: string, onlyId?: string) {
  const sql = db();
  const rows = await sql<StudentRow[]>`
    select u.id, u.full_name, u.birth_year, u.birth_date::text,
           (u.telegram_user_id is not null) as linked,
           exists (select 1 from consents c where c.user_id = u.id and c.kind = 'personal_data'
                     and c.doc_version = ${consentVersion()} and c.revoked_at is null) as has_consent,
           pc.document_ref as parental_document, pc.granted_at as parental_at,
           inv.token as invite_token, inv.expires_at as invite_expires_at,
           coalesce(inv.expires_at <= now(), false) as invite_expired,
           (select count(*)::int from help_requests h
             where h.user_id = u.id and h.status = 'new' and h.text like ${NAME_ERROR_PREFIX + '%'}) as name_errors,
           (select count(*)::int from help_requests h
             where h.user_id = u.id and h.status = 'new' and h.text not like ${NAME_ERROR_PREFIX + '%'}) as open_help,
           -- Колонки 014 читаем только у эксперта: колледж не зависит от порядка выкладки кода и 014 (ревью Эльвиры 63182)
           ${isExpert() ? sql`m.access_until, (m.course_link is not null) as by_course_link` : sql`null::timestamptz as access_until, false as by_course_link`}
      from group_members m
      join users u on u.id = m.user_id and u.role = 'student'
      left join lateral (
        select c.document_ref, c.granted_at from consents c
         where c.user_id = u.id and c.kind = 'parental' and c.revoked_at is null
         order by c.granted_at desc limit 1) pc on true
      left join lateral (
        select i.token, i.expires_at from invites i
         where i.user_id = u.id and i.used_at is null and i.revoked_at is null
         limit 1) inv on true
     where m.group_id = ${groupId} and m.role = 'student'
       and (${onlyId ?? null}::uuid is null or u.id = ${onlyId ?? null}::uuid)
     order by u.full_name nulls last, u.created_at`;
  const today = todayInKazakhstan();
  return rows.map((r) => studentOut(r, today));
}

export async function getCuratorGroups(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const mine = await staffGroups(sql, staff);
  const counts = mine.length
    ? await sql<{ id: string; students: number; linked: number }[]>`
        select s.group_id as id,
               count(*)::int as students,
               count(*) filter (where u.telegram_user_id is not null)::int as linked
          from group_members s join users u on u.id = s.user_id
         where s.role = 'student' and s.group_id in ${sql(mine.map((g) => g.id))}
         group by s.group_id`
    : [];
  const byId = new Map(counts.map((c) => [c.id, c]));
  // can_manage — список, ссылки, согласия (куратор группы, администратор колледжа);
  // без него группа только для «Прогресса» и «Обращений» (педагог, методист)
  // «Бережный режим» (D6) — только эксперту; null — миграция 017 ещё не применена, переключатель не показываем
  const careful = isExpert() ? await carefulOf(sql, mine.map((g) => g.id)) : null;
  const groups = mine.map((g) => ({
    ...g,
    can_manage: staff.admin || g.curator,
    students: byId.get(g.id)?.students ?? 0,
    linked: byId.get(g.id)?.linked ?? 0,
    ...(careful ? { careful_mode: careful.get(g.id) ?? false } : {}),
  }));
  // Предметы колледжа — для вкладки «Отчёт»: названия, а методисту и администратору — выбор любого предмета
  const subjects = await sql<{ id: string; title: string; title_kk: string | null }[]>`select id, title, title_kk from subjects order by position, id`;
  // Эксперт: «Новый поток» — автору (администратор установки или куратор потока); курсы — с опубликованными уроками,
  // не администратору — только те, что он уже ведёт (иначе помощник-куратор стал бы «автором» чужого курса: материалы, ссылки)
  const courses = isExpert() && canCreateGroup(staff, mine) ? await coursesOf(sql, staff) : [];
  const create = courses.length || (isExpert() && staff.admin) ? { can_create_group: true, courses } : {};
  return json(200, { role: staff.role, admin: staff.admin, methodist: staff.methodist, groups, subjects, careful_ready: careful !== null, ...create, ...editionInfo() });
}

// ── Новый поток (эксперт): без него автор упирался в «нет потока» — создать можно было только SQL-ом (63540) ──
// Поток создаётся сразу рабочим: автор — куратор (список, ссылка курса, тревожные сигналы при «Бережном режиме»),
// курс привязан (педагог потока = автор с предметом курса: так studentSubjects выдаёт участникам уроки),
// тьютор включён (tutor_enabled, 009; общий выключатель TUTOR_ACCESS по-прежнему главнее). Язык — только русский.

type Sql = ReturnType<typeof db>;

function canCreateGroup(staff: { admin: boolean }, mine: { curator: boolean }[]): boolean {
  return staff.admin || mine.some((g) => g.curator);
}

async function coursesOf(sql: Sql, staff: { id: string; admin: boolean }): Promise<{ id: string; title: string }[]> {
  return sql<{ id: string; title: string }[]>`
    select l.subject_id as id, coalesce(s.title, l.subject_id) as title
      from (select distinct subject_id from lessons where is_published) l
      left join subjects s on s.id = l.subject_id
     where ${staff.admin} or exists (
       select 1 from staff_assignments a where a.user_id = ${staff.id} and a.role = 'teacher' and a.subject_id = l.subject_id)
     order by s.position nulls last, l.subject_id`;
}

export async function postCuratorGroup(req: Request): Promise<Response> {
  if (!isExpert()) throw new HttpError(404, 'not_available', 'Недоступно в этой установке.');
  const identity = requireIdentity(req);
  const body = await readJson(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  if (!canCreateGroup(staff, await staffGroups(sql, staff))) {
    throw new HttpError(403, 'author_only', 'Создать поток может автор курса.');
  }
  const title = typeof body.title === 'string' ? body.title.trim().replace(/\s+/g, ' ') : '';
  if (!GROUP_TITLE.test(title)) throw new HttpError(400, 'bad_title', 'Название потока: до 60 знаков, буквы и цифры, например «Поток январь».');
  const courses = await coursesOf(sql, staff);
  const course = courses.find((c) => c.id === body.subject_id);
  if (!course) throw new HttpError(400, 'bad_course', 'Выберите курс из списка.');
  const id = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('groups_title'))`; // два нажатия разом — без двух потоков с одним названием
    const [dup] = await tx`select 1 from groups where lower(title) = lower(${title})`;
    if (dup) throw new HttpError(409, 'duplicate', 'Поток с таким названием уже есть.');
    const [{ id }] = await tx<{ id: string }[]>`
      insert into groups (title, language, tutor_enabled) values (${title}, 'ru', true) returning id`;
    await tx`
      insert into staff_assignments (user_id, group_id, role, subject_id, created_by)
      values (${staff.id}, ${id}, 'curator', null, ${staff.id}), (${staff.id}, ${id}, 'teacher', ${course.id}, ${staff.id})`;
    return id;
  });
  const g = (await staffGroups(sql, staff)).find((x) => x.id === id)!;
  const careful = await carefulOf(sql, [id]);
  return json(201, {
    group: { ...g, can_manage: true, students: 0, linked: 0, ...(careful ? { careful_mode: careful.get(id) ?? false } : {}) },
  });
}

// «Бережный режим» потока (D6): включает и выключает автор курса (куратор потока) или администратор.
// Только режим эксперта: в колледже защита от тревожного текста работает всегда, переключать нечего.
export async function patchCuratorGroup(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const id = new URL(req.url).pathname.split('/')[4] ?? '';
  if (!UUID.test(id)) throw new HttpError(404, 'group_not_found', 'Поток не найден.');
  if (!isExpert()) throw new HttpError(404, 'not_available', 'Недоступно в этой установке.');
  const body = await readJson(req);
  if (typeof body.careful_mode !== 'boolean') throw new HttpError(400, 'bad_request', 'Обновите страницу и попробуйте ещё раз.');
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  await requireGroup(sql, staff, id, 'manage');
  if (!(await setCareful(sql, id, body.careful_mode))) {
    throw new HttpError(409, 'careful_unavailable', 'Бережный режим пока недоступен: база ещё не обновлена. Напишите в поддержку.');
  }
  return json(200, { group: { id, careful_mode: body.careful_mode } });
}

export async function getCuratorStudents(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const groupId = await requireGroup(sql, staff, new URL(req.url).searchParams.get('group_id'), 'manage');
  return json(200, { group_id: groupId, students: await loadStudents(groupId) });
}

export async function postCuratorStudent(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const body = await readJson(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const groupId = await requireGroup(sql, staff, body.group_id, 'manage');
  const f = rosterFields(body, true);
  adultsOnly(f);
  // Как в bulk: такой студент уже есть в группе — 409, куратор может подтвердить (force: true) — бывают тёзки
  if (body.force !== true) {
    const [dup] = await sql<{ id: string }[]>`
      select u.id from group_members m join users u on u.id = m.user_id
       where m.group_id = ${groupId} and m.role = 'student'
         and lower(u.full_name) = lower(${f.full_name!}) and u.birth_year = ${f.birth_year!}
       limit 1`;
    if (dup) throw new HttpError(409, 'duplicate', 'Такой студент уже есть в группе. Добавить ещё одного (тёзку)?');
  }

  const id = await sql.begin(async (tx) => {
    const [{ id }] = await tx<{ id: string }[]>`
      insert into users (full_name, full_name_source, birth_year, birth_date, role)
      values (${f.full_name!}, 'roster', ${f.birth_year!}, ${f.birth_date ?? null}, 'student')
      returning id`;
    await tx`insert into group_members (group_id, user_id, role) values (${groupId}, ${id}, 'student')`;
    await issueInvite(tx, id, groupId, staff.id);
    return id;
  });
  const [student] = await loadStudents(groupId, id);
  return json(201, { student });
}

const MAX_BULK = 100;

// Список группы разом (вставили текстом или загрузили файл — разбирает и показывает для правки браузер).
// Всё или ничего: если хоть одна строка неверна или повторяется — 400 с номерами строк, в базу ничего.
export async function postCuratorStudentsBulk(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const body = await readJson(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const groupId = await requireGroup(sql, staff, body.group_id, 'manage');
  const list = Array.isArray(body.students) ? body.students : [];
  if (!list.length) throw new HttpError(400, 'empty_list', 'Список пуст.');
  if (list.length > MAX_BULK) throw new HttpError(400, 'too_many', `За раз — не больше ${MAX_BULK} студентов.`);

  const existing = new Set(
    (await sql<{ k: string }[]>`
      select lower(u.full_name) || '|' || u.birth_year as k
        from group_members m join users u on u.id = m.user_id
       where m.group_id = ${groupId} and m.role = 'student'`).map((r) => r.k),
  );
  const seen = new Set<string>();
  const rows: { index: number; message: string }[] = [];
  const valid = list.map((raw: unknown, index: number) => {
    try {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'bad_row', 'Пустая строка.');
      const f = rosterFields(raw as Record<string, unknown>, true);
      adultsOnly(f);
      const key = `${f.full_name!.toLowerCase()}|${f.birth_year}`;
      if (existing.has(key)) throw new HttpError(400, 'duplicate', 'Такой студент уже есть в группе.');
      if (seen.has(key)) throw new HttpError(400, 'duplicate', 'Повторяется в списке.');
      seen.add(key);
      return f;
    } catch (e) {
      rows.push({ index, message: e instanceof HttpError ? e.message : 'Ошибка в строке.' });
      return null;
    }
  });
  if (rows.length) {
    return json(400, { error: 'bad_rows', message: `Проверьте строки: ${rows.map((r) => r.index + 1).join(', ')}.`, rows });
  }

  const ids = await sql.begin(async (tx) => {
    const out: string[] = [];
    for (const f of valid) {
      const [{ id }] = await tx<{ id: string }[]>`
        insert into users (full_name, full_name_source, birth_year, birth_date, role)
        values (${f!.full_name!}, 'roster', ${f!.birth_year!}, ${f!.birth_date ?? null}, 'student')
        returning id`;
      await tx`insert into group_members (group_id, user_id, role) values (${groupId}, ${id}, 'student')`;
      await issueInvite(tx, id, groupId, staff.id);
      out.push(id);
    }
    return out;
  });
  const created = new Set(ids);
  const students = (await loadStudents(groupId)).filter((s) => created.has(s.id));
  return json(201, { created: students.length, students });
}

export async function patchCuratorStudent(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const id = studentId(req);
  const body = await readJson(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const { groupId } = await requireStudent(sql, staff, id);
  const f = rosterFields(body, false);
  adultsOnly(f);
  if (f.full_name === undefined && f.birth_year === undefined) {
    throw new HttpError(400, 'nothing_to_update', 'Укажите ФИО или дату рождения.');
  }

  await sql.begin(async (tx) => {
    await tx`
      update users set
        full_name = coalesce(${f.full_name ?? null}, full_name),
        full_name_source = 'roster',
        birth_year = coalesce(${f.birth_year ?? null}::smallint, birth_year),
        birth_date = case when ${f.birth_year !== undefined} then ${f.birth_date ?? null}::date else birth_date end
      where id = ${id}`;
    // Куратор исправил ФИО — обращения «ошибка в ФИО» закрываем
    if (f.full_name !== undefined) {
      await tx`
        update help_requests set status = 'resolved', resolved_at = now()
         where user_id = ${id} and status = 'new' and text like ${NAME_ERROR_PREFIX + '%'}`;
    }
  });
  const [student] = await loadStudents(groupId, id);
  return json(200, { student });
}

export async function postCuratorInvite(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const id = studentId(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const { groupId } = await requireStudent(sql, staff, id);
  const [linked] = await sql<{ linked: boolean }[]>`select (telegram_user_id is not null) as linked from users where id = ${id}`;
  if (linked?.linked) {
    throw new HttpError(409, 'already_linked', 'Студент уже вошёл. Если вошёл не он — сначала «Отвязать Telegram», потом новая ссылка.');
  }
  const invite = await sql.begin((tx) => issueInvite(tx, id, groupId, staff.id));
  return json(200, { invite });
}

export async function postCuratorParental(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const id = studentId(req);
  const body = await readJson(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const { groupId } = await requireStudent(sql, staff, id);

  const parentName = typeof body.parent_name === 'string' ? body.parent_name.trim() : '';
  const documentRef = typeof body.document_ref === 'string' ? body.document_ref.trim() : '';
  const source = body.source === 'college_list' ? 'college_list' : 'paper';
  if (parentName.length < 3 || parentName.length > 120) {
    throw new HttpError(400, 'bad_parent_name', 'Укажите ФИО родителя (законного представителя).');
  }
  if (documentRef.length < 2 || documentRef.length > 120) {
    throw new HttpError(400, 'bad_document_ref', 'Укажите, где лежит бланк — например, «личное дело № 12».');
  }

  await sql.begin(async (tx) => {
    // Блокируем строку студента: два одновременных нажатия идут по очереди (до индекса из 006)
    await tx`select id from users where id = ${id} for update`;
    const [active] = await tx<{ id: string }[]>`
      select id from consents where user_id = ${id} and kind = 'parental' and revoked_at is null`;
    if (active) throw new HttpError(409, 'parental_exists', 'Согласие родителя уже отмечено.');
    // Сканы не храним — только где лежит бумага (005); Telegram студента здесь не нужен
    await tx`
      insert into consents (user_id, kind, doc_version, granted_via, parent_name, document_ref, recorded_by)
      values (${id}, 'parental', ${consentVersion()}, ${source}, ${parentName}, ${documentRef}, ${staff.id})`;
  }).catch((e) => {
    // Уникальный индекс на действующее согласие родителя (006) — тоже «уже отмечено»
    if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'parental_exists', 'Согласие родителя уже отмечено.');
    throw e;
  });
  const [student] = await loadStudents(groupId, id);
  return json(200, { student });
}

export async function deleteCuratorParental(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const id = studentId(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const { groupId } = await requireStudent(sql, staff, id);
  await sql`
    update consents set revoked_at = now()
     where user_id = ${id} and kind = 'parental' and revoked_at is null`;
  const [student] = await loadStudents(groupId, id);
  return json(200, { student });
}

export async function postCuratorUnlink(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const id = studentId(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const { groupId } = await requireStudent(sql, staff, id);

  await sql.begin(async (tx) => {
    await tx`select id from users where id = ${id} for update`;
    // Согласие на ПД давали с отвязанного Telegram — возможно, не сам студент. Отметка родителя остаётся.
    await tx`
      update consents set revoked_at = now()
       where user_id = ${id} and kind = 'personal_data' and revoked_at is null`;
    await tx`
      update invites set revoked_at = now()
       where user_id = ${id} and used_at is null and revoked_at is null`;
    await tx`update users set telegram_user_id = null where id = ${id}`;
  });
  // Журнал: кто и кого отвязал — без Telegram ID
  console.info('curator unlink', { by: staff.id, student: id, group: groupId });
  const [student] = await loadStudents(groupId, id);
  return json(200, { ok: true, student });
}

// ── Обращения студентов (вкладка «Обращения»; студент пишет через POST /api/help) ──

export async function getCuratorHelp(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const params = new URL(req.url).searchParams;
  const groupId = await requireGroup(sql, staff, params.get('group_id'), 'read');
  const all = params.get('status') === 'all';
  const rows = await sql<{
    id: string; student_id: string; full_name: string | null; lesson_id: string | null; lesson_title: string | null;
    text: string; status: string; created_at: Date; resolved_at: Date | null;
  }[]>`
    select h.id, h.user_id as student_id, u.full_name, h.lesson_id, l.title as lesson_title,
           h.text, h.status, h.created_at, h.resolved_at
      from help_requests h
      join users u on u.id = h.user_id
      left join lessons l on l.id = h.lesson_id
     where h.group_id = ${groupId} and (${all} or h.status = 'new')
     order by h.created_at desc
     limit 200`;
  return json(200, {
    group_id: groupId,
    requests: rows.map((h) => ({
      ...h,
      kind: h.text.startsWith(NAME_ERROR_PREFIX) ? 'name_error' : 'help',
      text: h.text.startsWith(NAME_ERROR_PREFIX) ? h.text.slice(NAME_ERROR_PREFIX.length).trim() : h.text,
    })),
  });
}

export async function patchCuratorHelp(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const id = new URL(req.url).pathname.split('/')[4] ?? '';
  if (!UUID.test(id)) throw new HttpError(404, 'help_not_found', 'Обращение не найдено.');
  const body = await readJson(req);
  if (body.status !== 'resolved' && body.status !== 'new') {
    throw new HttpError(400, 'bad_status', 'Статус: resolved или new.');
  }
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  // Только обращения своих групп: куратор и педагог группы, администратор колледжа (методист — нет)
  const [row] = await sql<{ id: string; status: string; resolved_at: Date | null }[]>`
    update help_requests h
       set status = ${body.status as string},
           resolved_at = case when ${body.status as string} = 'resolved' then coalesce(h.resolved_at, now()) end
     where h.id = ${id}
       and ${groupAccessSql(sql, staff, sql`h.group_id`, 'answer')}
    returning h.id, h.status, h.resolved_at`;
  if (!row) throw new HttpError(404, 'help_not_found', 'Обращение не найдено.');
  return json(200, { request: row });
}
