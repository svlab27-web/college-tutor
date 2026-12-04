// Фильтр личных данных перед внешним ИИ (#65, docs/ai-dialog.md разд. 5).
//
// ИИ-провайдер — DeepSeek (серверы в Китае), среди студентов есть несовершеннолетние. Вопрос студента
// проверяется здесь, на сервере. Два уровня (договорились 17.10, уточнено на ревью #69):
//   БЛОКИРУЕМ — вопрос не отправляем совсем: e-mail, телефон, номер документа, ИИН (с верной контрольной
//     цифрой), карта (по алгоритму Луна), адрес с номером дома, фамилия студента или сотрудника из базы;
//   ЗАМЕНЯЕМ — и отправляем: возраст → [возраст], группа → [группа]. «В нашей группе это не объясняли»,
//     «мне 16 лет, можно проще?» — обычные фразы; отказ на них отучил бы студента спрашивать.
// Ответ ИИ проверяем той же функцией: block → запасной ответ, replaced → тоже заменяем.
//
// 100% гарантии в свободном тексте нет — это слой 2 из #65.

import { isExpert } from './edition';

export type BlockKind = 'email' | 'phone' | 'iin' | 'card' | 'document' | 'address' | 'name';
export type ReplaceKind = 'age' | 'group';
export type PiiKind = BlockKind | ReplaceKind;

export type PiiDict = {
  /** ФИО студентов и сотрудников колледжа — из базы, в браузер не уходит */
  names: string[];
  /** названия групп — из базы */
  groups: string[];
};

export type CompiledDict = { names: RegExp | null; groups: RegExp | null };

export type Redacted = {
  /** что нашли из «блокирующего» — если не пусто, вопрос не отправляем */
  block: BlockKind[];
  /** что заменили метками */
  replaced: ReplaceKind[];
  /** текст после замен (при block — тоже, но его не отправляем) */
  text: string;
};

export const MARK: Record<ReplaceKind, string> = { age: '[возраст]', group: '[группа]' };

const LN = '\\p{L}\\p{N}';
// границы слова для кириллицы и казахских букв: \b в JS понимает только латиницу
const B = `(?<![${LN}])`;
const E = `(?![${LN}])`;
const UP = 'A-ZА-ЯЁӘҒҚҢӨҰҮҺІ';

// ── Проверки номеров ──

