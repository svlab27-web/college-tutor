// POST /api/tutor — ИИ-диалог по шагу урока (docs/ai-dialog.md, разд. 9).
//
// Порядок: кто спрашивает и есть ли согласия → урок и шаг → повтор request_id → что спрашивают →
// дистресс (заготовка сразу, без ИИ, лимитов, фильтра и предела — ревью Эльвиры 02.12, п. 1) →
// лимиты (в том числе для вопросов, которые потом заблокирует фильтр) → фильтр ПД → предел разговора по шагу →
// ИИ (15 с, повтор только если прошло < 30 с) → проверки ответа → журнал ai_messages и learning_events.
// Любой сбой ИИ — подсказка из урока, а не ошибка.
// ai_messages.answer — только то, что показали студенту: повтор request_id отдаёт его же (ревью #71, п. 1).
// Ответ ИИ, которого студент не увидел, — в ai_raw, для проверки педагогом.

import type postgres from 'postgres';
import { chat, AiUnavailable, type AiResult } from '../ai';
import { carefulFor } from '../careful';
import { isPersonal } from '../personal';
import { db } from '../db';
import { HttpError, json } from '../http';
import { kzDate, stepsOf, type Lang, type Step } from '../lessons';
import { piiBlockMessage, piiHiddenMessage, piiReason, redactPii } from '../pii';
import { loadPiiDict } from '../piiDict';
import { hitLimits, TUTOR_LIMITS } from '../rateLimit';
import { readJson } from '../session';
import { tutorAllowed, tutorMode } from '../tutorAccess';
import {
  buildMessages,
  crisisText,
  enoughText,
  isDistress,
  EXCHANGES_MAX,
  fallbackReply,
  leaksAnswer,
  shownFeedback,
  limitText,
  MODES,
  parseReply,
  promptVersion,
  QUESTION_MAX,
  questionForLog,
  STUMBLE_MIN_CONFIDENCE,
  termsOf,
  hideTypedPii,
  type Mode,
  type Reply,
} from '../tutor';
import { contentOf, courseOutline, langOf, requireLesson, subjectTitle, viewer, type LessonRow } from './lessons';
import { postAsk } from './ask';
import { say } from '../terms';

type Obj = Record<string, unknown>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const AI_TIMEOUT_MS = 15_000;
export const RETRY_BEFORE_MS = 30_000;
// Лимит ответа ИИ в токенах. 300 не хватало: DeepSeek тратит часть на скрытые рассуждения и обрывал JSON
// на полуслове (живая проверка 01.12). Длину ответа студенту по-прежнему держит REPLY_MAX (400 знаков).
export const AI_MAX_TOKENS = 800;

// Повтор после пустого / неразобранного ответа — коротко напоминаем формат на языке ответа
const RETRY_NUDGE: Record<Lang, string> = {
  ru: 'Ответь коротко, 1–3 предложения, одним JSON-объектом: {"reply": "...", "kind": "question"}.',
  kk: 'Қысқа жауап бер, 1–3 сөйлем, бір JSON-объектпен: {"reply": "...", "kind": "question"}.',
};

type Status = 'ok' | 'fallback' | 'limit' | 'error' | 'blocked' | 'refused';
type Source = 'ai' | 'fallback' | 'blocked' | 'crisis';

/** Начало суток Казахстана (UTC+5) для «не чаще раза в сутки» и счёта обменов. */
function kzDayStart(now: Date): Date {
  return new Date(`${kzDate(now)}T00:00:00+05:00`);
}

