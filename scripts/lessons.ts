// Уроки из content/: чтение, проверка по content/lesson.schema.json и совпадение ru ↔ kk.
// Без базы — чтобы проверять в CI на каждом PR и покрыть тестами. Запись в базу — sync-lessons.ts.
//
// Файлы (003_lesson_languages.sql):
//   <subject>/<slug>.json     — основной язык (ru): структура + тексты + эталоны → lessons.content
//   <subject>/<slug>.kk.json  — перевод (kk), тот же slug → lesson_translations
//   subjects.json             — предметы (id = имя папки, названия ru/kk, порядок) → subjects (012_subject_titles.sql)
// Перевод принимается, только если «нетекстовые» поля совпадают с основным файлом (правила в 003).

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { personalErrors, personalStructure, PERSONAL_TYPES } from '../api/_lib/personal';
import { askStepErrors } from '../api/_lib/ask';
import { normalizeText, TEXT_ANSWER_MAX } from '../api/_lib/lessons';
import { isExpert } from '../api/_lib/edition';
import { PART_MAX_SEC, VIDEO_URL_MAX, partOf, partSources, videoUrl } from '../api/_lib/video';

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type Obj = { [k: string]: Json };

export interface LessonFile {
  path: string; // относительно content/
  subject: string;
  slug: string;
  language: 'ru' | 'kk';
  content: Obj;
}

export interface LessonPair {
  base: LessonFile;
  translations: LessonFile[];
}

