// Материалы урока, загруженные автором курса (E2a, миграция 018): бот принимает файл, кабинет видит, участник получает.
// Запускается, только если задан TEST_DATABASE_URL (в CI — чистая база в контейнере со всеми миграциями).
// Никогда не указывайте здесь рабочую базу: тест создаёт свои уроки, потоки и пользователей.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { applyFiles, signFileUrl, verifyFileUrl, type LessonFile } from '../api/_lib/lessonFiles';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const SECRET = 'test-webhook-secret';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = Date.now().toString(36);
let nextTg = Math.floor(Date.now() / 1000) * 1000 + 800_000;
let groupId = '';
let lessonId = '';
let slug = '';
let authorTg = 0;
let strangerTg = 0; // куратор другого потока, не автор курса
const saved = { EDITION: process.env.EDITION, TG_WEBHOOK_SECRET: process.env.TG_WEBHOOK_SECRET };

const content = (withUrl: boolean) => ({
  subject: 'python',
  slug: '',
  title: 'Урок с видео',
  skill: 'Тема',
  minutes: 10,
  story: 'История',
  steps: [
    { id: 'v1', title: 'Видео', prompt: 'Посмотрите', answer_type: 'video', hints: [], video: { ...(withUrl ? { url: 'https://youtu.be/dQw4w9WgXcQ' } : {}), transcript: 'Текст' } },
    { id: 'c1', title: 'Вопрос', prompt: 'Вопрос', answer_type: 'choice', options: ['a', 'b'], expected: 0, hints: ['Подсказка'] },
  ],
});

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  process.env.EDITION = 'expert';
  process.env.TG_WEBHOOK_SECRET = SECRET;
  const sql = db();
  [{ id: groupId }] = await sql<{ id: string }[]>`insert into groups (title) values (${'Поток файлы ' + run}) returning id`;
  const [{ id: otherGroup }] = await sql<{ id: string }[]>`insert into groups (title) values (${'Поток чужой ' + run}) returning id`;
  const staff = async () => {
    const tg = ++nextTg;
    const [{ id }] = await sql<{ id: string }[]>`
      insert into users (telegram_user_id, full_name, full_name_source, birth_year, role)
      values (${tg}, 'Автор Тестовый', 'roster', 1985, 'teacher') returning id`;
    return { tg, id };
  };
  const author = await staff();
  await sql`insert into staff_assignments (user_id, group_id, role) values (${author.id}, ${groupId}, 'curator')`;
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${author.id}, ${groupId}, 'teacher', 'python')`;
  authorTg = author.tg;
  const stranger = await staff();
  await sql`insert into staff_assignments (user_id, group_id, role) values (${stranger.id}, ${otherGroup}, 'curator')`;
  strangerTg = stranger.tg;
  slug = `files-${run}`;
  [{ id: lessonId }] = await sql<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values ('python', ${slug}, 'Урок с видео', 1, ${sql.json({ ...content(false), slug } as never)}, 'ru', true) returning id`;
});

after(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  if (url) await closeDb();
});

function initData(telegramId: number): string {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: telegramId, first_name: 'Тест', language_code: 'ru' }),
  };
  return new URLSearchParams({ ...fields, hash: signInitData(fields, BOT_TOKEN) }).toString();
}

