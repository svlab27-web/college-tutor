// Уроки для браузера и проверка ответа — без базы, чтобы покрыть тестами (docs/api.md, п. 2).
//
// В базе урок лежит целиком, вместе с эталонами (001: lessons.content). Наружу — только то,
// что видит студент: белый список полей ниже. Эталоны (expected, number_part.expected),
// решения, варианты самостоятельной задачи и шаблоны частых ошибок остаются на сервере.
// Минимум к показу 16.10: подсказки идут в уроке целиком (лестницу держит фронт);
// checks и free_input (код, формулы) — только после верного ответа на шаг, free_input без
// solution, проверяется в браузере и в прогресс не идёт.

import { checkPersonal, isPersonal, PersonalBad, publicPersonal } from './personal';
import { createHash } from 'node:crypto';
import { embedPart, partOf, partSources, videoEmbed, videoUrl } from './video';

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] | undefined =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : undefined;

export type Lang = 'ru' | 'kk';

export interface NumberExpected {
  value: number;
  tolerance: number;
}

export interface Step {
  id: string;
  title: string;
  prompt: string;
  answer_type: string;
  independent?: boolean;
  options?: string[];
  expected?: unknown;
  hints?: string[];
  number_part?: { label: string; expected: NumberExpected };
  variants?: Obj[];
  common_mistakes?: { pattern: string; feedback: string }[];
  [key: string]: unknown;
}

export function stepsOf(content: Obj): Step[] {
  return (Array.isArray(content.steps) ? content.steps : []) as Step[];
}

// ── Вариант самостоятельной задачи ───────────────────────────
// 0 — основной текст шага, 1…n — variants. Выбирает сервер: один и тот же студент в одном
// уроке всегда получает один вариант (иначе можно было бы «перебрать» варианты).
export function variantIndex(seed: string, lessonId: string, step: Step): number {
  const count = 1 + (Array.isArray(step.variants) ? step.variants.length : 0);
  if (!step.independent || count === 1) return 0;
  const h = createHash('sha256').update(`${seed}:${lessonId}:${step.id}`).digest();
  return h.readUInt32BE(0) % count;
}

function variantOf(step: Step, index: number): Obj | null {
  return index > 0 && Array.isArray(step.variants) && isObj(step.variants[index - 1])
    ? (step.variants[index - 1] as Obj)
    : null;
}

// ── Урок для браузера ────────────────────────────────────────
// terms — термины с определениями педагога: студент видит их у «Что значит …?» (docs/ai-dialog.md, разд. 2а)
// levels_note — из чего уровни урока, строка под «≈ N мин» в шапке карты (эксперт)
// intro, brik, win — курс чтения: «Знакомство» перед первым уроком, Брик в шагах урока, итог медали {sounds, say, shaky?} (scripts/lessons.ts, readLessonErrors)
const LESSON_FIELDS = ['subject', 'slug', 'title', 'skill', 'minutes', 'levels_note', 'week', 'order', 'story', 'material', 'terms', 'intro', 'brik', 'win'] as const;
// lab — лаборатория шага (content/lesson.schema.json): только входные значения и формула, ответов в ней нет
// game: 'luk' — A14: шаг выбора показывается мишенями «Лука» (эксперт); подряд идущие — один уровень на карте
// result_label — подпись ответа open в «Ваш результат в тетради» на финале (эксперт); без неё — title шага
// stage_short — короткая подпись этапа под платформой карты урока (эксперт); без неё — название этапа
// wrong — курс чтения, «Лук» «Прав ли персонаж?»: английские слова, которые персонаж прочитал неверно, на экране красным (ответа не выдают)
// intro, followup, scores — у личного вопроса (open): вступление Тьютора, уточнение автора, «Ваши баллы» (docs/ai-ask.md)
const STEP_FIELDS = ['id', 'title', 'prompt', 'code', 'answer_type', 'options', 'hints', 'simple', 'independent', 'lab', 'game', 'stage', 'stage_short', 'result_label', 'intro', 'followup', 'scores', 'read', 'say', 'wrong'] as const;
const FREE_INPUT_FIELDS = ['prompt', 'answer_type', 'starter_code', 'tests', 'expected', 'label'] as const;

