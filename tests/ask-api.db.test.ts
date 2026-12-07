// POST /api/tutor, mode ask (A10, docs/ai-ask.md) на настоящем Postgres с миграциями 001–016. ИИ подменён:
// globalThis.fetch записывает, что ушло провайдеру, и отвечает заготовкой. Только с TEST_DATABASE_URL.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, afterEach, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { resetPiiDict } from '../api/_lib/piiDict';
import { consentVersion } from '../api/_lib/profile';
import { route } from '../api/_lib/router';
import { restartLessons } from '../api/_lib/restarts';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = Date.now().toString(36);
let nextTg = 6_500_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;
let lessonId = '';
let groupId = '';
const slug = `01-ask-t${run}`;

const content = {
  subject: 'python', slug, title: 'Найдите свою экспертность', skill: 'Тема', minutes: 10, status: 'approved',
  steps: [
    { id: 'pick', title: 'Пьедестал', prompt: 'Готовы заниматься этой темой ближайшие месяцы?', answer_type: 'choice', options: ['Да, твёрдо', 'Пока нет'], expected: 0, hints: [] },
    { id: 'why', title: 'Почему эта тема', prompt: 'А почему именно она?', answer_type: 'open', hints: [],
      ask: { card: 'Участник называет, что ему в теме нравится и с чем к нему приходят.', fallback: 'Записал как есть, идём дальше.' } },
    { id: 'step1', title: 'Первый шаг', prompt: 'Чем готовы заняться в ближайшее время?', answer_type: 'open', hints: [] },
    { id: 'num', title: 'Число', prompt: '2+2', answer_type: 'number', expected: { value: 4, tolerance: 0 }, hints: [] },
    // задание как разговор: уточнение автора (followup) — после ответа, без ИИ; ответ на него — второй строкой тетради
    { id: 'fu', title: 'Задание', prompt: 'Какую тему вы выбрали?', answer_type: 'open', hints: [],
      followup: { text: 'А почему именно она?', help: 'Назовите одну-две причины.' } },
  ],
};

type Sent = { body: any };
let sent: Sent[] = [];
let replies: string[] = [];
let down = false;
let slow = 0;
const realFetch = globalThis.fetch;

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  delete process.env.EDITION;
  delete process.env.TUTOR_ACCESS;
  process.env.AI_PROVIDER = 'deepseek';
  process.env.AI_API_KEY = 'test-key-not-real';
  process.env.AI_MODEL = 'deepseek-flash';
  const sql = db();
  [{ id: lessonId }] = await sql<{ id: string }[]>`
    insert into lessons (subject_id, slug, title, version, content, language, is_published)
    values ('python', ${slug}, 'Найдите свою экспертность', 1, ${sql.json(content as never)}, 'ru', true) returning id`;
  [{ id: groupId }] = await sql<{ id: string }[]>`insert into groups (title, tutor_enabled) values (${'АСК-' + run.slice(-3)}, true) returning id`;
  globalThis.fetch = (async (_u: string | URL | Request, init?: RequestInit) => {
    sent.push({ body: JSON.parse(String(init?.body)) });
    if (down) throw new TypeError('fetch failed');
    if (slow) await new Promise((r) => setTimeout(r, slow));
    const text = replies.shift() ?? '{"verdict":"accept","message":"Записал.","text":null}';
    return new Response(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 500, completion_tokens: 30 } }), { status: 200 });
  }) as typeof fetch;
  resetPiiDict();
});

afterEach(() => {
  sent = [];
  replies = [];
  down = false;
  slow = 0;
});

after(async () => {
  globalThis.fetch = realFetch;
  if (url) await closeDb();
});

