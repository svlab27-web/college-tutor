// Материалы урока, которые загружает автор курса (E2a, миграция 018; решение Светланы 05.12).
// Как в Обучалке (obuchalka-miniapps api/_lib/lessonFiles.ts) и шаблоне «Свой мини-продукт»:
//   1. Автор в кабинете у урока жмёт «Загрузить через бота» → lesson_file_await на AWAIT_MIN минут.
//   2. Присылает боту видео, документ, аудио или фото → file_id, тип, имя и размер в lesson_files.
//   3. Участник: до 20 МБ — прямо в уроке по подписанной ссылке на наш адрес GET /api/lesson-file
//      (токен бота в браузер не уходит); больше 20 МБ (Bot API их не отдаёт) — бот присылает в чат по кнопке,
//      видео и аудио — с защитой от пересылки и сохранения.
// file_id действует только в боте, который его получил: и принимаем, и отправляем ботом установки (BOT_TOKEN).
// Урок — по (subject_id, slug): новая версия урока файлы не теряет.

import { createHmac, timingSafeEqual } from 'node:crypto';
import type postgres from 'postgres';
import type { BotReply } from './bot';
import { env } from './env';
import { HttpError } from './http';
import { stepsOf } from './lessons';
import type { Staff } from './staff';
import { embedPart, partOf, partSources, videoEmbed, videoUrl } from './video';

type Sql = postgres.Sql | postgres.TransactionSql;
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
// своя ссылка в файле урока (не унаследованная от главного видео в publicLesson)
const hasOwnUrl = (v: Obj) => typeof v.url === 'string' && v.inherited !== true;

export const AWAIT_MIN = 10;
export const INLINE_MAX_BYTES = 20 * 1024 * 1024; // больше Bot API getFile не отдаёт
export const MAX_LESSON_FILES = 10; // материалов для участников в уроке
export const FILE_URL_TTL_MIN = 120;
export const RESEND_PAUSE_SEC = 60;

export type FileKind = 'video' | 'document' | 'audio' | 'photo' | 'link';
export interface LessonFile {
  id: string;
  subject_id: string;
  slug: string;
  slot: string; // 'lesson' | 'step:<id>'
  kind: FileKind;
  file_id: string | null;
  url: string | null;
  title: string;
  file_name?: string | null;
  mime: string | null;
  size: number | null;
  note?: string; // пояснение автора для участников (миграция 020; до неё — пусто)
  created_at: Date;
}

export const NOTE_MAX = 400;

export const isSlot = (s: unknown): s is string => typeof s === 'string' && (s === 'lesson' || /^step:[A-Za-z0-9_-]{1,40}$/.test(s));
const stepOfSlot = (slot: string) => (slot.startsWith('step:') ? slot.slice(5) : null);

/** Таблиц ещё нет (миграция 018 не применена) — загрузку прячем, урок работает как раньше. */
export const missingTable = (e: unknown) => ['42P01', '42703'].includes(String((e as { code?: string })?.code));

// ── Права: автор курса этого предмета (педагог в любом потоке) или администратор ──
export async function canManageSubject(sql: Sql, staff: Staff, subject: string): Promise<boolean> {
  if (staff.admin) return true;
  const [r] = await sql<{ ok: boolean }[]>`
    select exists (select 1 from staff_assignments where user_id = ${staff.id} and role = 'teacher' and subject_id = ${subject}) as ok`;
  return r.ok;
}

// Шаг-видео для слота «step:…» должен быть в уроке; 'lesson' — всегда можно
export function slotFits(content: Obj, slot: string): boolean {
  const id = stepOfSlot(slot);
  if (id === null) return slot === 'lesson';
  return stepsOf(content).some((s) => s.id === id && s.answer_type === 'video');
}

export async function filesOf(sql: Sql, lessons: { subject: string; slug: string }[]): Promise<LessonFile[]> {
  if (!lessons.length) return [];
  const subj = lessons.map((l) => l.subject),
    slugs = lessons.map((l) => l.slug);
  return sql<LessonFile[]>`
    select f.id, f.subject_id, f.slug, f.slot, f.kind, f.file_id, f.url, f.title, f.file_name, f.mime, f.size::float8 as size,
           coalesce(to_jsonb(f.*)->>'note', '') as note, f.created_at -- to_jsonb: до миграции 020 колонки нет, пояснение пустое
      from lesson_files f
      join unnest(${subj}::text[], ${slugs}::text[]) as l(subject_id, slug) on l.subject_id = f.subject_id and l.slug = f.slug
     order by f.created_at, f.id`;
}