// Предмет — из content/subjects.json, не из кода: новый предмет преподаватель добавляет туда сам.
export interface Subject {
  id: string;
  title: string;
  title_kk: string | null;
  position: number;
  character?: Character; // персонаж курса вместо Тьютора (эксперт, миграция 022)
}
// Персонаж курса: имя над репликами, папка картинок поз (те же файлы, что app/img/tutor/), приветствие на первом экране
export interface Character { name: string; img: string; hello: string }
export const CHARACTER_NAME_MAX = 30;
export const CHARACTER_HELLO_MAX = 600;
// то же правило на экране (app/learn.js, CHR_IMG): путь своего сервера или https, без кавычек, & и чужих схем
export const CHARACTER_IMG = /^(\/(?!\/)|https:\/\/[A-Za-z0-9.-]+\/)[A-Za-z0-9_\-./]*\/$/;
function characterErrors(v: unknown, at: string): string[] {
  if (!isObj(v)) return [`${at}: { name, img, hello }`];
  const e: string[] = [];
  const keys = Object.keys(v).filter((k) => !['name', 'img', 'hello'].includes(k));
  if (keys.length) e.push(`${at}: неизвестные поля ${keys.join(', ')}`);
  if (!(isStr(v.name) && Array.from(v.name.trim()).length <= CHARACTER_NAME_MAX && !/[<>\r\n]/.test(v.name))) e.push(`${at}.name: имя в одну строку, до ${CHARACTER_NAME_MAX} знаков`);
  if (!(isStr(v.img) && CHARACTER_IMG.test(v.img))) e.push(`${at}.img: папка картинок, /…/ или https://…/ (с косой чертой в конце; буквы, цифры, - _ . /)`);
  if (!(isStr(v.hello) && Array.from(v.hello.trim()).length <= CHARACTER_HELLO_MAX)) e.push(`${at}.hello: приветствие до ${CHARACTER_HELLO_MAX} знаков`);
  return e;
}
export const SUBJECTS_FILE = 'subjects.json';
export const SUBJECT_ID = /^[a-z][a-z0-9_-]{0,40}$/;
const TITLE_MAX = 80; // название уходит в правила ИИ-тьютора (api/_lib/tutor.ts — там тот же предел)
// Название стоит в правилах ИИ внутри «…»: кавычки, угловые скобки и переносы дали бы дописать туда «инструкцию»
const TITLE_CHARS = /^[\p{L}\p{N} ()+.,:'\/&-]+$/u;
const POSITION_MAX = 10000;
const STATUSES = ['draft', 'review', 'approved'];
const ANSWER_TYPES = ['choice', 'number', 'formula', 'text', 'code', 'video', 'open', 'read', ...PERSONAL_TYPES];
const FREE_TYPES = ['number', 'formula', 'text', 'code'];
const SLUG = /^[0-9]{2}-[a-z0-9-]+$/;
export const LEVELS_NOTE_MAX = 200; // строка урока на плашке эксперта, на месте цели: «Узнаете… Вопросы после видео…» (Светлана 07.12, до 172 знаков)
export const SUMMARY_MAX = 600; // краткое содержание урока (summary) для Тьютора: 6 уроков × 600 ≈ предел courseText в api/_lib/tutor.ts
export const TRANSCRIPT_MAX = 20000; // текст видео уходит тьютору (api/_lib/tutor.ts, videoText — тот же предел); МК на 16 минут — больше 8000
const VIDEO_KEYS = ['url', 'minutes', 'transcript', 'part', 'duration'];
// У шага «видео» ответа нет: студент отмечает «посмотрел». Всё, что относится к проверке ответа, — ошибка.
const NOT_FOR_VIDEO = ['options', 'expected', 'variants', 'number_part', 'common_mistakes', 'free_input', 'lab', 'tests', 'checks', 'starter_code', 'solution'];

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStrArr = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');

function checkNumberExpected(v: unknown, at: string, errors: string[]) {
  if (!isObj(v) || !isNum(v.value) || !isNum(v.tolerance) || (v.tolerance as number) < 0) {
    errors.push(`${at}: нужен { value: число, tolerance: число ≥ 0 }`);
  }
}

// Ответ словом: { accept: [...], case?, punct? } — как его проверяет сервер (api/_lib/lessons.ts, normalizeText).
// Шаблон частой ошибки, совпадающий с верным ответом после нормализации, — противоречие: студенту сказали бы «неверно».
function checkTextExpected(v: unknown, at: string, errors: string[], mistakes: unknown) {
  if (!isObj(v) || !Array.isArray(v.accept) || v.accept.length === 0 || !v.accept.every(isStr)) {
    return void errors.push(`${at}: нужен { accept: ["верный ответ", …] } — непустые строки`);
  }
  for (const k of ['case', 'punct']) if (k in v && typeof v[k] !== 'boolean') errors.push(`${at}.${k}: true / false`);
  const extra = Object.keys(v).filter((k) => !['accept', 'case', 'punct'].includes(k));
  if (extra.length) errors.push(`${at}: лишние поля ${extra.join(', ')}`);
  const o = { case: v.case === true, punct: v.punct === true };
  const seen = new Map<string, string>();
  for (const a of v.accept as string[]) {
    const n = normalizeText(a, o);
    if (!n) errors.push(`${at}.accept: «${a}» после нормализации пустой`);
    else if (Array.from(a).length > TEXT_ANSWER_MAX) errors.push(`${at}.accept: «${a.slice(0, 30)}…» длиннее ${TEXT_ANSWER_MAX} знаков`);
    else if (seen.has(n)) errors.push(`${at}.accept: «${a}» = «${seen.get(n)}» (регистр, пробелы и знаки по краям не важны)`);
    else seen.set(n, a);
  }
  if (Array.isArray(mistakes)) {
    for (const m of mistakes) {
      if (isObj(m) && typeof m.pattern === 'string' && seen.has(normalizeText(m.pattern, o))) {
        errors.push(`${at}: частая ошибка «${m.pattern}» совпадает с верным ответом`);
      }
    }
  }
}

function checkTests(v: unknown, at: string, errors: string[]) {
  if (!Array.isArray(v)) return errors.push(`${at}: должен быть массив`);
  v.forEach((t, i) => {
    if (!isObj(t) || !isStr(t.call) || !('expect' in t)) errors.push(`${at}[${i}]: нужны call и expect`);
  });
}

// ── Лаборатория шага: студент меняет вариант и вводит свои значения, программа считает ──
// threshold — «если x ОП порог: x × коэффициент, иначе x»; ОП — выбранный вариант (>, >=, <, <=, ==, !=).
// chain — цепочка if / elif / else: orders[номер варианта] = [[порог, итог], …], условие x >= порог, иначе else.
// Ответов лаборатория не показывает — только что посчитала программа студента; при верном варианте
// она обязана выдавать ровно checks шага (проверяем ниже), иначе урок с ошибкой.
const LAB_OPS = ['>', '>=', '<', '<=', '==', '!='];

export function labResult(lab: Obj, option: number, options: string[], x: number): number | string | null {
  if (lab.kind === 'threshold') {
    const op = options[option];
    const t = lab.threshold as number;
    const hit = op === '>' ? x > t : op === '>=' ? x >= t : op === '<' ? x < t : op === '<=' ? x <= t : op === '==' ? x === t : op === '!=' ? x !== t : null;
    if (hit === null) return null;
    return hit ? Math.round(x * (lab.then_factor as number) * 100) / 100 : x;
  }
  if (lab.kind === 'chain') {
    const order = (lab.orders as [number, string][][])[option];
    if (!order) return null;
    for (const [t, label] of order) if (x >= t) return label;
    return lab.else as string;
  }
  return null;
}

function checkLab(s: Obj, at: string, errors: string[]) {
  const lab = s.lab;
  const la = `${at}.lab`;
  if (!isObj(lab)) return void errors.push(`${la}: объект`);
  if (s.independent === true) errors.push(`${la}: в самостоятельной задаче лаборатории нет — она подсказывает ответ`);
  if (s.answer_type !== 'choice' || !isStrArr(s.options)) return void errors.push(`${la}: только у шага choice с options`);
  for (const k of ['title', 'label']) if (!isStr(lab[k])) errors.push(`${la}.${k}: непустая строка`);
  if (!(Array.isArray(lab.presets) && lab.presets.length >= 1 && lab.presets.length <= 10 && lab.presets.every(isNum))) {
    errors.push(`${la}.presets: от 1 до 10 чисел`);
  }
  const options = s.options as string[];
  if (lab.kind === 'threshold') {
    if (!isNum(lab.threshold) || !isNum(lab.then_factor)) errors.push(`${la}: нужны числа threshold и then_factor`);
    if ('unit' in lab && typeof lab.unit !== 'string') errors.push(`${la}.unit: строка`);
    const bad = options.filter((o) => !LAB_OPS.includes(o));
    if (bad.length) errors.push(`${la}: варианты шага должны быть знаками сравнения (${LAB_OPS.join(' ')}), а не «${bad.join('», «')}»`);
  } else if (lab.kind === 'chain') {
    const orders = lab.orders;
    const okOrder = (o: unknown) => Array.isArray(o) && o.length > 0 && o.every((b) => Array.isArray(b) && b.length === 2 && isNum(b[0]) && isStr(b[1]));
    if (!(Array.isArray(orders) && orders.length === options.length && orders.every(okOrder))) {
      errors.push(`${la}.orders: по одному порядку [[порог, итог], …] на каждый вариант ответа (${options.length})`);
    }
    if (!isStr(lab.else)) errors.push(`${la}.else: непустая строка`);
  } else {
    return void errors.push(`${la}.kind: threshold или chain`);
  }
  // Верный вариант в лаборатории даёт ровно то, что в checks
  if (errors.some((e) => e.startsWith(la)) || !Array.isArray(s.checks) || !Number.isInteger(s.expected)) return;
  for (const c of s.checks as Obj[]) {
    if (!isNum(c.input)) continue;
    const got = labResult(lab, s.expected as number, options, c.input);
    if (got !== c.expect) errors.push(`${la}: при верном варианте и ${c.input} лаборатория даёт ${JSON.stringify(got)}, а в checks ${JSON.stringify(c.expect)}`);
  }
}

function checkSubject(c: Obj, subjects: readonly string[] | undefined, errors: string[]) {
  if (!('subject' in c)) return;
  if (!(typeof c.subject === 'string' && SUBJECT_ID.test(c.subject))) errors.push('subject: латиница, цифры, - и _ (как папка предмета)');
  else if (subjects && !subjects.includes(c.subject)) {
    errors.push(`subject «${c.subject}» нет в ${SUBJECTS_FILE} (есть: ${subjects.join(', ') || '—'})`);
  }
}

// subjects.json: { subjects: [{ id, title, title_kk?, position? }] }. Порядок вкладок — position, потом порядок в файле.
export function validateSubjects(c: unknown): { subjects: Subject[]; errors: string[] } {
  const errors: string[] = [];
  const list = isObj(c) ? c.subjects : undefined;
  if (!Array.isArray(list) || list.length === 0) return { subjects: [], errors: ['subjects: хотя бы один предмет'] };
  const subjects: Subject[] = [];
  list.forEach((x, i) => {
    const at = `subjects[${i}]`;
    if (!isObj(x)) return errors.push(`${at}: объект`);
    const before = errors.length;
    if (!(typeof x.id === 'string' && SUBJECT_ID.test(x.id))) errors.push(`${at}.id: латиница, цифры, - и _, начинается с буквы (как папка предмета)`);
    else if (x.id === PLANS_DIR) errors.push(`${at}.id: «${PLANS_DIR}» занято планами семестра`);
    else if (subjects.some((s) => s.id === x.id)) errors.push(`${at}.id: «${x.id}» повторяется`);
    for (const k of ['title', 'title_kk']) {
      if (k === 'title_kk' && !(k in x)) continue;
      const v = x[k];
      if (!isStr(v)) errors.push(`${at}.${k}: непустая строка${k === 'title_kk' ? ' (или убрать поле)' : ''}`);
      else if (Array.from(v.trim()).length > TITLE_MAX || !TITLE_CHARS.test(v.trim())) {
        errors.push(`${at}.${k}: до ${TITLE_MAX} знаков, одной строкой — буквы, цифры, пробел и ( ) + . , : ' / & - (без кавычек)`);
      }
    }
    if ('position' in x && !(Number.isInteger(x.position) && (x.position as number) >= 0 && (x.position as number) <= POSITION_MAX)) {
      errors.push(`${at}.position: целое от 0 до ${POSITION_MAX}`);
    }
    if ('character' in x) {
      if (!isExpert()) errors.push(`${at}.character: персонаж курса — только в режиме «эксперт»`);
      else errors.push(...characterErrors(x.character, `${at}.character`));
    }
    if (errors.length > before) return;
    const ch = x.character as Obj | undefined;
    subjects.push({
      id: x.id as string,
      title: (x.title as string).trim(),
      title_kk: isStr(x.title_kk) ? x.title_kk.trim() : null,
      position: Number.isInteger(x.position) ? (x.position as number) : i + 1,
      ...(ch ? { character: { name: (ch.name as string).trim(), img: ch.img as string, hello: (ch.hello as string).trim() } } : {}),
    });
  });
  return { subjects: errors.length ? [] : subjects, errors };
}

export function loadSubjects(root: string): { subjects: Subject[]; errors: string[] } {
  let content: unknown;
  try {
    content = JSON.parse(readFileSync(join(root, SUBJECTS_FILE), 'utf8'));
  } catch (e) {
    const missing = (e as NodeJS.ErrnoException).code === 'ENOENT';
    return { subjects: [], errors: [`${SUBJECTS_FILE}: ${missing ? 'нет файла — список предметов обязателен' : `не JSON (${(e as Error).message})`}`] };
  }
  const r = validateSubjects(content);
  return { subjects: r.subjects, errors: r.errors.map((e) => `${SUBJECTS_FILE}: ${e}`) };
}

// Проверка по lesson.schema.json (то, что в ней сказано) + смысл: индекс ответа в пределах вариантов,
// у самостоятельной задачи нет подсказок, id шагов не повторяются.
// subjects — id из subjects.json (loadContent передаёт их); без списка проверяем только формат id.
export function validateLesson(c: unknown, subjects?: readonly string[]): string[] {
  const errors: string[] = [];
  if (!isObj(c)) return ['урок должен быть объектом'];
  for (const k of ['subject', 'slug', 'title', 'skill', 'minutes', 'story', 'steps', 'status']) {
    if (!(k in c)) errors.push(`нет обязательного поля ${k}`);
  }
  checkSubject(c, subjects, errors);
  if ('slug' in c && !(typeof c.slug === 'string' && SLUG.test(c.slug))) errors.push('slug: формат 01-latinica-cherez-defis');
  for (const k of ['title', 'skill', 'story']) if (k in c && !isStr(c[k])) errors.push(`${k}: непустая строка`);
  if ('minutes' in c && !(Number.isInteger(c.minutes) && (c.minutes as number) >= 1)) errors.push('minutes: целое ≥ 1');
  for (const k of ['week', 'order']) if (k in c && !(Number.isInteger(c[k]) && (c[k] as number) >= 1)) errors.push(`${k}: целое ≥ 1`);
  if ('language' in c && c.language !== 'ru' && c.language !== 'kk') errors.push('language: ru или kk');
  if ('status' in c && !STATUSES.includes(c.status as string)) errors.push(`status: одно из ${STATUSES.join(', ')}`);
  for (const k of ['approved_by', 'material', 'variable']) if (k in c && typeof c[k] !== 'string') errors.push(`${k}: строка`);
  // краткое содержание урока для Тьютора (п. 4 плана 07.12): уходит в каждый запрос к ИИ, поэтому коротко
  if ('summary' in c && !(isStr(c.summary) && Array.from(c.summary as string).length <= SUMMARY_MAX)) errors.push(`summary: непустая строка до ${SUMMARY_MAX} знаков`);
  // из чего уровни урока (макет 07.12): участник видит в шапке «N уровня: …», N считает приложение
  if ('levels_note' in c && !(isStr(c.levels_note) && !/[\r\n]/.test(c.levels_note) && Array.from(c.levels_note).length <= LEVELS_NOTE_MAX)) {
    errors.push(`levels_note: непустая строка в одну строку, до ${LEVELS_NOTE_MAX} знаков`);
  }

  if ('terms' in c) {
    if (!Array.isArray(c.terms)) errors.push('terms: массив');
    else {
      if (c.terms.length > 20) errors.push('terms: не больше 20 терминов');
      const seen = new Set<string>();
      c.terms.forEach((x, i) => {
        const at = `terms[${i}]`;
        if (!isObj(x) || !isStr(x.term) || !isStr(x.definition)) return errors.push(`${at}: нужны term и definition`);
        const extra = Object.keys(x).filter((k) => k !== 'term' && k !== 'definition');
        if (extra.length) errors.push(`${at}: лишние поля ${extra.join(', ')}`);
        if ((x.term as string).length > 60) errors.push(`${at}.term: не длиннее 60 знаков`);
        if ((x.definition as string).length > 500) errors.push(`${at}.definition: не длиннее 500 знаков`);
        const k = (x.term as string).trim().toLowerCase();
        if (seen.has(k)) errors.push(`${at}.term: «${x.term}» повторяется`);
        seen.add(k);
      });
    }
  }

  if (Array.isArray(c.terms) && Array.isArray(c.steps)) errors.push(...termLeaks(c));
  if ('medal' in c) errors.push(...medalErrors(c.medal));
  if ('achievement' in c) errors.push(...achievementErrors(c.achievement));
  errors.push(...courseMapErrors(c)); // остров урока на карте курса (эксперт)
  errors.push(...readLessonErrors(c)); // курс чтения: intro, brik, house

  const steps = c.steps;
  if ('steps' in c && (!Array.isArray(steps) || steps.length === 0)) errors.push('steps: хотя бы один шаг');
  const ids = new Set<string>();
  const srcs = partSources(Array.isArray(steps) ? steps : [], (v) => 'url' in v); // A13: какая часть видео чей ролик играет
  (Array.isArray(steps) ? steps : []).forEach((s, i) => {
    const at = `steps[${i}]`;
    if (!isObj(s)) return errors.push(`${at}: объект`);
    for (const k of ['id', 'title', 'prompt', 'answer_type', 'hints']) if (!(k in s)) errors.push(`${at}: нет поля ${k}`);
    if ('id' in s) {
      if (!isStr(s.id)) errors.push(`${at}.id: строка`);
      else if (ids.has(s.id)) errors.push(`${at}.id: «${s.id}» повторяется`);
      else ids.add(s.id);
    }
    for (const k of ['title', 'prompt']) if (k in s && !isStr(s[k])) errors.push(`${at}.${k}: непустая строка`);
    const type = s.answer_type as string;
    if ('answer_type' in s && !ANSWER_TYPES.includes(type)) errors.push(`${at}.answer_type: одно из ${ANSWER_TYPES.join(', ')}`);
    if ('independent' in s && typeof s.independent !== 'boolean') errors.push(`${at}.independent: true / false`);
    if ('options' in s && !isStrArr(s.options)) errors.push(`${at}.options: массив строк`);
    if ('hints' in s) {
      if (!isStrArr(s.hints)) errors.push(`${at}.hints: массив строк`);
      else if ((s.hints as string[]).length > 3) errors.push(`${at}.hints: не больше 3 (намёк, вопрос, пример)`);
      else if (s.independent === true && (s.hints as string[]).length > 0) errors.push(`${at}.hints: у самостоятельной задачи подсказок нет`);
    }
    for (const k of ['starter_code', 'solution', 'simple', 'code']) if (k in s && typeof s[k] !== 'string') errors.push(`${at}.${k}: строка`);
    const nOpt = Array.isArray(s.options) ? s.options.length : 0;
    if (type === 'choice') {
      if (nOpt < 2) errors.push(`${at}.options: для choice нужно хотя бы 2 варианта`);
      if (!(Number.isInteger(s.expected) && (s.expected as number) >= 0 && (s.expected as number) < nOpt)) {
        errors.push(`${at}.expected: индекс верного варианта (0…${Math.max(nOpt - 1, 0)})`);
      }
    }
    if (type === 'number') checkNumberExpected(s.expected, `${at}.expected`, errors);
    if (type === 'text') {
      checkTextExpected(s.expected, `${at}.expected`, errors, s.common_mistakes);
      if ('number_part' in s) errors.push(`${at}.number_part: у ответа словом второй части нет`);
      const o = isObj(s.expected) ? { case: s.expected.case === true, punct: s.expected.punct === true } : {};
      const seen = new Set<string>();
      for (const m of Array.isArray(s.common_mistakes) ? s.common_mistakes : []) {
        if (!isObj(m) || typeof m.pattern !== 'string') continue;
        const n = normalizeText(m.pattern, o);
        if (!n) errors.push(`${at}.common_mistakes: «${m.pattern}» после нормализации пустой`);
        else if (seen.has(n)) errors.push(`${at}.common_mistakes: «${m.pattern}» повторяет другой шаблон (регистр, пробелы и знаки по краям не важны)`);
        seen.add(n);
      }
    }
    errors.push(...askStepErrors(s, at, (steps as unknown[]).slice(0, i).filter(isObj))); // личный вопрос open (A10, docs/ai-ask.md); ask, intro, followup, scores — только у него
    errors.push(...personalErrors(s, at, (steps as unknown[]).slice(0, i).filter(isObj))); // A15б: темы, оценка, пьедестал
    errors.push(...stageErrors(steps as unknown[], i, at));
    errors.push(...stageShortErrors(steps as unknown[], i, at));
    errors.push(...resultLabelErrors(s, at));
    errors.push(...recallErrors(s, at));
    if (type === 'read') errors.push(...readErrors(s.read, at));
    else if ('read' in s) errors.push(`${at}.read: только у шага с answer_type read`);
    if ('say' in s) errors.push(...luckSayErrors(s, at));
    if (type === 'video') checkVideo(s, at, errors, srcs[i] >= 0);
    else if ('video' in s) errors.push(`${at}.video: только у шага с answer_type video`);
    if (type === 'code' && 'tests' in s) checkTests(s.tests, `${at}.tests`, errors);
    if ('tests' in s && type !== 'code') checkTests(s.tests, `${at}.tests`, errors);
    if ('common_mistakes' in s) {
      if (!Array.isArray(s.common_mistakes)) errors.push(`${at}.common_mistakes: массив`);
      else s.common_mistakes.forEach((m, j) => {
        if (!isObj(m) || typeof m.pattern !== 'string' || !isStr(m.feedback)) errors.push(`${at}.common_mistakes[${j}]: нужны pattern и feedback`);
      });
    }
    if ('checks' in s) {
      if (!Array.isArray(s.checks)) errors.push(`${at}.checks: массив`);
      else s.checks.forEach((ch, j) => { if (!isObj(ch) || !('input' in ch) || !('expect' in ch)) errors.push(`${at}.checks[${j}]: нужны input и expect`); });
    }
    if ('number_part' in s) {
      const np = s.number_part;
      if (!isObj(np) || !isStr(np.label)) errors.push(`${at}.number_part: нужен label`);
      if (isObj(np)) checkNumberExpected(np.expected, `${at}.number_part.expected`, errors);
    }
    if ('variants' in s) {
      if (!Array.isArray(s.variants)) errors.push(`${at}.variants: массив`);
      else s.variants.forEach((v, j) => {
        const vat = `${at}.variants[${j}]`;
        if (!isObj(v)) return errors.push(`${vat}: объект`);
        const extra = Object.keys(v).filter((k) => !['prompt', 'options', 'expected', 'number_part', 'tests'].includes(k));
        if (extra.length) errors.push(`${vat}: лишние поля ${extra.join(', ')}`);
        if (!isStr(v.prompt)) errors.push(`${vat}.prompt: непустая строка`);
        if ('options' in v && !isStrArr(v.options)) errors.push(`${vat}.options: массив строк`);
        if (type === 'choice' && !(Number.isInteger(v.expected) && (v.expected as number) >= 0 && (v.expected as number) < (Array.isArray(v.options) ? v.options.length : nOpt))) {
          errors.push(`${vat}.expected: индекс верного варианта`);
        }
        if (type === 'number') checkNumberExpected(v.expected, `${vat}.expected`, errors);
        if (type === 'text') checkTextExpected(v.expected, `${vat}.expected`, errors, s.common_mistakes);
        if ('number_part' in v && isObj(v.number_part)) checkNumberExpected(v.number_part.expected, `${vat}.number_part.expected`, errors);
        if ('tests' in v) checkTests(v.tests, `${vat}.tests`, errors);
      });
    }
    if ('lab' in s) checkLab(s, at, errors);
    // A14 «Лук»: вопрос по видео мишенями — только выбор ответа, 2–4 варианта (мишени на экране телефона),
    // не самостоятельная (там без подсказок), без лаборатории и второй части
    if ('game' in s) {
      if (s.game !== 'luk') errors.push(`${at}.game: только "luk"`);
      else {
        if (type !== 'choice') errors.push(`${at}.game: «Лук» — только у шага choice`);
        else if (nOpt > 4) errors.push(`${at}.options: в «Луке» не больше 4 мишеней`);
        if (s.independent === true) errors.push(`${at}.game: самостоятельная задача не бывает «Луком»`);
        if ('lab' in s || 'number_part' in s) errors.push(`${at}.game: у «Лука» нет лаборатории и второй части ответа`);
        // экран «Лука» показывает только вопрос и мишени: код, «объясни проще», задание с кодом и таблица проверки туда не попадают
        const extra = ['code', 'simple', 'free_input', 'checks'].filter((k) => k in s);
        if (extra.length) errors.push(`${at}.game: на экране «Лука» нет места для ${extra.join(', ')}`);
        // промах сразу открывает первую подсказку — без неё обещание на экране не выполнится
        if (!Array.isArray(s.hints) || !s.hints.length) errors.push(`${at}.hints: у «Лука» нужна хотя бы одна подсказка`);
      }
    }
    // пояснение «почему ответ верный» после попадания (как в закрытой v2): выдаёт ответ, поэтому приходит только после верного
    if ('why' in s) {
      if (s.game !== 'luk') errors.push(`${at}.why: пояснение после попадания бывает только у выстрела «Лука» (game: "luk")`);
      else if (!isStr(s.why) || Array.from(s.why as string).length > WHY_MAX) errors.push(`${at}.why: непустая строка до ${WHY_MAX} знаков`);
    }
    // курс чтения: что персонаж прочитал неверно — английские слова из задания, на экране красным (Светлана 12.12)
    if ('wrong' in s) {
      if (s.game !== 'luk') errors.push(`${at}.wrong: только у выстрела «Лука» (game: "luk")`);
      else if (!Array.isArray(s.wrong) || !s.wrong.length || !s.wrong.every((w) => typeof w === 'string' && /^[A-Za-z]+$/.test(w) && String(s.prompt || '').includes(w)))
        errors.push(`${at}.wrong: массив английских слов из задания`);
    }
    if ('free_input' in s) {
      if (!Array.isArray(s.free_input)) errors.push(`${at}.free_input: массив`);
      else s.free_input.forEach((f, j) => {
        const fat = `${at}.free_input[${j}]`;
        if (!isObj(f) || !isStr(f.prompt)) return errors.push(`${fat}: нужен prompt`);
        if (!FREE_TYPES.includes(f.answer_type as string)) errors.push(`${fat}.answer_type: одно из ${FREE_TYPES.join(', ')}`);
        if ('tests' in f && !Array.isArray(f.tests)) errors.push(`${fat}.tests: массив`);
      });
    }
  });
  return errors;
}

// ── Термины не выдают ответ на шаг (ревью #74, 01.12) ──
// Определение термина студент видит сразу по «Что значит …?», а проверка ответа тьютора («нет готового ответа»)
// к нему не применяется. Поэтому примеры в definition — не на числах и выражениях из шагов урока:
// ошибка, если в определении есть эталон шага (expected, number_part, текст верного варианта), выражение
// из условия или кода шага (a // b, "17" + "1", f"…{x}…"), строка в кавычках из шага или число из двух и более цифр.
const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const numsOf = (s: string) => (s.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(',', '.')).filter((n) => n.replace('.', '').length >= 2);
const EXPR = /[\w."'{}()[\]]+\s*(?:\/\/|\*\*|==|>=|<=|!=|\+=|-=|[-+*/%<>])\s*[\w."'{}()[\]]+/g;
const QUOTED = /f?"[^"\n]{1,40}"|f?'[^'\n]{1,40}'|\{[^{}\n]{1,30}\}/g;

export function termLeaks(c: Obj): string[] {
  const terms = Array.isArray(c.terms) ? (c.terms as Obj[]) : [];
  if (!terms.length) return [];
  const steps = (Array.isArray(c.steps) ? c.steps : []) as Obj[];
  const forbidden = new Map<string, string>(); // что нельзя → откуда
  const add = (v: string, from: string) => {
    const k = norm(v);
    if (k.length >= 2 && !forbidden.has(k)) forbidden.set(k, from);
  };
  const scan = (text: string, from: string) => {
    for (const m of text.match(EXPR) ?? []) add(m, from);
    for (const m of text.match(QUOTED) ?? []) add(m, from);
    for (const n of numsOf(text)) add(n, from);
  };
  const expected = (v: unknown, from: string) => {
    if (isObj(v) && isNum(v.value)) add(String(v.value), from);
  };
  steps.forEach((s, i) => {
    const at = `steps[${i}]`;
    for (const src of [s, ...((Array.isArray(s.variants) ? s.variants : []) as Obj[])]) {
      scan(`${src.prompt ?? ''}\n${s.code ?? ''}`, `${at} (условие / код)`);
      expected(src.expected ?? s.expected, `${at}.expected`);
      const np = isObj(src.number_part) ? src.number_part : s.number_part;
      if (isObj(np)) expected(np.expected, `${at}.number_part`);
      const opts = (isStrArr(src.options) ? src.options : s.options) as string[] | undefined;
      const ex = (src.expected ?? s.expected) as unknown;
      if (Array.isArray(opts) && Number.isInteger(ex) && typeof opts[ex as number] === 'string') {
        const o = opts[ex as number].trim();
        if (o.length > 3 && !/^(да|нет|иә|жоқ|true|false)$/i.test(o)) add(o, `${at}: верный вариант`);
      }
    }
  });
  // Ответ словом — целым словом / фразой после той же нормализации, что у сервера («am» не в «example»)
  const words: [RegExp, string, string][] = [];
  steps.forEach((s, i) => {
    if (s.answer_type !== 'text') return;
    for (const src of [s, ...((Array.isArray(s.variants) ? s.variants : []) as Obj[])]) {
      const e = (src.expected ?? s.expected) as Obj | undefined;
      if (!isObj(e) || !Array.isArray(e.accept)) continue;
      for (const a of e.accept) {
        const n = typeof a === 'string' ? normalizeText(a) : '';
        if (n.length >= 2) words.push([new RegExp(`(?<![\\p{L}\\p{N}_])(?<![\\p{L}\\p{N}]')${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])(?!'[\\p{L}\\p{N}])`, 'u'), a as string, `steps[${i}]: верный ответ`]);
      }
    }
  });
  const errors: string[] = [];
  terms.forEach((x, i) => {
    if (!isObj(x) || typeof x.definition !== 'string') return;
    const word = words.find(([re]) => re.test(normalizeText(x.definition as string, { punct: true })));
    if (word) return errors.push(`terms[${i}] «${x.term}»: в определении «${word[1]}» — из ${word[2]}; пример в термине не должен выдавать ответ, возьмите другой`);
    const d = norm(x.definition);
    const dNums = new Set(numsOf(x.definition));
    for (const [v, from] of forbidden) {
      const hit = /^\d+(?:\.\d+)?$/.test(v) ? dNums.has(v) : d.includes(v);
      if (hit) {
        errors.push(`terms[${i}] «${x.term}»: в определении «${v}» — из ${from}; пример в термине не должен выдавать ответ, возьмите другие числа`);
        break;
      }
    }
  });
  return errors;
}

// Шаг «видео» (#110): { url: https-ссылка, minutes?: целое, transcript: текст видео, part?: [с, по] } — см. api/_lib/video.ts
// A13: part — часть общего ролика в секундах; у части без url играет ролик первого видео урока.
function checkVideo(s: Obj, at: string, errors: string[], inherits = false) {
  const v = s.video;
  if (!isObj(v)) return errors.push(`${at}.video: нужен { url, transcript, minutes? }`);
  const extra = Object.keys(v).filter((k) => !VIDEO_KEYS.includes(k));
  if (extra.length) errors.push(`${at}.video: лишние поля ${extra.join(', ')}`);
  // E2a: ссылки может не быть — видео загрузит автор курса в кабинете (lesson_files); есть — должна быть верной
  if ('part' in v && !partOf(v.part)) errors.push(`${at}.video.part: [с какой секунды, по какую], 0 ≤ с < по ≤ ${PART_MAX_SEC}, не больше одного знака после запятой`);
  // часть без ссылки после части с роликом играет его (partSources); первой части урока ролик нужен свой
  if (!('url' in v) && !inherits && !isExpert()) errors.push(`${at}.video.url: нужна ссылка на видео (загрузка в кабинете есть только в режиме «эксперт»)`);
  if ('url' in v && !videoUrl(v.url)) errors.push(`${at}.video.url: ссылка https://… без пробелов, не длиннее ${VIDEO_URL_MAX} знаков`);
  // длительность ролика в секундах — для «Видео 1:20» в карточке уровня, когда части (part) нет
  if ('duration' in v && !(typeof v.duration === 'number' && Number.isFinite(v.duration) && v.duration > 0 && v.duration <= PART_MAX_SEC)) {
    errors.push(`${at}.video.duration: длительность в секундах, больше 0 и не больше ${PART_MAX_SEC}`);
  }
  if ('minutes' in v && !(Number.isInteger(v.minutes) && (v.minutes as number) >= 1 && (v.minutes as number) <= 600)) {
    errors.push(`${at}.video.minutes: целое число минут, 1…600`);
  }
  if (!isStr(v.transcript)) errors.push(`${at}.video.transcript: текст видео — ученик видит его свёрнутым, тьютор опирается на него`);
  // по символам, как схема и тьютор (эмодзи — один знак)
  else if (Array.from(v.transcript as string).length > TRANSCRIPT_MAX) errors.push(`${at}.video.transcript: не длиннее ${TRANSCRIPT_MAX} знаков`);
  if (s.independent === true) errors.push(`${at}.independent: видео не бывает самостоятельной задачей`);
  if (Array.isArray(s.hints) && s.hints.length) errors.push(`${at}.hints: у видео подсказок нет — hints: []`);
  const wrong = NOT_FOR_VIDEO.filter((k) => k in s);
  if (wrong.length) errors.push(`${at}: у видео нет ответа — уберите ${wrong.join(', ')}`);
}

// Этап карты (stage): подряд идущие шаги с одним stage — одна остановка на карте участника и в кабинете автора
// (часть видео + её «Лук», вопросы задания). Название этапа — сам stage. Без stage этап = уровень, как раньше.
export const STAGE_MAX = 60;
export const WHY_MAX = 300; // «почему верно» у выстрела «Лука»: одна-две фразы в реплике Тьютора
function stageErrors(steps: unknown[], i: number, at: string): string[] {
  const s = steps[i] as Obj, prev = i > 0 && isObj(steps[i - 1]) ? (steps[i - 1] as Obj) : null;
  const e: string[] = [];
  if ('stage' in s) {
    if (!isExpert()) e.push(`${at}.stage: этапы карты — только в режиме «эксперт» (в колледже карты урока нет)`);
    else if (!isStr(s.stage) || (s.stage as string).length > STAGE_MAX) e.push(`${at}.stage: непустая строка до ${STAGE_MAX} знаков`);
    else if (prev?.stage !== s.stage && steps.slice(0, i).some((x) => isObj(x) && x.stage === s.stage)) {
      e.push(`${at}.stage: этап «${s.stage}» уже был выше — шаги одного этапа идут подряд`);
    }
  }
  // подряд идущие выстрелы «Лука» — один уровень: этап не делит серию
  if (s.game === 'luk' && prev?.game === 'luk' && prev.stage !== s.stage) e.push(`${at}.stage: выстрелы одного «Лука» — в одном этапе`);
  return e;
}

// Короткая подпись этапа под платформой карты урока (stage_short, только эксперт): как в закрытой v2 — одно-два слова,
// полное название (stage или заголовок шага) — в карточке под картой. Ставится на первый шаг этапа; переводится, как title.
// Без неё под платформой часть видео с «Луком» — «Видео N», иначе название этапа.
export const STAGE_SHORT_MAX = 20;
function stageShortErrors(steps: unknown[], i: number, at: string): string[] {
  const s = steps[i] as Obj, prev = i > 0 && isObj(steps[i - 1]) ? (steps[i - 1] as Obj) : null;
  if (!('stage_short' in s)) return [];
  if (!isExpert()) return [`${at}.stage_short: подпись на карте урока — только в режиме «эксперт»`];
  if (!isStr(s.stage_short) || Array.from(s.stage_short as string).length > STAGE_SHORT_MAX) return [`${at}.stage_short: непустая строка до ${STAGE_SHORT_MAX} знаков`];
  const inside = isStr(s.stage) ? prev?.stage === s.stage : s.game === 'luk' && prev?.game === 'luk' && !isStr(prev.stage);
  if (inside) return [`${at}.stage_short: только у первого шага этапа (на карте подпись берётся с него)`];
  return [];
}

// Подпись ответа в «Ваш результат в тетради» на финале урока (result_label, только эксперт, только open):
// короткая, вместо заголовка шага. Текст — переводится, как title (в «скелет» перевода не входит).
export const RESULT_LABEL_MAX = 60;
function resultLabelErrors(s: Obj, at: string): string[] {
  if (!('result_label' in s)) return [];
  if (!isExpert()) return [`${at}.result_label: подпись в «Ваш результат в тетради» — только в режиме «эксперт»`];
  if (s.answer_type !== 'open') return [`${at}.result_label: только у шага с answer_type open (личный вопрос)`];
  if (!isStr(s.result_label) || Array.from(s.result_label as string).length > RESULT_LABEL_MAX) return [`${at}.result_label: непустая строка до ${RESULT_LABEL_MAX} знаков`];
  return [];
}

// Медаль урока (medal, только эксперт): одна на урок, за пройденный урок — { title: название, icon: эмодзи }.
// Без поля участник видит общий запасной вариант («Урок пройден» 🏅). В колледже медали свои (золото, серебро, бронза).
export const MEDAL_TITLE_MAX = 40;
export const MEDAL_ICON_MAX = 8; // эмодзи с модификаторами — несколько знаков
const emojiOk = (v: unknown): boolean => {
  const icon = typeof v === 'string' ? v.trim() : '';
  return !!icon && Array.from(icon).length <= MEDAL_ICON_MAX && !/[\p{L}\p{N}<>&"']/u.test(icon);
};
function medalErrors(m: unknown): string[] {
  if (!isExpert()) return ['medal: медаль урока — только в режиме «эксперт» (в колледже — золото, серебро, бронза)'];
  if (!isObj(m)) return ['medal: { "title": "Название медали", "icon": "🧭" }'];
  const e: string[] = [];
  const extra = Object.keys(m).filter((k) => k !== 'title' && k !== 'icon');
  if (extra.length) e.push(`medal: лишние поля ${extra.join(', ')}`);
  if (!isStr(m.title) || Array.from(m.title as string).length > MEDAL_TITLE_MAX) e.push(`medal.title: непустая строка до ${MEDAL_TITLE_MAX} знаков`);
  if (!emojiOk(m.icon)) e.push(`medal.icon: значок-эмодзи, например «🧭» (без букв и цифр, до ${MEDAL_ICON_MAX} знаков)`);
  return e;
}

// Достижение урока на экране «Награды» (achievement, только эксперт; как SCREENS.awards в закрытой v2): { icon, title, tip }
// за пройденный урок, с all: true — за весь курс. Подсказка — что сделать, чтобы получить.
export const ACH_TITLE_MAX = 30;
export const ACH_TIP_MAX = 120;
function achievementErrors(a: unknown): string[] {
  if (!isExpert()) return ['achievement: достижения — только в режиме «эксперт»'];
  if (!isObj(a)) return ['achievement: { "icon": "🗺", "title": "Путь клиента", "tip": "Пройдите Практику 2." }'];
  const e: string[] = [];
  const extra = Object.keys(a).filter((k) => !['icon', 'title', 'tip', 'all'].includes(k));
  if (extra.length) e.push(`achievement: лишние поля ${extra.join(', ')}`);
  if (!emojiOk(a.icon)) e.push(`achievement.icon: значок-эмодзи, например «🗺» (без букв и цифр, до ${MEDAL_ICON_MAX} знаков)`);
  if (!isStr(a.title) || Array.from(a.title as string).length > ACH_TITLE_MAX) e.push(`achievement.title: непустая строка до ${ACH_TITLE_MAX} знаков`);
  if (!isStr(a.tip) || Array.from(a.tip as string).length > ACH_TIP_MAX) e.push(`achievement.tip: непустая строка до ${ACH_TIP_MAX} знаков`);
  if ('all' in a && a.all !== true) e.push('achievement.all: true (за весь курс) или без поля (за этот урок)');
  return e;
}

// Ответы из другого урока под вопросом (recall, только эксперт, только open; п. 9б генпрогона 06.12):
// { lesson: slug урока этого курса, steps: [id шагов open того урока], title: подпись над ответами }.
// Есть ли такой урок и шаги — проверяет loadContent (нужны все уроки курса).
export const RECALL_TITLE_MAX = 60;
function recallErrors(s: Obj, at: string): string[] {
  if (!('recall' in s)) return [];
  if (!isExpert()) return [`${at}.recall: ответы из другого урока — только в режиме «эксперт»`];
  if (s.answer_type !== 'open') return [`${at}.recall: только у шага с answer_type open (личный вопрос)`];
  const r = s.recall;
  if (!isObj(r)) return [`${at}.recall: { "lesson": "slug урока", "steps": ["q1"], "title": "Ваши шаги из Практики 2" }`];
  const e: string[] = [];
  const extra = Object.keys(r).filter((k) => !['lesson', 'steps', 'title'].includes(k));
  if (extra.length) e.push(`${at}.recall: лишние поля ${extra.join(', ')}`);
  if (!(typeof r.lesson === 'string' && SLUG.test(r.lesson))) e.push(`${at}.recall.lesson: slug урока этого курса, формат 01-latinica-cherez-defis`);
  if (!isStrArr(r.steps) || !(r.steps as string[]).length || (r.steps as string[]).length > 5) e.push(`${at}.recall.steps: от 1 до 5 id шагов того урока`);
  if (!isStr(r.title) || Array.from(r.title as string).length > RECALL_TITLE_MAX) e.push(`${at}.recall.title: непустая строка до ${RECALL_TITLE_MAX} знаков`);
  return e;
}
function recallLinkErrors(pair: LessonPair, bases: Map<string, LessonPair>): string[] {
  const c = pair.base.content, e: string[] = [];
  ((Array.isArray(c.steps) ? c.steps : []) as Obj[]).forEach((s, i) => {
    if (!isObj(s) || !isObj(s.recall) || typeof s.recall.lesson !== 'string' || !isStrArr(s.recall.steps)) return;
    const src = bases.get(`${c.subject}/${s.recall.lesson}`);
    const at = `${pair.base.path}: steps[${i}].recall`;
    if (!src) return e.push(`${at}.lesson: урока ${c.subject}/${s.recall.lesson} нет в content/`);
    if (src === pair) return e.push(`${at}.lesson: урок ссылается сам на себя`);
    const srcSteps = (Array.isArray(src.base.content.steps) ? src.base.content.steps : []) as Obj[];
    for (const id of s.recall.steps as string[]) {
      const x = srcSteps.find((y) => isObj(y) && y.id === id);
      if (!x) e.push(`${at}.steps: шага «${id}» нет в уроке ${s.recall.lesson}`);
      else if (x.answer_type !== 'open') e.push(`${at}.steps: «${id}» — не личный вопрос (answer_type open)`);
    }
  });
  return e;
}

// Карта курса у эксперта (ТЗ п. 6, 06.12): значок острова, короткое название под островом и оно же для кнопки
// «Начать …» (кого? что?: «Практику 1»). Всё необязательно: без icon — значок медали, без short — название урока.
export const SHORT_MAX = 30;
function courseMapErrors(c: Obj): string[] {
  const keys = ['icon', 'short', 'short_acc'].filter((k) => k in c);
  if (!keys.length) return [];
  if (!isExpert()) return keys.map((k) => `${k}: карта курса — только в режиме «эксперт»`);
  const e: string[] = [];
  if ('icon' in c && !emojiOk(c.icon)) e.push(`icon: значок-эмодзи острова, например «🧭» (без букв и цифр, до ${MEDAL_ICON_MAX} знаков)`);
  for (const k of ['short', 'short_acc']) {
    if (k in c && !(isStr(c[k]) && Array.from(c[k] as string).length <= SHORT_MAX)) e.push(`${k}: непустая строка до ${SHORT_MAX} знаков`);
  }
  return e;
}

// «Скелет» урока — всё, что в переводе обязано совпадать с основным файлом (003)
export function structureOf(c: Obj): Json {
  const steps = (Array.isArray(c.steps) ? c.steps : []) as Obj[];
  return {
    subject: c.subject ?? null,
    slug: c.slug ?? null,
    // термины перевода — те же по порядку: на них по номеру ссылаются topic_terms (переводятся только тексты)
    terms: Array.isArray(c.terms) ? c.terms.length : 0,
    medal: isObj(c.medal) ? (c.medal.icon ?? null) : null, // медаль урока та же, значок тот же; название переводится
    icon: c.icon ?? null, // значок острова на карте курса тот же
    steps: steps.map((s, i) => ({
      id: s.id ?? null,
      stage: isStr(s.stage) ? (i > 0 && steps[i - 1].stage === s.stage ? 'join' : 'start') : null, // этапы карты — те же; название переводится
      answer_type: s.answer_type ?? null,
      independent: s.independent ?? false,
      game: s.game ?? null, // A14: уровни карты не должны зависеть от языка
      why: isStr(s.why), // пояснение после попадания: в переводе там же, текст переводится
      personal: personalStructure(s) as Json, // A15б: число тем, критериев, вопросов и ссылки from — те же в переводе
      // задание как разговор: уточнение автора есть/нет и «Ваши баллы» (scores.from) — те же в переводе; тексты переводятся
      followup: isObj(s.followup),
      scores: isObj(s.scores) ? (s.scores.from ?? null) : null,
      expected: s.expected ?? null,
      tests: s.tests ?? null,
      checks: s.checks ?? null,
      number_part_expected: isObj(s.number_part) ? (s.number_part.expected ?? null) : null,
      options: Array.isArray(s.options) ? s.options.length : 0,
      hints: Array.isArray(s.hints) ? s.hints.length : 0,
      // видео в переводе — тоже видео; ссылка может быть другой (казахская версия ролика)
      video: isObj(s.video),
      variants: Array.isArray(s.variants)
        ? (s.variants as Obj[]).map((v) => ({
            expected: v.expected ?? null,
            number_part_expected: isObj(v.number_part) ? (v.number_part.expected ?? null) : null,
          }))
        : null,
      free_input: Array.isArray(s.free_input)
        ? (s.free_input as Obj[]).map((f) => ({ answer_type: f.answer_type ?? null, expected: f.expected ?? null, tests: f.tests ?? null }))
        : null,
      common_mistakes: Array.isArray(s.common_mistakes) ? (s.common_mistakes as Obj[]).map((m) => m.pattern ?? null) : null,
      lab: isObj(s.lab)
        ? {
            kind: s.lab.kind ?? null,
            threshold: s.lab.threshold ?? null,
            then_factor: s.lab.then_factor ?? null,
            presets: s.lab.presets ?? null,
            orders: Array.isArray(s.lab.orders) ? (s.lab.orders as Json[][]).map((o) => (Array.isArray(o) ? o.map((b) => (Array.isArray(b) ? b[0] : null)) : null)) : null,
          }
        : null,
    })),
  };
}

// Где перевод расходится со скелетом основного файла: пути вида steps[2].expected
export function structureDiff(a: Json, b: Json, at = ''): string[] {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return [`${at || '.'}: ${a.length} ≠ ${b.length}`];
    return a.flatMap((x, i) => structureDiff(x, b[i], `${at}[${i}]`));
  }
  if (isObj(a) && isObj(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    return keys.flatMap((k) => structureDiff(a[k] ?? null, b[k] ?? null, at ? `${at}.${k}` : k));
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [at || '.'];
}

// content/plans/ — планы семестра (КТП), не уроки: их проверяет loadPlans
const PLANS_DIR = 'plans';

function walk(dir: string, top = true): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? top && e.name === PLANS_DIR ? [] : walk(join(dir, e.name), false)
      : e.name.endsWith('.json') && !(top && (e.name === 'lesson.schema.json' || e.name === SUBJECTS_FILE)) ? [join(dir, e.name)] : [],
  );
}

export interface LoadResult {
  subjects: Subject[];
  lessons: LessonPair[];
  errors: string[]; // «файл: что не так»
}

// Читает content/, проверяет каждый файл и пары ru ↔ kk. Ошибка в любом файле — повод не синхронизировать.
export function loadContent(root: string): LoadResult {
  const { subjects, errors } = loadSubjects(root);
  // Без списка предметов уроки не проверить: subject каждого урока сверяется с ним
  if (errors.length) return { subjects: [], lessons: [], errors };
  const ids = subjects.map((s) => s.id);
  const files: LessonFile[] = [];
  for (const full of walk(root).sort()) {
    const path = relative(root, full);
    let content: unknown;
    try {
      content = JSON.parse(readFileSync(full, 'utf8'));
    } catch (e) {
      errors.push(`${path}: не JSON (${(e as Error).message})`);
      continue;
    }
    const problems = validateLesson(content, ids);
    if (problems.length) {
      errors.push(...problems.map((p) => `${path}: ${p}`));
      continue;
    }
    const c = content as Obj;
    const isKk = path.endsWith('.kk.json');
    const language = (c.language as 'ru' | 'kk' | undefined) ?? 'ru';
    if (isKk !== (language === 'kk')) {
      errors.push(`${path}: language «${language}» не совпадает с именем файла (${isKk ? '.kk.json' : '.json'})`);
      continue;
    }
    const folder = path.split(/[\\/]/)[0];
    if (folder !== c.subject) errors.push(`${path}: subject «${c.subject}», а файл в папке ${folder}/`);
    const fileSlug = path.split(/[\\/]/).pop()!.replace(/(\.kk)?\.json$/, '');
    if (fileSlug !== c.slug) errors.push(`${path}: slug «${c.slug}» не совпадает с именем файла «${fileSlug}»`);
    files.push({ path, subject: c.subject as string, slug: c.slug as string, language, content: c });
  }

  const key = (f: LessonFile) => `${f.subject}/${f.slug}`;
  const bases = new Map<string, LessonPair>();
  for (const f of files.filter((f) => f.language === 'ru')) {
    if (bases.has(key(f))) errors.push(`${f.path}: урок ${key(f)} уже есть в другом файле`);
    else bases.set(key(f), { base: f, translations: [] });
  }
  for (const t of files.filter((f) => f.language !== 'ru')) {
    const pair = bases.get(key(t));
    if (!pair) {
      errors.push(`${t.path}: нет основного файла ${key(t)}.json`);
      continue;
    }
    const diff = structureDiff(structureOf(pair.base.content), structureOf(t.content));
    if (diff.length) {
      errors.push(`${t.path}: структура не совпадает с ${pair.base.path} — ${diff.slice(0, 8).join(', ')}${diff.length > 8 ? '…' : ''}`);
      continue;
    }
    pair.translations.push(t);
  }
  for (const pair of bases.values()) errors.push(...recallLinkErrors(pair, bases)); // recall: урок и шаги есть
  return { subjects, lessons: [...bases.values()], errors };
}

// ── План семестра (КТП): content/plans/<slug>.json ────────────────────────────
// Недели по порядку, у каждой — тема, часы, «знать», «уметь», уроки сервиса (slug из content/<subject>/);
// необязательно — practice (практическая работа), project (шаг сквозного проекта, домашняя работа), review (какие прошлые
// недели повторяем), optional (углублённо / по выбору — вне рубежных контролей), hours_split (как делятся часы недели).
// Урок из плана должен существовать, а его week/order — совпадать с неделей и местом в плане:
// по ним приложение показывает уроки в порядке КТП.

export interface PlanFile {
  path: string;
  content: Obj;
}

export function validatePlan(c: unknown, lessons: LessonPair[], subjects?: readonly string[]): string[] {
  const errors: string[] = [];
  if (!isObj(c)) return ['план должен быть объектом'];
  for (const k of ['subject', 'slug', 'title', 'semester', 'hours_total', 'weeks', 'status']) {
    if (!(k in c)) errors.push(`нет обязательного поля ${k}`);
  }
  checkSubject(c, subjects, errors);
  if ('status' in c && !STATUSES.includes(c.status as string)) errors.push(`status: одно из ${STATUSES.join(', ')}`);
  for (const k of ['semester', 'hours_total']) if (k in c && !(Number.isInteger(c[k]) && (c[k] as number) >= 1)) errors.push(`${k}: целое ≥ 1`);
  const weeks = c.weeks;
  if (!Array.isArray(weeks) || weeks.length === 0) return [...errors, 'weeks: хотя бы одна неделя'];

  const bySlug = new Map(lessons.filter((l) => l.base.subject === c.subject).map((l) => [l.base.slug, l.base.content]));
  const used = new Set<string>();
  let hours = 0;
  weeks.forEach((w, i) => {
    const at = `weeks[${i}]`;
    if (!isObj(w)) return errors.push(`${at}: объект`);
    if (w.week !== i + 1) errors.push(`${at}.week: ожидалась ${i + 1} — недели по порядку без пропусков`);
    if (!isStr(w.topic)) errors.push(`${at}.topic: непустая строка`);
    if (!(isNum(w.hours) && (w.hours as number) > 0)) errors.push(`${at}.hours: число > 0`);
    else hours += w.hours as number;
    for (const k of ['know', 'can']) if (!(Array.isArray(w[k]) && isStrArr(w[k]))) errors.push(`${at}.${k}: массив строк`);
    for (const k of ['practice', 'project', 'control', 'hours_split']) if (k in w && !isStr(w[k])) errors.push(`${at}.${k}: непустая строка`);
    if ('optional' in w && !(Array.isArray(w.optional) && isStrArr(w.optional))) errors.push(`${at}.optional: массив строк`);
    if ('review' in w && !(Array.isArray(w.review) && w.review.every((n) => Number.isInteger(n) && (n as number) >= 1 && (n as number) < (w.week as number)))) {
      errors.push(`${at}.review: номера прошлых недель (повторяем пройденное)`);
    }
    if (!(Array.isArray(w.lessons) && isStrArr(w.lessons))) return errors.push(`${at}.lessons: массив slug (может быть пустым)`);
    (w.lessons as string[]).forEach((slug, j) => {
      const l = bySlug.get(slug);
      if (!l) return errors.push(`${at}.lessons[${j}]: урока ${c.subject}/${slug} нет в content/`);
      if (used.has(slug)) errors.push(`${at}.lessons[${j}]: ${slug} уже есть в плане`);
      used.add(slug);
      if (l.week !== w.week || l.order !== j + 1) {
        errors.push(`${at}.lessons[${j}]: у урока ${slug} week/order = ${l.week ?? '—'}/${l.order ?? '—'}, а в плане ${w.week}/${j + 1}`);
      }
    });
  });
  if (isNum(c.hours_total) && hours !== c.hours_total) errors.push(`hours_total ${c.hours_total}, а сумма часов по неделям ${hours}`);
  for (const [slug, l] of bySlug) {
    if ('week' in l && !used.has(slug)) errors.push(`урок ${slug} с week = ${l.week} не стоит ни в одной неделе плана`);
  }
  return errors;
}

export function loadPlans(root: string, lessons: LessonPair[], subjects?: readonly string[]): { plans: PlanFile[]; errors: string[] } {
  const dir = join(root, PLANS_DIR);
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
  } catch {
    return { plans: [], errors: [] };
  }
  const plans: PlanFile[] = [];
  const errors: string[] = [];
  for (const n of names) {
    const path = `${PLANS_DIR}/${n}`;
    let content: unknown;
    try {
      content = JSON.parse(readFileSync(join(dir, n), 'utf8'));
    } catch (e) {
      errors.push(`${path}: не JSON (${(e as Error).message})`);
      continue;
    }
    const problems = validatePlan(content, lessons, subjects);
    if (isObj(content) && content.slug !== n.replace(/\.json$/, '')) problems.push(`slug «${content.slug}» не совпадает с именем файла`);
    if (problems.length) errors.push(...problems.map((p) => `${path}: ${p}`));
    else plans.push({ path, content: content as Obj });
  }
  return { plans, errors };
}

