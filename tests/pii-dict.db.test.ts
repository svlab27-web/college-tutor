// Словарь фильтра личных данных (#65) из базы: фамилии студентов и сотрудников, названия групп.
// Запускается, только если задан TEST_DATABASE_URL (в CI — чистая база в контейнере).

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { closeDb, db } from '../api/_lib/db';
import { findPii } from '../api/_lib/pii';
import { loadPiiDict, resetPiiDict } from '../api/_lib/piiDict';

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const tag = String(Date.now()).slice(-5);

before(() => {
  if (url) process.env.DATABASE_URL = url;
});
after(async () => {
  if (url) await closeDb();
});

test('фамилия студента и название группы из базы блокируют вопрос', opts, async () => {
  const sql = db();
  const surname = `Жолдасбеков${tag}`;
  const group = `ТЕСТ-${tag.slice(-2)}`;
  await sql`insert into users (telegram_user_id, full_name, full_name_source, birth_year)
            values (${800_000_000 + Number(tag)}, ${surname + ' Арман'}, 'roster', 2008)`;
  await sql`insert into groups (title) values (${group})`;
  resetPiiDict();
  const dict = await loadPiiDict();
  assert.ok(findPii(`${surname}у не объяснили цикл`, dict).includes('name'));
  assert.ok(findPii(`мы из ${group.toLowerCase()}`, dict).includes('group'));
  assert.deepEqual(findPii('почему цикл бесконечный', dict), []);
});

test('кеш: второй вызов в пределах 10 минут не ходит в базу заново', opts, async () => {
  resetPiiDict();
  const t = Date.now();
  const a = await loadPiiDict(t);
  const b = await loadPiiDict(t + 60_000);
  assert.equal(a, b);
  const c = await loadPiiDict(t + 11 * 60_000);
  assert.notEqual(a, c);
});
