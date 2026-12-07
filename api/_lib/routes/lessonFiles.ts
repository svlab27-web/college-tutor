// Материалы урока (E2a, миграция 018, api/_lib/lessonFiles.ts):
// POST   /api/curator/lesson-files       { action: "await", lesson_id, slot }      — ждать файл от автора в боте (10 минут)
//                                        { action: "link",  lesson_id, slot, url } — ссылка на видео вместо файла (шаг-видео)
//                                        { action: "note",  lesson_id, file_id, note } — пояснение к файлу для участников (миграция 020)
// DELETE /api/curator/lesson-files/:id                                              — убрать файл или ссылку
// GET    /api/lesson-file?f&e&s        — файл до 20 МБ по подписанной ссылке (её выдаёт GET /api/lessons/:id)
// POST   /api/lesson-file/send           { lesson_id, file_id }                    — бот пришлёт файл участнику в чат
// Загружать может автор курса этого предмета (педагог в любом потоке) или администратор; в режиме «эксперт».

import { db } from '../db';
import { isExpert } from '../edition';
import { env } from '../env';
import { HttpError, json } from '../http';
import {
  AWAIT_MIN,
  canManageSubject,
  missingTable,
  RESEND_PAUSE_SEC,
  sendToChat,
  setAwait,
  slotFits,
  streamFile,
  verifyFileUrl,
  isSlot,
  NOTE_MAX,
  withLessonLock,
  type LessonFile,
} from '../lessonFiles';
import { readJson, requireIdentity } from '../session';
import { requireStaff, UUID, type Staff } from '../staff';
import { VIDEO_URL_MAX, videoUrl } from '../video';
import { langOf, requireLesson, viewer } from './lessons';

type Obj = Record<string, unknown>;

const notReady = () => new HttpError(409, 'files_unavailable', 'Загрузка материалов ещё не включена на сервере.');

async function lessonById(id: unknown): Promise<{ subject: string; slug: string; title: string; content: Obj }> {
  if (typeof id !== 'string' || !UUID.test(id)) throw new HttpError(404, 'lesson_not_found', 'Урок не найден.');
  const [l] = await db()<{ subject: string; slug: string; title: string; content: Obj }[]>`
    select subject_id as subject, slug, title, content from lessons where id = ${id}`;
  if (!l) throw new HttpError(404, 'lesson_not_found', 'Урок не найден.');
  // Шаги — по последней версии урока (её видят участники)
  const [last] = await db()<{ content: Obj; title: string }[]>`
    select content, title from lessons where subject_id = ${l.subject} and slug = ${l.slug} order by version desc limit 1`;
  return { ...l, ...(last ?? {}) };
}

