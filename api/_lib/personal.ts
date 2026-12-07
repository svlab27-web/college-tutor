// A15б: личные задания урока без верного ответа — «Мои темы», «Оценка тем», «Пьедестал» (как в закрытой версии Практики 1).
// Слова (критерии, вопросы самопроверки) — из файла урока: у каждого автора свои. Ответ участника — строка тетради:
// сервер проверяет только форму (сколько тем, баллы в пределах), «верно» всегда, как у open.
//
//   topics:  "topics": { "min": 3, "max": 5, "placeholder"?: "Например: …" }        ответ: ["тема", …]
//   score:   "score":  { "from"?: "<id шага topics>", "criteria": ["…", …], "short"?: ["…"], "min": 1, "max": 10,
//                        "title"?: "…", "show_sum"?: false }
//            с from — ответ: [{ "topic": "тема", "values": [1…10, …] }, …] — по каждой теме, баллы по каждому критерию;
//            без from — самооценка одной строкой: [{ "values": [1…10, …] }]
//            title — подпись над критериями (иначе «Оценка · тема k из n»), show_sum: false — без суммы баллов
//   podium:  "podium": { "from"?: "<id шага score>", "questions": ["…", …],
//                        "title"?: "…", "yes"?: "…", "no"?: "…", "on_no"?: "…", "back"?: "<id шага выше>" }
//            с from — пьедестал тем, ответ: { "topic": "тема" } (участник ответил «да» на все вопросы);
//            без from — самопроверка без тем, ответ: { "done": true }
//            хоть одно «нет» — на сервер не уходит: текст on_no (иначе общий), назад к оценке или к шагу back

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStr = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;

export const PERSONAL_TYPES = ['topics', 'score', 'podium'] as const;
export type PersonalType = (typeof PERSONAL_TYPES)[number];
export const isPersonal = (t: unknown): t is PersonalType => PERSONAL_TYPES.includes(t as PersonalType);

export const TOPIC_MAX = 80; // знаков в одной теме
export const TOPICS_LIMIT = 10; // больше тем не бывает (max в файле урока — не больше)
export const CRITERIA_LIMIT = 10; // самооценка по 10 блокам — 10 строк, кнопки баллов в одну строку каждая
export const CRITERION_MAX = 80;
export const SHORT_MAX = 14;
export const QUESTIONS_LIMIT = 8;
export const QUESTION_MAX = 300;
export const PLACEHOLDER_MAX = 120;
export const TITLE_MAX = 80; // подпись над критериями, заголовок самопроверки
export const BUTTON_MAX = 24; // свои слова на кнопках «да» / «нет»
export const ON_NO_MAX = 400; // что делать, если хоть одно «нет»
const SCORE_KEYS = ['from', 'criteria', 'short', 'min', 'max', 'title', 'show_sum'];
const PODIUM_KEYS = ['from', 'questions', 'title', 'yes', 'no', 'on_no', 'back'];
export const SCALE_SPAN = 10; // max − min: не больше 11 кнопок баллов на критерий (экран телефона)

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const key = (s: string) => clean(s).toLowerCase();

export interface TopicsCfg { min: number; max: number }
export interface ScoreCfg { from: string | null; criteria: string[]; min: number; max: number; title: string | null; showSum: boolean }
export interface PodiumCfg { from: string | null; questions: string[]; title: string | null; yes: string | null; no: string | null; onNo: string | null; back: string | string[] | null }

/** Необязательная строка настроек: нет поля — null; есть, но не строка или длиннее max — undefined (ошибка). */
function optStr(c: Obj, k: string, max: number): string | null | undefined {
  if (!(k in c)) return null;
  const v = c[k];
  return isStr(v) && v.length <= max ? v : undefined;
}