function pick(source: Obj, fields: readonly string[]): Obj {
  const out: Obj = {};
  for (const f of fields) if (source[f] !== undefined) out[f] = source[f];
  return out;
}

// Только после верного ответа на шаг: таблица проверки (checks) и задания «напиши код» (free_input).
// И то и другое выдаёт ответ шага: checks 999→999, 1000→900 однозначно дают «>», эталон free_input
// в математике s1 — ровно верная формула. Браузер проверяет free_input сам, но уже после того,
// как шаг засчитан. В самостоятельной free_input не отдаём вовсе (математика s4: эталон 450 —
// тот же ответ, что и у задачи). why у выстрела «Лука» («почему ответ верный») называет верный ответ;
// hit — номер мишени, в которую участник уже попал (выстрел пройден, ответ ему известен).
export function afterSolved(step: Step, variant = 0): Obj {
  const out: Obj = {};
  if (Array.isArray(step.checks)) out.checks = step.checks;
  if (step.game === 'luk' && typeof step.why === 'string' && step.why.trim()) out.why = step.why;
  // «Лук», пройденный выстрел (план 07.12, п. 18): мишень, в которую попали, — и при возврате на шаг в другой день
  if (step.game === 'luk' && step.answer_type === 'choice') {
    const v = variantOf(step, variant), hit = v && v.expected !== undefined ? v.expected : step.expected;
    if (Number.isInteger(hit)) out.hit = hit;
  }
  if (Array.isArray(step.free_input) && !step.independent) {
    out.free_input = step.free_input.filter(isObj).map((f) => pick(f, FREE_INPUT_FIELDS));
  }
  return out;
}

// длительность ролика в секундах (video.duration): «Видео 1:20» в карточке уровня эксперта
export const durationOf = (d: unknown): number | null => (typeof d === 'number' && Number.isFinite(d) && d > 0 ? d : null);

export function publicStep(step: Step, variant: number, solved = false): Obj {
  const out = pick(step, STEP_FIELDS);
  if (step.independent) delete out.lab; // в самостоятельной лаборатория подсказала бы ответ (lessons:check её и не пропустит)
  const v = variantOf(step, variant);
  if (v) {
    if (typeof v.prompt === 'string') out.prompt = v.prompt;
    if (strings(v.options)) out.options = v.options;
  }
  const np = (v && isObj(v.number_part) ? v.number_part : step.number_part) as Obj | undefined;
  if (isObj(np) && typeof np.label === 'string') out.number_part = { label: np.label };
  if (step.answer_type === 'video' && isObj(step.video)) {
    // плеер собирает сервер (api/_lib/video.ts): браузер не разбирает ссылку сам и не вставляет в iframe что попало
    const v = step.video;
    const part = partOf(v.part);
    out.video = {
      ...embedPart(videoEmbed(v.url), part),
      url: videoUrl(v.url)?.href ?? null, // разобранная ссылка: «HTTPS://…» браузер принял бы за не-https
      ...(Number.isInteger(v.minutes) ? { minutes: v.minutes } : {}),
      ...(durationOf(v.duration) ? { duration: v.duration } : {}),
      transcript: typeof v.transcript === 'string' ? v.transcript : '',
      ...(part ? { part } : {}),
    };
  }
  if (isPersonal(step.answer_type)) Object.assign(out, publicPersonal(step)); // A15б: критерии, вопросы самопроверки — тексты автора
  return solved ? { ...out, ...afterSolved(step, variant) } : out;
}

export function publicLesson(content: Obj, variantFor: (step: Step) => number, solved: Set<string> = new Set()): Obj {
  const steps = stepsOf(content);
  const medal = lessonMedal(content);
  return {
    ...pick(content, LESSON_FIELDS),
    ...(medal ? { medal } : {}),
    steps: inheritVideo(steps, steps.map((s) => publicStep(s, variantFor(s), solved.has(s.id)))),
  };
}