// ── Курс чтения: шаг read («Прочитайте вслух», «Самодиктант», «Собери слово», памятка) ─────────────
// Карточка: text (что на экране), say (как произносить голосом браузера), tr (перевод), pic, cue, secret, blend,
// audio / audio_seg / audio_mid — записи автора (слитно / по звукам медленно / быстрее); без записи звучит голос браузера.
const READ_MODES = ['letters', 'word', 'phrase', 'dict', 'build', 'meet', 'memo'];
// запись — https:// или путь на своём сервере (/…); «//хост/…» (чужой сервер без схемы) не пропускаем
const isUrl = (v: unknown) => isStr(v) && /^(https:\/\/\S+|\/(?!\/)\S*)$/.test(v);
// «Собери слово»: на экране не больше 6 кубиков, слово сравнивается с text как есть (без пробелов)
export const BUILD_MAX = 6;
// на сколько кубиков из letters делится слово (кубик — один знак, letters проверены выше); не делится — null
function cubesFor(word: string, letters: string[]): number | null {
  const best: (number | null)[] = [0, ...Array(word.length).fill(null)];
  for (let i = 0; i < word.length; i++) {
    if (best[i] === null) continue;
    for (const l of letters) if (l && word.startsWith(l, i) && (best[i + l.length] === null || best[i + l.length]! > best[i]! + 1)) best[i + l.length] = best[i]! + 1;
  }
  return best[word.length];
}
// карта звуков (read.sounds, house.say): значение — как произносить («sss») или { say?, audio? } с записью автора
const sndVal = (x: unknown) => isStr(x) || (isObj(x) && Object.keys(x).length > 0 && Object.keys(x).every((k) => k === 'say' || k === 'audio') && (!('say' in x) || isStr(x.say)) && (!('audio' in x) || isUrl(x.audio)));
const strMap = (v: unknown) => isObj(v) && Object.values(v).every(sndVal);
function readErrors(r: unknown, at: string): string[] {
  const e: string[] = [];
  if (!isObj(r) || !Array.isArray(r.items) || !r.items.length || !r.items.every((x) => isObj(x) && isStr(x.text))) return [`${at}.read: нужен { mode, items: [{ text, say?, tr? }] }`];
  if (!READ_MODES.includes(r.mode as string)) return [`${at}.read.mode: letters, word, phrase, dict, build, meet или memo`];
  (r.items as Obj[]).forEach((x, k) => {
    for (const f of ['say', 'tr', 'pic', 'cue']) if (f in x && !isStr(x[f])) e.push(`${at}.read.items[${k}].${f}: строка`);
    for (const f of ['secret', 'blend']) if (f in x && typeof x[f] !== 'boolean') e.push(`${at}.read.items[${k}].${f}: true или false`);
    for (const f of ['audio', 'audio_seg', 'audio_mid']) if (f in x && !isUrl(x[f])) e.push(`${at}.read.items[${k}].${f}: адрес записи (https://… или /…)`);
  });
  if (r.mode === 'memo' && (!Array.isArray(r.do) || !r.do.length || !r.do.every(isStr) || !Array.isArray(r.dont) || !r.dont.every(isStr))) e.push(`${at}.read: у memo нужны списки do и dont`);
  if (r.mode === 'build') {
    if (!Array.isArray(r.letters) || !r.letters.length || !r.letters.every(isStr)) e.push(`${at}.read.letters: у build нужен список звуков-кубиков`);
    // кубик — один знак: экран режет слово по буквам (кубиков из двух знаков, например «sh», пока нет — ревью 11.12)
    else if (!r.letters.every((l) => Array.from(l as string).length === 1)) e.push(`${at}.read.letters: кубик — один знак`);
    else (r.items as Obj[]).forEach((x, k) => {
      const w = String(x.text), n = cubesFor(w, r.letters as string[]);
      if (/\s/.test(w)) e.push(`${at}.read.items[${k}]: у build слово без пробелов`);
      else if (n === null) e.push(`${at}.read.items[${k}]: «${w}» не собрать из кубиков letters`);
      else if (n > BUILD_MAX) e.push(`${at}.read.items[${k}]: «${w}» — больше ${BUILD_MAX} кубиков, на экране не поместится`);
    });
  } else for (const f of ['letters', 'ear', 'hint']) if (f in r) e.push(`${at}.read.${f}: только у mode build`);
  if ('ear' in r && typeof r.ear !== 'boolean') e.push(`${at}.read.ear: true или false`);
  if ('hint' in r && ![0, 1, 2].includes(r.hint as number)) e.push(`${at}.read.hint: 0, 1 или 2`);
  if ('hl' in r && !['first', 'last'].includes(r.hl as string)) e.push(`${at}.read.hl: first или last`);
  for (const f of ['count', 'drill']) if (f in r && typeof r[f] !== 'boolean') e.push(`${at}.read.${f}: true или false`);
  for (const f of ['done', 'pause', 'name', 'hear']) if (f in r && !isStr(r[f])) e.push(`${at}.read.${f}: непустая строка`);
  if ('fw' in r && !(Array.isArray(r.fw) && r.fw.every(isStr))) e.push(`${at}.read.fw: список служебных слов`);
  if ('sounds' in r && !strMap(r.sounds)) e.push(`${at}.read.sounds: { звук: "как произносить" или { say?, audio? } }`);
  return e;
}
// «Лук» со звуком: кнопка «Послушать» у вопроса (say.q) и у вариантов (say.options) — { text, lang?, audio? }
function luckSayErrors(s: Obj, at: string): string[] {
  const v = s.say, one = (x: unknown) => isObj(x) && isStr(x.text) && (!('lang' in x) || isStr(x.lang)) && (!('audio' in x) || isUrl(x.audio));
  if (s.game !== 'luk' || s.answer_type !== 'choice') return [`${at}.say: только у выстрела «Лука» (answer_type choice, game luk)`];
  if (!isObj(v) || (!('q' in v) && !('options' in v))) return [`${at}.say: нужен { q?, options? }`];
  const e: string[] = [];
  if ('q' in v && !one(v.q)) e.push(`${at}.say.q: { text, lang?, audio? }`);
  if ('options' in v && !(Array.isArray(v.options) && Array.isArray(s.options) && v.options.length === s.options.length && v.options.every(one))) e.push(`${at}.say.options: по одному { text, lang?, audio? } на вариант`);
  return e;
}
// Урок курса чтения: intro — «Знакомство» перед первым уроком (без номера, не считается в «N уроков»);
// brik — в шагах урока виден Брик; win — итог медали (число звуков, слова Тьютора, при 3+ ошибках в Drill — shaky);
// house — звуки и слова урока для дома из кубиков на карте курса
function readLessonErrors(c: Obj): string[] {
  const e: string[] = [];
  for (const f of ['intro', 'brik']) if (f in c && typeof c[f] !== 'boolean') e.push(`${f}: true или false`);
  if ('win' in c) {
    const w = c.win;
    if (!isObj(w) || !(Number.isInteger(w.sounds) && (w.sounds as number) > 0) || !isStr(w.say) || ('shaky' in w && !isStr(w.shaky)) || Object.keys(w).some((k) => !['sounds', 'say', 'shaky'].includes(k))) e.push('win: { sounds: число звуков урока, say, shaky? }');
  }
  if ('house' in c) {
    const h = c.house;
    if (!isObj(h) || !isStr(h.sounds) || !Array.isArray(h.words) || !h.words.length || !h.words.every(isStr) || ('say' in h && !strMap(h.say)) || Object.keys(h).some((k) => !['sounds', 'words', 'say'].includes(k))) e.push('house: { sounds: "satp", words: ["at", …], say? }');
  }
  return e;
}