export function topicsCfg(s: Obj): TopicsCfg | null {
  const c = s.topics;
  if (!isObj(c)) return null;
  const min = c.min, max = c.max;
  if (!Number.isInteger(min) || !Number.isInteger(max) || (min as number) < 1 || (max as number) < (min as number) || (max as number) > TOPICS_LIMIT) return null;
  return { min: min as number, max: max as number };
}
export function scoreCfg(s: Obj): ScoreCfg | null {
  const c = s.score;
  if (!isObj(c) || ('from' in c && !isStr(c.from)) || !Array.isArray(c.criteria)) return null;
  const crit = c.criteria;
  if (crit.length < 1 || crit.length > CRITERIA_LIMIT || !crit.every((x) => isStr(x) && x.length <= CRITERION_MAX)) return null;
  const min = c.min, max = c.max;
  // 0 в приложении — «ещё не оценено», поэтому шкала с 1
  if (!Number.isInteger(min) || !Number.isInteger(max) || (min as number) < 1 || (max as number) <= (min as number) || (max as number) - (min as number) > SCALE_SPAN) return null;
  const title = optStr(c, 'title', TITLE_MAX);
  if (title === undefined || ('show_sum' in c && typeof c.show_sum !== 'boolean')) return null;
  return { from: isStr(c.from) ? c.from : null, criteria: crit as string[], min: min as number, max: max as number, title, showSum: c.show_sum !== false };
}
export function podiumCfg(s: Obj): PodiumCfg | null {
  const c = s.podium;
  if (!isObj(c) || ('from' in c && !isStr(c.from)) || !Array.isArray(c.questions)) return null;
  const q = c.questions;
  if (q.length < 1 || q.length > QUESTIONS_LIMIT || !q.every((x) => isStr(x) && x.length <= QUESTION_MAX)) return null;
  const title = optStr(c, 'title', TITLE_MAX), yes = optStr(c, 'yes', BUTTON_MAX), no = optStr(c, 'no', BUTTON_MAX);
  const onNo = optStr(c, 'on_no', ON_NO_MAX);
  // back — шаг, к которому ведёт «нет»: один на все вопросы или список, по шагу на каждый вопрос (п. 14 генпрогона 06.12)
  const back = Array.isArray(c.back) ? (c.back.length === q.length && c.back.every((x) => isStr(x) && x.length <= 200) ? (c.back as string[]) : undefined) : optStr(c, 'back', 200);
  if (title === undefined || yes === undefined || no === undefined || onNo === undefined || back === undefined) return null;
  return { from: isStr(c.from) ? c.from : null, questions: q as string[], title, yes, no, onNo, back };
}

/** Тема участника: непустая строка до TOPIC_MAX знаков после сжатия пробелов; иначе null. */
function topicOf(x: unknown): string | null {
  if (typeof x !== 'string' || x.length > TOPIC_MAX * 4) return null;
  const t = clean(x);
  return t && Array.from(t).length <= TOPIC_MAX ? t : null;
}

export class PersonalBad extends Error {}

const T = {
  ru: { pts: (n: number, max: number) => `${n} из ${max}`, chosen: (t: string) => `Выбрана тема «${t}»: на все вопросы самопроверки ответ «да».`, allYes: 'Самопроверка: на все вопросы ответ «да».' },
  kk: { pts: (n: number, max: number) => `${n} / ${max}`, chosen: (t: string) => `«${t}» тақырыбы таңдалды: өзін-өзі тексеру сұрақтарының бәріне «иә» деп жауап берілді.`, allYes: 'Өзін-өзі тексеру: барлық сұраққа «иә» деп жауап берілді.' },
};

/**
 * Проверить ответ на личное задание. Бросает PersonalBad, если форма неверна (400 bad_answer, попытка не пишется).
 * stored — что пишем в attempts.answer: поля для тетради + text (его видит Тьютор в контексте и фильтр личных данных).
 */