/** Изменения файлов одного урока — по очереди (блокировка на время транзакции). Вызывать с основным sql или внутри sql.begin (не с sql.reserve()). */
export async function withLessonLock<T>(sql: Sql, subject: string, slug: string, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  const run = async (tx: postgres.TransactionSql) => {
    await tx`select pg_advisory_xact_lock(hashtext(${'lesson_files:' + subject + '/' + slug}))`;
    return fn(tx);
  };
  return 'begin' in sql ? ((await (sql as postgres.Sql).begin(run)) as T) : run(sql as postgres.TransactionSql);
}

// ── Ожидание файла от автора ──
export async function setAwait(sql: Sql, staff: Staff, telegramUserId: number, subject: string, slug: string, slot: string, now = new Date()): Promise<Date> {
  const until = new Date(now.getTime() + AWAIT_MIN * 60_000);
  await sql`
    insert into lesson_file_await (telegram_user_id, user_id, subject_id, slug, slot, until)
    values (${telegramUserId}, ${staff.id}, ${subject}, ${slug}, ${slot}, ${until})
    on conflict (telegram_user_id) do update
      set user_id = excluded.user_id, subject_id = excluded.subject_id, slug = excluded.slug, slot = excluded.slot, until = excluded.until`;
  return until;
}

// ── Файл из сообщения боту ──
type Media = { kind: Exclude<FileKind, 'link'>; file_id: string; file_unique_id: string | null; name: string; size: number | null; mime: string | null };
export function mediaOf(msg: unknown): Media | null {
  const m = (msg ?? {}) as Obj;
  for (const kind of ['video', 'document', 'audio'] as const) {
    const x = m[kind] as Obj | undefined;
    if (x && typeof x.file_id === 'string' && x.file_id) {
      return {
        kind,
        file_id: x.file_id,
        file_unique_id: typeof x.file_unique_id === 'string' ? x.file_unique_id : null,
        name: String(x.file_name || x.title || ''),
        size: Number.isSafeInteger(x.file_size) ? (x.file_size as number) : null,
        mime: typeof x.mime_type === 'string' && x.mime_type ? x.mime_type : null,
      };
    }
  }
  const ph = m.photo;
  if (Array.isArray(ph) && ph.length) {
    const x = ph[ph.length - 1] as Obj;
    if (x && typeof x.file_id === 'string')
      return { kind: 'photo', file_id: x.file_id, file_unique_id: typeof x.file_unique_id === 'string' ? x.file_unique_id : null, name: '', size: Number.isSafeInteger(x.file_size) ? (x.file_size as number) : null, mime: 'image/jpeg' };
  }
  return null;
}

const KIND_TITLE: Record<FileKind, string> = { video: 'Видео', document: 'Файл', audio: 'Аудио', photo: 'Фото', link: 'Ссылка' };
export const fmtSize = (n: number | null) => (n === null ? '' : n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(n >= 100 * 1024 * 1024 ? 0 : 1)} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);
const timeKz = (d: Date) => d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Almaty' });

/**
 * Сообщение боту в личке. null — не наше (нет файла / не сотрудник): дальше отвечает обычный бот.
 * findStaff передаём снаружи (routes/bot.ts), чтобы не тянуть сюда кабинет.
 */