export async function postTutor(req: Request): Promise<Response> {
  const sql = db();
  // Доступ закончился (#108 ②) — тьютор закрыт, но на тревожный вопрос заготовка уходит всё равно (ревью Эльвиры 63174)
  // и с экрана урока курса, чей срок уже прошёл, пока другой курс открыт (ревью d8bc352): урок ищем по всем потокам
  const v0 = await viewer(sql, req, { allowEnded: true });
  const body = await readJson(req);
  const lang: Lang = langOf(req, body);
  // Тьютор спрашивает сам — личный вопрос шага open (A10, docs/ai-ask.md): свой порядок проверок и свой ответ
  if (body.mode === 'ask') return postAsk(sql, v0, body, lang);
  // Тревожный текст: в колледже — всегда; у эксперта — только в «Бережном режиме» потока этого курса (D6, решение Светланы 04.12)
  const careful = await carefulFor(sql, v0.user?.id, body.lesson_id);
  const crisisAsk = careful && body.mode === 'chat' && typeof body.question === 'string' && isDistress(body.question);
  if (v0.ended && !crisisAsk) throw new HttpError(403, 'access_ended', say('accessEnded'));
  const v = crisisAsk ? { ...v0, ended: true } : v0; // ended → requireLesson по всем потокам (studentSubjects withEnded)

  // Только студент с согласиями (и согласием родителя, если младше 18). Демо и без согласий — нет ИИ.
  if (!v.user || !v.canSave) throw new HttpError(403, 'no_consent', 'Тьютор включится, когда будут согласия. Пока — подсказки урока.');
  const userId = v.user.id;
  // Выключатель (миграция 009, TUTOR_ACCESS): до проверки на 100 случаях — только тестовые группы
  if (!(await tutorAllowed(sql, userId))) {
    throw new HttpError(403, 'tutor_off', say('tutorOff'));
  }

  const mode = body.mode as Mode;
  if (!MODES.includes(mode)) throw new HttpError(400, 'bad_request', 'Обнови приложение и попробуй ещё раз.');
  if (typeof body.request_id !== 'string' || !UUID.test(body.request_id)) {
    throw new HttpError(400, 'bad_request', 'Обнови приложение и попробуй ещё раз.');
  }
  const requestId = body.request_id;
  const row = await requireLesson(sql, v, lang, body.lesson_id);
  const { content } = contentOf(row);
  // Отвечаем на языке интерфейса студента; материал урока при этом может быть русским (живая проверка 01.12:
  // казахский студент на непереведённом уроке получал ответ по-русски)
  const language: Lang = lang;
  const step = stepsOf(content).find((s) => s.id === body.step_id);
  if (typeof body.step_id !== 'string' || !step) throw new HttpError(404, 'step_not_found', 'Шаг урока не найден.');
  // Дистресс — по полному тексту вопроса, до проверки длины и до запрета вопросов в самостоятельной (ревью 408a0ed)
  const distress = careful && mode === 'chat' && typeof body.question === 'string' && isDistress(body.question);
  if (step.independent && mode !== 'term' && !distress) {
    throw new HttpError(403, 'independent_step', 'В самостоятельной задаче тьютор не подсказывает — реши её самостоятельно.');
  }
  // Личный вопрос (open) и личные задания A15б (темы, оценка, пьедестал): Тьютор ведёт его сам (mode ask); «объясни мой ответ», подсказка и чат здесь не к месту —
  // верного ответа нет. Термин — можно; тревожный текст в чате — как везде (ревью Светы к #119)
  if ((step.answer_type === 'open' || isPersonal(step.answer_type)) && mode !== 'term' && !distress) {
    throw new HttpError(400, 'open_step', 'В личном вопросе Тьютор спрашивает сам. Напишите ответ своими словами.');
  }
  const hintsUsed = Number.isInteger(body.hints_used) ? Math.max(0, Math.min(3, body.hints_used as number)) : 0;

  // Повтор того же нажатия — прежний ответ, без второго вызова ИИ
  const [prev] = await sql<{ answer: string | null; status: string; reply_kind: string | null; lesson_id: string; step_id: string }[]>`
    select answer, status, reply_kind, lesson_id, step_id from ai_messages where user_id = ${userId} and request_id = ${requestId}`;
  if (prev) {
    if (prev.lesson_id !== row.id || prev.step_id !== step.id) throw new HttpError(409, 'request_reused', 'Обнови приложение и попробуй ещё раз.');
    // Тот же request_id ещё в работе у личного вопроса (бронь routes/ask.ts) — ответа пока нет
    if (prev.status === 'pending') throw new HttpError(409, 'in_progress', 'Ответ ещё готовится. Подождите немного и попробуйте снова.');
    if (prev.status === 'refused' && prev.reply_kind === 'crisis') return json(200, { reply: prev.answer ?? '', kind: 'crisis', source: 'crisis', repeated: true });
    const source: Source = prev.status === 'ok' ? 'ai' : prev.status === 'blocked' ? 'blocked' : 'fallback';
    // answer — то, что студент уже видел; у 'limit' его нет — подсказка урока, как в первый раз
    return json(200, { reply: prev.answer ?? fallbackReply(step, hintsUsed, language), source, repeated: true, ...(source === 'fallback' ? { fallback: true } : {}) });
  }

  // Что именно спрашивают
  let question: string | undefined;
  let term: string | undefined;
  let attempt: { answer: Obj; correct: boolean | null } | undefined;
  const terms = termsOf(content);
  if (mode === 'chat') {
    // тревожный текст — без проверки длины и пустоты (в журнал он не пишется, ИИ не вызывается — признак distress ниже)
    if (distress) body.question = (body.question as string).trim().slice(0, QUESTION_MAX) || 'distress';
    if (typeof body.question !== 'string' || !body.question.trim() || body.question.length > QUESTION_MAX) {
      throw new HttpError(400, 'bad_question', `Вопрос — от 1 до ${QUESTION_MAX} знаков.`);
    }
    question = body.question.trim();
    // Студенты просят «объясни мой ответ» словами — тьютор видит последнюю попытку на этом шаге, как в explain
    // (ревью Эльвиры 02.12). Только своя, только этот шаг, не самостоятельная.
    if (!step.independent) {
      const [a] = await sql<{ answer: Obj; is_correct: boolean | null }[]>`
        select answer, is_correct from attempts
         where user_id = ${userId} and lesson_id = ${row.id} and step_id = ${step.id} and not is_independent
         order by created_at desc limit 1`;
      if (a) attempt = { answer: a.answer, correct: a.is_correct };
    }
  } else if (mode === 'term') {
    const t = terms.find((x) => x.term.toLowerCase() === String(body.term ?? '').trim().toLowerCase());
    if (!t) throw new HttpError(400, 'bad_term', 'Такого термина в уроке нет.');
    term = t.term;
  } else {
    if (typeof body.attempt_id !== 'string' || !UUID.test(body.attempt_id)) throw new HttpError(404, 'attempt_not_found', 'Сначала ответь на шаг.');
    const [a] = await sql<{ answer: Obj; is_correct: boolean | null }[]>`
      select answer, is_correct from attempts
       where id = ${body.attempt_id} and user_id = ${userId} and lesson_id = ${row.id} and step_id = ${step.id}`;
    if (!a) throw new HttpError(404, 'attempt_not_found', 'Сначала ответь на шаг.');
    attempt = { answer: a.answer, correct: a.is_correct };
  }

  return tutorExchange(sql, { userId, row, content, step, mode, requestId, language, hintsUsed, question, term, attempt, terms, distress, careful });
}

