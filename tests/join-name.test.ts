// Анкета по ссылке курса: имя из профиля Telegram без смайликов и цифр (app/terms.js, Ed.nameFromTg) и подсказка
// в ошибке ФИО, если в имени есть лишние знаки (api/_lib/curator.ts). Прогон 13.12: имя со смайликом в конце
// анкета не принимала пять раз подряд.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { rosterFields } from '../api/_lib/curator';
import { HttpError } from '../api/_lib/http';

const root = join(__dirname, '..', '..');
const termsJs = readFileSync(join(root, 'app', 'terms.js'), 'utf8');

function loadEd() {
  const node = () => ({ style: {}, appendChild: () => undefined, setAttribute: () => undefined });
  const doc = {
    title: '', documentElement: { lang: '', style: {}, classList: { add: () => undefined, remove: () => undefined, contains: () => false } },
    head: { appendChild: () => undefined }, body: { appendChild: () => undefined },
    createElement: node, getElementById: () => null, addEventListener: () => undefined,
  };
  const ctx: Record<string, any> = { document: doc, window: {} };
  vm.runInNewContext(termsJs, ctx);
  return ctx.window.Ed as { nameFromTg: (u: unknown) => string };
}
const NAME = /^[\p{L}][\p{L}\p{M}' .-]{1,118}[\p{L}.]$/u; // как в api/_lib/curator.ts

test('имя из Telegram: смайлики, цифры и значки убираются, остаётся то, что примет сервер', () => {
  const Ed = loadEd();
  const cases: [unknown, string][] = [
    [{ last_name: 'Тестова', first_name: 'Анна ⭕' }, 'Тестова Анна'],
    [{ first_name: '🌸Анна', last_name: 'Иванова 2' }, 'Иванова Анна'],
    [{ first_name: "O'Neil", last_name: 'Мария-Луиза' }, "Мария-Луиза O'Neil"],
    [{ first_name: 'Анна ✨✨', last_name: undefined }, 'Анна'],
    [{ first_name: 'А. С.', last_name: 'Пушкин' }, 'Пушкин А. С.'],
    [{ first_name: '-Анна-', last_name: '' }, 'Анна'],
    [{ first_name: 'Әсем', last_name: 'Жұмабаева' }, 'Жұмабаева Әсем'],
    [{ first_name: '😀', last_name: '123' }, ''],
    [{}, ''],
    [null, ''],
  ];
  for (const [u, want] of cases) assert.equal(Ed.nameFromTg(u), want, JSON.stringify(u));
  // Всё, что получилось из двух слов, сервер принимает
  for (const [u, want] of cases) if (want.includes(' ')) assert.match(Ed.nameFromTg(u), NAME);
  const long = Ed.nameFromTg({ first_name: 'а'.repeat(80), last_name: 'б'.repeat(80) });
  assert.ok(long.length <= 120);
  assert.match(long, NAME);
});

test('анкета берёт имя из Ed.nameFromTg', () => {
  assert.match(termsJs, /const tgName=Ed\.nameFromTg\(tu\);/);
  assert.doesNotMatch(termsJs, /const tgName=\[tu\.last_name/);
});

function nameError(full_name: string): string {
  try {
    rosterFields({ full_name }, true);
  } catch (e) {
    assert.ok(e instanceof HttpError);
    assert.equal(e.code, 'bad_name');
    return e.message;
  }
  return '';
}

test('ошибка ФИО: со смайликом или цифрой подсказывает убрать их; без них прежний текст', (t) => {
  process.env.EDITION = 'expert'; // анкета по ссылке курса: эксперт, без даты рождения
  t.after(() => { delete process.env.EDITION; });
  assert.equal(nameError('Тестова Анна ⭕'), 'ФИО: фамилия и имя буквами, до 120 символов. Уберите смайлики, цифры и другие значки.');
  assert.equal(nameError('Иванова Анна 2'), 'ФИО: фамилия и имя буквами, до 120 символов. Уберите смайлики, цифры и другие значки.');
  assert.equal(nameError('Анна'), 'ФИО: фамилия и имя буквами, до 120 символов.');
  assert.equal(nameError(''), 'ФИО: фамилия и имя буквами, до 120 символов.');
  assert.equal(nameError('Тестова Анна'), '');
});
