// Импорт списка в кабинете (app/roster-import.js): нижний год рождения — как на сервере (api/_lib/curator.ts):
// у эксперта с 1920 (взрослые покупатели, ревью Эльвиры 63174), в колледже с 1950. Режим — window.Ed (app/terms.js, #113).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const src = readFileSync(join(process.cwd(), 'app', 'roster-import.js'), 'utf8');

function parse(window: Record<string, unknown>, text: string) {
  vm.runInNewContext(src, { window, document: {}, console });
  const R = window.RosterImport as { parseText: (t: string) => { name: string; birth: unknown }[] };
  return JSON.parse(JSON.stringify(R.parseText(text))); // объекты из vm — сравниваем по значению
}

test('roster-import.js: год рождения — у эксперта с 1920, в колледже (и без Ed) с 1950', () => {
  for (const [w, birth] of [
    [{}, null],
    [{ Ed: { expert: false } }, null],
    [{ Ed: { expert: true } }, { year: 1940 }],
  ] as const) {
    const [row] = parse({ ...w }, 'Ахметова Роза 1940');
    assert.equal(row.name, 'Ахметова Роза');
    assert.deepEqual(row.birth, birth);
  }
  const [old] = parse({ Ed: { expert: true } }, 'Ахметов Ерлан 1919');
  assert.equal(old.birth, null);
});
