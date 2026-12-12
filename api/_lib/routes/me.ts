// GET /api/me  — кто я, мои группы, что ещё нужно; по start_param — вход по личной ссылке
// POST /api/me — язык интерфейса. ФИО и год рождения вносит куратор (решение 14.10.2026).
// POST /api/join — режим «эксперт» (#108 ②): анкета участника по ссылке курса — ФИО и согласие (дату рождения не спрашиваем, 06.12).

import type { TelegramIdentity } from '../auth';
import { db } from '../db';
import { HttpError, json } from '../http';
import { bindInvite, isInviteToken, type JoinResult } from '../invites';
import { consentVersion, cleanLanguage, profileStatus, todayInKazakhstan } from '../profile';
import { readJson, requireIdentity } from '../session';
import { findStaff, staffGroups } from '../staff';
import { consentFlags, findUser, requireUser, userGroups, type UserRow } from '../users';
import { say } from '../terms';
import { editionInfo, isExpert } from '../edition';
import { accessEnded, isCourseToken, joinCourseAsUser, previewCourse, registerByCourse, requireExpert } from '../courseLinks';
import { rosterFields } from '../curator';
import { joinPaidAsUser, paidContact, previewPaid } from '../paid';

async function profile(user: UserRow, identity: TelegramIdentity, join: JoinResult | null) {
  const sql = db();
  const [groups, flags] = await Promise.all([
    userGroups(sql, user.id),
    consentFlags(sql, user.id, consentVersion()),
  ]);
  const status = profileStatus({
    fullName: user.full_name,
    birth: { date: user.birth_date, year: user.birth_year },
    ...flags,
    today: todayInKazakhstan(),
  });
  // Язык: выбор студента → язык Telegram → язык первой группы → русский.
  // Эксперт — только русский: казахский в expert пока не показываем (решение Светланы 04.12, 63178)
  const language = isExpert()
    ? 'ru'
    : (user.ui_language ?? cleanLanguage(identity.languageCode) ?? cleanLanguage(groups[0]?.language) ?? 'ru');
  // Сотрудник: роли на колледж и группы с ролями — интерфейс показывает вкладки по ним (#63)
  const member = user.role === 'teacher' || user.role === 'admin' ? await findStaff(sql, identity.telegramUserId) : undefined;
  const staff = member
    ? { admin: member.admin, methodist: member.methodist, groups: await staffGroups(sql, member) }
    : null;

  return {
    registered: true,
    user: {
      id: user.id,
      role: user.role,
      full_name: user.full_name,
      birth_year: user.birth_year,
      ui_language: user.ui_language,
    },
    language,
    groups,
    staff,
    join,
    needs: status.needs,
    minor: status.minor,
    can_save_progress: status.canSaveProgress,
    access_ended: user.role === 'student' ? await accessEnded(sql, user.id) : false, // #108 ②: «доступ до» прошёл во всех потоках
    consent_version: consentVersion(),
    ...editionInfo(), // #108: режим установки и название — для экранов
  };
}

export async function getMe(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  let join = isInviteToken(identity.startParam)
    ? await bindInvite(db(), identity.telegramUserId, identity.startParam)
    : null;
  const user = await findUser(db(), identity.telegramUserId);
  // Ссылка курса (expert): новый Telegram — только смотрим (анкета — POST /api/join); участник в базе — сразу в поток
  if (isCourseToken(identity.startParam)) {
    // Автор своего курса без согласия — сначала анкета участника (ready = false); дата рождения у эксперта не нужна
    const ready = user && user.role !== 'student'
      ? (await consentFlags(db(), user.id, consentVersion())).hasConsent
      : true;
    join = user ? await joinCourseAsUser(db(), user, identity.startParam, ready) : await previewCourse(db(), identity.startParam);
  }
  // Кнопка из сообщения «Оплата прошла» (startapp=p_<#Contact.ID#>, paid.ts): новый Telegram — анкета, участник — в поток
  const contact = isExpert() ? paidContact(identity.startParam) : null;
  if (contact) {
    const ready = user && user.role !== 'student' ? (await consentFlags(db(), user.id, consentVersion())).hasConsent : true;
    join = user ? await joinPaidAsUser(db(), user, contact, ready) : await previewPaid(db(), contact);
  }
  if (!user) {
    // Без личной ссылки — демо: в базу ничего не пишем
    return json(200, {
      registered: false,
      join,
      language: isExpert() ? 'ru' : (cleanLanguage(identity.languageCode) ?? 'ru'),
      can_save_progress: false,
      // Анкета по ссылке курса (expert): POST /api/join сверяет версию согласия
      ...(join?.status === 'course' ? { consent_version: consentVersion() } : {}),
      ...editionInfo(),
    });
  }
  return json(200, await profile(user, identity, join));
}

