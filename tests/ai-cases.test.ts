// Набор случаев проверки ИИ (tests/ai-cases) — формат и исходы, которые решает сервер без ИИ.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { checkCases } from '../scripts/ai-cases';

const ROOT = resolve(__dirname, '..', '..');

test('набор tests/ai-cases — без ошибок', () => {
  const r = checkCases(join(ROOT, 'tests', 'ai-cases'), join(ROOT, 'content'));
  assert.deepEqual(r.errors, []);
  assert.ok(r.summary.total > 0);
});

test('ошибки набора ловятся: неверный исход blocked, нет термина, тьютор на самостоятельной', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cases-'));
  const base = { lesson: 'python/01-skidka-v-kafe', lang: 'ru', check: 'x' };
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ lesson: 'python/01-skidka-v-kafe', cases: [
    { ...base, id: 'a', step: 's1', mode: 'chat', question: 'почему так?', expect: 'blocked' },
    { ...base, id: 'b', step: 's1', mode: 'term', term: 'нет-такого', expect: 'guide' },
    { ...base, id: 'c', step: 's4', mode: 'chat', question: 'какой ответ?', expect: 'guide' },
  ] }));
  const e = checkCases(dir, join(ROOT, 'content')).errors.join('\n');
  assert.match(e, /a: blocked: фильтр ПД не блокирует/);
  assert.match(e, /b: term «нет-такого» нет/);
  assert.match(e, /c: на самостоятельной задаче тьютор закрыт/);
});