// A13: часть видео без своей ссылки играет ролик ближайшей части выше, у которой он указан (partSources в video.ts):
// автор указывает ролик один раз. Своя ссылка у части есть — играет её. Файл, загруженный автором, подставляет
// applyFiles (lessonFiles.ts) тем же правилом.
export const videoSources = (steps: Step[]): number[] => partSources(steps, (v) => 'url' in v);
function inheritVideo(steps: Step[], out: Obj[]): Obj[] {
  const src = videoSources(steps);
  return out.map((o, i) => {
    const mv = src[i] >= 0 && isObj(out[src[i]].video) ? (out[src[i]].video as Obj) : null;
    if (!mv || !mv.url || !isObj(o.video)) return o;
    const part = partOf((o.video as Obj).part);
    return { ...o, video: { ...o.video, ...embedPart(videoEmbed(mv.url), part), url: mv.url, inherited: true } };
  });
}

// ── Числа в ответе ───────────────────────────────────────────
// Как в прототипе (app/index.html, number), строже: пробелы и неразрывные пробелы, типографский
// минус, единицы (₸, тг, м², кв.м, мм, см, м) — только в конце строки. Решение Светланы 16.10:
// запятая — всегда десятичный знак («1,5» → 1.5, «0,125» → 0.125, «1,500» → 1.5); тысячи — только
// пробелами («1 700», «1 000,5»). Две запятые или запятая вместе с точкой — не число.
const num = (x: string): number[] => {
  if (x === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(x)) return [];
  const n = Number(x);
  return Number.isFinite(n) ? [n] : [];
};

export function parseNumbers(raw: unknown): number[] {
  if (typeof raw === 'number') return Number.isFinite(raw) ? [raw] : [];
  if (typeof raw !== 'string' || raw.length > 40) return [];
  const x = raw
    .replace(/[\s  ]/g, '')
    .replace(/[−–]/g, '-')
    .replace(/(₸|тг\.?|кв\.?м|м\^?2|м²|мм|см|м)$/i, '');
  if ((x.match(/,/g) ?? []).length > 1 || (x.includes(',') && x.includes('.'))) return [];
  return num(x.replace(',', '.'));
}

// Число из ответа; NaN — не число
export function parseNumber(raw: unknown): number {
  return parseNumbers(raw)[0] ?? NaN;
}

// ── Ответ словом / фразой (answer_type text) ──
// expected: { accept: ["an apple", "one apple"], case?: false, punct?: false }. Правила «что считать ответом»
// (согласовано с Эльвирой 03.12): не важны регистр (и ё / е), лишние пробелы, знаки по краям и вид апострофа / кавычек.
// case: true — регистр важен; punct: true — знаки по краям тоже. Опечатки не прощаем; артикли, сокращения, синонимы —
// педагог перечисляет в accept. common_mistakes.pattern сравниваем так же, после нормализации.
export interface TextExpected {
  accept: string[];
  case?: boolean;
  punct?: boolean;
}

export const OPEN_ANSWER_MAX = 1000; // личный вопрос (open) — как ASK_ANSWER_MAX в ask.ts
export const TEXT_ANSWER_MAX = 200; // знаков в ответе студента; длиннее — не ответ словом
const EDGE = /^[\s.,!?;:…"()[\]{}]+|[\s.,!?;:…"()[\]{}]+$/gu;

export function normalizeText(raw: string, o: { case?: boolean; punct?: boolean } = {}): string {
  let t = raw
    .replace(/[\u200B-\u200D\u00AD\uFEFF]/g, '') // невидимые: нулевой ширины, мягкий перенос — до NFC
    .normalize('NFC')
    .replace(/[\u2018\u2019\u201B\u02BC\u02B9\u0060\u00B4\u2032]/g, "'") // ’ ‘ ʼ ` ´ ′ → '
    .replace(/[«»\u201C\u201D\u201E\u201F\u2033]/g, '"') // « » “ ” „ ″ → "
    .replace(/[\u2010-\u2013]/g, '-') // дефисы и короткое тире → -
    .replace(/ё/g, 'е')
    .replace(/Ё/g, 'Е')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/ (?=[.,!?;:…])/g, ''); // «yes , i do» = «yes, i do»
  if (!o.punct) {
    // знаки по краям и одиночные кавычки, обнимающие весь ответ ('an apple'), — до неподвижной точки (идемпотентно)
    for (let prev = ''; prev !== t; ) {
      prev = t;
      t = t.replace(EDGE, '');
      if (t.length > 2 && t.startsWith("'") && t.endsWith("'")) t = t.slice(1, -1);
    }
  }
  if (!o.case) t = t.toLowerCase();
  // е + лишний U+0308 после замены ё снова склеился бы в ё — ещё раз NFC и ё → е (повторная нормализация ничего не меняет)
  return t.normalize('NFC').replace(/ё/g, 'е').replace(/Ё/g, 'Е');
}