export function checkPersonal(step: Obj, answer: unknown, lang: 'ru' | 'kk'): { stored: Obj; full: string } {
  const t = T[lang];
  if (step.answer_type === 'topics') {
    const c = topicsCfg(step);
    if (!c || !Array.isArray(answer) || answer.length < c.min || answer.length > c.max) throw new PersonalBad('topics');
    const items = answer.map(topicOf);
    if (items.some((x) => x === null)) throw new PersonalBad('topics');
    if (new Set(items.map((x) => key(x as string))).size !== items.length) throw new PersonalBad('topics'); // одна тема дважды
    const list = items as string[];
    return { stored: { items: list, text: list.join('; ') }, full: list.join('\n') };
  }
  if (step.answer_type === 'score') {
    const c = scoreCfg(step);
    if (c && !c.from) {
      // самооценка без тем: одна строка баллов; в тексте для Тьютора — пункт и балл (короткие названия, если есть)
      if (!Array.isArray(answer) || answer.length !== 1 || !isObj(answer[0]) || Object.keys(answer[0]).some((k) => k !== 'values')) throw new PersonalBad('score');
      const v = answer[0].values;
      if (!Array.isArray(v) || v.length !== c.criteria.length || !v.every((x) => Number.isInteger(x) && (x as number) >= c.min && (x as number) <= c.max)) throw new PersonalBad('score');
      const values = v as number[], max = c.max * c.criteria.length;
      const sh = isObj(step.score) && Array.isArray(step.score.short) && step.score.short.length === c.criteria.length ? (step.score.short as string[]) : c.criteria;
      const sum = values.reduce((a, b) => a + b, 0);
      const text = values.map((x, i) => `${sh[i]}: ${t.pts(x, c.max)}`).join('; ') + (c.showSum ? `; Σ ${t.pts(sum, max)}` : '');
      return { stored: { rows: [{ values }], max, text }, full: '' };
    }
    if (!c || !Array.isArray(answer) || answer.length < 1 || answer.length > TOPICS_LIMIT) throw new PersonalBad('score');
    const seen = new Set<string>();
    const rows = answer.map((r) => {
      if (!isObj(r) || Object.keys(r).some((k) => k !== 'topic' && k !== 'values')) throw new PersonalBad('score');
      const topic = topicOf(r.topic);
      const v = r.values;
      if (!topic || seen.has(key(topic)) || !Array.isArray(v) || v.length !== c.criteria.length) throw new PersonalBad('score');
      if (!v.every((x) => Number.isInteger(x) && (x as number) >= c.min && (x as number) <= c.max)) throw new PersonalBad('score');
      seen.add(key(topic));
      const values = v as number[];
      return { topic, values, sum: values.reduce((a, b) => a + b, 0) };
    });
    const max = c.max * c.criteria.length;
    const sorted = [...rows].sort((a, b) => b.sum - a.sum);
    return {
      stored: { rows: rows.map((r) => ({ topic: r.topic, values: r.values })), max, text: sorted.map((r) => `${r.topic}: ${t.pts(r.sum, max)}`).join('; ') },
      full: rows.map((r) => r.topic).join('\n'),
    };
  }
  if (step.answer_type === 'podium') {
    const c = podiumCfg(step);
    if (c && !c.from) {
      // самопроверка без тем: «да» на все вопросы — запись в тетрадь; «нет» на сервер не уходит
      if (!isObj(answer) || Object.keys(answer).length !== 1 || answer.done !== true) throw new PersonalBad('podium');
      return { stored: { done: true, text: t.allYes }, full: '' };
    }
    if (!c || !isObj(answer) || Object.keys(answer).length !== 1) throw new PersonalBad('podium');
    const topic = topicOf(answer.topic);
    if (!topic) throw new PersonalBad('podium');
    return { stored: { topic, text: t.chosen(topic) }, full: topic };
  }
  throw new PersonalBad('type');
}

