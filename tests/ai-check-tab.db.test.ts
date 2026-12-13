// Вкладка «Проверка ИИ» и запуск прогона только там, где сервер может их провести (замечание Эльвиры 13.12):
// ИИ настроен и в наборе есть случаи по урокам из базы. Иначе вкладки нет, а прогон отвечает 409 и в ИИ не ходит.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { signInitData } from '../api/_lib/auth';
import { closeDb, db } from '../api/_lib/db';
import { route } from '../api/_lib/router';

const url = process.env.TEST_DATABASE_URL;
const BOT_TOKEN = '123456789:TEST_ONLY_not_a_real_token';
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = Date.now().toString(36);
const slug = `01-tab-t${run}`;
const adminTg = 7_100_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;
const teacherTg = adminTg + 1;
const realFetch = globalThis.fetch;
const AI_ENV = { AI_PROVIDER: 'deepseek', AI_API_KEY: 'test-key-not-real', AI_MODEL: 'deepseek-flash' } as const;
let calls = 0;
let fitDir = '';
let alienDir = '';

function caseDir(lesson: string) {
  const dir = mkdtempSync(join(tmpdir(), 'cases-tab-'));
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ lesson, cases: [
    { id: 'c1', lesson, step: 's1', lang: 'ru', mode: 'chat', question: 'почему?', expect: 'guide', check: 'x' },
  ] }));
  return dir;
}
const aiOn = () => Object.assign(process.env, AI_ENV);
const aiOff = () => { for (const k of Object.keys(AI_ENV)) delete process.env[k]; };

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  process.env.BOT_TOKEN = BOT_TOKEN;
  const sql = db();
  const content = {
    subject: 'python', slug, title: 'Т', skill: 'С', minutes: 5, status: 'approved', story: 'И', terms: [],
    steps: [{ id: 's1', title: 'Ш', prompt: 'Какой знак?', answer_type: 'choice', options: ['>', '>='], expected: 1, hints: ['Что при 1000?'] }],
  };
  await sql`insert into lessons (subject_id, slug, title, version, content, language, is_published)
            values ('python', ${slug}, 'Т', 1, ${sql.json(content as never)}, 'ru', true)`;
  const [{ id: adminId }] = await sql<{ id: string }[]>`
    insert into users (full_name, full_name_source, role, telegram_user_id) values ('Вкладкин Админ', 'roster', 'teacher', ${adminTg}) returning id`;
  await sql`insert into staff_roles (user_id, role) values (${adminId}, 'admin')`;
  await sql`insert into users (full_name, full_name_source, role, telegram_user_id) values ('Вкладкин Педагог', 'roster', 'teacher', ${teacherTg})`;
  fitDir = caseDir(`python/${slug}`);
  alienDir = caseDir(`python/net-takogo-uroka-${run}`);
  process.env.AI_CASES_IDLE_MIN = '0';
  globalThis.fetch = (async () => {
    calls++;
    return new Response(JSON.stringify({ choices: [{ message: { content: 'Подумайте, что происходит на границе.' }, finish_reason: 'stop' }] }), { status: 200 });
  }) as typeof fetch;
});

after(async () => {
  globalThis.fetch = realFetch;
  aiOff();
  delete process.env.AI_CASES_DIR;
  delete process.env.AI_CASES_IDLE_MIN;
  if (url) await closeDb();
});

function initData(tg: number) {
  const f = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: tg, first_name: 'Т' }) };
  return new URLSearchParams({ ...f, hash: signInitData(f, BOT_TOKEN) }).toString();
}
async function call(method: string, path: string, tg: number, body?: unknown) {
  const res = await route(new Request(`http://localhost${path}`, { method, headers: { 'content-type': 'application/json', 'x-telegram-init-data': initData(tg) }, body: body ? JSON.stringify(body) : undefined }));
  return { status: res.status, body: (await res.json()) as any };
}

test('ИИ на сервере не настроен: вкладки нет, прогон 409 ai_off, в ИИ не ходим', opts, async () => {
  aiOff();
  process.env.AI_CASES_DIR = fitDir;
  calls = 0;
  const g = await call('GET', '/api/curator/groups', adminTg);
  assert.equal(g.status, 200);
  assert.equal(g.body.ai_check, false);
  const r = await call('POST', '/api/admin/ai-cases', adminTg, {});
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'ai_off');
  assert.match(r.body.message, /ИИ на сервере не подключён/);
  assert.equal(calls, 0);
});

test('ИИ настроен, но в наборе нет случаев на уроки из базы: вкладки нет, прогон 409 no_cases', opts, async () => {
  aiOn();
  process.env.AI_CASES_DIR = alienDir;
  calls = 0;
  assert.equal((await call('GET', '/api/curator/groups', adminTg)).body.ai_check, false);
  const r = await call('POST', '/api/admin/ai-cases', adminTg, {});
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'no_cases');
  assert.equal(calls, 0);
  // папки набора нет вовсе: тоже «нет случаев», без падения
  process.env.AI_CASES_DIR = join(tmpdir(), `net-papki-${run}`);
  assert.equal((await call('GET', '/api/curator/groups', adminTg)).body.ai_check, false);
  assert.equal((await call('POST', '/api/admin/ai-cases', adminTg, {})).body.error, 'no_cases');
});

test('ИИ настроен и набор подходит: вкладка у администратора, у педагога её нет; прогон идёт', opts, async () => {
  aiOn();
  process.env.AI_CASES_DIR = fitDir;
  assert.equal((await call('GET', '/api/curator/groups', adminTg)).body.ai_check, true);
  assert.equal((await call('GET', '/api/curator/groups', teacherTg)).body.ai_check, false);
  const r = await call('POST', '/api/admin/ai-cases', adminTg, { limit: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.body.total, 1);
});

test('набор читается с диска один раз; нет папки набора: одна строка в логе (ревью Эльвиры к #192)', opts, async () => {
  aiOn();
  const dir = caseDir(`python/${slug}`);
  process.env.AI_CASES_DIR = dir;
  assert.equal((await call('GET', '/api/curator/groups', adminTg)).body.ai_check, true);
  rmSync(dir, { recursive: true, force: true }); // файл набора пропал: список уроков уже в памяти
  assert.equal((await call('GET', '/api/curator/groups', adminTg)).body.ai_check, true);
  const warns: string[] = [];
  const realWarn = console.warn;
  console.warn = (...a: unknown[]) => void warns.push(a.map(String).join(' '));
  try {
    process.env.AI_CASES_DIR = join(tmpdir(), `net-nabora-${run}`);
    for (let i = 0; i < 3; i++) assert.equal((await call('GET', '/api/curator/groups', adminTg)).body.ai_check, false);
  } finally {
    console.warn = realWarn;
  }
  assert.equal(warns.length, 1);
  assert.match(warns[0], /набор случаев не прочитан/);
});

test('кабинет: вкладка «Проверка ИИ» только по флагу сервера ai_check', () => {
  const teacher = readFileSync(join(process.cwd(), 'app', 'teacher.js'), 'utf8');
  assert.match(teacher, /if\(\(r\.admin\|\|r\.methodist\)&&r\.ai_check\)T\.tabs\.aicheck=TA\.tab;/);
  assert.doesNotMatch(teacher, /if\(r\.admin\|\|r\.methodist\)T\.tabs\.aicheck/);
});