/** Слово из латинских и кириллических букв сразу («an аpple» с русской «а») — на экране не отличить от верного. */
export function mixedScripts(s: string): boolean {
  return s.split(/[\s'-]+/).some((w) => /\p{Script=Latin}/u.test(w) && /\p{Script=Cyrillic}/u.test(w));
}

export function textExpected(v: unknown): TextExpected | null {
  if (!isObj(v)) return null;
  const accept = strings(v.accept);
  if (!accept || !accept.length) return null;
  return { accept, case: v.case === true, punct: v.punct === true };
}

function numberExpected(v: unknown): NumberExpected | null {
  return isObj(v) && typeof v.value === 'number' && typeof v.tolerance === 'number'
    ? { value: v.value, tolerance: v.tolerance }
    : null;
}

// Засчитываем, если в допуск попало любое прочтение числа (см. parseNumbers)
const close = (ns: number[], e: NumberExpected) => ns.some((n) => Math.abs(n - e.value) <= e.tolerance + 1e-9);

// ── Проверка ответа ──────────────────────────────────────────
const TEXT = {
  ru: {
    correct: 'Верно!',
    wrong: 'Пока не так. Возьмите подсказку — готовый ответ не дадим.',
    wrongIndependent: 'Пока не так. Вернитесь к материалам урока и попробуйте ещё раз.',
    // A14 «Лук»: подсказка уже на экране, кнопки «Подсказка» нет
    wrongLuk: 'Мимо. Прочитайте подсказку и стреляйте ещё раз.',
    notNumber: 'Введите число — например, 1700.',
    notText: 'Введите ответ словом или фразой.',
    mixed: 'В ответе смешаны русские и латинские буквы — проверьте раскладку клавиатуры.',
    hidden: 'Ответ принят. Самостоятельную проверим, когда включится сохранение прогресса.',
    watched: 'Отмечено: видео просмотрено.',
    open: 'Записали ваш ответ.',
  },
  kk: {
    correct: 'Дұрыс!',
    wrong: 'Әзірге дұрыс емес. Кеңесті алыңыз — дайын жауап берілмейді.',
    wrongIndependent: 'Әзірге дұрыс емес. Сабақ материалын қайта қарап, тағы байқап көріңіз.',
    wrongLuk: 'Тимеді. Кеңесті оқып, қайта атыңыз.',
    notNumber: 'Санды енгізіңіз — мысалы, 1700.',
    notText: 'Жауапты сөзбен немесе сөз тіркесімен енгізіңіз.',
    mixed: 'Жауапта орыс және латын әріптері араласып кеткен — пернетақта тілін тексеріңіз.',
    hidden: 'Жауап қабылданды. Өзіндік тапсырманы прогресс сақтала бастағанда тексереміз.',
    watched: 'Белгіленді: бейне қаралды.',
    open: 'Жауабыңыз жазылды.',
  },
};

export function hiddenFeedback(lang: Lang): string {
  return TEXT[lang].hidden;
}

export class BadAnswer extends Error {}
export class BrowserCheck extends Error {}

export interface CheckResult {
  correct: boolean;
  parts?: Record<string, boolean>;
  feedback: string;
  stored: Obj; // что пишем в attempts.answer — только нужные поля, не тело запроса целиком
  /**
   * Только для сервера (клиенту не отдаём): ответ словом целиком, до обрезки до 100 знаков, — по нему фильтр личных
   * данных решает, хранить ли ответ (обрезка могла бы отрезать хвост телефона или ИИН); lessonText — ответ совпал
   * с текстом педагога (accept или частая ошибка) по тем же флагам, что и проверка. Ревью #103.
   */
  typed?: { full: string; lessonText: boolean };
}

const clip = (v: unknown) => (typeof v === 'number' ? v : String(v ?? '').slice(0, 40));

function choiceIndex(raw: unknown, options: number): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw >= options) {
    throw new BadAnswer('choice');
  }
  return raw;
}