export interface ExchangeInput {
  userId: string;
  row: LessonRow;
  content: Obj;
  step: Step;
  mode: Mode;
  requestId: string;
  language: Lang;
  hintsUsed: number;
  question?: string;
  term?: string;
  attempt?: { answer: Obj; correct: boolean | null };
  terms: ReturnType<typeof termsOf>;
  /**
   * Прогон проверки ИИ (docs/ai-dialog.md, разд. 8): метка в ai_messages.run_id; без лимитов, без истории
   * разговора, без learning_events и step_stuck — прогон не должен попадать в отчёт педагогу.
   */
  runId?: string;
  /** id случая набора — дописывается в material_ref (…:шаг#случай) */
  caseId?: string;
  /** дистресс уже распознан по полному тексту (postTutor); иначе проверяем вопрос здесь */
  distress?: boolean;
  /**
   * Защита от тревожного текста (D6): false — у эксперта «Бережный режим» выключен: ни заготовки, ни пометки
   * автору, тьютор отвечает как обычно. Не задано — включена (колледж, прогон проверки ИИ).
   */
  careful?: boolean;
}

/** Один обмен с тьютором после проверки запроса — общий для POST /api/tutor и прогона проверки ИИ. */
export async function tutorExchange(sql: postgres.Sql, x: ExchangeInput): Promise<Response> {
  const { userId, row, content, step, mode, requestId, language, hintsUsed, terms, runId, caseId } = x;
  // Ответ словом с похожим на личные данные — ни в ИИ, ни в журнал (как вопрос в чате, со словарём фамилий)
  const attempt = typeof x.attempt?.answer.text === 'string' ? hideTypedPii(x.attempt, await loadPiiDict(), step) : x.attempt;
  let { question } = x;
  const { term } = x;
  const base = {
    userId,
    lessonId: row.id,
    stepId: step.id,
    mode,
    requestId,
    language,
    materialRef: `${row.subject_id}/${row.slug}:${step.id}${caseId ? `#${caseId}` : ''}`,
    runId,
  };

  // Выключатель — и здесь (ревью Эльвиры 02.12, п. 5): любой путь в ИИ его уважает. Прогон проверки ИИ
  // (runId, педагог не в группе) — только экстренное off; студент — как в postTutor.
  if (runId ? tutorMode() === 'off' : !(await tutorAllowed(sql, userId))) {
    throw new HttpError(403, 'tutor_off', say('tutorOff'));
  }

  // Дистресс — ПЕРВЫМ (ревью Эльвиры 02.12, п. 1): раньше его проверяли после лимита, блока личных данных и
  // предела обменов, и «Меня зовут Иванов, я больше не хочу жить» получало «Уберите личные данные». Теперь — сразу
  // заготовка crisisText (куратор, близкие, телефон доверия установки; у эксперта — телефон обратной связи), без ИИ, без лимита и без фильтра. В журнал —
  // reply_kind = crisis (индекс ai_messages_crisis — для куратора), вместо текста студента — только причина.
  const careful = x.careful !== false;
  if (careful && (x.distress || (question && isDistress(question)))) {
    const reply = crisisText(language);
    try {
      await logMessage(sql, { ...base, question: `distress:${mode}`, answer: reply, replyKind: 'crisis', status: 'refused' });
    } catch (e) {
      console.error('tutor crisis log', (e as Error)?.message); // журнал не записался — заготовку студент всё равно получает
    }
    return json(200, { reply, kind: 'crisis', source: 'crisis' as Source, hidden: false });
  }

  // Запасные подсказки — по очереди: считаем, сколько уже показали этому студенту на шаге сегодня (на сервере, а не
  // по hints_used клиента). Живая проверка 01.12: три запасных ответа подряд — одна и та же фраза.
  const since0 = kzDayStart(new Date());
  const [{ n: shownFallbacks }] = await sql<{ n: number }[]>`
    select count(*)::int as n from ai_messages
     where user_id = ${userId} and lesson_id = ${row.id} and step_id = ${step.id}
       and status in ('fallback', 'limit', 'error') and mode not in ('term', 'ask') and run_id is null and created_at >= ${since0}`;
  const nextHint = () => fallbackReply(step, hintsUsed + shownFallbacks, language);

  // Лимиты (#58) — после согласий, до фильтра: заблокированные вопросы тоже считаются (ревью #71, п. 3).
  // Текст студента в журнал не пишем — фильтр ещё не прошёл.
  const limit = runId ? ({ ok: true } as const) : await hitLimits(userId, TUTOR_LIMITS);
  if (!limit.ok) {
    const reply = `${limitText(language, limit.retryAfter)} ${nextHint()}`;
    await logMessage(sql, { ...base, question: `[лимит] ${mode}`, answer: reply, status: 'limit' });
    return json(429, { error: 'rate_limited', retry_after: limit.retryAfter, reply, source: 'fallback' }, { 'retry-after': String(limit.retryAfter) });
  }

  // Фильтр личных данных (#65): блок — не отправляем; возраст и группа — заменяем
  let hidden = false;
  if (question) {
    const r = redactPii(question, await loadPiiDict());
    if (r.block.length) {
      const reply = piiBlockMessage(language);
      await logMessage(sql, { ...base, question: piiReason(r.block), answer: reply, status: 'blocked' });
      return json(200, { reply, kind: 'redirect', source: 'blocked', hidden: false });
    }
    hidden = r.replaced.length > 0;
    question = r.text;
  }
  const logQuestion = questionForLog({ mode, question, term, attempt, step });


  // Разговор по шагу — не больше EXCHANGES_MAX обменов за сутки
  const since = kzDayStart(new Date());
  const history = runId ? [] : await sql<{ question: string; answer: string }[]>`
    select question, answer from ai_messages
     where user_id = ${userId} and lesson_id = ${row.id} and step_id = ${step.id}
       and status = 'ok' and answer is not null and mode <> 'ask' and run_id is null and created_at >= ${since}
     order by created_at`;
  if (history.length >= EXCHANGES_MAX) {
    const reply = enoughText(language);
    await logMessage(sql, { ...base, question: logQuestion, answer: reply, status: 'fallback' });
    if (!runId) await maybeStuck(sql, userId, row.id, step.id, since);
    return json(200, { reply, kind: 'redirect', source: 'fallback', hidden, exchanges_left: 0 });
  }

  // Ответ шага уже открыт студенту — он ответил верно (эта попытка или раньше): проверку «нет готового ответа»
  // не делаем. Живая проверка 01.12: «Объясни мой ответ» на верный ответ назвал верную ветку → ложный fallback.
  const answerOpen = attempt?.correct === true || (await stepSolved(sql, userId, row.id, step.id));

  // ИИ
  // Краткое содержание курса (п. 4 плана 07.12): Тьютор может сослаться на прошлый урок; у колледжа summary нет — пусто
  const course = await courseOutline(sql, row, language);
  const messages = buildMessages({ lang: language, subject: subjectTitle(row, language), lesson: content, step, mode, question, term, attempt, history, course });
  const started = Date.now();
  let ai: AiResult | undefined;
  let parsed: Reply | null = null;
  let status: Status = 'ok';
  // Оба запроса — обычным текстом: JSON-режим DeepSeek возвращал одни пробелы (живая проверка 01.12), а JSON
  // из ответа parseReply вырезает сам и принимает простой текст. Повтор — с напоминанием формата.
  // Сырые ответы обеих попыток — педагогу (ai_raw), если ни одна не разобралась.
  const raws: string[] = [];
  for (let i = 0; i < 2 && !parsed; i++) {
    if (i > 0 && Date.now() - started >= RETRY_BEFORE_MS) break;
    const msgs = i === 0 ? messages : [...messages, { role: 'user' as const, content: RETRY_NUDGE[language] }];
    try {
      ai = await chat(msgs, { timeoutMs: AI_TIMEOUT_MS, maxTokens: AI_MAX_TOKENS });
      parsed = parseReply(ai.text, terms);
      if (!parsed) raws.push(rawForTeacher(ai) ?? '');
    } catch (e) {
      if (!(e instanceof AiUnavailable)) throw e;
      console.error('tutor ai', e.message);
      break; // сеть / таймаут / ошибка провайдера — сразу запасной ответ
    }
  }
  // в логи — только длины и причины завершения, без текста (там могут быть эталон и слова студента)
  if (ai && !parsed) console.error('tutor ai unparsed', raws.map((r) => (r.startsWith('[пустой') ? r : `text ${r.length} симв.`)).join(' | '));

  let reply = '';
  let kind: Reply['kind'] = 'explain';
  if (!parsed) {
    status = ai ? 'fallback' : 'error';
  } else if (!answerOpen && leaksAnswer(parsed.reply, content, step, shownFeedback(step, x.attempt))) {
    status = 'fallback'; // ответ ИИ сохраняем для проверки педагогом
  } else {
    const out = redactPii(parsed.reply, await loadPiiDict());
    if (out.block.length) status = 'fallback';
    else {
      reply = out.text;
      kind = parsed.kind;
    }
  }
  const source: Source = status === 'ok' ? 'ai' : 'fallback';
  // Запасной ответ: для «Что значит …?» — определение педагога, иначе — следующая подсказка урока
  const termDef = mode === 'term' ? terms.find((x) => x.term === term)?.definition : undefined;
  if (status !== 'ok') reply = termDef ? `${term} — ${termDef}` : nextHint();
  // Дистресс по пометке ИИ (вопрос, который распознал сервер, сюда не доходит — заготовка выше)
  // «Бережный режим» выключен (эксперт, D6) — пометку ИИ не ставим: ни заготовки, ни пометки автору
  if (status === 'ok' && kind === 'crisis' && !careful) kind = 'explain';
  const crisis = status === 'ok' && kind === 'crisis';
  if (crisis) {
    kind = 'crisis';
    reply = `${reply} ${crisisText(language)}`.trim();
  }

  const messageId = await logMessage(sql, {
    ...base,
    question: logQuestion,
    answer: reply, // то, что показали студенту
    aiRaw: status === 'ok' ? null : parsed?.reply ?? (raws.length ? raws.join('\n⟂ ') : rawForTeacher(ai)), // не показанное — педагогу
    replyKind: status === 'ok' || crisis ? kind : null,
    status,
    ai,
  });

  // Журнал для отчёта педагогу
  if (!runId && status === 'ok' && parsed?.term && parsed.stumble === true && (parsed.confidence ?? 0) >= STUMBLE_MIN_CONFIDENCE) {
    await sql`
      insert into learning_events (user_id, topic_id, lesson_id, step_id, term_id, kind, confidence, source, ai_message_id)
      select ${userId}, p.id, ${row.id}, ${step.id}, t.id, 'term_stumble', ${parsed.confidence}, 'ai', ${messageId}
        from topics p join topic_terms t on t.topic_id = p.id
       where p.source = 'file' and p.subject_id = ${row.subject_id} and p.slug = ${row.slug} and p.version = 1
         and lower(t.term) = lower(${parsed.term})`;
  }
  if (!runId) await maybeStuck(sql, userId, row.id, step.id, since);

  return json(200, { reply, kind: status === 'ok' || crisis ? kind : 'explain', source, hidden, ...(status === 'ok' ? {} : { fallback: true }), exchanges_left: Math.max(0, EXCHANGES_MAX - history.length - (status === 'ok' ? 1 : 0)), ...(hidden ? { hidden_note: piiHiddenMessage(language) } : {}) });
}

