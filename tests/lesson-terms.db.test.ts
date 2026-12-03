// Термины урока (terms) → topics + topic_terms (docs/ai-dialog.md, разд. 2а) на настоящем Postgres.
// syncLessons и SQL для SQL Editor (lessons:sql) дают одно и то же. Только с TEST_DATABASE_URL.

import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { closeDb, db } from '../api/_lib/db';
import { loadContent } from '../scripts/lessons';
import { syncSql } from '../scripts/lessons-sql';
import { syncLessons } from '../scripts/sync-lessons';

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const SRC = resolve(__dirname, '..', '..', 'content', 'python', '02-tablo-pervaya-programma.json');
const SLUG = '02-tablo-pervaya-programma';
let root = '';

before(() => {
  if (url) process.env.DATABASE_URL = url;
  root = mkdtempSync(join(tmpdir(), 'terms-'));
  cpSync(resolve(SRC, '..', '..', 'lesson.schema.json'), join(root, 'lesson.schema.json'));
  cpSync(resolve(SRC, '..', '..', 'subjects.json'), join(root, 'subjects.json'));
});
after(async () => {
  rmSync(root, { recursive: true, force: true });
  if (url) await closeDb();
});

function writeLesson(terms: { term: string; definition: string }[] | undefined) {
  const c = JSON.parse(readFileSync(SRC, 'utf8'));
  if (terms) c.terms = terms;
  else delete c.terms;
  rmSync(join(root, 'python'), { recursive: true, force: true });
  mkdirSync(join(root, 'python'), { recursive: true });
  writeFileSync(join(root, 'python', `${SLUG}.json`), JSON.stringify(c));
  const { lessons, errors } = loadContent(root);
  assert.deepEqual(errors, []);
  return lessons;
}

async function termsInDb() {
  return db()<{ id: string; term: string; definition: string; position: number }[]>`
    select t.id, t.term, t.definition, t.position from topic_terms t
      join topics p on p.id = t.topic_id
     where p.subject_id = 'python' and p.slug = ${SLUG} and p.version = 1 and p.source = 'file'
     order by t.position`;
}

test('термины: создаются, обновляются на месте, убранные удаляются', opts, async () => {
  const sql = db();
  await syncLessons(sql, writeLesson([
    { term: 'print', definition: 'Выводит текст на экран' },
    { term: 'Строка', definition: 'Текст в кавычках' },
  ]));
  const first = await termsInDb();
  assert.deepEqual(first.map((t) => [t.term, t.position]), [['print', 0], ['Строка', 1]]);
  const [{ status }] = await sql<{ status: string }[]>`select status from topics where subject_id = 'python' and slug = ${SLUG}`;
  assert.equal(status, 'draft');

  // правка определения и регистра — тот же id; новый термин; «print» убран
  const r = await syncLessons(sql, writeLesson([
    { term: 'строка', definition: 'Текст в кавычках: "Привет"' },
    { term: 'комментарий', definition: 'Строка после #, Python её не выполняет' },
  ]));
  assert.equal(r.terms, 2);
  const second = await termsInDb();
  assert.deepEqual(second.map((t) => [t.term, t.position]), [['строка', 0], ['комментарий', 1]]);
  assert.equal(second[0].id, first[1].id, 'id термина не меняется — на него ссылается learning_events');
  assert.equal(second[0].definition, 'Текст в кавычках: "Привет"');

  // поле убрали совсем — термины удалены, тема осталась
  await syncLessons(sql, writeLesson(undefined));
  assert.equal((await termsInDb()).length, 0);
});

test('SQL для SQL Editor даёт те же термины, что syncLessons', opts, async () => {
  const terms = [
    { term: "f-строка", definition: "Строка с f перед кавычками: подставляет значения в {}" },
    { term: 'Переменная', definition: "Имя для значения: x = 5 — «x» хранит 5" },
  ];
  writeLesson(terms);
  const conn = await db().reserve();
  try {
    await conn.unsafe(syncSql(root));
  } finally {
    conn.release();
  }
  assert.deepEqual((await termsInDb()).map((t) => [t.term, t.definition, t.position]), terms.map((t, i) => [t.term, t.definition, i]));
  // повторный запуск безопасен
  const conn2 = await db().reserve();
  try {
    await conn2.unsafe(syncSql(root));
  } finally {
    conn2.release();
  }
  assert.equal((await termsInDb()).length, 2);
});
