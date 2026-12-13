// Один маршрутизатор на все /api/* (лимит Hobby — 12 функций, docs/api.md п. 0).
// Обработчики не знают про платформу: Request → Response.
// Подключают его api/index.ts (Vercel, через rewrite в vercel.json) и server/index.ts (свой сервер).

import { ConfigError } from './env';
import { HttpError, json } from './http';
import {
  deleteAdminAssignment,
  getAdminCrisisCoverage,
  getAdminGroups,
  getAdminStaff,
  patchAdminGroup,
  patchAdminStaff,
  postAdminAssignment,
  postAdminGroup,
  postAdminStaff,
  postAdminStaffDisable,
  postAdminStaffEnable,
  postAdminStaffInvite,
} from './routes/admin';
import { postBot } from './routes/bot';
import { postWebLink, postWebLogin, postWebLogout, postWebLogoutAll } from './routes/web';
import { db } from './db';
import { isExpert } from './edition';
import { setWebIdentity } from './session';
import { cookieKey, sessionIdentity, webAllowed } from './webSession';
import { postConsent } from './routes/consent';
import { getCronReports } from './routes/cron';
import {
  deleteCuratorParental,
  getCuratorGroups,
  postCuratorGroup,
  getCuratorHelp,
  getCuratorStudents,
  patchCuratorHelp,
  postCuratorHelpReply,
  patchCuratorGroup,
  patchCuratorStudent,
  postCuratorInvite,
  postCuratorParental,
  postCuratorStudent,
  postCuratorStudentsBulk,
  postCuratorUnlink,
} from './routes/curator';
import { deleteCourseLink, getCourseLink, patchStudentAccess, postCourseLink } from './routes/courseLink';
import { getEdition } from './routes/edition';
import { health } from './routes/health';
import { postHelp } from './routes/help';
import { postRestart } from './routes/restart';
import { getLesson, getLessons, getNotebook, postAnswer } from './routes/lessons';
import { getMe, postJoin, postMe } from './routes/me';
import { postAksel } from './paid';
import { deleteLessonFile, getLessonFile, postLessonFiles, postLessonFileSend } from './routes/lessonFiles';
import { getCuratorProgress } from './routes/progress';
import { getTeacherReport, getTeacherTelegram, postTeacherNotify, postTeacherTelegram } from './routes/report';
import { postTutor } from './routes/tutor';
import { getAiCasesRun, patchAiCaseReview, postAiCasesRun } from './routes/aiCases';

type Handler = (req: Request) => Promise<Response>;

const routes: Record<string, Partial<Record<string, Handler>>> = {
  '/api/health': { GET: health },
  '/api/edition': { GET: getEdition },
  '/api/me': { GET: getMe, POST: postMe },
  '/api/join': { POST: postJoin },
  '/api/consent': { POST: postConsent },
  '/api/help': { POST: postHelp },
  '/api/restart': { POST: postRestart }, // эксперт: «Пройти урок / курс заново» (план 07.12, п. 17)
  '/api/bot': { POST: postBot },
  '/api/aksel': { GET: postAksel, POST: postAksel }, // эксперт: оплата в Акселе → доступ к платному курсу (paid.ts)
  '/api/web/link': { POST: postWebLink },
  '/api/web/login': { POST: postWebLogin },
  '/api/web/logout': { POST: postWebLogout },
  '/api/web/logout-all': { POST: postWebLogoutAll },
  '/api/curator/groups': { GET: getCuratorGroups, POST: postCuratorGroup },
  '/api/curator/students': { GET: getCuratorStudents, POST: postCuratorStudent },
  '/api/curator/students/bulk': { POST: postCuratorStudentsBulk },
  '/api/curator/course-link': { GET: getCourseLink, POST: postCourseLink, DELETE: deleteCourseLink },
  '/api/curator/progress': { GET: getCuratorProgress },
  '/api/curator/lesson-files': { POST: postLessonFiles },
  '/api/lesson-file': { GET: getLessonFile },
  '/api/lesson-file/send': { POST: postLessonFileSend },
  '/api/teacher/report': { GET: getTeacherReport },
  '/api/teacher/telegram': { GET: getTeacherTelegram, POST: postTeacherTelegram },
  '/api/teacher/notify': { POST: postTeacherNotify },
  '/api/cron/reports': { GET: getCronReports },
  '/api/curator/help': { GET: getCuratorHelp },
  '/api/lessons': { GET: getLessons },
  '/api/notebook': { GET: getNotebook }, // эксперт: тетрадь курса и награды (п. 1 генпрогона 06.12)
  '/api/answer': { POST: postAnswer },
  '/api/tutor': { POST: postTutor },
  '/api/admin/ai-cases': { GET: getAiCasesRun, POST: postAiCasesRun },
  '/api/admin/staff': { GET: getAdminStaff, POST: postAdminStaff },
  '/api/admin/groups': { GET: getAdminGroups, POST: postAdminGroup },
  '/api/admin/crisis-coverage': { GET: getAdminCrisisCoverage },
};

