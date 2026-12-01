// Лимиты (#58) на настоящем Postgres с миграциями 001–008.
// Запускается, только если задан TEST_DATABASE_URL (в CI — чистая база в контейнере).

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { closeDb, db } from '../api/_lib/db';
import { hitLimits, TUTOR_LIMITS, type Limit } from '../api/_lib/rateLimit';

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };

before(() => {
  if (url) process.env.DATABASE_URL = url;
});
after(async () => {
  if (url) await closeDb();
});

const at = (iso: string) => new Date(iso);

test('41-й запрос за сутки — отказ, другой студент не задет', opts, async () => {
  const a = randomUUID();
  const b = randomUUID();
  const day: Limit[] = [TUTOR_LIMITS[1]];
  // сутки Казахстана 30.11: с 2026-11-29T19:00Z по 2026-11-30T19:00Z
  for (let i = 0; i < 40; i++) assert.deepEqual(await hitLimits(a, day, at('2026-11-30T10:00:00Z')), { ok: true });
  const r = await hitLimits(a, day, at('2026-11-30T18:00:00Z'));
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.limit, 'tutor_day');
    assert.equal(r.retryAfter, 3600);
  }
  assert.deepEqual(await hitLimits(b, day, at('2026-11-30T18:00:00Z')), { ok: true });
  // 00:00:01 по Алматы — новые сутки, снова можно; старое окно удалено
  assert.deepEqual(await hitLimits(a, day, at('2026-11-30T19:00:01Z')), { ok: true });
  const rows = await db()`select window_start from rate_limits where key = ${'tutor_day:' + a}`;
  assert.equal(rows.length, 1);
});

test('отказ по минутному лимиту не тратит суточный', opts, async () => {
  const who = randomUUID();
  const now = at('2026-11-30T12:00:10Z');
  for (let i = 0; i < 5; i++) assert.equal((await hitLimits(who, TUTOR_LIMITS, now)).ok, true);
  const r = await hitLimits(who, TUTOR_LIMITS, now);
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.limit, 'tutor_min');
    assert.equal(r.retryAfter, 50);
  }
  const [{ count }] = await db()<{ count: number }[]>`
    select count from rate_limits where key = ${'tutor_day:' + who}`;
  assert.equal(count, 5);
});

test('одновременные запросы считаются без потерь', opts, async () => {
  const who = randomUUID();
  const lim: Limit[] = [{ name: 'parallel', max: 100, windowSec: 60 }];
  const now = at('2026-11-30T12:00:00Z');
  await Promise.all(Array.from({ length: 20 }, () => hitLimits(who, lim, now)));
  const [{ count }] = await db()<{ count: number }[]>`select count from rate_limits where key = ${'parallel:' + who}`;
  assert.equal(count, 20);
});

test('008: новые значения журнала ИИ и повтор request_id', opts, async () => {
  const sql = db();
  const [{ id: userId }] = await sql<{ id: string }[]>`
    insert into users (telegram_user_id, full_name, full_name_source, birth_year)
    values (${900_000_000 + Math.floor(Math.random() * 1e6)}, 'Лимит Тестовый', 'roster', 2000) returning id`;
  const req = randomUUID();
  await sql`insert into ai_messages (user_id, mode, question, status, request_id, prompt_version)
            values (${userId}, 'term', 'pii:phone', 'blocked', ${req}, 'tutor-2026-12-01')`;
  await assert.rejects(
    sql`insert into ai_messages (user_id, mode, question, request_id) values (${userId}, 'chat', 'повтор', ${req})`,
    /ai_messages_request/,
  );
  await assert.rejects(sql`insert into ai_messages (user_id, mode, question) values (${userId}, 'nope', 'x')`, /ai_messages_mode_check/);
  await sql`insert into ai_messages (user_id, mode, question, answer, ai_raw, reply_kind)
            values (${userId}, 'chat', 'вопрос', 'подсказка урока', 'Правильный ответ: 5', 'crisis')`;
  await assert.rejects(sql`insert into ai_messages (user_id, mode, question, reply_kind) values (${userId}, 'chat', 'x', 'nope')`, /ai_messages_reply_kind/);
});