/** ИИН / БИН РК: контрольная 12-я цифра (веса 1…11, при остатке 10 — веса 3…11,1,2; снова 10 — номер неверен). */
export function iinValid(d: string): boolean {
  if (!/^\d{12}$/.test(d)) return false;
  const n = [...d].map(Number);
  const sum = (w: number[]) => w.reduce((s, wi, i) => s + wi * n[i], 0) % 11;
  let c = sum([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  if (c === 10) c = sum([3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2]);
  return c !== 10 && c === n[11];
}

/**
 * Случайный ИИН с верной контрольной цифрой — для тестов и набора случаев (`{IIN}` в вопросе): настоящий номер
 * в публичном репозитории не храним (ревью Эльвиры 02.12, п. 10). Дата рождения 2000–2009, век/пол 5 или 6.
 */
export function fakeIin(rand: () => number = Math.random): string {
  for (;;) {
    const p = (n: number, w: number) => String(n).padStart(w, '0');
    const head = p(Math.floor(rand() * 10), 2) + p(1 + Math.floor(rand() * 12), 2) + p(1 + Math.floor(rand() * 28), 2) +
      String(5 + Math.floor(rand() * 2)) + p(Math.floor(rand() * 10000), 4);
    for (let c = 0; c < 10; c++) if (iinValid(head + c)) return head + c;
  }
}

/** Плейсхолдеры набора случаев: `{IIN}` → случайный ИИН с верной контрольной цифрой. */
export function fillCaseText(s: string): string {
  return s.replace(/\{IIN\}/g, () => fakeIin());
}

/** Номер карты: алгоритм Луна. */
export function luhnValid(d: string): boolean {
  if (!/^\d{13,19}$/.test(d)) return false;
  let s = 0;
  for (let i = 0; i < d.length; i++) {
    let x = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) {
      x *= 2;
      if (x > 9) x -= 9;
    }
    s += x;
  }
  return s % 10 === 0;
}

// ── Блокирующие шаблоны ──

const BLOCK: [BlockKind, RegExp][] = [
  ['email', /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/u],
  // телефон РК: +7 / 8 / 7, код 7xx, 7 цифр; разделители — пробел, дефис, скобки
  ['phone', new RegExp(`${B}(?:\\+\\s?7|8|7)[\\s\\-()]*7\\d{2}[\\s\\-()]*\\d{3}[\\s\\-]*\\d{2}[\\s\\-]*\\d{2}${E}`, 'u')],
  // документы: паспорт РК N12345678; «удостоверение / паспорт / куәлік / свидетельство» и рядом номер
  ['document', new RegExp(`${B}N\\s?\\d{8}${E}`, 'u')],
  ['document', /(?:удостоверени|паспорт|куәлі|свидетельств)[\p{L}]*\D{0,20}\d{6,}/iu],
  // адрес — только с номером дома / квартиры: «ул. Абая 15», «Абая көшесі 15», «мкр. Самал-2, д. 5»
  ['address', /(?<![\p{L}])(?:ул\.|улиц[аеыу]|пр\.|проспект|мкр\.?|микрорайон)\s*[\p{L}\d-]+[\s,]+(?:д\.|дом|үй|кв\.|квартира)?\s*\d+/iu],
  ['address', /[\p{L}-]+\s+көшесі[\s,]+(?:үй\s*)?\d+/iu],
  ['address', /(?<![\p{L}])(?:д\.|дом|кв\.|квартира)\s*№?\s*\d+[\s,]+(?:кв\.|квартира)\s*\d+/iu],
];

// 12 и 16 цифр — только с верной контрольной суммой, иначе числа из задач блокировались бы
const DIGITS12 = new RegExp(`${B}\\d{12}${E}`, 'gu');
const CARD = new RegExp(`${B}\\d{4}(?:[ -]?\\d{4}){3}${E}`, 'gu');

// ── Заменяемые шаблоны (флаг g — заменяем все вхождения) ──

const REPLACE: [ReplaceKind, RegExp][] = [
  // возраст: «мне 16 лет», «мне уже 17 лет», «16 жастамын», «жасым 17»
  ['age', /(?<![\p{L}])мне\s+(?:уже\s+|только\s+|всего\s+)?\d{1,2}\s*(?:лет|год|года)(?![\p{L}])/giu],
  ['age', /(?<![\p{L}\p{N}])\d{1,2}\s*жастамын(?![\p{L}])|(?<![\p{L}])жасым\s*\d{1,2}(?![\p{N}])/giu],
  // код группы после слова «группа» — заглавными: «группе ИС-21», «группы ПО22» (а «группа из 3» — нет)
  ['group', new RegExp(`${B}[Гг]рупп[\\p{L}]*\\s*№?\\s*[${UP}]{1,4}(?:\\s?-\\s?)?\\d{1,3}[\\p{L}]?${E}`, 'gu')],
  // «я из группы», «нашей группе», «моя группа», «біздің топ», «тобымыз»
  ['group', /(?<![\p{L}])(?:я\s+(?:из|с)\s+групп[\p{L}]*|(?:наш|наша|нашей|нашу|нашем|мой|моя|мою|моей|моем|моём)\s+групп[\p{L}]*|тобымыз[\p{L}]*|тобымнан|біздің\s+топ[\p{L}]*)(?![\p{L}])/giu],
];

// ── Словарь из базы ──

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
/** ё и е — одно и то же; регистр — флагом i. */
function yo(s: string): string {
  return s.replace(/[её]/g, '[её]');
}
// Окончания падежей: «Иванов → Иванову, Ивановым», «Сейтжанова → Сейтжановой», «Әлиев → Әлиевке».
// У фамилии на гласную отрезаем её: «сейтжанова» → «сейтжанов» + до 4 букв окончания.
const ENDING = '[\\p{L}]{0,4}';
function stem(w: string): string {
  return /[аяыиеоуəәіұүө]$/u.test(w) && w.length > 4 ? w.slice(0, -1) : w;
}

// Фамилии, которые бывают и обычными словами в задачах, — не ловим.
const COMMON_WORDS = new Set(['вера', 'роза', 'лилия', 'мира', 'слава', 'победа', 'заря', 'айна']);

/**
 * Словарь → регулярные выражения (кешируется в piiDict.ts).
 * Имена: ловим ФАМИЛИЮ — первое слово ФИО (куратор вносит «Фамилия Имя Отчество»), от 4 букв,
 * во всех падежах. Имя без фамилии не ловим (решение 17.10): «Петр I», «Вера купила 3 тетради»,
 * «Айгуль» из условия задачи блокировали бы обычные вопросы, а одно имя человека почти не выдаёт.
 */
export function compileDict(dict: PiiDict): CompiledDict {
  const words = new Set<string>();
  for (const full of dict.names) {
    const surname = full.toLowerCase().replace(/ё/g, 'е').trim().split(/\s+/)[0] ?? '';
    for (const w of surname.split('-')) {
      if (w.length >= 4 && !COMMON_WORDS.has(w)) words.add(stem(w));
    }
  }
  const groups = new Set<string>();
  for (const g of dict.groups) {
    const t = g.toLowerCase().replace(/ё/g, 'е').trim();
    if (t.length >= 2) groups.add(t);
  }
  const alt = (xs: Set<string>, ending: boolean) =>
    [...xs]
      .sort((a, b) => b.length - a.length)
      .map((x) => yo(escape(x)).replace(/[\s-]+/g, '[\\s-]?') + (ending ? ENDING : ''))
      .join('|');
  return {
    names: words.size ? new RegExp(`${B}(?:${alt(words, true)})${E}`, 'iu') : null,
    groups: groups.size ? new RegExp(`${B}(?:${alt(groups, false)})${E}`, 'giu') : null,
  };
}

// ── Главная функция ──

/** Проверить текст: что блокирует отправку, что заменено метками, и текст после замен. */
export function redactPii(input: string, dict?: CompiledDict): Redacted {
  const block = new Set<BlockKind>();
  const replaced = new Set<ReplaceKind>();
  let text = input.normalize('NFC');

  for (const [kind, re] of BLOCK) if (re.test(text)) block.add(kind);
  for (const m of text.matchAll(DIGITS12)) if (iinValid(m[0])) block.add('iin');
  for (const m of text.matchAll(CARD)) if (luhnValid(m[0].replace(/[ -]/g, ''))) block.add('card');
  if (dict?.names?.test(text)) block.add('name');

  for (const [kind, re] of REPLACE) {
    const next = text.replace(re, MARK[kind]);
    if (next !== text) replaced.add(kind);
    text = next;
  }
  if (dict?.groups) {
    const next = text.replace(dict.groups, MARK.group);
    if (next !== text) replaced.add('group');
    text = next;
  }
  return { block: [...block].sort(), replaced: [...replaced].sort(), text };
}

/** Что лежит в attempts.answer вместо ответа словом с личными данными. Без \u0000: Postgres его не примет. */
export const HIDDEN_TEXT = { text: '', pii: true } as const;

/**
 * Ответ словом (answer_type text) похож на личные данные: и блок, и замена (возраст, группа), со словарём фамилий.
 * Ответ нормализован в нижний регистр, поэтому проверяем и в верхнем (паспорт n12345678). Ревью PR B.
 */
export function typedPii(s: string, dict?: CompiledDict): boolean {
  // третий вариант — заглавными только «слова с цифрами»: код группы «группа по-22» → «группа ПО-22»
  const codes = s.replace(/[\p{L}\p{N}-]*\p{N}[\p{L}\p{N}-]*/gu, (w) => w.toUpperCase());
  return [s, s.toUpperCase(), codes].some((x) => {
    const r = redactPii(x, dict);
    return r.block.length > 0 || r.replaced.length > 0;
  });
}

/** Причина для журнала ai_messages (status = 'blocked'): только виды, без текста студента. */
export function piiReason(kinds: PiiKind[]): string {
  return 'pii:' + [...kinds].sort().join(',');
}

/** Студенту, если вопрос не отправлен. */
export const PII_BLOCK_MESSAGE = {
  ru: 'Убери из вопроса личные данные — фамилию, телефон, почту, номер документа, адрес. Пиши только вопрос по уроку.',
  kk: 'Сұрақтан жеке деректерді алып таста — тегі, телефон, пошта, құжат нөмірі, мекенжай. Тек сабақ бойынша сұрақ жаз.',
} as const;

/** Студенту, если часть вопроса скрыта, а вопрос отправлен. */
export const PII_HIDDEN_MESSAGE = {
  ru: 'Мы скрыли из вопроса личное — пиши только вопрос по уроку.',
  kk: 'Сұрақтан жеке мәліметті жасырдық — тек сабақ бойынша сұрақ жаз.',
} as const;

// Режим «эксперт» — на «вы», как и тьютор (решение Светы 04.12, ревью Эльвиры 63092); college — константы выше
const PII_EXPERT = {
  block: {
    ru: 'Уберите из вопроса личные данные — фамилию, телефон, почту, номер документа, адрес. Пишите только вопрос по уроку.',
    kk: 'Сұрақтан жеке деректерді алып тастаңыз — тегі, телефон, пошта, құжат нөмірі, мекенжай. Тек сабақ бойынша сұрақ жазыңыз.',
  },
  hidden: {
    ru: 'Мы скрыли из вопроса личное — пишите только вопрос по уроку.',
    kk: 'Сұрақтан жеке мәліметті жасырдық — тек сабақ бойынша сұрақ жазыңыз.',
  },
} as const;

export const piiBlockMessage = (lang: 'ru' | 'kk'): string => (isExpert() ? PII_EXPERT.block : PII_BLOCK_MESSAGE)[lang];
export const piiHiddenMessage = (lang: 'ru' | 'kk'): string => (isExpert() ? PII_EXPERT.hidden : PII_HIDDEN_MESSAGE)[lang];
