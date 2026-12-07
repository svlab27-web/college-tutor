// 07.12: в #159 клиент присваивал константе (i=j в обработчике карты урока) — «Начать уровень» падал с
// «Assignment to constant variable» в живом Telegram, а тесты по тексту кода этого не видели.
// Проверка без запуска: TypeScript в режиме checkJs находит присваивание константе (TS2588) и read-only (TS2540).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

test('клиент (app/*.js): нет присваивания константам', () => {
  const root = resolve(__dirname, '..', '..');
  const files = readdirSync(resolve(root, 'app')).filter((f) => f.endsWith('.js')).map((f) => resolve(root, 'app', f));
  let out = '';
  try {
    execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--allowJs', '--checkJs', '--noEmit', '--target', 'es2022', '--lib', 'es2022,dom', ...files], { encoding: 'utf8' });
  } catch (e) {
    out = String((e as { stdout?: string }).stdout || '');
  }
  const bad = out.split('\n').filter((l) => /error TS(2588|2540):/.test(l));
  assert.deepEqual(bad, []);
});
