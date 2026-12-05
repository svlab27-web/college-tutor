// A15б: личные задания урока без верного ответа — «Мои темы», «Оценка тем», «Пьедестал» (как в закрытой версии Практики 1).
// Слова (критерии, вопросы самопроверки) — из файла урока: у каждого автора свои. Ответ участника — строка тетради:
// сервер проверяет только форму (сколько тем, баллы в пределах), «верно» всегда, как у open.
//
//   topics:  "topics": { "min": 3, "max": 5, "placeholder"?: "Например: …" }        ответ: ["тема", …]
//   score:   "score":  { "from": "<id шага topics>", "criteria": ["…", …], "short"?: ["…"], "min": 1, "max": 10 }
//            ответ: [{ "topic": "тема", "values": [1…10, …] }, …] — по каждой теме, баллы по каждому критерию
//   podium:  "podium": { "from": "<id шага score>", "questions": ["…", …] }          ответ: { "topic": "тема" }
//            (участник ответил «да» на все вопросы; хоть одно «нет» — назад к оценке, на сервер не уходит)

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStr = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;

export const PERSONAL_TYPES = ['topics', 'score', 'podium'] as const;
export type PersonalType = (typeof PERSONAL_TYPES)[number];
export const isPersonal = (t: unknown): t is PersonalType => PERSONAL_TYPES.includes(t as PersonalType);

export const TOPIC_MAX = 80; // знаков в одной теме
export const TOPICS_LIMIT = 10; // больше тем не бывает (max в файле урока — не больше)
export const CRITERIA_LIMIT = 8;
export const CRITERION_MAX = 80;
export const SHORT_MAX = 14;
export const QUESTIONS_LIMIT = 8;
export const QUESTION_MAX = 300;
export const PLACEHOLDER_MAX = 120;
export const SCALE_SPAN = 10; // max − min: не больше 11 кнопок баллов на критерий (экран телефона)

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const key = (s: string) => clean(s).toLowerCase();

export interface TopicsCfg { min: number; max: number }
export interface ScoreCfg { from: string; criteria: string[]; min: number; max: number }
export interface PodiumCfg { from: string; questions: string[] }

export function topicsCfg(s: Obj): TopicsCfg | null {
  const c = s.topics;
  if (!isObj(c)) return null;
  const min = c.min, max = c.max;
  if (!Number.isInteger(min) || !Number.isInteger(max) || (min as number) < 1 || (max as number) < (min as number) || (max as number) > TOPICS_LIMIT) return null;
  return { min: min as number, max: max as number };
}
export function scoreCfg(s: Obj): ScoreCfg | null {
  const c = s.score;
  if (!isObj(c) || !isStr(c.from) || !Array.isArray(c.criteria)) return null;
  const crit = c.criteria;
  if (crit.length < 1 || crit.length > CRITERIA_LIMIT || !crit.every((x) => isStr(x) && x.length <= CRITERION_MAX)) return null;
  const min = c.min, max = c.max;
  // 0 в приложении — «ещё не оценено», поэтому шкала с 1
  if (!Number.isInteger(min) || !Number.isInteger(max) || (min as number) < 1 || (max as number) <= (min as number) || (max as number) - (min as number) > SCALE_SPAN) return null;
  return { from: c.from as string, criteria: crit as string[], min: min as number, max: max as number };
}
export function podiumCfg(s: Obj): PodiumCfg | null {
  const c = s.podium;
  if (!isObj(c) || !isStr(c.from) || !Array.isArray(c.questions)) return null;
  const q = c.questions;
  if (q.length < 1 || q.length > QUESTIONS_LIMIT || !q.every((x) => isStr(x) && x.length <= QUESTION_MAX)) return null;
  return { from: c.from as string, questions: q as string[] };
}

/** Тема участника: непустая строка до TOPIC_MAX знаков после сжатия пробелов; иначе null. */
function topicOf(x: unknown): string | null {
  if (typeof x !== 'string' || x.length > TOPIC_MAX * 4) return null;
  const t = clean(x);
  return t && Array.from(t).length <= TOPIC_MAX ? t : null;
}

export class PersonalBad extends Error {}

const T = {
  ru: { pts: (n: number, max: number) => `${n} из ${max}`, chosen: (t: string) => `Выбрана тема «${t}»: на все вопросы самопроверки ответ «да».` },
  kk: { pts: (n: number, max: number) => `${n} / ${max}`, chosen: (t: string) => `«${t}» тақырыбы таңдалды: өзін-өзі тексеру сұрақтарының бәріне «иә» деп жауап берілді.` },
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
    if (!podiumCfg(step) || !isObj(answer) || Object.keys(answer).length !== 1) throw new PersonalBad('podium');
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
    return { score: { from: c.from, criteria: c.criteria, min: c.min, max: c.max, ...sh } };
  }
  if (step.answer_type === 'podium') {
    const c = podiumCfg(step);
    return c ? { podium: { from: c.from, questions: c.questions } } : {};
  }
  return {};
}

/** Тетрадь: из записанной попытки — только поля этого типа (без меток и служебного). */
export function notebookEntry(type: unknown, a: unknown): Obj | null {
  if (!isObj(a)) return null;
  if (type === 'topics' && Array.isArray(a.items) && a.items.every((x) => typeof x === 'string')) return { items: a.items };
  if (type === 'score' && Array.isArray(a.rows) && Number.isInteger(a.max)) return { rows: a.rows, max: a.max };
  if (type === 'podium' && typeof a.topic === 'string') return { topic: a.topic };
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
    if (!scoreCfg(s)) e.push(`${at}.score: { from, criteria (1–${CRITERIA_LIMIT} строк до ${CRITERION_MAX} знаков), min, max } — целые, 1 ≤ min < max ≤ min + ${SCALE_SPAN}`);
    from('topics');
    const sh = isObj(s.score) ? s.score.short : undefined;
    const n = isObj(s.score) && Array.isArray(s.score.criteria) ? s.score.criteria.length : -1;
    if (sh !== undefined && (!Array.isArray(sh) || sh.length !== n || !sh.every((x) => isStr(x) && x.length <= SHORT_MAX))) {
      e.push(`${at}.score.short: столько же коротких названий, сколько критериев, до ${SHORT_MAX} знаков (для таблицы в тетради)`);
    }
  }
  if (type === 'podium') {
    if (!podiumCfg(s)) e.push(`${at}.podium: { from, questions (1–${QUESTIONS_LIMIT} вопросов да/нет до ${QUESTION_MAX} знаков) }`);
    from('score');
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
  };
}