export async function lessonFileReply(sql: Sql, update: unknown, findStaff: (tg: number) => Promise<Staff | undefined>, now = new Date()): Promise<BotReply | null> {
  const msg = (update as { message?: Obj })?.message;
  const chat = msg?.chat as Obj | undefined,
    from = msg?.from as Obj | undefined;
  const chatId = chat?.id;
  if (typeof chatId !== 'number' || chat?.type !== 'private' || typeof from?.id !== 'number') return null;
  const media = mediaOf(msg);
  if (!media) return null;
  const staff = await findStaff(from.id);
  if (!staff) return null;
  const say = (text: string): BotReply => ({ method: 'sendMessage', chat_id: chatId, text });

  const [w] = await sql<{ subject_id: string; slug: string; slot: string; until: Date }[]>`
    select subject_id, slug, slot, until from lesson_file_await where telegram_user_id = ${from.id} and until > ${now}`;
  if (!w) return say(`Сначала в кабинете у урока нажмите «Загрузить через бота», потом отправьте файл сюда (в течение ${AWAIT_MIN} минут).`);
  const [lesson] = await sql<{ title: string; content: Obj }[]>`
    select title, content from lessons where subject_id = ${w.subject_id} and slug = ${w.slug} order by version desc limit 1`;
  if (!lesson || !slotFits(lesson.content, w.slot)) return say('Этого урока или шага больше нет. Обновите кабинет и нажмите «Загрузить через бота» ещё раз.');
  if (!(await canManageSubject(sql, staff, w.subject_id))) return say('Загружать материалы этого урока может автор курса.');

  const step = stepOfSlot(w.slot);
  const isVideo = media.kind === 'video' || (media.kind === 'document' && /^video\//.test(media.mime ?? ''));
  if (step && !isVideo) return say('Сюда нужно видео: отправьте его как видео или файлом .mp4.');
  const caption = typeof msg?.caption === 'string' ? msg.caption.trim() : '';
  const title = (caption || media.name || KIND_TITLE[media.kind]).slice(0, 200);

  const fileName = media.name ? media.name.slice(0, 255) : null;
  const tgId = from.id;
  // Альбом из нескольких файлов — несколько вебхуков разом: по уроку по очереди, иначе «до 10» и замена видео шага ломаются
  const refused = await withLessonLock(sql, w.subject_id, w.slug, async (tx) => {
    if (step) {
      await tx`delete from lesson_files where subject_id = ${w.subject_id} and slug = ${w.slug} and slot = ${w.slot}`;
    } else {
      const [{ n, dup }] = await tx<{ n: number; dup: boolean }[]>`
        select count(*)::int as n, coalesce(bool_or(file_unique_id = ${media.file_unique_id} or file_id = ${media.file_id}), false) as dup
          from lesson_files where subject_id = ${w.subject_id} and slug = ${w.slug} and slot = 'lesson'`;
      if (dup) return `Этот файл уже есть в уроке «${lesson.title}».`;
      if (n >= MAX_LESSON_FILES) return `В уроке уже ${MAX_LESSON_FILES} файлов. Удалите лишние в кабинете.`;
    }
    await tx`
      insert into lesson_files (subject_id, slug, slot, kind, file_id, file_unique_id, title, file_name, mime, size, added_by)
      values (${w.subject_id}, ${w.slug}, ${w.slot}, ${media.kind}, ${media.file_id}, ${media.file_unique_id}, ${title}, ${fileName}, ${media.mime}, ${media.size}, ${staff.id})`;
    // У шага одно видео: ожидание снимаем, чтобы следующее присланное видео молча его не заменило
    if (step) await tx`delete from lesson_file_await where telegram_user_id = ${tgId}`;
    return null;
  });
  if (refused) return say(refused);
  const big = media.size === null || media.size > INLINE_MAX_BYTES;
  return say(
    `✅ ${step ? 'Видео добавлено' : 'Файл добавлен'} в урок «${lesson.title}»: «${title}»${media.size !== null ? `, ${fmtSize(media.size)}` : ''}.\n` +
      (big
        ? 'Файл больше 20 МБ: в уроке будет кнопка, по ней бот пришлёт его участнику в чат' +
          (isVideo || media.kind === 'audio' || /^audio\//.test(media.mime ?? '') ? ', переслать его оттуда будет нельзя.' : '.')
        : 'Участник увидит его прямо в уроке.') +
      (step ? '' : `\nЕщё файлы в этот урок можно присылать до ${timeKz(w.until)} (Алматы).`) +
      ' Удалить или заменить — в кабинете.',
  );
}

// ── Подписанная ссылка на файл (до 20 МБ) ──
function urlKey(): Buffer | null {
  const t = env('BOT_TOKEN');
  return t ? createHmac('sha256', 'lesson-file-url').update(t).digest() : null;
}
const sig = (key: Buffer, s: string) => createHmac('sha256', key).update(s).digest('base64url');

export function signFileUrl(viewerTg: number, fileId: string, now = Date.now()): string | null {
  const key = urlKey();
  if (!key) return null;
  const e = Math.floor(now / 1000) + FILE_URL_TTL_MIN * 60;
  // Ссылка действует FILE_URL_TTL_MIN; Telegram ID участника в неё не кладём (ссылку могут переслать)
  void viewerTg;
  const q = new URLSearchParams({ f: fileId, e: String(e) });
  q.set('s', sig(key, [fileId, e].join('|')));
  return '/api/lesson-file?' + q.toString();
}

export function verifyFileUrl(q: URLSearchParams, now = Date.now()): string | null {
  const key = urlKey();
  if (!key) return null;
  const e = Number(q.get('e')),
    f = q.get('f') ?? '',
    s = q.get('s') ?? '';
  if (!Number.isSafeInteger(e) || !/^[0-9a-f-]{36}$/i.test(f) || e * 1000 < now) return null;
  const want = Buffer.from(sig(key, [f, e].join('|'))),
    got = Buffer.from(s);
  return got.length === want.length && timingSafeEqual(got, want) ? f : null;
}

export const inlineOk = (f: Pick<LessonFile, 'kind' | 'size'>) => f.kind !== 'link' && f.size !== null && f.size <= INLINE_MAX_BYTES;

// ── Что видит участник ──
// Видео шага: файл (до 20 МБ — плеер по ссылке, больше — кнопка «прислать в чат») или ссылка автора вместо ссылки из урока.
export function stepVideoFrom(f: LessonFile, viewerTg: number, base: Obj): Obj {
  const part = partOf(base.part);
  const keep = { ...(base.minutes !== undefined ? { minutes: base.minutes } : {}), ...(base.duration !== undefined ? { duration: base.duration } : {}), transcript: base.transcript ?? '', ...(part ? { part } : {}) };
  if (f.kind === 'link') return { ...embedPart(videoEmbed(f.url), part), url: videoUrl(f.url)?.href ?? null, ...keep };
  const src = inlineOk(f) ? signFileUrl(viewerTg, f.id) : null;
  return { kind: 'tg', src, url: null, file: f.id, chat: !src, ...keep };
}

// Ссылка в «Материалах урока» (kind 'link', slot 'lesson'): только https, иначе кнопки нет
export const linkOut = (u: string | null): string | null => {
  try {
    const p = new URL(u ?? '');
    return p.protocol === 'https:' && !p.username && !p.password ? p.href : null;
  } catch {
    return null;
  }
};

export function lessonMaterial(f: LessonFile, viewerTg: number): Obj {
  if (f.kind === 'link') {
    const url = linkOut(f.url);
    return { id: f.id, kind: 'link', title: f.title || KIND_TITLE.link, url, ...(f.note && f.note.trim() ? { note: f.note.trim() } : {}) };
  }
  return {
    id: f.id,
    kind: f.kind,
    title: f.title || KIND_TITLE[f.kind],
    size: f.size,
    mime: f.mime,
    src: inlineOk(f) ? signFileUrl(viewerTg, f.id) : null, // иначе — «Прислать в чат»
    ...(f.note && f.note.trim() ? { note: f.note.trim() } : {}), // пояснение автора: участник раскрывает по ▸
  };
}

// Подставить файлы в урок для участника (GET /api/lessons/:id)
export function applyFiles(lesson: Obj, files: LessonFile[], viewerTg: number): Obj {
  const byStep = new Map(files.filter((f) => f.slot !== 'lesson').map((f) => [stepOfSlot(f.slot), f]));
  const steps = (Array.isArray(lesson.steps) ? lesson.steps : []) as Obj[];
  // A13: часть видео без своего ролика берёт файл части-источника (то же правило, что inheritVideo в lessons.ts).
  // Свой файл или своя ссылка делают часть источником для следующих.
  const src = partSources(steps, (v, i) => hasOwnUrl(v) || byStep.has(String(steps[i].id)));
  const out: Obj = {
    ...lesson,
    steps: steps.map((s, i) => {
      const own = byStep.get(String(s.id));
      const j = own ? -1 : src[i];
      const f = own ?? (j >= 0 ? byStep.get(String(steps[j].id)) : undefined);
      return f && s.answer_type === 'video' ? { ...s, video: stepVideoFrom(f, viewerTg, (s.video ?? {}) as Obj) } : s;
    }),
  };
  const mats = files.filter((f) => f.slot === 'lesson');
  if (mats.length) out.files = mats.map((f) => lessonMaterial(f, viewerTg));
  return out;
}

// ── Telegram ──
const tgApi = (method: string) => `https://api.telegram.org/bot${env('BOT_TOKEN')}/${method}`;

// file_path из getFile живёт не меньше часа — не спрашиваем Telegram на каждый кусок видео
const pathCache = new Map<string, { path: string; until: number }>();
async function filePath(fileId: string): Promise<string | null> {
  const c = pathCache.get(fileId);
  if (c && c.until > Date.now()) return c.path;
  const r = await fetch(tgApi('getFile'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ file_id: fileId }),
    signal: AbortSignal.timeout(10_000),
  });
  const d = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: { file_path?: string }; description?: string };
  const path = d.ok && typeof d.result?.file_path === 'string' ? d.result.file_path : null;
  if (!path) {
    console.error('telegram getFile', r.status, d.description); // токен в адресе — в лог только статус
    return null;
  }
  if (pathCache.size > 500) pathCache.clear();
  pathCache.set(fileId, { path, until: Date.now() + 50 * 60_000 });
  return path;
}