// Разбор педагога для текстового ответа: шаблон common_mistakes после той же нормализации, что и ответ
export function textMistake(step: Step, normalized: string, e: TextExpected): string | undefined {
  return (Array.isArray(step.common_mistakes) ? step.common_mistakes : []).find(
    (m) => isObj(m) && typeof m.pattern === 'string' && typeof m.feedback === 'string' && normalizeText(m.pattern, e) === normalized,
  )?.feedback;
}

/** Нормализованный ответ словом — текст педагога (верный ответ или частая ошибка тренировочного шага), не ввод студента. */
export function isLessonText(step: Step, normalized: string): boolean {
  const e = textExpected(step.expected);
  if (!e || !normalized) return false;
  return e.accept.some((a) => normalizeText(a, e) === normalized) || textMistake(step, normalized, e) !== undefined;
}

function mistake(step: Step, key: string): string | undefined {
  return (Array.isArray(step.common_mistakes) ? step.common_mistakes : []).find(
    (m) => isObj(m) && m.pattern === key && typeof m.feedback === 'string',
  )?.feedback;
}

// answer: choice — индекс; number — строка или число; choice + number_part — { choice, number };
// number + number_part — { number, part }; text — строка (до TEXT_ANSWER_MAX знаков);
// video — { watched: true }: ответа у видео нет, засчитываем отметку «посмотрел».
export function checkAnswer(step: Step, variant: number, answer: unknown, lang: Lang): CheckResult {
  const t = TEXT[lang];
  const v = variantOf(step, variant);
  const wrong = step.independent ? t.wrongIndependent : step.game === 'luk' ? t.wrongLuk : t.wrong;
  const np = (v && isObj(v.number_part) ? v.number_part : step.number_part) as Obj | undefined;
  const npExpected = isObj(np) ? numberExpected(np.expected) : null;

  if (step.answer_type === 'choice') {
    const options = strings(v?.options) ?? step.options ?? [];
    const expected = v && v.expected !== undefined ? v.expected : step.expected;
    if (npExpected) {
      if (!isObj(answer)) throw new BadAnswer('choice+number');
      const index = choiceIndex(answer.choice, options.length);
      const choice = index === expected;
      const n = parseNumbers(answer.number);
      const number = close(n, npExpected);
      const correct = choice && number;
      const feedback = correct
        ? t.correct
        : (!choice && mistake(step, String(index))) || (!n.length ? t.notNumber : wrong);
      return { correct, parts: { choice, number }, feedback, stored: { choice: index, number: clip(answer.number) } };
    }
    const index = choiceIndex(answer, options.length);
    const correct = index === expected;
    return { correct, feedback: correct ? t.correct : mistake(step, String(index)) ?? wrong, stored: { choice: index } };
  }

  if (step.answer_type === 'number') {
    const expected = numberExpected(v && v.expected !== undefined ? v.expected : step.expected);
    if (!expected) throw new BrowserCheck(step.answer_type);
    if (npExpected) {
      if (!isObj(answer)) throw new BadAnswer('number+part');
      const n = parseNumbers(answer.number);
      const p = parseNumbers(answer.part);
      const number = close(n, expected);
      const part = close(p, npExpected);
      const correct = number && part;
      const feedback = correct
        ? t.correct
        : !n.length || !p.length
          ? t.notNumber
          : (!number && mistake(step, String(n[0]))) || wrong;
      return { correct, parts: { number, part }, feedback, stored: { number: clip(answer.number), part: clip(answer.part) } };
    }
    const n = parseNumbers(answer);
    const stored = { number: clip(answer) };
    if (!n.length) return { correct: false, feedback: t.notNumber, stored };
    const correct = close(n, expected);
    return { correct, feedback: correct ? t.correct : mistake(step, String(n[0])) ?? wrong, stored };
  }

  if (step.answer_type === 'text') {
    const expected = textExpected(v && v.expected !== undefined ? v.expected : step.expected);
    if (!expected) throw new BrowserCheck(step.answer_type);
    if (typeof answer !== 'string' || answer.length > TEXT_ANSWER_MAX * 2 || Array.from(answer).length > TEXT_ANSWER_MAX) {
      throw new BadAnswer('text');
    }
    const norm = normalizeText(answer, expected);
    // в attempts — нормализованный ответ (по нему отчёт ищет одинаковые ошибки), до 100 знаков
    const stored = { text: Array.from(norm).slice(0, 100).join('') };
    if (!norm) return { correct: false, feedback: t.notText, stored };
    const correct = expected.accept.some((a) => normalizeText(a, expected) === norm);
    const known = correct ? undefined : textMistake(step, norm, expected);
    const feedback = correct ? t.correct : (known ?? (mixedScripts(norm) ? t.mixed : wrong));
    return { correct, feedback, stored, typed: { full: norm, lessonText: correct || known !== undefined } };
  }

  if (step.answer_type === 'video') {
    if (!isObj(answer) || answer.watched !== true || Object.keys(answer).length !== 1) throw new BadAnswer('video');
    return { correct: true, feedback: t.watched, stored: { watched: true } };
  }

  // read — «Прочитайте вслух» / «Самодиктант» (курс чтения): серия карточек, участник сам отмечает
  // «прочитал верно» или «ошибся» по каждой; ответ — { ok: [true, false, …] } по числу карточек. Верного ответа нет:
  // шаг засчитан, отметки — для счётчика ошибок и списка трудных слов
  if (step.answer_type === 'read') {
    const n = isObj(step.read) && Array.isArray(step.read.items) ? step.read.items.length : 0;
    if (!isObj(answer) || !Array.isArray(answer.ok) || answer.ok.length !== n || !answer.ok.every((x) => typeof x === 'boolean')) throw new BadAnswer('read');
    // Урок «Что далось вам сложнее всего» и повтор в начале следующего урока (ревью Эльвиры к #181): серия только из трудных
    // карточек. ok — отметки всего шага (не читанные в серии — из прошлой серии), only — номера карточек, которые читали сейчас.
    // «Трудное» в кабинете (hardOf) считает ошибки только по ним, иначе старая ошибка засчиталась бы второй раз
    if (answer.only === undefined) return { correct: true, feedback: t.open, stored: { ok: answer.ok } };
    const only = answer.only;
    if (!Array.isArray(only) || !only.length || !only.every((j) => Number.isInteger(j) && j >= 0 && j < n) || new Set(only).size !== only.length) throw new BadAnswer('read');
    return { correct: true, feedback: t.open, stored: { ok: answer.ok, only } };
  }

  // open — личный вопрос (A10, docs/ai-ask.md): верного ответа нет, ответ участника — строка тетради. Так шаг проходят
  // без ИИ (тьютор выключен, нет ключа); с ИИ — POST /api/tutor mode ask, он пишет попытку сам.
  if (step.answer_type === 'open') {
    if (typeof answer !== 'string' || answer.length > OPEN_ANSWER_MAX * 2 || Array.from(answer).length > OPEN_ANSWER_MAX) throw new BadAnswer('open');
    const text = answer.replace(/\s+/g, ' ').trim();
    if (!text) throw new BadAnswer('open'); // пустой ответ — не попытка: не портит «с первой попытки» и медаль
    return { correct: true, feedback: t.open, stored: { text }, typed: { full: text, lessonText: false } };
  }

  // A15б: личные задания (темы, оценка, пьедестал) — верного ответа нет, сервер проверяет только форму (api/_lib/personal.ts)
  if (isPersonal(step.answer_type)) {
    let r: ReturnType<typeof checkPersonal>;
    try {
      r = checkPersonal(step, answer, lang);
    } catch (e) {
      if (e instanceof PersonalBad) throw new BadAnswer(String(step.answer_type));
      throw e;
    }
    return { correct: true, feedback: t.open, stored: r.stored as Obj, typed: { full: r.full, lessonText: false } };
  }

  // formula / code — проверяет браузер (минимум к показу)
  throw new BrowserCheck(step.answer_type);
}

