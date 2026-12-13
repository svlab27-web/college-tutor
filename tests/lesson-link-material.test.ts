// Ссылка в «Материалах урока» (kind 'link', slot 'lesson'): кнопка «Открыть» ведёт на адрес автора, например папку бонусов
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { lessonMaterial, linkOut, type LessonFile } from '../api/_lib/lessonFiles';

const base = { id: '11111111-1111-1111-1111-111111111111', subject_id: 'mk-expert', slug: '05-zaklyuchenie', slot: 'lesson', file_id: null, title: '', file_name: null, mime: null, size: null, note: '' };

test('Ссылка в материалах урока: участник получает адрес, без подписанной ссылки на файл', () => {
  const m = lessonMaterial({ ...base, kind: 'link', url: 'https://drive.google.com/drive/folders/abc', title: 'Бонусы' } as unknown as LessonFile, 1);
  assert.deepEqual(m, { id: base.id, kind: 'link', title: 'Бонусы', url: 'https://drive.google.com/drive/folders/abc' });
  const n = lessonMaterial({ ...base, kind: 'link', url: 'https://x.example/a', title: '', note: ' Три бонуса ' } as unknown as LessonFile, 1);
  assert.equal(n.title, 'Ссылка');
  assert.equal(n.note, 'Три бонуса');
});

test('Ссылка в материалах урока: только https, без логина в адресе', () => {
  assert.equal(linkOut('https://drive.google.com/drive/folders/abc?usp=sharing'), 'https://drive.google.com/drive/folders/abc?usp=sharing');
  for (const bad of ['http://drive.google.com/x', 'javascript:alert(1)', 'https://u:p@x.example/', '', null]) assert.equal(linkOut(bad), null, String(bad));
  const m = lessonMaterial({ ...base, kind: 'link', url: 'javascript:alert(1)', title: 'Бонусы' } as unknown as LessonFile, 1);
  assert.equal(m.url, null);
});

test('Приложение: у ссылки кнопка «Открыть» через tg.openLink, без «Прислать в чат»', () => {
  const js = readFileSync('app/learn.js', 'utf8');
  assert.match(js, /if\(f\.kind==='link'\)return \/\^https:/);
  assert.match(js, /a==='lopen'.*tg\.openLink\(u\)/);
});