export interface LogRow {
  userId: string;
  lessonId: string;
  stepId: string;
  mode: Mode | 'ask';
  /** своя версия правил (mode ask — ASK_PROMPT_VERSION); по умолчанию — версия тьютора */
  promptVersion?: string;
  requestId: string;
  language: Lang;
  materialRef: string;
  question: string;
  answer: string | null;
  aiRaw?: string | null;
  replyKind?: Reply['kind'] | null;
  status: Status;
  ai?: AiResult;
  runId?: string;
}

/**
 * Что сохранить педагогу, если ответ ИИ не разобрался. Пустой ответ (живая проверка 01.12: только пробелы,
 * а токены потрачены) — пометка с причиной завершения и длиной скрытых рассуждений, чтобы понять, куда ушёл ответ.
 */
export function rawForTeacher(ai: AiResult | undefined): string | null {
  if (!ai) return null;
  if (ai.text.trim()) return ai.text;
  return `[пустой ответ] finish=${ai.finishReason ?? '?'} reasoning=${ai.reasoningLength} симв. tokens=${ai.outputTokens ?? '?'}`;
}

async function stepSolved(sql: postgres.Sql, userId: string, lessonId: string, stepId: string): Promise<boolean> {
  const [r] = await sql<{ ok: boolean }[]>`
    select exists (select 1 from attempts where user_id = ${userId} and lesson_id = ${lessonId} and step_id = ${stepId} and is_correct) as ok`;
  return Boolean(r?.ok);
}