/** Для участника: настройки шага без лишнего (всё это — тексты автора, ответа в них нет). */
export function publicPersonal(step: Obj): Obj {
  if (step.answer_type === 'topics') {
    const c = topicsCfg(step);
    const ph = isObj(step.topics) && isStr(step.topics.placeholder) ? { placeholder: step.topics.placeholder } : {};
    return c ? { topics: { min: c.min, max: c.max, ...ph } } : {};
  }
  if (step.answer_type === 'score') {
    const c = scoreCfg(step);
    if (!c) return {};
    const sh = isObj(step.score) && Array.isArray(step.score.short) && step.score.short.length === c.criteria.length ? { short: step.score.short } : {};
    const opt = { ...(c.from ? { from: c.from } : {}), ...(c.title ? { title: c.title } : {}), ...(c.showSum ? {} : { show_sum: false }) };
    return { score: { ...opt, criteria: c.criteria, min: c.min, max: c.max, ...sh } };
  }
  if (step.answer_type === 'podium') {
    const c = podiumCfg(step);
    if (!c) return {};
    const opt: Obj = {};
    for (const [k, v] of [['from', c.from], ['title', c.title], ['yes', c.yes], ['no', c.no], ['on_no', c.onNo], ['back', c.back]] as const) if (v) opt[k] = v;
    return { podium: { ...opt, questions: c.questions } };
  }
  return {};
}

/** Тетрадь: из записанной попытки — только поля этого типа (без меток и служебного). */
export function notebookEntry(type: unknown, a: unknown): Obj | null {
  if (!isObj(a)) return null;
  if (type === 'topics' && Array.isArray(a.items) && a.items.every((x) => typeof x === 'string')) return { items: a.items };
  if (type === 'score' && Array.isArray(a.rows) && Number.isInteger(a.max)) return { rows: a.rows, max: a.max };
  if (type === 'podium' && typeof a.topic === 'string') return { topic: a.topic };
  if (type === 'podium' && a.done === true) return { done: true }; // самопроверка без тем
  return null;
}

