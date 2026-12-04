// POST /api/tutor, mode "ask" — Тьютор спрашивает сам (A10, docs/ai-ask.md).
//
// Шаг урока answer_type "open": вопрос задаёт Тьютор (prompt шага), участник отвечает своими словами.
// Порядок: согласия → выключатель тьютора → урок и шаг → повтор request_id → тревожный текст (заготовка сразу,
// без ИИ; у эксперта — только в бережном режиме) → «не знаю / подскажите» (подсказка, без ИИ) → лимиты →
// фильтр личных данных → ИИ (15 с, один повтор) → проверка ответа ИИ → журнал ai_messages.
// accept / fallback — сервер сам пишет попытку (attempts.answer.text — строка тетради) и прогресс урока.
// clarify — одно уточнение, не больше двух на шаг (считает сервер по ai_messages). Любой сбой ИИ и лимит —
// fallback: ответ сохраняется как есть, участник идёт дальше. Ответ ИИ, который не показали, — в ai_raw.

import type postgres from 'postgres';
import { chat, AiUnavailable, type AiResult } from '../ai';
import {
  ASK_ANSWER_MAX,
  ASK_MAX_CLARIFY,
  ASK_MAX_TOKENS,
  ASK_PROMPT_VERSION,
  ASK_TEMPERATURE,
  askFallback,
  askHelp,
  buildAskMessages,
  isHelpRequest,
  parseAskReply,
  type AskReply,
  type Confirmed,
} from '../ask';
import { isExpert } from '../edition';
import { HttpError, json } from '../http';
import { stepsOf, type Lang, type Step } from '../lessons';
import { HIDDEN_TEXT, piiBlockMessage, piiReason, redactPii } from '../pii';
import { loadPiiDict } from '../piiDict';
import { hitLimits, TUTOR_LIMITS } from '../rateLimit';
import { say } from '../terms';
import { crisisText, isDistress } from '../tutor';
import { tutorAllowed } from '../tutorAccess';
import { contentOf, requireLesson, saveAttempt, subjectTitle, type LessonRow, type Viewer } from './lessons';
import { AI_TIMEOUT_MS, logMessage, rawForTeacher, RETRY_BEFORE_MS } from './tutor';

type Obj = Record<string, unknown>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUDGE = 'Ответь одним объектом json: {"verdict": "accept | clarify | fallback | say", "message": "…", "text": "… или null", "flags": []}';

type Out = { verdict: 'accept' | 'clarify' | 'fallback' | 'say' | 'help'; message: string; kind?: 'crisis' | 'blocked'; text?: string; attempt_id?: string; progress?: unknown; clarify_left: number; source: 'ai' | 'fallback' | 'crisis' | 'blocked' | 'help'; repeated?: boolean };

/**
 * «Бережный режим» автора курса (D6, миграция 017 — у Светы): участник в потоке с groups.careful_mode.
 * Пока колонки нет (017 не применена) — выключен: запрос с неизвестной колонкой → false, без ошибки 500.
 */
async function carefulOn(sql: postgres.Sql, userId: string): Promise<boolean> {
  try {
    const [row] = await sql<{ ok: boolean }[]>`
      select exists (select 1 from group_members gm join groups g on g.id = gm.group_id
                      where gm.user_id = ${userId} and gm.role = 'student' and g.careful_mode) as ok`;
    return Boolean(row?.ok);
  } catch (e) {
    if ((e as { code?: string })?.code === '42703') return false; // undefined_column
    throw e;
  }
}