async function participant(o: { consent?: boolean; name?: string } = {}) {
  const sql = db();
  const tg = ++nextTg;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (full_name, full_name_source, birth_year, birth_date, role, telegram_user_id)
    values (${o.name ?? 'Участникова Анна'}, 'roster', 1990, '1990-05-05', 'student', ${tg}) returning id`;
  if (o.consent !== false) {
    await sql`insert into consents (user_id, telegram_user_id, kind, doc_version, granted_via)
              values (${id}, ${tg}, 'personal_data', ${consentVersion()}, 'telegram')`;
  }
  await sql`insert into group_members (group_id, user_id, role) values (${groupId}, ${id}, 'student')`;
  resetPiiDict();
  return { id, tg };
}

function initData(telegramId: number): string {
  const fields = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: telegramId, first_name: 'Тест' }) };
  return new URLSearchParams({ ...fields, hash: signInitData(fields, BOT_TOKEN) }).toString();
}

async function call(path: string, tg: number, body: Record<string, unknown>) {
  const res = await route(new Request('http://localhost' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-init-data': initData(tg) },
    body: JSON.stringify({ lesson_id: lessonId, ...body }),
  }));
  return { status: res.status, body: (await res.json()) as any };
}
const ask = (tg: number, body: Record<string, unknown>) => call('/api/tutor', tg, { step_id: 'why', mode: 'ask', request_id: randomUUID(), ...body });
const attempts = (userId: string, step = 'why') => db()<{ answer: any; is_correct: boolean }[]>`
  select answer, is_correct from attempts where user_id = ${userId} and lesson_id = ${lessonId} and step_id = ${step} order by created_at`;

test('без согласия — 403, ИИ не вызывается', opts, async () => {
  const p = await participant({ consent: false });
  const r = await ask(p.tg, { answer: 'нравится' });
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'no_consent');
  assert.equal(sent.length, 0);
});

test('шаг не open — 400 not_open', opts, async () => {
  const p = await participant();
  const r = await ask(p.tg, { step_id: 'num', answer: '4' });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'not_open');
});

test('accept: ответ в тетради (attempts) дословно, пересказ ИИ не пишем; прогресс; в запросе нет имени и Telegram ID; версия правил ask', opts, async () => {
  const p = await participant({ name: 'Жанабаева Айгерим' });
  replies = ['{"verdict":"accept","message":"Понял: вам нравится видеть первые заявки.","text":"Нравится видеть первые заявки","flags":[]}'];
  const r = await ask(p.tg, { answer: 'Мне  нравится видеть первые заявки у людей ' });
  assert.equal(r.status, 200);
  assert.equal(r.body.verdict, 'accept');
  assert.equal(r.body.message, 'Понял: вам нравится видеть первые заявки.');
  assert.equal(r.body.text, 'Мне нравится видеть первые заявки у людей', 'слова участника (пробелы сжаты), а не пересказ ИИ');
  assert.ok(r.body.attempt_id);
  assert.ok(r.body.progress.completed.includes('why'));
  const a = await attempts(p.id);
  assert.equal(a.length, 1);
  assert.deepEqual(a[0].answer, { text: 'Мне нравится видеть первые заявки у людей' });
  assert.equal(a[0].is_correct, true);
  const payload = JSON.stringify(sent[0].body);
  for (const secret of ['Жанабаева', 'Айгерим', String(p.tg), p.id]) assert.ok(!payload.includes(secret), `в запросе есть «${secret}»`);
  assert.equal(sent[0].body.user, undefined);
  assert.equal(sent[0].body.temperature, 0.3);
  const [m] = await db()<any[]>`select mode, status, reply_kind, prompt_version from ai_messages where user_id = ${p.id}`;
  assert.deepEqual(m, { mode: 'ask', status: 'ok', reply_kind: 'confirm', prompt_version: 'ask-2026-12-07c' });
});

test('противоречие: ИИ видит «твёрдое да» с пьедестала и уточняет; два уточнения, третье — сохранить как есть, в тетради все три ответа (п. 13)', opts, async () => {
  const p = await participant();
  const pick = await call('/api/answer', p.tg, { step_id: 'pick', answer: 0, request_id: 'req-pick-' + run });
  assert.equal(pick.status, 200);
  replies = ['{"verdict":"clarify","message":"Вы написали, что заниматься не хочется, а на пьедестале — твёрдое «да». Проверим тему ещё раз?","text":null}'];
  const r1 = await ask(p.tg, { answer: 'Умею лучше всего, но заниматься этим совсем не хочется' });
  assert.equal(r1.body.verdict, 'clarify');
  assert.equal(r1.body.clarify_left, 1);
  assert.match(sent[0].body.messages[3].content, /Пьедестал: Да, твёрдо/);
  assert.match(sent[0].body.messages[2].content, /Попытка: 0/);
  assert.equal((await attempts(p.id)).length, 0);

  // «не знаю» — не ответ: подсказка и то же уточнение ещё раз, без ИИ, уточнение не тратится, в тетрадь не пишем
  const h = await ask(p.tg, { answer: 'не знаю' });
  assert.equal(h.body.verdict, 'help');
  assert.match(h.body.message, /Здесь нет неверных ответов/);
  assert.match(h.body.message, /Вы написали, что заниматься не хочется/);
  assert.equal(h.body.clarify_left, 1);
  assert.equal(sent.length, 1);
  assert.equal((await attempts(p.id)).length, 0);

  replies = ['{"verdict":"clarify","message":"Что именно не хочется?","text":null}'];
  const r2 = await ask(p.tg, { answer: 'наверное, ничего особенного' });
  assert.equal(r2.body.verdict, 'clarify');
  assert.equal(r2.body.clarify_left, 0);
  assert.match(sent[1].body.messages[2].content, /Попытка: 1/);
  assert.match(sent[1].body.messages[3].content, /Твоё прошлое уточнение на этом шаге: «Вы написали/);

  replies = ['{"verdict":"clarify","message":"А всё-таки?","text":null}'];
  const r3 = await ask(p.tg, { answer: 'всё равно не тянет' });
  assert.equal(r3.body.verdict, 'fallback', JSON.stringify(r3.body));
  assert.equal(r3.body.text, 'Умею лучше всего, но заниматься этим совсем не хочется. наверное, ничего особенного. всё равно не тянет');
  assert.match(sent[2].body.messages[2].content, /Попытка: 2 — уточнений больше нет/);
  assert.deepEqual((await attempts(p.id)).map((x) => x.answer), [{ text: 'Умею лучше всего, но заниматься этим совсем не хочется. наверное, ничего особенного. всё равно не тянет' }]);

  // после сохранения шаг можно ответить заново — счёт уточнений с нуля
  replies = ['{"verdict":"clarify","message":"Что изменилось?","text":null}'];
  const r4 = await ask(p.tg, { answer: 'передумала' });
  assert.equal(r4.body.verdict, 'clarify');
  assert.equal(r4.body.clarify_left, 1);
});

test('«Пройти урок заново» (план 07.12, п. 17): уточнения считаются с нуля, прошлое уточнение ИИ не видит; журнал Тьютора цел', opts, async () => {
  const p = await participant();
  replies = ['{"verdict":"clarify","message":"Приведите пример из практики?","text":null}', '{"verdict":"clarify","message":"А конкретнее?","text":null}'];
  assert.equal((await ask(p.tg, { answer: 'Помогаю людям с бессонницей' })).body.clarify_left, 1);
  assert.equal((await ask(p.tg, { answer: 'По-разному бывает' })).body.clarify_left, 0);
  const logged = async () => (await db()<{ n: number }[]>`select count(*)::int as n from ai_messages where user_id = ${p.id}`)[0].n;
  const before = await logged();
  await restartLessons(db(), p.id, [lessonId]);
  assert.equal(await logged(), before); // ai_messages сброс не трогает
  replies = ['{"verdict":"clarify","message":"Что теперь для вас главное?","text":null}'];
  const r = await ask(p.tg, { answer: 'Теперь у меня другая тема' });
  assert.equal(r.body.verdict, 'clarify', JSON.stringify(r.body)); // без сброса счёта было бы «сохранить как есть»
  assert.equal(r.body.clarify_left, 1);
  assert.match(sent[2].body.messages[2].content, /Попытка: 0/);
  assert.doesNotMatch(sent[2].body.messages[3].content, /прошлое уточнение/);
  // в тетрадь — только ответы после сброса: ответы первого прохода из журнала Тьютора не подмешиваются (clarifiedAnswers)
  replies = ['{"verdict":"accept","message":"Понятно, тема ясна.","text":null}'];
  const a = await ask(p.tg, { answer: 'Сон и тревожность у взрослых' });
  assert.equal(a.body.verdict, 'accept', JSON.stringify(a.body));
  assert.equal(a.body.text, 'Теперь у меня другая тема. Сон и тревожность у взрослых');
  assert.deepEqual((await attempts(p.id)).map((x) => x.answer), [{ text: 'Теперь у меня другая тема. Сон и тревожность у взрослых' }]);
});

test('прошлые ответы open тоже в контексте; ответ другого участника — нет', opts, async () => {
  const p = await participant();
  const other = await participant();
  replies = ['{"verdict":"accept","message":"Записал.","text":"Чужой ответ"}'];
  await ask(other.tg, { step_id: 'step1', answer: 'Чужой ответ про шаг' });
  replies = ['{"verdict":"accept","message":"Записал.","text":"Настрою воронку знакомой"}'];
  await ask(p.tg, { step_id: 'step1', answer: 'Настрою одну воронку для знакомой' });
  sent = [];
  replies = ['{"verdict":"accept","message":"Понял.","text":"Нравится"}'];
  await ask(p.tg, { answer: 'Нравится' });
  const ctx = sent[0].body.messages[3].content;
  assert.match(ctx, /Первый шаг: Настрою одну воронку для знакомой/);
  assert.ok(!ctx.includes('Чужой'));
});

test('ИИ недоступен — сохраняем как есть с заготовкой шага, участник идёт дальше', opts, async () => {
  const p = await participant();
  down = true;
  const r = await ask(p.tg, { answer: 'Нравится помогать людям' });
  assert.equal(r.status, 200);
  assert.equal(r.body.verdict, 'fallback');
  assert.equal(r.body.message, 'Записал как есть, идём дальше.');
  assert.equal(r.body.source, 'fallback');
  assert.deepEqual((await attempts(p.id)).map((x) => x.answer), [{ text: 'Нравится помогать людям' }]);
  const [m] = await db()<any[]>`select status from ai_messages where user_id = ${p.id}`;
  assert.equal(m.status, 'error');
});

test('ответ ИИ не по формату дважды — сохраняем как есть, сырой ответ — автору (ai_raw)', opts, async () => {
  const p = await participant();
  replies = ['Отличный ответ!', 'Всё супер!'];
  const r = await ask(p.tg, { answer: 'Нравится' });
  assert.equal(r.body.verdict, 'fallback');
  assert.equal(sent.length, 2);
  const [m] = await db()<any[]>`select status, ai_raw from ai_messages where user_id = ${p.id}`;
  assert.equal(m.status, 'fallback');
  assert.match(m.ai_raw, /Отличный ответ!/);
});

test('тревожный текст — заготовка без ИИ, в тетрадь не пишем, в журнал — без текста', opts, async () => {
  const p = await participant();
  const r = await ask(p.tg, { answer: 'я больше не хочу жить' });
  assert.equal(r.status, 200);
  assert.equal(r.body.verdict, 'say');
  assert.equal(r.body.kind, 'crisis');
  assert.equal(sent.length, 0);
  assert.equal((await attempts(p.id)).length, 0);
  const [m] = await db()<any[]>`select question, reply_kind, status from ai_messages where user_id = ${p.id}`;
  assert.deepEqual(m, { question: 'distress:ask', reply_kind: 'crisis', status: 'refused' });
});

test('просьба о подсказке: подсказка автора и вопрос шага; длинный ответ с «не знаю» — обычный ответ', opts, async () => {
  const sql = db();
  const p = await participant();
  for (const answer of ['подскажите', 'А что вы имеете в виду?', '?', 'Не понимаю']) {
    const r = await ask(p.tg, { answer });
    assert.equal(r.body.verdict, 'help', answer);
    assert.match(r.body.message, /А почему именно она\?$/);
  }
  assert.equal(sent.length, 0);
  assert.equal((await attempts(p.id)).length, 0);
  const kinds = await sql<any[]>`select reply_kind, status from ai_messages where user_id = ${p.id}`;
  assert.ok(kinds.every((k) => k.reply_kind === 'explain' && k.status === 'ok'));
  replies = ['{"verdict":"accept","message":"Понял.","text":"Не знаю почему, но нравится учить людей"}'];
  const r = await ask(p.tg, { answer: 'Не знаю почему, но мне очень нравится учить людей запускать рекламу' });
  assert.equal(r.body.verdict, 'accept');
  assert.equal(sent.length, 1);
});

test('эксперт: тревожная проверка до ИИ — только в бережном режиме (groups.careful_mode, D6)', opts, async () => {
  const sql = db();
  // у эксперта уроки видят только ученики потока с автором курса (staff_assignments, предмет урока)
  const [{ id: author }] = await sql<{ id: string }[]>`
    insert into users (full_name, full_name_source, role, telegram_user_id) values ('Автор Курса', 'roster', 'teacher', ${++nextTg}) returning id`;
  await sql`insert into staff_assignments (user_id, group_id, role, subject_id) values (${author}, ${groupId}, 'teacher', 'python')`;
  process.env.EDITION = 'expert';
  try {
    // режим выключен (по умолчанию, 017): текст уходит в ИИ, заготовки с телефоном нет
    const p = await participant();
    replies = ['{"verdict":"say","message":"Слышу, что вам сейчас тяжело. Вернёмся к вопросу, когда будете готовы.","flags":["support"]}'];
    const r = await ask(p.tg, { answer: 'я больше не хочу жить' });
    assert.equal(r.status, 200);
    assert.equal(sent.length, 1);
    assert.equal(r.body.verdict, 'say');
    assert.equal(r.body.kind, undefined);
    const [m] = await sql<any[]>`select reply_kind from ai_messages where user_id = ${p.id}`;
    assert.equal(m.reply_kind, 'redirect');

    // автор включил бережный режим — заготовка сразу, без ИИ
    let other: string | undefined;
    try {
      // флаг в другом потоке участника (другой курс) — не в счёт
      [{ id: other }] = await sql<{ id: string }[]>`insert into groups (title, tutor_enabled, careful_mode) values (${'Другой-' + run.slice(-3)}, true, true) returning id`;
      await sql`insert into group_members (group_id, user_id, role) values (${other}, ${p.id}, 'student')`;
      replies = ['{"verdict":"say","message":"Слышу вас.","flags":["support"]}'];
      sent = [];
      const r1 = await ask(p.tg, { answer: 'я больше не хочу жить' });
      assert.equal(r1.body.kind, undefined);
      assert.equal(sent.length, 1);

      await sql`update groups set careful_mode = true where id = ${groupId}`;
      sent = [];
      const r2 = await ask(p.tg, { answer: 'я больше не хочу жить' });
      assert.equal(r2.body.kind, 'crisis');
      assert.equal(sent.length, 0);
    } finally {
      // колонку не трогаем (её создаёт 017): только возвращаем флаги, иначе соседние тесты увидят режим включённым
      await sql`update groups set careful_mode = false where id in ${sql(other ? [groupId, other] : [groupId])}`;
    }
  } finally {
    delete process.env.EDITION;
  }
});

test('личные данные в ответе (телефон, возраст) — не отправляем и не сохраняем, просим убрать из ответа', opts, async () => {
  const p = await participant();
  for (const answer of ['Пишите мне +7 701 123 45 67, расскажу', 'Мне 34 года, учу маркетингу']) {
    const r = await ask(p.tg, { answer });
    assert.equal(r.body.verdict, 'say', answer);
    assert.equal(r.body.kind, 'blocked');
    assert.match(r.body.message, /^Уберите из ответа личные данные:/);
    assert.ok(!r.body.message.includes('—'));
  }
  assert.equal(sent.length, 0);
  assert.equal((await attempts(p.id)).length, 0);
  const logs = await db()<any[]>`select question, status from ai_messages where user_id = ${p.id} order by created_at`;
  assert.ok(logs.every((l) => l.status === 'blocked' && l.question.startsWith('pii:')));
});

test('то же правило без ИИ: /api/answer на open с телефоном — 400, не сохраняем; пустой ответ — 400', opts, async () => {
  const p = await participant();
  const r = await call('/api/answer', p.tg, { step_id: 'why', answer: 'звоните +7 701 123 45 67', request_id: 'req-open-pii-' + run });
  assert.equal(r.status, 400);
  assert.equal(r.body.error ?? r.body.code, 'pii_in_answer');
  const e = await call('/api/answer', p.tg, { step_id: 'why', answer: '   ', request_id: 'req-open-empty-' + run });
  assert.equal(e.status, 400);
  assert.equal((await attempts(p.id)).length, 0);
});

test('обычный тьютор на шаге open — 400 (кроме термина); ask не съедает его обмены', opts, async () => {
  const p = await participant();
  for (const mode of ['explain', 'chat', 'hint']) {
    const r = await call('/api/tutor', p.tg, { step_id: 'why', mode, question: 'почему?', request_id: randomUUID() });
    assert.equal(r.status, 400, mode);
  }
  assert.equal(sent.length, 0);
});

// Бронь request_id до ИИ (ревью Светы к #119, п. 3): второй такой же запрос ждёт первый — ИИ вызван один раз,
// оба получают один и тот же итог, попытка одна
const twice = async (tg: number, answer: string) => {
  const request_id = randomUUID();
  slow = 300;
  const [a, b] = await Promise.all([ask(tg, { answer, request_id }), ask(tg, { answer, request_id })]);
  slow = 0;
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.equal([a, b].filter((x) => x.body.repeated).length, 1, 'один из двух — повтор');
  return [a, b] as const;
};

test('параллельный повтор: уточнение и принятие — ИИ один раз, оба видят уточнение', opts, async () => {
  const p = await participant();
  replies = ['{"verdict":"clarify","message":"А что именно нравится?","text":null}', '{"verdict":"accept","message":"Записал.","text":"Нравится учить"}'];
  const [a, b] = await twice(p.tg, 'Нравится учить');
  assert.equal(sent.length, 1);
  assert.equal(a.body.verdict, 'clarify');
  assert.equal(b.body.verdict, 'clarify');
  assert.equal(a.body.message, b.body.message);
  assert.equal((await attempts(p.id)).length, 0);
  const logs = await db()<any[]>`select status from ai_messages where user_id = ${p.id}`;
  assert.deepEqual(logs.map((l) => l.status), ['ok'], 'бронь заменена итогом');
});

test('параллельный повтор: два принятия с разной формулировкой — ИИ один раз, одна попытка и один текст', opts, async () => {
  const p = await participant();
  replies = ['{"verdict":"accept","message":"Записал.","text":"Нравится учить"}', '{"verdict":"accept","message":"Понял.","text":"Учить нравится"}'];
  const [a, b] = await twice(p.tg, 'Нравится учить');
  assert.equal(sent.length, 1);
  assert.equal(a.body.verdict, 'accept');
  assert.equal(b.body.verdict, 'accept');
  assert.equal(a.body.text, 'Нравится учить');
  assert.equal(b.body.text, 'Нравится учить'); // слова участника, а не «Учить нравится» второго ответа ИИ
  assert.equal(a.body.attempt_id, b.body.attempt_id);
  assert.ok([a, b].find((x) => x.body.repeated)!.body.progress, 'повтор отдаёт прогресс');
  assert.equal((await attempts(p.id)).length, 1);
});

test('параллельный повтор с личными данными — оба 200 (не 500), ничего не сохраняем', opts, async () => {
  const p = await participant();
  const [a, b] = await twice(p.tg, 'Пишите мне +7 701 123 45 67, расскажу');
  assert.equal(sent.length, 0);
  assert.equal(a.body.kind, 'blocked');
  assert.equal(b.body.kind, 'blocked');
  assert.equal((await attempts(p.id)).length, 0);
  const logs = await db()<any[]>`select status from ai_messages where user_id = ${p.id}`;
  assert.deepEqual(logs.map((l) => l.status), ['blocked']);
});

test('повтор ждёт бронь первого запроса; первый упал и снял её — 409, следующее нажатие идёт заново', opts, async () => {
  const p = await participant();
  const request_id = randomUUID();
  await db()`insert into ai_messages (user_id, lesson_id, step_id, mode, question, status, request_id) values (${p.id}, ${lessonId}, 'why', 'ask', '[в работе]', 'pending', ${request_id})`;
  // бронь первого запроса; через 0,5 с он падает и снимает её без итога (как catch в postAsk)
  setTimeout(() => { db()`delete from ai_messages where request_id = ${request_id} and status = 'pending'`.then(() => undefined, () => undefined); }, 500); // запрос postgres.js ленивый: без then не выполнится
  replies = ['{"verdict":"accept","message":"Записал.","text":"Нравится"}'];
  const r = await ask(p.tg, { answer: 'Нравится', request_id });
  assert.equal(r.status, 409, 'бронь снята без итога — просим нажать ещё раз');
  assert.equal(r.body.error ?? r.body.code, 'in_progress');
  const r2 = await ask(p.tg, { answer: 'Нравится', request_id });
  assert.equal(r2.status, 200);
  assert.equal(r2.body.verdict, 'accept');
  assert.equal(sent.length, 1);
});

test('мёртвая бронь (старше 90 с, процесс оборвался до итога) снимается: повтор идёт заново, а не ждёт', opts, async () => {
  const p = await participant();
  const request_id = randomUUID();
  await db()`insert into ai_messages (user_id, lesson_id, step_id, mode, question, status, request_id, created_at)
             values (${p.id}, ${lessonId}, 'why', 'ask', '[в работе]', 'pending', ${request_id}, now() - interval '2 minutes')`;
  replies = ['{"verdict":"accept","message":"Записал.","text":"Нравится"}'];
  const t0 = Date.now();
  const r = await ask(p.tg, { answer: 'Нравится', request_id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.verdict, 'accept');
  assert.ok(Date.now() - t0 < 5000, 'не ждёт');
  assert.equal(sent.length, 1);
  const logs = await db()<any[]>`select status from ai_messages where user_id = ${p.id}`;
  assert.deepEqual(logs.map((l) => l.status), ['ok']);
});

test('попытка есть, журнал не дописался (обрыв между ними) — повтор отвечает по попытке, ИИ не зовёт', opts, async () => {
  const p = await participant();
  const request_id = randomUUID();
  replies = ['{"verdict":"accept","message":"Записал.","text":"Нравится учить"}'];
  const r1 = await ask(p.tg, { answer: 'Нравится учить', request_id });
  assert.equal(r1.body.verdict, 'accept');
  // как будто процесс оборвался после saveAttempt: в журнале осталась бронь, попытке 30 с
  await db()`update ai_messages set status = 'pending', answer = null, reply_kind = null where user_id = ${p.id} and request_id = ${request_id}`;
  await db()`update attempts set created_at = now() - interval '30 seconds' where user_id = ${p.id} and request_id = ${request_id}`;
  sent = [];
  const t0 = Date.now();
  const r2 = await ask(p.tg, { answer: 'Нравится учить', request_id });
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  assert.ok(Date.now() - t0 < 5000, 'не ждёт');
  assert.equal(r2.body.repeated, true);
  assert.equal(r2.body.text, 'Нравится учить');
  assert.equal(r2.body.attempt_id, r1.body.attempt_id);
  assert.ok(r2.body.progress);
  assert.equal(sent.length, 0);
  assert.equal((await attempts(p.id)).length, 1);
  const [{ n }] = await db()<any[]>`select count(*)::int as n from ai_messages where user_id = ${p.id} and status = 'pending'`;
  assert.equal(n, 0, 'бронь снята');
});

test('цифры — содержание: «не знаю, 5» и «не знаю, 100%» уходят в ИИ, а не в подсказку', opts, async () => {
  const p = await participant();
  for (const answer of ['Не знаю, 5', 'не знаю, 100%']) {
    replies = ['{"verdict":"clarify","message":"А что за число?","text":null}'];
    const r = await ask(p.tg, { answer });
    assert.notEqual(r.body.verdict, 'help', answer);
  }
  assert.equal(sent.length, 2);
});

test('повтор того же request_id — прежний ответ без второго вызова ИИ', opts, async () => {
  const p = await participant();
  const request_id = randomUUID();
  replies = ['{"verdict":"accept","message":"Записал.","text":"Нравится"}'];
  const r1 = await ask(p.tg, { answer: 'Нравится', request_id });
  const r2 = await ask(p.tg, { answer: 'Нравится', request_id });
  assert.equal(sent.length, 1);
  assert.equal(r2.body.repeated, true);
  assert.equal(r2.body.verdict, 'accept');
  assert.equal(r2.body.text, r1.body.text);
  assert.equal((await attempts(p.id)).length, 1);
  const other = await ask(p.tg, { step_id: 'step1', answer: 'x', request_id });
  assert.equal(other.status, 409);
});

test('без ИИ шаг open проходится через POST /api/answer', opts, async () => {
  const p = await participant();
  const r = await call('/api/answer', p.tg, { step_id: 'why', answer: 'Нравится видеть заявки', request_id: 'req-open-' + run });
  assert.equal(r.status, 200);
  assert.equal(r.body.correct, true);
  assert.deepEqual((await attempts(p.id)).map((x) => x.answer), [{ text: 'Нравится видеть заявки' }]);
});

test('A15: тетрадь — GET урока отдаёт участнику его ответы на личные вопросы (последний по шагу), чужие — нет', opts, async () => {
  const p = await participant();
  const other = await participant();
  replies = ['{"verdict":"accept","message":"Записал.","text":"Нравится помогать с первыми продажами","flags":[]}'];
  assert.equal((await ask(p.tg, { answer: 'Нравится помогать людям с первыми продажами' })).status, 200);
  assert.equal((await call('/api/answer', p.tg, { step_id: 'step1', request_id: randomUUID(), answer: 'Записать 5 тем' })).status, 200);
  assert.equal((await call('/api/answer', p.tg, { step_id: 'step1', request_id: randomUUID(), answer: 'Опросить трёх клиентов' })).status, 200);
  assert.equal((await call('/api/answer', p.tg, { step_id: 'step1', request_id: randomUUID(), answer: 'Позвонить +7 701 123 45 67' })).status, 400); // личные данные — не пишем
  const get = async (tg: number) => {
    const res = await route(new Request(`http://localhost/api/lessons/${lessonId}?lang=ru`, { headers: { 'x-telegram-init-data': initData(tg) } }));
    return (await res.json()) as any;
  };
  const mine = await get(p.tg);
  assert.deepEqual(mine.notebook, { why: 'Нравится помогать людям с первыми продажами', step1: 'Опросить трёх клиентов' });
  assert.deepEqual((await get(other.tg)).notebook, {});
  const noConsent = await participant({ consent: false });
  assert.deepEqual((await get(noConsent.tg)).notebook, {});
});

