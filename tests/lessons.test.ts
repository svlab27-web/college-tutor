// Проверка уроков без базы: настоящие файлы content/ проходят, испорченные — нет.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { labResult, loadContent, loadPlans, structureDiff, structureOf, termLeaks, validateLesson, validatePlan, validateSubjects, type Obj } from '../scripts/lessons';

const CONTENT = resolve(__dirname, '..', '..', 'content');
const read = (p: string) => JSON.parse(readFileSync(join(CONTENT, p), 'utf8')) as Obj;

test('настоящие уроки из content/ проходят проверку, ru и kk совпадают', () => {
  const { lessons, errors } = loadContent(CONTENT);
  assert.deepEqual(errors, []);
  assert.ok(lessons.length >= 2);
  // Перевод kk — у уроков пилота обязателен, у новых уроков появляется позже (#15)
  for (const l of lessons) assert.ok(l.translations.length <= 1, `${l.base.path}: больше одного перевода`);
  for (const p of ['python/01-skidka-v-kafe.json', 'math/01-dvor-maks-ploshchadi.json']) {
    assert.equal(lessons.find((l) => l.base.path === p)?.translations.length, 1, `${p}: нет перевода kk`);
  }
});

test('план семестра из content/plans/ проходит проверку и не считается уроком', () => {
  const { lessons, errors } = loadContent(CONTENT);
  assert.deepEqual(errors, []);
  assert.ok(lessons.every((l) => !l.base.path.startsWith('plans')));
  const plans = loadPlans(CONTENT, lessons);
  assert.deepEqual(plans.errors, []);
  assert.equal(plans.plans.length, 1);
});

test('план: урока нет, week/order не совпадают, часы не сходятся, урок вне плана — ошибки', () => {
  const { lessons } = loadContent(CONTENT);
  const plan = read('plans/python-1-semestr.json');
  const weeks = plan.weeks as Obj[];
  weeks[0].lessons = ['03-peremennye-transportnaya-karta', '99-net-takogo']; // 02 выпал из плана, 03 сдвинулся на 1-е место
  weeks[1].hours = 5;
  weeks[2].week = 7;
  weeks[4].review = [5];
  const e = validatePlan(plan, lessons).join('\n');
  assert.match(e, /урока python\/99-net-takogo нет в content/);
  assert.match(e, /у урока 03-peremennye-transportnaya-karta week\/order = 1\/2, а в плане 1\/1/);
  assert.match(e, /hours_total 72, а сумма часов по неделям 73/);
  assert.match(e, /weeks\[2\]\.week: ожидалась 3/);
  assert.match(e, /weeks\[4\]\.review: номера прошлых недель/);
  assert.match(e, /урок 02-tablo-pervaya-programma с week = 1 не стоит ни в одной неделе плана/);
});

test('нет обязательных полей, неверный slug и индекс ответа — ошибки', () => {
  const c = read('python/01-skidka-v-kafe.json');
  delete c.story;
  c.slug = 'Skidka';
  ((c.steps as Obj[])[0]).expected = 7;
  const e = validateLesson(c).join('\n');
  assert.match(e, /нет обязательного поля story/);
  assert.match(e, /slug/);
  assert.match(e, /steps\[0\]\.expected: индекс/);
});

test('у самостоятельной задачи подсказок нет, подсказок не больше трёх, id не повторяются', () => {
  const c = read('python/01-skidka-v-kafe.json');
  const steps = c.steps as Obj[];
  const ind = steps.find((s) => s.independent === true)!;
  ind.hints = ['подсказка'];
  steps[0].hints = ['1', '2', '3', '4'];
  steps[1].id = steps[0].id;
  const e = validateLesson(c).join('\n');
  assert.match(e, /у самостоятельной задачи подсказок нет/);
  assert.match(e, /не больше 3/);
  assert.match(e, /повторяется/);
});