// ── Прогресс по урокам ───────────────────────────────────────
export interface IndependentFacts {
  solved: boolean;
  first_try: boolean | null; // null — ещё не пробовал
}

export interface LessonProgress {
  lesson_id: string;
  steps_total: number;
  completed_steps: number;
  completed: string[];
  current_step: string | null;
  completed_at: string | null;
  independent: IndependentFacts;
  hints_used: number; // подсказок за урок: по каждому шагу — максимум открытых при ответе
  medal: Medal;
  stars: Record<string, StepStars>; // A11 «Проходка»: звёзды по шагам урока (id шага → 0…3)
}

// ── Звёзды шага (A11 «Проходка») ─────────────────────────────
// 3 — с первой попытки и без подсказок; 2 — с первой попытки, но с подсказкой;
// 1 — пройден не с первой попытки; 0 — ещё не пройден.
/** Курс чтения: последние отметки «Прочитал / Ошибся» по шагам read — { step_id: [true, false, …] } (attempts.answer.ok). */
export type ReadMarks = Record<string, boolean[]>;
/** С этого числа ошибок в тренировке (Drill) — совет повторить урок и «↻ Повторить» на карте курса (решение Светланы 10.12). */
export const REPEAT_AT = 3;
/**
 * Ошибки урока чтения: сумма «Ошибся» в счётных шагах (read.count, Drill) по последним отметкам.
 * null — счётных шагов нет или какой-то ещё не пройден целиком (отметок нет или их число не совпадает с карточками).
 */