export async function postAsk(sql: postgres.Sql, v0: Viewer, body: Obj, lang: Lang): Promise<Response> {
  const raw = typeof body.answer === 'string' ? body.answer : '';
  // Тревожный текст до ИИ: в колледже — всегда; у эксперта — только в «Бережном режиме» автора (решение Светы 04.12, D6)
  const careful = !isExpert() || (v0.user ? await carefulOn(sql, v0.user.id) : false);
  const distress = careful && isDistress(raw);
  // Доступ закончился — тьютор закрыт, но тревожный текст получает заготовку (как mode chat)
  if (v0.ended && !distress) throw new HttpError(403, 'access_ended', say('accessEnded'));
  const v = distress ? { ...v0, ended: true } : v0;
  if (!v.user || !v.canSave) throw new HttpError(403, 'no_consent', 'Тьютор включится, когда будут согласия. Пока — подсказки урока.');
  const userId = v.user.id;
  if (!(await tutorAllowed(sql, userId))) throw new HttpError(403, 'tutor_off', say('tutorOff'));
  if (typeof body.request_id !== 'string' || !UUID.test(body.request_id)) throw new HttpError(400, 'bad_request', 'Обновите приложение и попробуйте ещё раз.');
  const requestId = body.request_id;
  const row = await requireLesson(sql, v, lang, body.lesson_id);
  const { content } = contentOf(row);
  const steps = stepsOf(content);
  const step = steps.find((s) => s.id === body.step_id);
  if (typeof body.step_id !== 'string' || !step) throw new HttpError(404, 'step_not_found', 'Шаг урока не найден.');
  if (step.answer_type !== 'open') throw new HttpError(400, 'not_open', 'Тьютор спрашивает сам только в личном вопросе урока.');

  const prev = await repeated(sql, userId, row, step, requestId);
  if (prev) return json(200, prev);

  const answer = raw.replace(/\s+/g, ' ').trim();
  if (!distress && (!answer || Array.from(raw).length > ASK_ANSWER_MAX)) {
    throw new HttpError(400, 'bad_answer', `Ответ — от 1 до ${ASK_ANSWER_MAX} знаков.`);
  }
  const base = { userId, lessonId: row.id, stepId: step.id, mode: 'ask' as const, requestId, language: lang, materialRef: `${row.subject_id}/${row.slug}:${step.id}`, promptVersion: ASK_PROMPT_VERSION };
  const round = await clarifyCount(sql, userId, row.id, step.id);
  const left = (r: number) => Math.max(0, ASK_MAX_CLARIFY - r);

  // Тревожный текст — первым, без ИИ, лимитов и фильтра; ответ в тетрадь не пишем
  if (distress) {
    const message = crisisText(lang);
    try {
      await logMessage(sql, { ...base, question: 'distress:ask', answer: message, replyKind: 'crisis', status: 'refused' });
    } catch (e) {
      console.error('ask crisis log', (e as Error)?.message);
    }
    return json(200, { verdict: 'say', kind: 'crisis', message, clarify_left: left(round), source: 'crisis' } satisfies Out);
  }

  const dict = await loadPiiDict();
  const r = redactPii(answer, dict);

  // «Не знаю», «подскажите», «что вы имеете в виду» — не ответ (решение Светы 04.12): без ИИ и лимитов, в тетрадь
  // не пишем, уточнение не тратим. Подсказка и тот же вопрос — или прошлое уточнение Тьютора, если оно было.
  if (isHelpRequest(answer)) {
    const asked = round > 0 ? (await lastClarify(sql, userId, row.id, step.id))?.asked : undefined;
    const message = askHelp(step, lang, asked);
    await logMessage(sql, { ...base, question: r.block.length ? piiReason(r.block) : r.text, answer: message, replyKind: 'explain', status: 'ok' });
    return json(200, { verdict: 'help', message, clarify_left: left(round), source: 'help' } satisfies Out);
  }

  // Сохранить как есть — общий исход для лимита, сбоя ИИ и третьей попытки
  // Ответ с личными данными (телефон, документ, фамилия из словаря) в тетрадь не пишем — как ответ словом (#103)
  const keep = async (message: string, status: 'fallback' | 'limit' | 'error', ai?: AiResult, aiRaw?: string | null, question = r.text): Promise<Response> => {
    const stored = r.block.length ? { ...HIDDEN_TEXT } : { text: answer };
    const saved = await saveAttempt(sql, { userId, row, step, stored, correct: true, hints: 0, requestId, language: lang });
    await logMessage(sql, { ...base, question, answer: message, aiRaw: aiRaw ?? null, status, ai });
    return json(200, { verdict: 'fallback', message, text: stored.text, attempt_id: saved.attemptId, progress: saved.progress, clarify_left: 0, source: 'fallback' } satisfies Out);
  };

  // Лимит — шаг не держим: ответ сохраняется как есть (в журнал — без текста участника, фильтр ещё не решал)
  const limit = await hitLimits(userId, TUTOR_LIMITS);
  if (!limit.ok) return keep(askFallback(step, lang), 'limit', undefined, null, '[лимит] ask');

  // Блокирующие личные данные — не отправляем в ИИ и не сохраняем, просим убрать
  if (r.block.length) {
    const message = piiBlockMessage(lang);
    await logMessage(sql, { ...base, question: piiReason(r.block), answer: message, status: 'blocked' });
    return json(200, { verdict: 'say', kind: 'blocked', message, clarify_left: left(round), source: 'blocked' } satisfies Out);
  }

  const messages = buildAskMessages({
    lang,
    course: subjectTitle(row, lang),
    step,
    answer: r.text,
    round,
    confirmed: await confirmedAnswers(sql, userId, row, steps, step.id, dict),
    prev: await lastClarify(sql, userId, row.id, step.id),
  });
  const started = Date.now();
  let ai: AiResult | undefined;
  let parsed: AskReply | null = null;
  const raws: string[] = [];
  for (let i = 0; i < 2 && !parsed; i++) {
    if (i > 0 && Date.now() - started >= RETRY_BEFORE_MS) break;
    try {
      ai = await chat(i === 0 ? messages : [...messages, { role: 'user', content: NUDGE }], { timeoutMs: AI_TIMEOUT_MS, maxTokens: ASK_MAX_TOKENS, temperature: ASK_TEMPERATURE });
      parsed = parseAskReply(ai.text, r.text, round);
      if (!parsed) raws.push(rawForTeacher(ai) ?? '');
    } catch (e) {
      if (!(e instanceof AiUnavailable)) throw e;
      console.error('ask ai', e.message);
      break;
    }
  }
  if (!parsed) return keep(askFallback(step, lang), ai ? 'fallback' : 'error', ai, raws.length ? raws.join('\n⟂ ') : rawForTeacher(ai), r.text);

  // Ответ ИИ — тоже через фильтр: личные данные в реплике или формулировке — не показываем
  const shown = redactPii(parsed.message + ('text' in parsed ? '\n' + parsed.text : ''), dict);
  if (shown.block.length) return keep(askFallback(step, lang), 'fallback', ai, parsed.message, r.text);

  if (parsed.verdict === 'clarify') {
    await logMessage(sql, { ...base, question: r.text, answer: parsed.message, replyKind: 'question', status: 'ok', ai });
    return json(200, { verdict: 'clarify', message: parsed.message, clarify_left: left(round + 1), source: 'ai' } satisfies Out);
  }
  if (parsed.verdict === 'say') {
    // Заготовка с телефоном и тревожный журнал (crisis → куратору) — только в бережном режиме; без него — реплика ИИ
    const crisis = parsed.support && careful;
    const message = crisis ? `${parsed.message} ${crisisText(lang)}`.trim() : parsed.message;
    await logMessage(sql, { ...base, question: r.text, answer: message, replyKind: crisis ? 'crisis' : 'redirect', status: 'ok', ai });
    return json(200, { verdict: 'say', ...(crisis ? { kind: 'crisis' as const } : {}), message, clarify_left: left(round), source: 'ai' } satisfies Out);
  }
  // accept / fallback: в тетрадь — формулировка ИИ (accept) или слова участника; метки фильтра ([возраст]) не пишем
  const text = parsed.verdict === 'accept' && !r.replaced.length && !/\[[^\]]+\]/.test(parsed.text) ? parsed.text : answer;
  const saved = await saveAttempt(sql, { userId, row, step, stored: { text }, correct: true, hints: 0, requestId, language: lang });
  await logMessage(sql, { ...base, question: r.text, answer: parsed.message, replyKind: 'confirm', status: parsed.verdict === 'accept' ? 'ok' : 'fallback', ai });
  return json(200, { verdict: parsed.verdict, message: parsed.message, text, attempt_id: saved.attemptId, progress: saved.progress, clarify_left: 0, source: 'ai' } satisfies Out);
}