test('уточнение автора с ИИ: ИИ уточняет неполный ответ один раз (п. 13), в тетради оба ответа дословно; ответ на уточнение автора — без ИИ, второй строкой', opts, async () => {
  const p = await participant();
  replies = ['{"verdict":"clarify","message":"А сколько баллов?","text":null}', '{"verdict":"clarify","message":"А ещё?","text":null}'];
  const r0 = await ask(p.tg, { step_id: 'fu', answer: 'Чат-боты для записи' });
  assert.equal(r0.status, 200);
  assert.equal(r0.body.verdict, 'clarify', 'неполный ответ: одно уточнение ИИ');
  assert.equal(r0.body.clarify_left, 0);
  assert.doesNotMatch(sent[0].body.messages[2].content, /уточнений больше нет/);
  assert.equal((await attempts(p.id, 'fu')).length, 0, 'до ответа на уточнение ИИ в тетрадь не пишем');
  const r1 = await ask(p.tg, { step_id: 'fu', answer: '34 из 40' });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.verdict, 'fallback', 'второго уточнения ИИ нет: ответ сохранён');
  assert.equal(r1.body.text, 'Чат-боты для записи. 34 из 40', 'дописанное не затирает первый ответ');
  assert.match(sent[1].body.messages[2].content, /уточнений больше нет/);
  // «не знаю» на уточнение — подсказка автора к уточнению и само уточнение, без ИИ, ничего не пишем
  const h = await ask(p.tg, { step_id: 'fu', answer: 'не знаю', followup: true });
  assert.equal(h.body.verdict, 'help');
  assert.equal(h.body.message, 'Назовите одну-две причины.\n\nА почему именно она?');
  // ответ на уточнение — без ИИ, дописан через перевод строки
  const r2 = await ask(p.tg, { step_id: 'fu', answer: 'Много  историй клиентов', followup: true });
  assert.equal(r2.status, 200);
  assert.equal(r2.body.verdict, 'accept');
  assert.equal(r2.body.source, 'followup');
  assert.equal(r2.body.text, 'Чат-боты для записи. 34 из 40\nМного историй клиентов');
  assert.equal(sent.length, 2, 'ИИ — только на ответы на вопрос шага');
  assert.deepEqual((await attempts(p.id, 'fu')).map((x) => x.answer.text), ['Чат-боты для записи. 34 из 40', 'Чат-боты для записи. 34 из 40\nМного историй клиентов']);
  assert.ok(r2.body.progress.completed.includes('fu'));
  // повтор того же нажатия — тот же текст, вторую попытку не пишем; второй ответ на уточнение — 409
  const again = await ask(p.tg, { step_id: 'fu', answer: 'Много историй клиентов', followup: true, request_id: (await db()<{ request_id: string }[]>`
    select request_id from attempts where user_id = ${p.id} and step_id = 'fu' order by created_at desc limit 1`)[0].request_id });
  assert.equal(again.body.repeated, true);
  assert.equal(again.body.text, 'Чат-боты для записи. 34 из 40\nМного историй клиентов');
  const twiceMore = await ask(p.tg, { step_id: 'fu', answer: 'Ещё причина', followup: true });
  assert.equal(twiceMore.status, 409);
  assert.equal(twiceMore.body.error, 'followup_done');
  assert.equal((await attempts(p.id, 'fu')).length, 2);
  // тетрадь — строка: ответ и ответ на уточнение через перевод строки
  const res = await route(new Request(`http://localhost/api/lessons/${lessonId}?lang=ru`, { headers: { 'x-telegram-init-data': initData(p.tg) } }));
  const l = (await res.json()) as any;
  assert.equal(l.notebook.fu, 'Чат-боты для записи. 34 из 40\nМного историй клиентов');
  assert.deepEqual(l.lesson.steps.find((x: any) => x.id === 'fu').followup, { text: 'А почему именно она?', help: 'Назовите одну-две причины.' });
});