// Пути с id (студента, урока): обработчик сам достаёт id из URL и проверяет доступ
const patterns: { re: RegExp; methods: Partial<Record<string, Handler>> }[] = [
  { re: /^\/api\/lessons\/[^/]+$/, methods: { GET: getLesson } },
  { re: /^\/api\/curator\/groups\/[^/]+$/, methods: { PATCH: patchCuratorGroup } },
  { re: /^\/api\/curator\/students\/[^/]+$/, methods: { PATCH: patchCuratorStudent } },
  { re: /^\/api\/curator\/students\/[^/]+\/invite$/, methods: { POST: postCuratorInvite } },
  { re: /^\/api\/curator\/students\/[^/]+\/parental$/, methods: { POST: postCuratorParental, DELETE: deleteCuratorParental } },
  { re: /^\/api\/curator\/students\/[^/]+\/unlink$/, methods: { POST: postCuratorUnlink } },
  { re: /^\/api\/curator\/students\/[^/]+\/access$/, methods: { PATCH: patchStudentAccess } },
  { re: /^\/api\/curator\/help\/[^/]+$/, methods: { PATCH: patchCuratorHelp } },
  { re: /^\/api\/curator\/help\/[^/]+\/reply$/, methods: { POST: postCuratorHelpReply } },
  { re: /^\/api\/curator\/lesson-files\/[^/]+$/, methods: { DELETE: deleteLessonFile } },
  { re: /^\/api\/admin\/staff\/[^/]+$/, methods: { PATCH: patchAdminStaff } },
  { re: /^\/api\/admin\/staff\/[^/]+\/assignments$/, methods: { POST: postAdminAssignment } },
  { re: /^\/api\/admin\/staff\/[^/]+\/assignments\/[^/]+$/, methods: { DELETE: deleteAdminAssignment } },
  { re: /^\/api\/admin\/staff\/[^/]+\/invite$/, methods: { POST: postAdminStaffInvite } },
  { re: /^\/api\/admin\/staff\/[^/]+\/disable$/, methods: { POST: postAdminStaffDisable } },
  { re: /^\/api\/admin\/staff\/[^/]+\/enable$/, methods: { POST: postAdminStaffEnable } },
  { re: /^\/api\/admin\/groups\/[^/]+$/, methods: { PATCH: patchAdminGroup } },
  { re: /^\/api\/admin\/ai-cases\/review\/[^/]+$/, methods: { PATCH: patchAiCaseReview } },
];

export async function route(req: Request): Promise<Response> {
  const path = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
  const methods = routes[path] ?? patterns.find((p) => p.re.test(path))?.methods;
  if (!methods) return json(404, { error: 'not_found' });

  const handler = methods[req.method];
  if (!handler) {
    return json(405, { error: 'method_not_allowed' }, { allow: Object.keys(methods).join(', ') });
  }

  try {
    // Кабинет автора в браузере (expert): cookie сессии → вход сотрудника для requireIdentity (webSession.ts).
    // Без cookie — ни одного лишнего запроса к базе; в колледже cookie не смотрим вовсе.
    if (isExpert() && cookieKey(req) && webAllowed(path, req.method)) {
      // Сбой базы здесь — как «сессии нет»: открытые адреса (/api/edition) работают, закрытые ответят 401 сами
      const identity = await sessionIdentity(db(), req).catch((e) => {
        console.error('web session', (e as Error)?.message);
        return null;
      });
      if (identity) setWebIdentity(req, identity);
    }
    return await handler(req);
  } catch (error) {
    if (error instanceof HttpError) {
      return json(error.status, { error: error.code, message: error.message });
    }
    if (error instanceof ConfigError) {
      console.error(`${req.method} ${path}:`, error.message);
      return json(503, { error: 'not_configured', message: 'Сервис ещё настраивается. Попробуйте позже.' });
    }
    // В логи — только код, ограничение и текст: в detail ошибки базы бывают значения строк
    // (Telegram ID, ФИО), им в логах не место
    const e = error as { code?: string; constraint_name?: string; message?: string };
    console.error(`${req.method} ${path}:`, { code: e.code, constraint: e.constraint_name, message: e.message });
    return json(500, { error: 'internal', message: 'Что-то пошло не так. Попробуйте ещё раз.' });
  }
}