export async function postLessonFiles(req: Request): Promise<Response> {
  if (!isExpert()) throw new HttpError(404, 'not_found', 'Не найдено.');
  const identity = requireIdentity(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const body = await readJson(req);
  const lesson = await lessonById(body.lesson_id);
  if (body.action === 'note') return saveNote(sql, staff, lesson, body);
  if (!isSlot(body.slot) || !slotFits(lesson.content, body.slot)) throw new HttpError(400, 'bad_slot', 'Такого места для файла в уроке нет.');
  if (!(await canManageSubject(sql, staff, lesson.subject))) throw new HttpError(403, 'not_author', 'Материалы этого урока загружает автор курса.');
  try {
    if (body.action === 'await') {
      const until = await setAwait(sql, staff, identity.telegramUserId, lesson.subject, lesson.slug, body.slot);
      const bot = env('BOT_USERNAME') ?? 'tutornvl_bot';
      return json(200, { until: until.toISOString(), minutes: AWAIT_MIN, bot_url: `https://t.me/${bot}` });
    }
    if (body.action === 'link') {
      if (body.slot === 'lesson') throw new HttpError(400, 'bad_slot', 'Ссылку можно поставить только вместо видео шага.');
      const u = typeof body.url === 'string' ? body.url.trim() : '';
      const parsed = u.length <= VIDEO_URL_MAX ? videoUrl(u) : null;
      if (!parsed) throw new HttpError(400, 'bad_url', 'Нужна ссылка https://… на видео (YouTube, Kinescope, Vimeo, Google Диск, Аксель или файл .mp4).');
      const f = await withLessonLock(sql, lesson.subject, lesson.slug, async (tx) => {
        await tx`delete from lesson_files where subject_id = ${lesson.subject} and slug = ${lesson.slug} and slot = ${body.slot as string}`;
        return tx<{ id: string }[]>`
          insert into lesson_files (subject_id, slug, slot, kind, url, title, added_by)
          values (${lesson.subject}, ${lesson.slug}, ${body.slot as string}, 'link', ${parsed.href}, ${parsed.hostname.slice(0, 200)}, ${staff.id})
          returning id`.then((r) => r[0]);
      });
      return json(200, { id: f.id });
    }
  } catch (e) {
    if (missingTable(e)) throw notReady();
    throw e;
  }
  throw new HttpError(400, 'bad_action', 'Неизвестное действие.');
}

// Пояснение к файлу «Материалов урока» (slot 'lesson'): до NOTE_MAX знаков, пустое — убрать пояснение
async function saveNote(sql: ReturnType<typeof db>, staff: Staff, lesson: { subject: string; slug: string }, body: Obj): Promise<Response> {
  if (!(await canManageSubject(sql, staff, lesson.subject))) throw new HttpError(403, 'not_author', 'Материалы этого урока загружает автор курса.');
  if (typeof body.file_id !== 'string' || !UUID.test(body.file_id)) throw new HttpError(404, 'file_not_found', 'Файл не найден.');
  if (typeof body.note !== 'string') throw new HttpError(400, 'bad_note', 'Пояснение должно быть текстом.');
  const note = body.note.replace(/\r\n?/g, '\n').trim();
  if (Array.from(note).length > NOTE_MAX) throw new HttpError(400, 'note_too_long', `Пояснение длиннее ${NOTE_MAX} знаков. Сократите его.`);
  let r: { id: string }[];
  try {
    r = await sql<{ id: string }[]>`
      update lesson_files set note = ${note}
       where id = ${body.file_id} and subject_id = ${lesson.subject} and slug = ${lesson.slug} and slot = 'lesson'
       returning id`;
  } catch (e) {
    if (missingTable(e)) throw new HttpError(503, 'notes_unavailable', 'Пояснения к файлам включатся после обновления сервера.');
    throw e;
  }
  if (!r.length) throw new HttpError(404, 'file_not_found', 'Файл не найден.');
  return json(200, { id: r[0].id, note });
}

export async function deleteLessonFile(req: Request): Promise<Response> {
  if (!isExpert()) throw new HttpError(404, 'not_found', 'Не найдено.');
  const identity = requireIdentity(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const id = new URL(req.url).pathname.split('/')[4] ?? '';
  if (!UUID.test(id)) throw new HttpError(404, 'file_not_found', 'Файл не найден.');
  let f: { subject_id: string } | undefined;
  try {
    [f] = await sql<{ subject_id: string }[]>`select subject_id from lesson_files where id = ${id}`;
  } catch (e) {
    if (missingTable(e)) throw notReady();
    throw e;
  }
  if (!f || !(await canManageSubject(sql, staff, f.subject_id))) throw new HttpError(404, 'file_not_found', 'Файл не найден.');
  await sql`delete from lesson_files where id = ${id}`;
  return json(200, { ok: true });
}

// Без initData: адрес вставлен в <video src> / ссылку, заголовков к нему не добавить. Доступ — подпись (выдана тому,
// кто открыл урок) и срок FILE_URL_TTL_MIN.
export async function getLessonFile(req: Request): Promise<Response> {
  const id = verifyFileUrl(new URL(req.url).searchParams);
  if (!id) throw new HttpError(403, 'bad_link', 'Ссылка на файл устарела. Откройте урок заново.');
  let f: LessonFile | undefined;
  try {
    [f] = await db()<LessonFile[]>`select id, subject_id, slug, slot, kind, file_id, url, title, file_name, mime, size::float8 as size, created_at from lesson_files where id = ${id}`;
  } catch (e) {
    if (missingTable(e)) throw new HttpError(404, 'file_not_found', 'Файл не найден.');
    throw e;
  }
  if (!f || f.kind === 'link') throw new HttpError(404, 'file_not_found', 'Файл не найден.');
  return streamFile(req, f);
}

export async function postLessonFileSend(req: Request): Promise<Response> {
  const sql = db();
  const v = await viewer(sql, req);
  const body = await readJson(req);
  const row = await requireLesson(sql, v, langOf(req, body), body.lesson_id); // доступ к уроку — как у самого урока
  if (typeof body.file_id !== 'string' || !UUID.test(body.file_id)) throw new HttpError(404, 'file_not_found', 'Файл не найден.');
  let f: LessonFile | undefined;
  try {
    [f] = await sql<LessonFile[]>`
      select id, subject_id, slug, slot, kind, file_id, url, title, file_name, mime, size::float8 as size, created_at
        from lesson_files where id = ${body.file_id} and subject_id = ${row.subject_id} and slug = ${row.slug}`;
  } catch (e) {
    if (missingTable(e)) throw new HttpError(404, 'file_not_found', 'Файл не найден.');
    throw e;
  }
  if (!f || f.kind === 'link') throw new HttpError(404, 'file_not_found', 'Файл не найден.');
  // Не чаще раза в минуту на файл — кнопку жмут и по два раза
  if (v.user) {
    const [s] = await sql<{ recent: boolean }[]>`
      select sent_at > now() - make_interval(secs => ${RESEND_PAUSE_SEC}) as recent from lesson_file_sent where user_id = ${v.user.id} and file_id = ${f.id}`;
    if (s?.recent) return json(200, { sent: true, repeat: true });
  }
  const app = env('APP_URL');
  const r = await sendToChat(v.telegramUserId, f, `«${row.title}»: ${f.title}`, app || undefined);
  if (r === 'blocked') throw new HttpError(409, 'bot_blocked', 'Бот не может написать вам. Откройте чат с ботом, нажмите «Старт» и попробуйте снова.');
  if (r === 'failed') throw new HttpError(502, 'send_failed', 'Не получилось отправить. Попробуйте через минуту.');
  if (v.user) {
    await sql`
      insert into lesson_file_sent (user_id, file_id) values (${v.user.id}, ${f.id})
      on conflict (user_id, file_id) do update set sent_at = now()`;
  }
  return json(200, { sent: true });
}