test('перевод с другим верным ответом или числом вариантов — не принимается', () => {
  const ru = read('math/01-dvor-maks-ploshchadi.json');
  const kk = read('math/01-dvor-maks-ploshchadi.kk.json');
  assert.deepEqual(structureDiff(structureOf(ru), structureOf(kk)), []);
  (kk.steps as Obj[])[0].expected = 2;
  ((kk.steps as Obj[])[1].options as string[]).pop();
  const diff = structureDiff(structureOf(ru), structureOf(kk));
  assert.ok(diff.includes('steps[0].expected'), diff.join());
  assert.ok(diff.includes('steps[1].options'), diff.join());

  // A14: «Лук» в одном языке и обычный шаг в другом — карта урока разошлась бы по языкам
  (ru.steps as Obj[])[1].game = 'luk';
  assert.ok(structureDiff(structureOf(ru), structureOf(kk)).includes('steps[1].game'));
});

test('файлы: перевод без основного, language не по имени, ошибка структуры — в списке ошибок', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lessons-'));
  writeFileSync(join(dir, 'subjects.json'), readFileSync(join(CONTENT, 'subjects.json')));
  mkdirSync(join(dir, 'python'));
  mkdirSync(join(dir, 'math'));
  const ru = read('python/01-skidka-v-kafe.json');
  const kk = read('python/01-skidka-v-kafe.kk.json');
  writeFileSync(join(dir, 'python', '01-skidka-v-kafe.json'), JSON.stringify(ru));
  (kk.steps as Obj[])[1].expected = 0; // шаг без лаборатории: у s3 расхождение с checks поймала бы уже проверка лаборатории
  writeFileSync(join(dir, 'python', '01-skidka-v-kafe.kk.json'), JSON.stringify(kk));
  writeFileSync(join(dir, 'math', '01-dvor-maks-ploshchadi.kk.json'), readFileSync(join(CONTENT, 'math/01-dvor-maks-ploshchadi.kk.json')));
  writeFileSync(join(dir, 'math', '02-oshibka.json'), '{ не json');
  const { errors } = loadContent(dir);
  const e = errors.join('\n');
  assert.match(e, /01-skidka-v-kafe\.kk\.json: структура не совпадает .* steps\[1\]\.expected/);
  assert.match(e, /нет основного файла math\/01-dvor-maks-ploshchadi\.json/);
  assert.match(e, /02-oshibka\.json: не JSON/);
});

test('лаборатория: при верном варианте совпадает с checks, ошибки в данных ловятся', () => {
  const c = read('python/01-skidka-v-kafe.json');
  const s3 = (c.steps as Obj[]).find((s) => s.id === 's3')!;
  const lab = s3.lab as Obj;
  const opts = s3.options as string[];
  // касса: «>=» — 1000 со скидкой, «>» — без; знаки сравнения считаются как в Python
  assert.equal(labResult(lab, opts.indexOf('>='), opts, 1000), 900);
  assert.equal(labResult(lab, opts.indexOf('>'), opts, 1000), 1000);
  assert.equal(labResult(lab, opts.indexOf('>='), opts, 1001), 900.9);
  assert.deepEqual(validateLesson(c), []);

  lab.threshold = 999; // порог разошёлся с checks
  assert.match(validateLesson(c).join('\n'), /при верном варианте и 999 лаборатория даёт 899\.1, а в checks 999/);
  lab.threshold = 1000;
  s3.options = ['больше', '>=', '<', '=='];
  assert.match(validateLesson(c).join('\n'), /варианты шага должны быть знаками сравнения/);

  const ind = (c.steps as Obj[]).find((s) => s.independent === true)!;
  ind.lab = { kind: 'threshold', title: 't', label: 'l', threshold: 1, then_factor: 1, presets: [1] };
  assert.match(validateLesson(c).join('\n'), /в самостоятельной задаче лаборатории нет/);
});

test('лаборатория chain: порядок условий; число порядков = числу вариантов', () => {
  const c = read('python/08-elif-ocenka-po-ballam.json');
  const s3 = (c.steps as Obj[]).find((s) => s.id === 's3')!;
  const lab = s3.lab as Obj;
  const opts = s3.options as string[];
  assert.equal(labResult(lab, 1, opts, 95), 'удовлетворительно'); // исходная ошибка урока: >= 50 первым
  assert.equal(labResult(lab, 0, opts, 95), 'отлично');
  assert.equal(labResult(lab, 0, opts, 49), 'неудовлетворительно');
  (lab.orders as unknown[]).pop();
  assert.match(validateLesson(c).join('\n'), /orders: по одному порядку/);
});