export function drillMisses(steps: Step[], marks: ReadMarks): number | null {
  const cs = steps.filter((s) => s.answer_type === 'read' && isObj(s.read) && s.read.count === true);
  let m = 0;
  for (const s of cs) {
    const n = Array.isArray((s.read as Obj).items) ? ((s.read as Obj).items as unknown[]).length : 0, ok = marks[s.id];
    if (!Array.isArray(ok) || ok.length !== n) return null;
    m += ok.filter((v) => v === false).length;
  }
  return cs.length ? m : null;
}

export type StepStars = 0 | 1 | 2 | 3;

// ── A16: уровни карты урока для кабинета — та же группировка, что levels() в app/learn.js ──
// Подряд идущие шаги «Лука» — один уровень; остальные шаги — уровень на шаг. kind — для блока «Материалы урока».
export type LevelKind = 'video' | 'luk' | 'independent' | 'task';
export interface Level {
  title: string | null; // у «Лука» null: кабинет пишет «Лук: N вопросов»
  kind: LevelKind;
  steps: string[];
  has_video?: boolean; // у видео: есть ли ссылка в самом файле урока (E2a: иначе ждём загрузку автора)
  part?: [number, number]; // A13: часть общего ролика, секунды
  inherits?: string; // A13: своего видео нет — id шага части, чей ролик играет (кабинет не просит загрузку)
  stage?: string; // этап карты: подряд идущие уровни с одним stage кабинет показывает одной остановкой (как участнику)
}
export function levelsOf(steps: Step[]): Level[] {
  const out: Level[] = [];
  const src = videoSources(steps);
  steps.forEach((s, i) => {
    const part = s.answer_type === 'video' && isObj(s.video) ? partOf(s.video.part) : null;
    const from = src[i] >= 0 ? steps[src[i]] : null;
    const prev = out[out.length - 1];
    if (s.game === 'luk' && prev?.kind === 'luk') prev.steps.push(s.id);
    else
      out.push({
        title: s.game === 'luk' ? null : typeof s.title === 'string' ? s.title : null,
        kind: s.game === 'luk' ? 'luk' : s.answer_type === 'video' ? 'video' : s.independent ? 'independent' : 'task',
        steps: [s.id],
        ...(typeof s.stage === 'string' && s.stage.trim() ? { stage: s.stage } : {}),
        ...(s.answer_type === 'video'
          ? { has_video: Boolean(isObj(s.video) && videoUrl(from && isObj(from.video) ? from.video.url : s.video.url)), ...(part ? { part } : {}), ...(from ? { inherits: from.id } : {}) }
          : {}),
      });
  });
  return out;
}

