// Карта урока эксперта по макету 07.12: строка «N уровня: …» в шапке (levels_note) и «видео 1:20» в карточке уровня
// (video.part или video.duration). Проверка в lessons:check и путь поля до участника. Без базы.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { publicLesson } from '../api/_lib/lessons';
import { stepVideoFrom, type LessonFile } from '../api/_lib/lessonFiles';
import { validateLesson, LEVELS_NOTE_MAX, type Obj } from '../scripts/lessons';

const base = JSON.parse(readFileSync(resolve(__dirname, '..', '..', 'content', 'python/01-skidka-v-kafe.json'), 'utf8')) as Obj;
const video = (v: Obj): Obj => ({ ...base, steps: [...(base.steps as Obj[]), { id: 'vx', title: 'Видео', prompt: 'Посмотрите', answer_type: 'video', hints: [], video: { url: 'https://youtu.be/dQw4w9WgXcQ', transcript: 'Т', ...v } }] });

test('lessons:check: levels_note — непустая строка в одну строку до LEVELS_NOTE_MAX знаков; поля нет — ошибки нет', () => {
  const errs = (levels_note: unknown) => validateLesson({ ...base, levels_note } as Obj).filter((e) => /^levels_note:/.test(e));
  assert.deepEqual(errs('короткое видео, затем видео и тир с вопросами'), []);
  assert.deepEqual(errs('ё'.repeat(LEVELS_NOTE_MAX)), []);
  assert.equal(errs('ё'.repeat(LEVELS_NOTE_MAX + 1)).length, 1);
  assert.equal(errs('').length, 1);
  assert.equal(errs('   ').length, 1);
  assert.equal(errs(2).length, 1);
  assert.equal(errs('видео\nтир').length, 1);
  assert.equal(LEVELS_NOTE_MAX, 200);
  assert.deepEqual(validateLesson(base).filter((e) => /levels_note/.test(e)), []);
});

test('lessons:check: video.duration — секунды, число больше 0; поля нет — ошибки нет', () => {
  const errs = (v: Obj) => validateLesson(video(v)).filter((e) => /video\.duration|лишние поля/.test(e));
  assert.deepEqual(errs({ duration: 80 }), []);
  assert.deepEqual(errs({ duration: 79.5 }), []);
  assert.deepEqual(errs({}), []);
  for (const d of [0, -5, '80', null, Infinity]) assert.equal(errs({ duration: d }).length, 1, String(d));
});

test('участнику: levels_note урока и video.duration шага уходят вместе с skill и minutes; без полей — их нет', () => {
  const pub = (c: Obj) => publicLesson(c, () => 0) as Obj & { steps: Obj[] };
  const a = pub({ ...video({ duration: 80 }), levels_note: 'видео и тир' });
  assert.equal(a.levels_note, 'видео и тир');
  assert.equal((a.steps.at(-1)!.video as Obj).duration, 80);
  const b = pub(video({}));
  assert.ok(!('levels_note' in b));
  assert.ok(!('duration' in (b.steps.at(-1)!.video as Obj)));
  // видео, загруженное автором в кабинете (или его ссылка), длительность шага сохраняет
  const f = { id: '11111111-2222-4333-8444-555555555555', subject_id: 'python', slug: 's', slot: 'step:vx', kind: 'link', file_id: null, url: 'https://youtu.be/dQw4w9WgXcQ', title: 'Видео', mime: null, size: null, created_at: new Date() } as unknown as LessonFile;
  assert.equal(stepVideoFrom(f, 7, { transcript: 'Т', duration: 80 }).duration, 80);
  assert.ok(!('duration' in stepVideoFrom(f, 7, { transcript: 'Т' })));
});