/** Уточнений на шаге после последнего сохранённого ответа (переспросить шаг заново можно — счёт с нуля). */
async function clarifyCount(sql: postgres.Sql, userId: string, lessonId: string, stepId: string): Promise<number> {
  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from ai_messages m
     where m.user_id = ${userId} and m.lesson_id = ${lessonId} and m.step_id = ${stepId} and m.mode = 'ask'
       and m.status = 'ok' and m.reply_kind = 'question' and m.run_id is null
       and m.created_at > coalesce((select max(created_at) from attempts a
                                     where a.user_id = ${userId} and a.lesson_id = ${lessonId} and a.step_id = ${stepId}), '-infinity')`;
  return n;
}

/** Последнее уточнение на шаге (после последнего сохранённого ответа) и на что оно было — ИИ видит, что спрашивал. */
async function lastClarify(sql: postgres.Sql, userId: string, lessonId: string, stepId: string): Promise<{ asked: string; answer: string } | undefined> {
  const [m] = await sql<{ question: string; answer: string }[]>`
    select question, answer from ai_messages m
     where m.user_id = ${userId} and m.lesson_id = ${lessonId} and m.step_id = ${stepId} and m.mode = 'ask'
       and m.status = 'ok' and m.reply_kind = 'question' and m.run_id is null and m.answer is not null
       and m.created_at > coalesce((select max(created_at) from attempts a
                                     where a.user_id = ${userId} and a.lesson_id = ${lessonId} and a.step_id = ${stepId}), '-infinity')
     order by m.created_at desc limit 1`;
  return m ? { asked: m.answer, answer: m.question } : undefined;
}

/**
 * Ответы участника на прошлые шаги урока — последняя попытка по каждому шагу, по порядку шагов. Текст (open, text),
 * выбранный вариант (choice) или сами поля ответа — так Тьютор видит и оценку, и «твёрдое да», в каком бы шаге
 * их ни сохранили. Скрытые ответы (личные данные) и блокирующее фильтром — не передаём.
 */
async function confirmedAnswers(sql: postgres.Sql, userId: string, row: LessonRow, steps: Step[], current: string, dict: Awaited<ReturnType<typeof loadPiiDict>>): Promise<Confirmed[]> {
  const rows = await sql<{ step_id: string; answer: Obj }[]>`
    select distinct on (step_id) step_id, answer from attempts
     where user_id = ${userId} and lesson_id = ${row.id} and step_id <> ${current} and not is_independent
     order by step_id, created_at desc`;
  const by = new Map(rows.map((x) => [x.step_id, x.answer]));
  const out: Confirmed[] = [];
  for (const s of steps) {
    const a = by.get(s.id);
    if (!a || a.pii === true || 'watched' in a) continue;
    let text = '';
    if (typeof a.text === 'string') text = a.text;
    else if (Number.isInteger(a.choice) && Array.isArray(s.options)) text = String(s.options[a.choice as number] ?? '');
    else text = JSON.stringify(a).slice(0, 300);
    if (!text.trim()) continue;
    const red = redactPii(text, dict);
    if (red.block.length) continue;
    out.push({ title: String(s.title || s.id), text: red.text });
  }
  return out;
}

/** Повтор того же нажатия — прежний ответ без второго вызова ИИ. Тот же request_id на другом шаге — ошибка клиента. */
async function repeated(sql: postgres.Sql, userId: string, row: LessonRow, step: Step, requestId: string): Promise<Out | null> {
  const [m] = await sql<{ answer: string | null; status: string; reply_kind: string | null; lesson_id: string; step_id: string; mode: string }[]>`
    select answer, status, reply_kind, lesson_id, step_id, mode from ai_messages where user_id = ${userId} and request_id = ${requestId}`;
  if (!m) return null;
  if (m.lesson_id !== row.id || m.step_id !== step.id || m.mode !== 'ask') throw new HttpError(409, 'request_reused', 'Обновите приложение и попробуйте ещё раз.');
  const message = m.answer ?? '';
  if (m.reply_kind === 'crisis') return { verdict: 'say', kind: 'crisis', message, clarify_left: 0, source: 'crisis', repeated: true };
  if (m.status === 'blocked') return { verdict: 'say', kind: 'blocked', message, clarify_left: 0, source: 'blocked', repeated: true };
  if (m.reply_kind === 'question') return { verdict: 'clarify', message, clarify_left: 0, source: 'ai', repeated: true };
  if (m.reply_kind === 'explain') return { verdict: 'help', message, clarify_left: 0, source: 'help', repeated: true };
  if (m.reply_kind === 'redirect') return { verdict: 'say', message, clarify_left: 0, source: 'ai', repeated: true };
  const [a] = await sql<{ id: string; answer: Obj }[]>`select id, answer from attempts where user_id = ${userId} and request_id = ${requestId}`;
  const verdict = m.status === 'ok' ? 'accept' : 'fallback';
  return { verdict, message, text: typeof a?.answer.text === 'string' ? a.answer.text : '', ...(a ? { attempt_id: a.id } : {}), clarify_left: 0, source: m.status === 'ok' ? 'ai' : 'fallback', repeated: true };
}