test('уточнение автора: сначала ответ на вопрос (400), шаг без уточнения (400), личные данные в ответе на уточнение — не пишем', opts, async () => {
  const p = await participant();
  const first = await ask(p.tg, { step_id: 'fu', answer: 'Потому что нравится', followup: true });
  assert.equal(first.status, 400);
  assert.equal(first.body.error, 'followup_first');
  const none = await ask(p.tg, { step_id: 'why', answer: 'Нравится', followup: true });
  assert.equal(none.status, 400);
  assert.equal(none.body.error, 'no_followup');
  assert.equal((await call('/api/answer', p.tg, { step_id: 'why', answer: 'Нравится', followup: true, request_id: randomUUID() })).body.error, 'no_followup');
  replies = ['{"verdict":"accept","message":"Понял.","text":null}'];
  await ask(p.tg, { step_id: 'fu', answer: 'Чат-боты' });
  const pii = await ask(p.tg, { step_id: 'fu', answer: 'Звоните +7 701 123 45 67', followup: true });
  assert.equal(pii.body.kind, 'blocked');
  assert.equal(sent.length, 1);
  assert.deepEqual((await attempts(p.id, 'fu')).map((x) => x.answer.text), ['Чат-боты']);
});

test('уточнение автора без ИИ (/api/answer): «не знаю» — подсказка, ответ на уточнение — второй строкой; демо собирает строку само', opts, async () => {
  const p = await participant();
  const help = await call('/api/answer', p.tg, { step_id: 'fu', answer: 'не знаю', request_id: randomUUID() });
  assert.equal(help.status, 200);
  assert.equal(help.body.correct, null);
  assert.equal(help.body.help, true);
  assert.equal(help.body.feedback, 'Здесь нет неверных ответов. Напишите, как думаете, своими словами.\n\nКакую тему вы выбрали?');
  assert.equal((await attempts(p.id, 'fu')).length, 0, '«не знаю» в тетрадь не пишем');
  const r1 = await call('/api/answer', p.tg, { step_id: 'fu', answer: 'Автоворонки', request_id: randomUUID() });
  assert.equal(r1.body.correct, true);
  assert.equal(r1.body.text, undefined);
  const fh = await call('/api/answer', p.tg, { step_id: 'fu', answer: 'подскажите', followup: true, request_id: randomUUID() });
  assert.equal(fh.body.feedback, 'Назовите одну-две причины.\n\nА почему именно она?');
  const rid = randomUUID();
  const r2 = await call('/api/answer', p.tg, { step_id: 'fu', answer: 'Много клиентов', followup: true, request_id: rid });
  assert.equal(r2.body.correct, true);
  assert.equal(r2.body.text, 'Автоворонки\nМного клиентов');
  const r3 = await call('/api/answer', p.tg, { step_id: 'fu', answer: 'Много клиентов', followup: true, request_id: rid });
  assert.equal(r3.status, 200, 'повтор нажатия — та же попытка');
  assert.deepEqual((await attempts(p.id, 'fu')).map((x) => x.answer.text), ['Автоворонки', 'Автоворонки\nМного клиентов']);
  // новый ответ на вопрос («Изменить ответ») — уточнение снова ждёт ответа
  await call('/api/answer', p.tg, { step_id: 'fu', answer: 'Чат-боты', request_id: randomUUID() });
  const r4 = await call('/api/answer', p.tg, { step_id: 'fu', answer: 'Опыт', followup: true, request_id: randomUUID() });
  assert.equal(r4.body.text, 'Чат-боты\nОпыт');
});