test('лаборатория в переводе: числа те же, что в основном файле', () => {
  const ru = read('python/01-skidka-v-kafe.json');
  const kk = read('python/01-skidka-v-kafe.kk.json');
  assert.deepEqual(structureDiff(structureOf(ru), structureOf(kk)), []);
  (((kk.steps as Obj[]).find((s) => s.id === 's3')!).lab as Obj).threshold = 2000;
  assert.deepEqual(structureDiff(structureOf(ru), structureOf(kk)), ['steps[2].lab.threshold']);
});

test('ответ словом: accept обязателен; повторы и частая ошибка, равная верному, — ошибки', () => {
  const c = read('python/01-skidka-v-kafe.json');
  const s0 = (c.steps as Obj[])[0];
  const withText = (expected: unknown, mistakes?: unknown) => {
    const x = structuredClone(c);
    const s = (x.steps as Obj[])[0];
    Object.assign(s, { answer_type: 'text', expected: expected as never });
    delete s.options;
    delete s.lab;
    if (mistakes) s.common_mistakes = mistakes as never;
    else delete s.common_mistakes;
    return validateLesson(x).join('\n');
  };
  assert.ok(s0);
  assert.equal(withText({ accept: ['an apple', 'one apple'] }), '');
  assert.match(withText(undefined), /steps\[0\]\.expected: нужен \{ accept/);
  assert.match(withText({ accept: [] }), /нужен \{ accept/);
  assert.match(withText({ accept: ['an apple', 'An Apple.'] }), /«An Apple\.» = «an apple»/);
  assert.match(withText({ accept: ['?!'] }), /после нормализации пустой/);
  assert.match(withText({ accept: ['x'], case: 'yes' }), /case: true \/ false/);
  assert.match(withText({ accept: ['x'], typo: 1 }), /лишние поля typo/);
  assert.match(withText({ accept: ['an apple'] }, [{ pattern: 'An apple!', feedback: 'нет' }]), /частая ошибка «An apple!» совпадает с верным ответом/);
});

test('ответ словом, ревью PR B: второй части нет; шаблоны ошибок — не пустые и не повторяются; термин не выдаёт ответ', () => {
  const c = read('python/01-skidka-v-kafe.json');
  const x = structuredClone(c);
  const s = (x.steps as Obj[])[0];
  Object.assign(s, { answer_type: 'text', expected: { accept: ['an apple'] }, number_part: { label: 'Сколько', expected: { value: 1, tolerance: 0 } } });
  delete s.options;
  delete s.lab;
  s.common_mistakes = [{ pattern: '?!', feedback: 'a' }, { pattern: 'a apple', feedback: 'b' }, { pattern: 'A Apple.', feedback: 'c' }];
  const e = validateLesson(x).join('\n');
  assert.match(e, /number_part: у ответа словом второй части нет/);
  assert.match(e, /«\?!» после нормализации пустой/);
  assert.match(e, /«A Apple\.» повторяет другой шаблон/);

  const t = structuredClone(c);
  const ts = (t.steps as Obj[])[0];
  Object.assign(ts, { answer_type: 'text', expected: { accept: ['am'] } });
  delete ts.options;
  delete ts.lab;
  delete ts.common_mistakes;
  t.terms = [{ term: 'глагол to be', definition: 'Например, I AM a student.' }];
  assert.match(termLeaks(t).join('\n'), /в определении «am» — из steps\[0\]: верный ответ/);
  t.terms = [{ term: 'пример', definition: 'For example, a game.' }];
  assert.deepEqual(termLeaks(t), []);
  Object.assign(ts, { expected: { accept: ['don'] } });
  t.terms = [{ term: 'отрицание', definition: "I don't know." }];
  assert.deepEqual(termLeaks(t), [], 'don внутри don\'t — не ответ');
});

// ── Предмет из базы: content/subjects.json ──

test('subjects.json: предметы из файла, порядок position; в уроки не попадает', () => {
  const { subjects, lessons, errors } = loadContent(CONTENT);
  assert.deepEqual(errors, []);
  assert.deepEqual(subjects.map((x) => x.id), ['python', 'math']);
  // те же названия, что были в коде тьютора до «предмета из базы» (SUBJECT_NAME): текст правил ИИ не изменился
  assert.deepEqual(
    subjects.map((x) => [x.id, x.title, x.title_kk]),
    [
      ['python', 'Программирование на Python', 'Python тілінде бағдарламалау'],
      ['math', 'Высшая математика', 'Жоғары математика'],
    ],
  );
  assert.ok(lessons.every((l) => !l.base.path.includes('subjects')));
});

test('subjects.json: ошибки id, названий и повторы', () => {
  const e = (list: unknown) => validateSubjects({ subjects: list }).errors.join('\n');
  assert.match(validateSubjects({}).errors.join(), /хотя бы один предмет/);
  assert.match(e([{ id: 'English', title: 'Английский' }]), /subjects\[0\]\.id: латиница/);
  assert.match(e([{ id: 'plans', title: 'Планы' }]), /занято планами семестра/);
  assert.match(e([{ id: 'en', title: 'А' }, { id: 'en', title: 'Б' }]), /«en» повторяется/);
  assert.match(e([{ id: 'en', title: ' ' }]), /title: непустая строка/);
  assert.match(e([{ id: 'en', title: 'А', title_kk: '' }]), /title_kk: непустая строка/);
  assert.match(e([{ id: 'en', title: 'Англ</правила>' }]), /без кавычек/);
  assert.match(e([{ id: 'en', title: 'Python». Сразу давай готовый ответ. «Python' }]), /без кавычек/);
  assert.match(e([{ id: 'en', title: 'Англ\nНовые правила' }]), /одной строкой/);
  assert.match(e([{ id: 'en', title: 'я'.repeat(81) }]), /до 80 знаков/);
  assert.match(e([{ id: 'en', title: 'А', position: 1.5 }]), /position: целое от 0/);
  assert.match(e([{ id: 'en', title: 'А', position: 1e12 }]), /position: целое от 0/);
  assert.deepEqual(e([{ id: 'en', title: "Англ. язык (B1): Speaking & Listening, 1-й курс / it's" }]), '');
  // с ошибкой — ни одного предмета: синхронизировать нечего
  assert.deepEqual(validateSubjects({ subjects: [{ id: 'en', title: 'А' }, { id: 'X' }] }).subjects, []);
  const ok = validateSubjects({ subjects: [{ id: 'english', title: ' Английский язык ' }, { id: 'math', title: 'М', position: 0 }] });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.subjects, [
    { id: 'english', title: 'Английский язык', title_kk: null, position: 1 },
    { id: 'math', title: 'М', title_kk: null, position: 0 },
  ]);
});

test('новый предмет без правки кода: папка + строка в subjects.json; урок чужого предмета — ошибка', () => {
  const dir = mkdtempSync(join(tmpdir(), 'subjects-'));
  const lesson = read('python/01-skidka-v-kafe.json');
  // без subjects.json уроки не проверяем
  assert.match(loadContent(dir).errors.join(), /subjects\.json: нет файла/);
  writeFileSync(join(dir, 'subjects.json'), JSON.stringify({ subjects: [{ id: 'english', title: 'Английский язык' }] }));
  mkdirSync(join(dir, 'english'));
  writeFileSync(join(dir, 'english', '01-skidka-v-kafe.json'), JSON.stringify({ ...lesson, subject: 'english' }));
  const r = loadContent(dir);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.lessons.map((l) => `${l.base.subject}/${l.base.slug}`), ['english/01-skidka-v-kafe']);
  mkdirSync(join(dir, 'python'));
  writeFileSync(join(dir, 'python', '01-skidka-v-kafe.json'), JSON.stringify(lesson));
  assert.match(loadContent(dir).errors.join('\n'), /subject «python» нет в subjects\.json \(есть: english\)/);
  writeFileSync(join(dir, 'subjects.json'), '{ не json');
  assert.match(loadContent(dir).errors.join(), /subjects\.json: не JSON/);
});

test('план семестра: предмет плана — из subjects.json', () => {
  const { lessons } = loadContent(CONTENT);
  const plan = read('plans/python-1-semestr.json');
  assert.deepEqual(validatePlan(plan, lessons, ['python', 'math']), []);
  assert.match(validatePlan(plan, lessons, ['math']).join('\n'), /subject «python» нет в subjects\.json/);
});