/** lessons:check: настройки личных заданий и ссылки from (на шаг нужного типа выше по уроку). */
export function personalErrors(s: Obj, at: string, earlier: Obj[]): string[] {
  const e: string[] = [];
  const type = s.answer_type;
  for (const k of ['topics', 'score', 'podium'] as const) if (k in s && type !== k) e.push(`${at}.${k}: только у шага с answer_type ${k}`);
  if (!isPersonal(type)) return e;
  for (const k of ['expected', 'options', 'variants', 'number_part', 'common_mistakes', 'free_input', 'lab', 'tests', 'checks', 'video', 'ask']) {
    if (k in s) e.push(`${at}.${k}: у личного задания (${type}) этого поля нет`);
  }
  if (s.independent === true) e.push(`${at}.independent: личное задание не бывает самостоятельной задачей`);
  if ('game' in s) e.push(`${at}.game: личное задание не бывает «Луком»`);
  const from = (want: string) => {
    const c = s[type as string];
    const id = isObj(c) ? c.from : null;
    if (!isStr(id)) return;
    const src = earlier.find((x) => x.id === id);
    if (!src) e.push(`${at}.${type}.from: шаг «${id}» должен быть выше в уроке`);
    else if (src.answer_type !== want) e.push(`${at}.${type}.from: «${id}» — не шаг ${want}`);
  };
  if (type === 'topics') {
    if (!topicsCfg(s)) e.push(`${at}.topics: { min, max } — целые, 1 ≤ min ≤ max ≤ ${TOPICS_LIMIT}`);
    const ph = isObj(s.topics) ? s.topics.placeholder : undefined;
    if (ph !== undefined && (!isStr(ph) || ph.length > PLACEHOLDER_MAX)) e.push(`${at}.topics.placeholder: строка до ${PLACEHOLDER_MAX} знаков`);
  }
  if (type === 'score') {
    if (!scoreCfg(s)) e.push(`${at}.score: { from?, criteria (1–${CRITERIA_LIMIT} строк до ${CRITERION_MAX} знаков), min, max — целые, 1 ≤ min < max ≤ min + ${SCALE_SPAN}; title? до ${TITLE_MAX} знаков; show_sum? true/false }`);
    from('topics');
    if (isObj(s.score)) {
      for (const k of Object.keys(s.score)) if (!SCORE_KEYS.includes(k)) e.push(`${at}.score.${k}: неизвестное поле (есть ${SCORE_KEYS.join(', ')})`);
      if (isStr(s.score.from) && 'show_sum' in s.score) e.push(`${at}.score.show_sum: show_sum только у самооценки без from`);
    }
    const sh = isObj(s.score) ? s.score.short : undefined;
    const n = isObj(s.score) && Array.isArray(s.score.criteria) ? s.score.criteria.length : -1;
    if (sh !== undefined && (!Array.isArray(sh) || sh.length !== n || !sh.every((x) => isStr(x) && x.length <= SHORT_MAX))) {
      e.push(`${at}.score.short: столько же коротких названий, сколько критериев, до ${SHORT_MAX} знаков (для таблицы в тетради)`);
    }
  }
  if (type === 'podium') {
    if (!podiumCfg(s)) e.push(`${at}.podium: { from?, questions (1–${QUESTIONS_LIMIT} вопросов да/нет до ${QUESTION_MAX} знаков); title? до ${TITLE_MAX}, yes?/no? до ${BUTTON_MAX}, on_no? до ${ON_NO_MAX} знаков; back? id шага или список id, по одному на вопрос }`);
    from('score');
    const c = isObj(s.podium) ? s.podium : null;
    if (c) for (const k of Object.keys(c)) if (!PODIUM_KEYS.includes(k)) e.push(`${at}.podium.${k}: неизвестное поле (есть ${PODIUM_KEYS.join(', ')})`);
    // пьедестал тем — только по оценке тем: у самооценки без from тем нет
    const src = c && isStr(c.from) ? earlier.find((x) => x.id === c.from) : null;
    if (src && src.answer_type === 'score' && isObj(src.score) && !isStr(src.score.from)) e.push(`${at}.podium.from: «${c!.from}» — самооценка без тем, пьедестал строится только по оценке тем`);
    if (c && 'back' in c) {
      const many = Array.isArray(c.back), ids: unknown[] = many ? (c.back as unknown[]) : [c.back];
      const qn = Array.isArray(c.questions) ? c.questions.length : 0;
      if (many && ids.length !== qn) e.push(`${at}.podium.back: список — по одному id шага на каждый вопрос (вопросов ${qn}, в списке ${ids.length})`);
      ids.forEach((id, k) => {
        const where = many ? `${at}.podium.back[${k}]` : `${at}.podium.back`;
        if (!isStr(id) || !earlier.some((x) => x.id === id)) e.push(`${where}: id шага выше в уроке — туда ведёт кнопка после «нет»`);
      });
      if (isStr(c.from)) e.push(`${at}.podium.back: только у самопроверки без from (у пьедестала тем «нет» ведёт к оценке)`);
    }
  }
  return e;
}

/** Скелет для перевода: число тем, критериев, вопросов и ссылки from не зависят от языка. */
export function personalStructure(s: Obj): Obj | null {
  if (!isPersonal(s.answer_type)) return null;
  const c = s[s.answer_type as string];
  if (!isObj(c)) return null;
  return {
    min: c.min ?? null,
    max: c.max ?? null,
    from: c.from ?? null,
    criteria: Array.isArray(c.criteria) ? c.criteria.length : null,
    questions: Array.isArray(c.questions) ? c.questions.length : null,
    // новые поля — только если заданы: скелет старых уроков не меняется
    ...('show_sum' in c ? { show_sum: c.show_sum ?? null } : {}),
    ...('back' in c ? { back: c.back ?? null } : {}),
  };
}