const MIME: Record<string, string> = { video: 'video/mp4', audio: 'audio/mpeg', photo: 'image/jpeg', document: 'application/octet-stream' };
// Только безопасные для показа в браузере типы; остальное — скачиванием (attachment)
const INLINE_MIME = /^(video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|x-m4a)|image\/(jpeg|png|webp)|application\/pdf)$/;

const EXT: Record<string, string> = { 'application/pdf': '.pdf', 'video/mp4': '.mp4', 'audio/mpeg': '.mp3', 'image/jpeg': '.jpg', 'image/png': '.png' };
// Имя для скачивания: исходное имя файла (с расширением), иначе название + расширение по типу
function downloadName(f: LessonFile): string {
  if (f.file_name && /\.[A-Za-z0-9]{1,8}$/.test(f.file_name)) return f.file_name;
  const base = (f.title || 'file').replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim() || 'file';
  const ext = EXT[f.mime ?? ''] ?? '';
  return ext && !base.toLowerCase().endsWith(ext) ? base + ext : base;
}

/** Содержимое файла потоком, с Range (перемотка видео). Токен бота остаётся на сервере. */
export async function streamFile(req: Request, f: LessonFile): Promise<Response> {
  const fail = (status: number) => new Response(JSON.stringify({ error: 'file_unavailable', message: 'Файл сейчас недоступен.' }), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
  if (!f.file_id || !env('BOT_TOKEN')) return fail(502);
  const path = await filePath(f.file_id);
  if (!path) return fail(502);
  const range = req.headers.get('range');
  const r = await fetch(`https://api.telegram.org/file/bot${env('BOT_TOKEN')}/${path}`, {
    headers: range && /^bytes=\d*-\d*$/.test(range) ? { range } : {},
  });
  if (!(r.ok || r.status === 206) || !r.body) {
    pathCache.delete(f.file_id);
    return fail(r.status === 416 ? 416 : 502);
  }
  const mime = f.mime && /^[\w.+-]+\/[\w.+-]+$/.test(f.mime) ? f.mime : MIME[f.kind] ?? 'application/octet-stream';
  const inline = INLINE_MIME.test(mime);
  const headers: Record<string, string> = {
    'content-type': inline ? mime : 'application/octet-stream',
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, max-age=3600',
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(downloadName(f))}`,
    // PDF открывает встроенный просмотрщик браузера, в sandbox Chrome его не показывает
    'content-security-policy': mime === 'application/pdf' ? "default-src 'none'; object-src 'self'" : "default-src 'none'; sandbox",
  };
  for (const h of ['content-length', 'content-range', 'accept-ranges']) {
    const v = r.headers.get(h);
    if (v) headers[h] = v;
  }
  if (r.status === 206) headers['accept-ranges'] = 'bytes';
  return new Response(r.body, { status: r.status, headers });
}

const SEND: Record<Exclude<FileKind, 'link'>, [string, string]> = {
  video: ['sendVideo', 'video'],
  document: ['sendDocument', 'document'],
  audio: ['sendAudio', 'audio'],
  photo: ['sendPhoto', 'photo'],
};

/** Прислать файл участнику в чат с ботом. blocked — бот не может ему написать (не нажал «Старт» / заблокировал). */
export async function sendToChat(chatId: number, f: LessonFile, caption: string, backUrl?: string): Promise<'ok' | 'blocked' | 'failed'> {
  if (f.kind === 'link' || !f.file_id || !env('BOT_TOKEN')) return 'failed';
  const [method, field] = SEND[f.kind];
  const protect = f.kind === 'video' || f.kind === 'audio' || /^(video|audio)\//.test(f.mime ?? '');
  try {
    const r = await fetch(tgApi(method), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        [field]: f.file_id,
        caption: caption.slice(0, 1000),
        ...(protect ? { protect_content: true } : {}),
        ...(backUrl ? { reply_markup: { inline_keyboard: [[{ text: '← Вернуться к уроку', web_app: { url: backUrl } }]] } } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (r.ok) return 'ok';
    const d = (await r.json().catch(() => ({}))) as { description?: string };
    console.error('telegram ' + method, r.status, d.description);
    return r.status === 403 || /blocked|chat not found|deactivated/i.test(String(d.description || '')) ? 'blocked' : 'failed';
  } catch (e) {
    console.error('telegram ' + method, (e as Error)?.name);
    return 'failed';
  }
}

export function badRequest(code: string, message: string): never {
  throw new HttpError(400, code, message);
}