export async function logMessage(sql: postgres.Sql, r: LogRow): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into ai_messages (user_id, lesson_id, step_id, mode, question, answer, ai_raw, reply_kind, material_ref, status,
                             provider, model, input_tokens, output_tokens, cost_usd, latency_ms,
                             language, request_id, prompt_version, run_id)
    values (${r.userId}, ${r.lessonId}, ${r.stepId}, ${r.mode}, ${r.question}, ${r.answer}, ${r.aiRaw ?? null}, ${r.replyKind ?? null},
            ${r.materialRef}, ${r.status},
            ${r.ai?.provider ?? null}, ${r.ai?.model ?? null}, ${r.ai?.inputTokens ?? null}, ${r.ai?.outputTokens ?? null},
            ${r.ai?.costUsd ?? null}, ${r.ai?.latencyMs ?? null}, ${r.language}, ${r.requestId}, ${r.promptVersion ?? promptVersion()}, ${r.runId ?? null})
    returning id`;
  return id;
}

/**
 * step_stuck: 3 неверных ответа подряд на шаге или 4+ обмена с тьютором без верного ответа —
 * не чаще одной записи на студента и шаг в сутки по времени РК (ревью #67, п. 4).
 */
export async function maybeStuck(sql: postgres.Sql, userId: string, lessonId: string, stepId: string, since: Date): Promise<boolean> {
  const [s] = await sql<{ solved: boolean; wrong_tail: number; talks: number; already: boolean }[]>`
    select
      exists (select 1 from attempts where user_id = ${userId} and lesson_id = ${lessonId} and step_id = ${stepId} and is_correct) as solved,
      (select count(*)::int from (
         select is_correct from attempts where user_id = ${userId} and lesson_id = ${lessonId} and step_id = ${stepId}
          order by created_at desc limit 3) t where t.is_correct = false) as wrong_tail,
      (select count(*)::int from ai_messages where user_id = ${userId} and lesson_id = ${lessonId} and step_id = ${stepId}
          and status in ('ok','fallback') and mode <> 'ask' and run_id is null and created_at >= ${since}) as talks,
      exists (select 1 from learning_events where user_id = ${userId} and lesson_id = ${lessonId} and step_id = ${stepId}
          and kind = 'step_stuck' and created_at >= ${since}) as already`;
  if (s.solved || s.already || (s.wrong_tail < 3 && s.talks < 4)) return false;
  await sql`insert into learning_events (user_id, lesson_id, step_id, kind, source)
            values (${userId}, ${lessonId}, ${stepId}, 'step_stuck', 'script')`;
  return true;
}
