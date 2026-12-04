// SQL для Supabase SQL Editor (scripts/lessons-sql.ts) на настоящем Postgres: даёт то же, что syncLessons,
// а проверочный запрос ловит испорченный урок. Запускается, только если задан TEST_DATABASE_URL.

import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { closeDb, db } from '../api/_lib/db';
import { loadContent } from '../scripts/lessons';
import { syncSql, verifySql } from '../scripts/lessons-sql';
import { RENAMED_HINT, syncLessons } from '../scripts/sync-lessons';

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const CONTENT = resolve(__dirname, '..', '..', 'content');

before(() => {
  if (url) process.env.DATABASE_URL = url;
});
after(async () => {
  if (url) await closeDb();
});

// Скрипт целиком, как в SQL Editor: begin … commit на одном соединении
async function runScript(text: string) {
  const conn = await db().reserve();
  try {
    await conn.unsafe(text);
  } finally {
    conn.release();
  }
}

test('SQL Editor: загрузка = lessons:sync, повтор безопасен, проверка «всё совпадает»', opts, async () => {
  const sql = db();
  await runScript(syncSql(CONTENT));
  await runScript(syncSql(CONTENT)); // повторный запуск
  const { lessons, subjects } = loadContent(CONTENT);
  const again = await syncLessons(sql, lessons, subjects);
  assert.equal(again.inserted.length + again.updated.length + again.subjects.length, 0, 'после SQL синхронизации менять нечего');
  const [{ итог }] = await sql.unsafe(verifySql(CONTENT));
  const n = subjects.length + lessons.length + lessons.reduce((k, l) => k + l.translations.length, 0);
  assert.equal(итог, `всё совпадает: ${n} из ${n}`);
});

test('SQL Editor: проверка называет испорченный урок (кракозябры, снятая публикация)', opts, async () => {
  const sql = db();
  await runScript(syncSql(CONTENT));
  await sql
    .begin(async (tx) => {
      await tx`update lessons set content = jsonb_set(content, '{title}', '"–Т–Л"') where slug = '01-skidka-v-kafe' and version = 1`;
      const [{ итог }] = await tx.unsafe(verifySql(CONTENT));
      assert.equal(итог, 'НЕ совпадает: урок python/01-skidka-v-kafe');
      await tx`update subjects set title_kk = null where id = 'math'`;
      const [{ итог: и2 }] = await tx.unsafe(verifySql(CONTENT));
      assert.match(и2, /^НЕ совпадает: /);
      assert.deepEqual(и2.slice('НЕ совпадает: '.length).split(', ').sort(), ['предмет math', 'урок python/01-skidka-v-kafe']);
      throw new Error('rollback');
    })
    .catch((e: Error) => {
      if (e.message !== 'rollback') throw e;
    });
});

test('#102 SQL Editor: сменилось название предмета — «внимание» у его уроков, повтор — пусто', opts, async () => {
  const sql = db();
  await runScript(syncSql(CONTENT));
  const conn = await db().reserve();
  try {
    await conn`update subjects set title = 'Старое название' where id = 'python'`;
    const res = await conn.unsafe(syncSql(CONTENT));
    const rows = res[res.length - 1] as unknown as { subject_id: string; внимание: string | null }[];
    assert.ok(rows.some((r) => r.subject_id === 'python'));
    for (const r of rows) assert.equal(r.внимание, r.subject_id === 'python' ? RENAMED_HINT : null, r.subject_id);
    const again = await conn.unsafe(syncSql(CONTENT));
    assert.ok((again[again.length - 1] as unknown as { внимание: string | null }[]).every((r) => r.внимание === null), 'повтор: названия совпадают');
  } finally {
    // упали посередине — вернуть название из файла, чтобы не испортить общую тестовую базу
    await conn`update subjects set title = 'Программирование на Python' where id = 'python' and title = 'Старое название'`;
    conn.release();
  }
  const [py] = await sql<{ title: string }[]>`select title from subjects where id = 'python'`;
  assert.equal(py.title, 'Программирование на Python', 'название из файла вернулось');
});