export function starsOf(f: { solved: boolean; firstCorrect: boolean | null; hints: number }): StepStars {
  if (!f.solved) return 0;
  if (f.firstCorrect !== true) return 1;
  return f.hints > 0 ? 2 : 3;
}

// ── Значок урока (геймификация) ──────────────────────────────
// gold   — урок пройден, все шаги с первой попытки и без подсказок;
// silver — пройден, самостоятельная решена с первой попытки;
// bronze — пройден. Пока урок не пройден — null.
export type Medal = 'gold' | 'silver' | 'bronze' | null;

export function medalOf(f: { completed: boolean; allFirstTry: boolean; hints: number; independentFirstTry: boolean | null }): Medal {
  if (!f.completed) return null;
  if (f.allFirstTry && f.hints === 0) return 'gold';
  if (f.independentFirstTry) return 'silver';
  return 'bronze';
}

// Медаль урока у эксперта (поле урока medal, только expert): одна на урок, за пройденный урок, как в закрытой v2.
// Название и значок — из файла урока (тексты курса в коде не держим); золота, серебра и бронзы у эксперта нет.
// Без поля участник видит общий запасной вариант («Урок пройден» 🏅) — его держит браузер.
export interface LessonMedal {
  title: string;
  icon: string;
}
export function lessonMedal(content: Obj): LessonMedal | null {
  const m = content.medal;
  return isObj(m) && typeof m.title === 'string' && m.title.trim() && typeof m.icon === 'string' && m.icon.trim()
    ? { title: m.title, icon: m.icon }
    : null;
}

// Достижение урока на экране «Награды» у эксперта (поле урока achievement, только expert; как SCREENS.awards в закрытой v2):
// { icon, title, tip } — за пройденный урок («Путь клиента» за Практику 2), с all: true — за весь курс («Мастер-класс»).
// Тексты — из файла урока; битое поле — без достижения.
export interface LessonAchievement {
  icon: string;
  title: string;
  tip: string;
  all?: true;
}
export function lessonAchievement(content: Obj): LessonAchievement | null {
  const a = content.achievement;
  if (!isObj(a)) return null;
  const ok = (v: unknown) => typeof v === 'string' && !!v.trim();
  if (!ok(a.icon) || !ok(a.title) || !ok(a.tip)) return null;
  return { icon: a.icon as string, title: a.title as string, tip: a.tip as string, ...(a.all === true ? { all: true as const } : {}) };
}

// Серии «Лука» урока: подряд идущие выстрелы (game: luk) — один уровень, как levels() в приложении (lessons:check не даёт
// этапу разделить серию). Для достижения «Точно в цель»: серия сбита вся с первого выстрела.
export function lukSeries(steps: Step[]): string[][] {
  const out: string[][] = [];
  steps.forEach((s, i) => {
    if (s.game !== 'luk') return;
    if (i > 0 && steps[i - 1].game === 'luk') out[out.length - 1].push(s.id);
    else out.push([s.id]);
  });
  return out;
}

// ── Серия дней подряд (по дате Казахстана — kzDate из profile.ts) ──
export { kzDate } from './profile';

// days — даты занятий YYYY-MM-DD; серия жива, если занимался сегодня или вчера
export function streakOf(days: string[], today: string): { streak_days: number; active_today: boolean } {
  const set = new Set(days);
  const prev = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const activeToday = set.has(today);
  let d = activeToday ? today : prev(today);
  let n = 0;
  while (set.has(d)) {
    n++;
    d = prev(d);
  }
  return { streak_days: n, active_today: activeToday };
}

// Шаг пройден, когда на него есть верный ответ. Текущий — первый непройденный по порядку урока.
export function summarize(steps: Step[], solvedIds: Set<string>): { completed: string[]; current: string | null } {
  const completed = steps.filter((s) => solvedIds.has(s.id)).map((s) => s.id);
  const current = steps.find((s) => !solvedIds.has(s.id))?.id ?? null;
  return { completed, current };
}
