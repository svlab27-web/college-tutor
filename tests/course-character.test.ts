// Персонаж курса вместо Тьютора (эксперт, subjects.character, миграция 022): проверка subjects.json, выгрузка в SQL,
// имя, картинки и приветствие на экране. Имена и тексты в тесте выдуманные.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { validateSubjects } from '../scripts/lessons';
import { syncSql } from '../scripts/lessons-sql';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');
const fnSrc = (name: string) => {
  const at = learn.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  let i = learn.indexOf('{', at), depth = 0;
  for (; i < learn.length; i++) {
    if (learn[i] === '{') depth++;
    else if (learn[i] === '}' && --depth === 0) break;
  }
  return learn.slice(at, i + 1);
};
const constSrc = (name: string) => new RegExp(`const ${name}=[^\\n]*`).exec(learn)![0];

function withEdition<T>(ed: string, fn: () => T): T {
  const was = process.env.EDITION;
  process.env.EDITION = ed;
  try { return fn(); } finally { if (was === undefined) delete process.env.EDITION; else process.env.EDITION = was; }
}
const hero = { name: 'Кузя', img: '/course/demo/kuzya/', hello: 'Привет! Я Кузя.' };
const subj = (character?: unknown) => ({ subjects: [{ id: 'demo', title: 'Демо', ...(character === undefined ? {} : { character }) }] });

test('subjects.json: character у эксперта — { name, img, hello }; в колледже — ошибка', () => {
  const ok = withEdition('expert', () => validateSubjects(subj(hero)));
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.subjects[0].character, hero);
  assert.equal(withEdition('expert', () => validateSubjects(subj())).subjects[0].character, undefined);
  assert.match(withEdition('college', () => validateSubjects(subj(hero))).errors.join(), /character: персонаж курса — только в режиме «эксперт»/);
  const e = (c: unknown) => withEdition('expert', () => validateSubjects(subj(c))).errors.join('\n');
  assert.match(e({ ...hero, name: '' }), /character\.name/);
  assert.match(e({ ...hero, name: 'Ку<b>зя' }), /character\.name/);
  assert.match(e({ ...hero, img: '/course/demo/kuzya' }), /character\.img: папка картинок/); // без косой черты в конце
  assert.match(e({ ...hero, img: '//evil.test/x/' }), /character\.img/);
  assert.match(e({ ...hero, img: '/course/"x/' }), /character\.img/);
  assert.match(e({ ...hero, img: '/course/a&b/' }), /character\.img/);
  assert.match(e({ ...hero, img: 'http://cdn.test/x/' }), /character\.img/);
  assert.deepEqual(e({ ...hero, img: 'https://cdn.test/demo/kuzya/' }), '');
  assert.match(e({ ...hero, hello: 'x'.repeat(601) }), /character\.hello/);
  assert.match(e({ ...hero, voice: 'x' }), /неизвестные поля voice/);
  assert.match(e('Кузя'), /character: \{ name, img, hello \}/);
});

test('lessons:sql: персонаж курса — отдельным update после предмета; без поля — без update', () => {
  const root = mkdtempSync(join(tmpdir(), 'chr-'));
  mkdirSync(join(root, 'demo'));
  writeFileSync(join(root, 'demo', '01-urok.json'), JSON.stringify({ subject: 'demo', slug: '01-urok', title: 'Урок', skill: 'Навык', minutes: 5, story: 'Зачем.', status: 'approved',
    steps: [{ id: 's1', title: 'Видео', prompt: 'Смотрите.', answer_type: 'video', hints: [], video: { url: 'https://kinescope.io/abc', transcript: 'Текст видео.' } }] }));
  writeFileSync(join(root, 'subjects.json'), JSON.stringify(subj({ ...hero, hello: "Я Кузя, it's me" })));
  const sql = withEdition('expert', () => syncSql(root));
  assert.match(sql, /update subjects set "character" = '\{"name":"Кузя","img":"\/course\/demo\/kuzya\/","hello":"Я Кузя, it''s me"\}'::jsonb where id = 'demo';/);
  writeFileSync(join(root, 'subjects.json'), JSON.stringify(subj()));
  assert.match(withEdition('expert', () => syncSql(root)), /then update subjects set "character" = null where id = 'demo' and "character" is not null; end if; end \$\$;/);
});

test('экран: имя персонажа в пузыре и картинки из его папки; без персонажа — Тьютор и img/tutor', () => {
  const run = (S: Record<string, unknown>) => {
    const ctx: Record<string, unknown> = { S, T: { tutor: 'Тьютор' }, esc: (x: unknown) => String(x).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`) };
    vm.runInNewContext(`${constSrc('CHR_IMG')}${fnSrc('chr')}${fnSrc('tWho')}${constSrc('TI')}\nthis.r=JSON.stringify([tWho(),TI('happy')]);`, ctx);
    return JSON.parse(ctx.r as string) as string[];
  };
  assert.deepEqual(run({ subject: 'demo', list: [] }), ['Тьютор', 'img/tutor/happy.webp']);
  assert.deepEqual(run({ subject: 'demo', list: [{ subject: 'demo', character: hero }] }), ['Кузя', '/course/demo/kuzya/happy.webp']);
  assert.deepEqual(run({ subject: 'other', list: [{ subject: 'demo', character: hero }] }), ['Тьютор', 'img/tutor/happy.webp']);
  // в базе оказалась плохая папка картинок — экран её не берёт, остаётся Тьютор
  for (const img of ['javascript:alert(1)//', '//evil.test/x/', 'http://cdn.test/x/', '/course/a&b/', '/course/"x/']) {
    assert.deepEqual(run({ subject: 'demo', list: [{ subject: 'demo', character: { ...hero, img } }] }), ['Тьютор', 'img/tutor/happy.webp'], img);
  }
  assert.deepEqual(run({ lesson: { character: { ...hero, name: '<i>К</i>' } }, list: [] }), ['&#60;i&#62;К&#60;/i&#62;', '/course/demo/kuzya/happy.webp']);
  // в тетради «Тьютор записывает их сам» — с именем персонажа; нет позы в папке персонажа — та же поза Тьютора
  assert.match(learn, /<p>\$\{chr\(\)\?T\.myNbAbout\.replace\('Тьютор',tWho\(\)\):T\.myNbAbout\}/);
  assert.match(learn, /if\(src\.startsWith\(c\.img\)&&src\.endsWith\('\.webp'\)\)im\.src='img\/tutor\/'\+src\.slice\(c\.img\.length\)/);
  // приветствие курса: имя и текст персонажа, экранированы
  assert.match(learn, /<div class="who">\$\{chr\(\)\?tWho\(\):T\.helloWho\}<\/div>\$\{chr\(\)\?esc\(chr\(\)\.hello\|\|''\):T\.helloText\}<\/div>/);
});