async function call(method: string, path: string, tg: number, body?: unknown) {
  const res = await route(
    new Request(`http://localhost${path}`, {
      method,
      headers: { 'x-telegram-init-data': initData(tg), 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  return { status: res.status, body: (await res.json()) as any };
}

async function bot(update: unknown) {
  const res = await route(
    new Request('http://localhost/api/bot', {
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': SECRET, 'content-type': 'application/json' },
      body: JSON.stringify(update),
    }),
  );
  return (await res.json()) as any;
}
const videoMsg = (tg: number, size: number, uid: string) => ({
  message: { chat: { id: tg, type: 'private' }, from: { id: tg }, video: { file_id: 'FILE_' + uid, file_unique_id: 'U_' + uid, file_name: 'урок.mp4', file_size: size, mime_type: 'video/mp4' } },
});
const docMsg = (tg: number, uid: string) => ({
  message: { chat: { id: tg, type: 'private' }, from: { id: tg }, caption: 'Рабочая тетрадь', document: { file_id: 'DOC_' + uid, file_unique_id: 'D_' + uid, file_name: 't.pdf', file_size: 300_000, mime_type: 'application/pdf' } },
});

test('бот: без «Загрузить через бота» — подсказка; после — видео встаёт в шаг, новое заменяет прежнее', opts, async () => {
  const before = await bot(videoMsg(authorTg, 5_000_000, 'a' + run));
  assert.match(before.text, /Сначала в кабинете/);

  const w = await call('POST', '/api/curator/lesson-files', authorTg, { action: 'await', lesson_id: lessonId, slot: 'step:v1' });
  assert.equal(w.status, 200);
  assert.equal(w.body.minutes, 10);

  const doc = await bot(docMsg(authorTg, 'x' + run));
  assert.match(doc.text, /нужно видео/); // в шаг-видео документ не встаёт

  const r1 = await bot(videoMsg(authorTg, 5_000_000, 'a' + run));
  assert.match(r1.text, /Видео добавлено в урок «Урок с видео»/);
  // после видео шага ожидание снято: следующее видео молча не заменит загруженное
  const again = await bot(videoMsg(authorTg, 90_000_000, 'b' + run));
  assert.match(again.text, /Сначала в кабинете/);
  await call('POST', '/api/curator/lesson-files', authorTg, { action: 'await', lesson_id: lessonId, slot: 'step:v1' });
  const r2 = await bot(videoMsg(authorTg, 90_000_000, 'b' + run));
  assert.match(r2.text, /больше 20 МБ.*переслать его оттуда будет нельзя/);
  const rows = await db()<{ file_id: string; size: number }[]>`select file_id, size::float8 as size from lesson_files where slug = ${slug} and slot = 'step:v1'`;
  assert.deepEqual(rows.map((r) => ({ ...r })), [{ file_id: 'FILE_b' + run, size: 90_000_000 }]);

  // .mp4, отправленный файлом (без сжатия), — тоже видео шага; имя файла с расширением сохраняется
  await call('POST', '/api/curator/lesson-files', authorTg, { action: 'await', lesson_id: lessonId, slot: 'step:v1' });
  const mp4 = await bot({ message: { chat: { id: authorTg, type: 'private' }, from: { id: authorTg }, document: { file_id: 'MP4_' + run, file_unique_id: 'M_' + run, file_name: 'урок 1.mp4', file_size: 4_000_000, mime_type: 'video/mp4' } } });
  assert.match(mp4.text, /Видео добавлено/);
  const [m] = await db()<{ kind: string; file_name: string }[]>`select kind, file_name from lesson_files where slug = ${slug} and slot = 'step:v1'`;
  assert.deepEqual({ ...m }, { kind: 'document', file_name: 'урок 1.mp4' });
});

test('бот: файлы для участников — дубль не добавляется; чужой Telegram — не наше сообщение', opts, async () => {
  await call('POST', '/api/curator/lesson-files', authorTg, { action: 'await', lesson_id: lessonId, slot: 'lesson' });
  const ok = await bot(docMsg(authorTg, 'd' + run));
  assert.match(ok.text, /Файл добавлен/);
  const dup = await bot(docMsg(authorTg, 'd' + run));
  assert.match(dup.text, /уже есть/);
  const stranger = await bot(docMsg(++nextTg, 'z' + run)); // не сотрудник — обычный бот, файл не сохраняем
  assert.ok(!String(stranger.text || '').includes('добавлен'));
  const [{ n }] = await db()<{ n: number }[]>`select count(*)::int as n from lesson_files where slug = ${slug} and slot = 'lesson'`;
  assert.equal(n, 1);
});

test('кабинет: права автора, ссылка вместо видео, удаление; прогресс отдаёт files', opts, async () => {
  // куратор чужого потока — не автор курса python
  const no = await call('POST', '/api/curator/lesson-files', strangerTg, { action: 'await', lesson_id: lessonId, slot: 'step:v1' });
  assert.equal(no.status, 403);
  const bad = await call('POST', '/api/curator/lesson-files', authorTg, { action: 'await', lesson_id: lessonId, slot: 'step:c1' });
  assert.equal(bad.status, 400); // c1 — не видео
  const badUrl = await call('POST', '/api/curator/lesson-files', authorTg, { action: 'link', lesson_id: lessonId, slot: 'step:v1', url: 'javascript:alert(1)' });
  assert.equal(badUrl.status, 400);
  const link = await call('POST', '/api/curator/lesson-files', authorTg, { action: 'link', lesson_id: lessonId, slot: 'step:v1', url: 'https://youtu.be/dQw4w9WgXcQ' });
  assert.equal(link.status, 200);

  const p = await call('GET', `/api/curator/progress?group_id=${groupId}`, authorTg);
  assert.equal(p.body.files_ready, true);
  const l = p.body.lessons.find((x: any) => x.id === lessonId);
  assert.equal(l.can_upload, true);
  assert.equal(l.levels[0].has_video, false);
  const step = l.files.find((f: any) => f.slot === 'step:v1');
  assert.equal(step.kind, 'link');
  const doc = l.files.find((f: any) => f.slot === 'lesson');
  assert.ok(!JSON.stringify(l.files).includes('DOC_')); // file_id Telegram в кабинет не уходит

  // Пояснение к файлу для участников (миграция 020): только автор курса, до 400 знаков, только у файлов «Материалов урока»
  assert.equal(doc.note, '');
  const note = (tg: number, file_id: unknown, text: unknown) => call('POST', '/api/curator/lesson-files', tg, { action: 'note', lesson_id: lessonId, file_id, note: text });
  assert.equal((await note(strangerTg, doc.id, 'Чужое')).status, 403);
  assert.equal((await note(authorTg, doc.id, 'я'.repeat(401))).status, 400);
  assert.equal((await note(authorTg, doc.id, 42)).status, 400);
  assert.equal((await note(authorTg, step.id, 'К видео шага')).status, 404); // у видео шага пояснения нет
  assert.equal((await note(authorTg, 'не-uuid', 'Текст')).status, 404);
  const stored = await note(authorTg, doc.id, '  Что внутри.\r\nЗачем оно вам.  ');
  assert.equal(stored.status, 200);
  assert.equal(stored.body.note, 'Что внутри.\nЗачем оно вам.');
  assert.equal((await note(authorTg, doc.id, 'я'.repeat(400))).status, 200); // ровно 400 — можно
  await note(authorTg, doc.id, 'Что внутри.');
  const p2 = await call('GET', `/api/curator/progress?group_id=${groupId}`, authorTg);
  assert.equal(p2.body.lessons.find((x: any) => x.id === lessonId).files.find((f: any) => f.id === doc.id).note, 'Что внутри.');

  assert.equal((await call('DELETE', `/api/curator/lesson-files/${doc.id}`, strangerTg)).status, 404);
  assert.equal((await call('DELETE', `/api/curator/lesson-files/${doc.id}`, authorTg)).status, 200);
  const [{ n }] = await db()<{ n: number }[]>`select count(*)::int as n from lesson_files where id = ${doc.id}`;
  assert.equal(n, 0);
});

test('файл по ссылке: подпись проверяется, чужая или просроченная — 403', opts, async () => {
  const id = '11111111-2222-4333-8444-555555555555';
  const u = signFileUrl(42, id)!;
  assert.match(u, /^\/api\/lesson-file\?/);
  const q = new URLSearchParams(u.split('?')[1]);
  assert.equal(verifyFileUrl(q), id);
  q.set('f', '11111111-2222-4333-8444-555555555556');
  assert.equal(verifyFileUrl(q), null);
  assert.equal(verifyFileUrl(new URLSearchParams(u.split('?')[1]), Date.now() + 3 * 3600_000), null);
  const r = await route(new Request('http://localhost' + u.replace(/s=[^&]+/, 's=AAAA')));
  assert.equal(r.status, 403);
});

test('участник: видео до 20 МБ — плеер по нашей ссылке, больше — «прислать в чат»; ссылка — плеер YouTube', () => {
  const base = { id: 'L', steps: [{ id: 'v1', answer_type: 'video', video: { kind: 'link', src: null, url: null, transcript: 'Т', minutes: 5 } }] };
  const f = (o: Partial<LessonFile>): LessonFile => ({ id: '11111111-2222-4333-8444-555555555555', subject_id: 'python', slug: 's', slot: 'step:v1', kind: 'video', file_id: 'F', url: null, title: 'Видео', mime: 'video/mp4', size: 1000, created_at: new Date(), ...o });
  const small = applyFiles(base, [f({})], 7) as any;
  assert.equal(small.steps[0].video.kind, 'tg');
  assert.match(small.steps[0].video.src, /^\/api\/lesson-file\?/);
  assert.equal(small.steps[0].video.transcript, 'Т');
  assert.equal(small.steps[0].video.minutes, 5);
  assert.ok(!JSON.stringify(small).includes('"F"')); // file_id Telegram участнику не уходит
  const big = applyFiles(base, [f({ size: 90_000_000 })], 7) as any;
  assert.equal(big.steps[0].video.src, null);
  assert.equal(big.steps[0].video.chat, true);
  const link = applyFiles(base, [f({ kind: 'link', file_id: null, url: 'https://youtu.be/dQw4w9WgXcQ', size: null })], 7) as any;
  assert.equal(link.steps[0].video.kind, 'youtube');
  const mats = applyFiles(base, [f({ slot: 'lesson', kind: 'document', title: 'Тетрадь', size: 300_000 })], 7) as any;
  assert.equal(mats.files[0].title, 'Тетрадь');
  assert.match(mats.files[0].src, /^\/api\/lesson-file\?/);
  assert.ok(!('note' in mats.files[0]), 'без пояснения — поля note нет');
  const noted = applyFiles(base, [f({ slot: 'lesson', kind: 'document', title: 'Тетрадь', size: 300_000, note: '  Что внутри.  ' })], 7) as any;
  assert.equal(noted.files[0].note, 'Что внутри.');
  assert.ok(!('note' in (applyFiles(base, [f({ slot: 'lesson', kind: 'document', note: '   ' })], 7) as any).files[0]));
});