export async function postMe(req: Request): Promise<Response> {
  const identity = requireIdentity(req);
  const body = await readJson(req);
  if ('full_name' in body || 'birth_year' in body || 'birth_date' in body) {
    throw new HttpError(
      409,
      'roster_only',
      say('rosterOnly'),
    );
  }
  const asked = cleanLanguage(body.ui_language);
  if (!asked) throw new HttpError(400, 'bad_language', 'Язык: ru или kk.');
  const uiLanguage = isExpert() ? 'ru' : asked; // Эксперт — только русский (решение Светланы 04.12)

  const sql = db();
  const user = await requireUser(sql, identity.telegramUserId);
  const [updated] = await sql<UserRow[]>`
    update users set ui_language = ${uiLanguage} where id = ${user.id}
    returning id, role, full_name, full_name_source, birth_year, birth_date::text, ui_language`;
  return json(200, await profile(updated, identity, null));
}

// Отказ по ссылке курса — текст для экрана (только expert, поэтому без словаря режимов)
const JOIN_REFUSED: Record<string, string> = {
  invalid: 'Ссылка на курс не найдена. Попросите у автора курса новую.',
  revoked: 'Эта ссылка на курс больше не действует. Попросите у автора курса новую.',
  full: 'По этой ссылке уже вошло столько участников, сколько разрешил автор. Попросите у автора курса новую ссылку.',
  paid_only: 'Курс открывается после оплаты: нажмите кнопку в сообщении об оплате.',
  not_paid: 'Оплата ещё не дошла до курса. Подождите минуту и нажмите кнопку в сообщении об оплате ещё раз.',
  used: 'Этой оплатой уже вошёл другой Telegram. Если это ошибка — напишите в поддержку школы.',
  already_registered: 'Ваш Telegram уже зарегистрирован. Откройте приложение ещё раз.',
};

export async function postJoin(req: Request): Promise<Response> {
  requireExpert();
  const identity = requireIdentity(req);
  // Ссылка — из подписанного initData (start_param), а не из тела запроса: анкету принимаем только у открывшего ссылку
  const token = identity.startParam;
  const contact = paidContact(token);
  if (!isCourseToken(token) && !contact) throw new HttpError(400, 'no_course_link', 'Откройте ссылку на курс, которую прислал автор.');
  const body = await readJson(req);
  if (body.doc_version !== consentVersion()) {
    throw new HttpError(409, 'consent_outdated', 'Текст согласия обновился. Прочитайте его ещё раз.');
  }
  if (body.consent !== true) throw new HttpError(400, 'consent_required', 'Без согласия на обработку данных записаться нельзя.');
  // Эксперт: дату рождения не спрашиваем (решение Светланы 06.12) — анкета: ФИО и согласие
  const f = rosterFields({ full_name: body.full_name }, true);
  const sql = db();
  const r = await registerByCourse(sql, contact ? '' : token!, {
    telegramUserId: identity.telegramUserId,
    fullName: f.full_name!,
    birthYear: null,
    birthDate: null,
    language: 'ru', // эксперт — только русский (решение Светланы 04.12)
    consentVersion: consentVersion(),
  }, contact ?? undefined);
  if (!r.userId) throw new HttpError(409, r.join.status, JOIN_REFUSED[r.join.status] ?? JOIN_REFUSED.invalid); // автор своего потока — userId есть (courseLinks.ts)
  const user = await findUser(sql, identity.telegramUserId);
  return json(200, await profile(user!, identity, r.join));
}
