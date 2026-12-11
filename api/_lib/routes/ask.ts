// POST /api/tutor, mode "ask" — Тьютор спрашивает сам (A10, docs/ai-ask.md).
//
// Шаг урока answer_type "open": вопрос задаёт Тьютор (prompt шага), участник отвечает своими словами.
// Порядок: согласия → выключатель тьютора → урок и шаг → повтор request_id → тревожный текст (заготовка сразу,
// без ИИ; у эксперта — только в бережном режиме) → «не знаю / подскажите» (подсказка, без ИИ) → лимиты →
// фильтр личных данных → ИИ (15 с, один повтор) → проверка ответа ИИ → журнал ai_messages.
// accept / fallback — сервер сам пишет попытку (attempts.answer.text — строка тетради, слова участника дословно)
// и прогресс урока. clarify — одно уточнение, не больше двух на шаг (считает сервер по ai_messages). Любой сбой ИИ
// и лимит — fallback: ответ сохраняется как есть, участник идёт дальше. Ответ ИИ, который не показали, — в ai_raw.
// Уточнение автора (followup шага): ИИ на таком шаге сам не уточняет; ответ на уточнение (followup: true) — без ИИ,
// после тех же проверок (тревожный текст, личные данные, «не знаю»), дописывается в строку тетради (followupText).

import type postgres from 'postgres';
import { chat, AiUnavailable, type AiResult } from '../ai';
import {
  ASK_ANSWER_MAX,
  ASK_MAX_CLARIFY,
  ASK_MAX_TOKENS,
  ASK_PII_MESSAGE,
  ASK_PROMPT_VERSION,
  ASK_TEMPERATURE,
  askFallback,
  askHelp,
  buildAskMessages,
  followupOf,
  isHelpRequest,
  parseAskReply,
  type AskReply,
  type Confirmed,
} from '../ask';
import { carefulFor } from '../careful';
import { HttpError, json } from '../http';
import { stepsOf, type Lang, type Step } from '../lessons';
import { redactPii, typedPii } from '../pii';
import { lastRestart, withRestarts } from '../restarts';
import { loadPiiDict } from '../piiDict';
import { hitLimits, TUTOR_LIMITS } from '../rateLimit';
import { say } from '../terms';
import { crisisText, isDistress } from '../tutor';
import { tutorAllowed } from '../tutorAccess';
import { contentOf, followupText, lessonProgress, requireLesson, saveAttempt, subjectTitle, type LessonRow, type Viewer } from './lessons';
import { AI_TIMEOUT_MS, logMessage, rawForTeacher, RETRY_BEFORE_MS, type LogRow } from './tutor';

type Obj = Record<string, unknown>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUDGE = 'Ответь одним объектом json: {"verdict": "accept | clarify | fallback | say", "message": "…", "text": "… или null", "flags": []}';
// Повтор того же нажатия, пока первый запрос ещё идёт: ждём его итог (опрос раз в WAIT_MS, до ~40 с). Первый запрос
// в худшем случае идёт 30–35 с (два вызова ИИ); клиент на 409 in_progress всё равно повторяет сам через пару секунд.
const WAIT_MS = 400;
const WAIT_TRIES = 100;
// Бронь старше функции (vercel.json maxDuration 60 с) — процесс оборвался между бронью и итогом: бронь мёртвая, снимаем
const PENDING_DEAD_S = 90;
// Попытка уже лежит, а бронь стоит дольше этого — оборвалось между попыткой и журналом: отвечаем по попытке
const ATTEMPT_ORPHAN_S = 10;

type Out = { verdict: 'accept' | 'clarify' | 'fallback' | 'say' | 'help'; message: string; kind?: 'crisis' | 'blocked'; text?: string; attempt_id?: string; progress?: unknown; clarify_left: number; source: 'ai' | 'fallback' | 'crisis' | 'blocked' | 'help' | 'followup'; repeated?: boolean };

export async function postAsk(sql: postgres.Sql, v0: Viewer, body: Obj, lang: Lang): Promise<Response> {
  const raw = typeof body.answer === 'string' ? body.answer : '';
  // Тревожный текст до ИИ: в колледже — всегда; у эксперта — только в «Бережном режиме» потока этого курса (D6, careful.ts)
  const careful = await carefulFor(sql, v0.user?.id, body.lesson_id);
  const distress = careful && isDistress(raw);
  // Доступ закончился — тьютор закрыт, но тревожный текст получает заготовку (как mode chat)
  if (v0.ended && !distress) throw new HttpError(403, 'access_ended', say('accessEnded'));
  const v = distress ? { ...v0, ended: true } : v0;
  if (!v.user || !v.canSave) throw new HttpError(403, 'no_consent', 'Тьютор включится, когда будут согласия. Пока работают подсказки урока.');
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
  const followup = body.followup === true; // ответ на уточнение автора
  if (followup && !followupOf(step)) throw new HttpError(400, 'no_followup', 'У этого шага нет уточнения. Обновите приложение.');

  // Повтор того же нажатия: готовый ответ — сразу; первый запрос ещё идёт — ждём его, ИИ второй раз не зовём
  const waitFirst = async (): Promise<Response> => {
    for (let i = 0; i < WAIT_TRIES; i++) {
      const p = await repeated(sql, userId, row, step, requestId, lang);
      if (p && p !== 'pending') return json(200, p);
      if (!p) break; // первый запрос упал и снял бронь — пусть клиент нажмёт ещё раз
      await new Promise((r) => setTimeout(r, WAIT_MS));
    }
    throw new HttpError(409, 'in_progress', 'Ответ ещё готовится. Подождите немного и попробуйте снова.');
  };
  const prev = await repeated(sql, userId, row, step, requestId, lang);
  if (prev === 'pending') return waitFirst();
  if (prev) return json(200, prev);

  const answer = raw.replace(/\s+/g, ' ').trim();
  if (!distress && (!answer || Array.from(raw).length > ASK_ANSWER_MAX)) {
    throw new HttpError(400, 'bad_answer', `Ответ: от 1 до ${ASK_ANSWER_MAX} знаков.`);
  }
  const base = { userId, lessonId: row.id, stepId: step.id, mode: 'ask' as const, requestId, language: lang, materialRef: `${row.subject_id}/${row.slug}:${step.id}`, promptVersion: ASK_PROMPT_VERSION };

  // Бронь request_id до любой записи и до ИИ (ревью Светы к #119, п. 3): строка ai_messages «в работе»; второй такой же
  // запрос на неё натыкается (on conflict do nothing) и ждёт первый. Итог заменяет бронь в одной транзакции.
  const [pend] = await sql<{ id: string }[]>`
    insert into ai_messages (user_id, lesson_id, step_id, mode, question, material_ref, status, language, request_id, prompt_version)
    values (${userId}, ${row.id}, ${step.id}, 'ask', '[в работе]', ${base.materialRef}, 'pending', ${lang}, ${requestId}, ${ASK_PROMPT_VERSION})
    on conflict (user_id, request_id) where request_id is not null do nothing
    returning id`;
  if (!pend) return waitFirst();
  const log = (r: LogRow): Promise<unknown> =>
    sql.begin(async (tx) => {
      await tx`delete from ai_messages where id = ${pend.id}`;
      await logMessage(tx as unknown as postgres.Sql, r);
    });
  try {
    return await answerAsk();
  } catch (e) {
    // сбой посреди ответа — бронь снимаем, чтобы повтор не ждал вечно
    await sql`delete from ai_messages where id = ${pend.id} and status = 'pending'`.catch(() => undefined);
    throw e;
  }

  async function answerAsk(): Promise<Response> {
    const round = await clarifyCount(sql, userId, row.id, step!.id);
    // У шага с уточнением автора ИИ уточняет не больше одного раза (п. 13 плана 07.12), у остальных — ASK_MAX_CLARIFY
    const maxClarify = followupOf(step!) ? ASK_MAX_CLARIFY - 1 : ASK_MAX_CLARIFY;
    const left = (n: number) => Math.max(0, maxClarify - n);
    const st = step!;

    // Тревожный текст — первым, без ИИ, лимитов и фильтра; ответ в тетрадь не пишем
    if (distress) {
      const message = crisisText(lang);
      await log({ ...base, question: 'distress:ask', answer: message, replyKind: 'crisis', status: 'refused' });
      return json(200, { verdict: 'say', kind: 'crisis', message, clarify_left: left(round), source: 'crisis' } satisfies Out);
    }

    const dict = await loadPiiDict();
    const r = redactPii(answer, dict);

    // Личные данные в ответе (телефон, документ, фамилия из словаря, возраст…) — одно правило для шага open с ИИ и без
    // (typedPii, как ответ словом; ревью Светы к #119): не сохраняем, в ИИ не отправляем, просим убрать. В журнал — только виды.
    if (typedPii(answer, dict)) {
      const message = ASK_PII_MESSAGE[lang];
      await log({ ...base, question: 'pii:' + [...r.block, ...r.replaced].sort().join(','), answer: message, status: 'blocked' });
      return json(200, { verdict: 'say', kind: 'blocked', message, clarify_left: left(round), source: 'blocked' } satisfies Out);
    }

    // «Не знаю», «подскажите», «что вы имеете в виду» — не ответ (решение Светы 04.12): без ИИ и лимитов, в тетрадь
    // не пишем, уточнение не тратим. Подсказка и тот же вопрос — или прошлое уточнение Тьютора, если оно было.
    if (isHelpRequest(answer)) {
      const asked = round > 0 && !followup ? (await lastClarify(sql, userId, row.id, st.id))?.asked : undefined;
      const message = askHelp(st, lang, asked, followup);
      await log({ ...base, question: answer, answer: message, replyKind: 'explain', status: 'ok' });
      return json(200, { verdict: 'help', message, clarify_left: left(round), source: 'help' } satisfies Out);
    }

    // Ответ на уточнение автора — без ИИ и лимитов: дословно в ту же строку тетради, через перевод строки
    if (followup) {
      const text = await followupText(sql, userId, row.id, st, answer, requestId);
      const saved = await saveAttempt(sql, { userId, row, step: st, stored: { text }, correct: true, hints: 0, requestId, language: lang });
      await log({ ...base, question: answer, answer: null, replyKind: 'confirm', status: 'ok' });
      return json(200, { verdict: 'accept', message: '', text, attempt_id: saved.attemptId, progress: saved.progress, clarify_left: 0, source: 'followup' } satisfies Out);
    }

    // Сохранить как есть — общий исход для лимита, сбоя ИИ и третьей попытки (личных данных в ответе здесь уже нет)
    // Ответы участника до уточнений Тьютора на этом шаге + этот ответ: в тетрадь идёт всё, что он написал (п. 13 плана
    // 07.12: Тьютор просит «дописать» недостающую часть, и дописанное не должно затирать первый ответ)
    const full = joinAnswers([...(round > 0 ? await clarifiedAnswers(sql, userId, row.id, st.id) : []), answer]);
    const keep = async (message: string, status: 'fallback' | 'limit' | 'error', ai?: AiResult, aiRaw?: string | null, question = answer): Promise<Response> => {
      const saved = await saveAttempt(sql, { userId, row, step: st, stored: { text: full }, correct: true, hints: 0, requestId, language: lang });
      await log({ ...base, question, answer: message, aiRaw: aiRaw ?? null, status, ai });
      return json(200, { verdict: 'fallback', message, text: full, attempt_id: saved.attemptId, progress: saved.progress, clarify_left: 0, source: 'fallback' } satisfies Out);
    };

    // Лимит — шаг не держим: ответ сохраняется как есть (в журнал — без текста участника)
    const limit = await hitLimits(userId, TUTOR_LIMITS);
    if (!limit.ok) return keep(askFallback(st, lang), 'limit', undefined, null, '[лимит] ask');

    // У шага с уточнением автора ИИ уточняет один раз и только неполный по карточке шага ответ (п. 13 плана 07.12:
    // короткий ответ в П2, шаг 3, был принят без просьбы раскрыть); потом заготовленное уточнение автора
    const aiRound = followupOf(st) ? Math.min(round + 1, ASK_MAX_CLARIFY) : round;
    const messages = buildAskMessages({
      lang,
      course: subjectTitle(row, lang),
      step: st,
      answer: r.text,
      round: aiRound,
      confirmed: await confirmedAnswers(sql, userId, row, steps, st.id, dict),
      prev: await lastClarify(sql, userId, row.id, st.id),
    });
    const started = Date.now();
    let ai: AiResult | undefined;
    let parsed: AskReply | null = null;
    const raws: string[] = [];
    for (let i = 0; i < 2 && !parsed; i++) {
      if (i > 0 && Date.now() - started >= RETRY_BEFORE_MS) break;
      try {
        ai = await chat(i === 0 ? messages : [...messages, { role: 'user', content: NUDGE }], { timeoutMs: AI_TIMEOUT_MS, maxTokens: ASK_MAX_TOKENS, temperature: ASK_TEMPERATURE });
        parsed = parseAskReply(ai.text, r.text, aiRound);
        if (!parsed) raws.push(rawForTeacher(ai) ?? '');
      } catch (e) {
        if (!(e instanceof AiUnavailable)) throw e;
        console.error('ask ai', e.message);
        break;
      }
    }
    if (!parsed) return keep(askFallback(st, lang), ai ? 'fallback' : 'error', ai, raws.length ? raws.join('\n⟂ ') : rawForTeacher(ai));

    // Реплика ИИ — тоже через фильтр: личные данные в ней — не показываем
    const shown = redactPii(parsed.message, dict);
    if (shown.block.length || shown.replaced.length) return keep(askFallback(st, lang), 'fallback', ai, parsed.message);

    if (parsed.verdict === 'clarify') {
      await log({ ...base, question: answer, answer: parsed.message, replyKind: 'question', status: 'ok', ai });
      return json(200, { verdict: 'clarify', message: parsed.message, clarify_left: left(round + 1), source: 'ai' } satisfies Out);
    }
    if (parsed.verdict === 'say') {
      // Заготовка с телефоном и тревожный журнал (crisis → куратору) — только в бережном режиме; без него — реплика ИИ
      const crisis = parsed.support && careful;
      const message = crisis ? `${parsed.message} ${crisisText(lang)}`.trim() : parsed.message;
      await log({ ...base, question: answer, answer: message, replyKind: crisis ? 'crisis' : 'redirect', status: 'ok', ai });
      return json(200, { verdict: 'say', ...(crisis ? { kind: 'crisis' as const } : {}), message, clarify_left: left(round), source: 'ai' } satisfies Out);
    }
    // accept / fallback: в тетрадь — слова участника дословно, не пересказ ИИ (замечание Эльвиры 05.12, п. 11);
    // после уточнения — вместе с ответом до него (full)
    const text = full;
    const saved = await saveAttempt(sql, { userId, row, step: st, stored: { text }, correct: true, hints: 0, requestId, language: lang });
    await log({ ...base, question: answer, answer: parsed.message, replyKind: 'confirm', status: parsed.verdict === 'accept' ? 'ok' : 'fallback', ai });
    return json(200, { verdict: parsed.verdict, message: parsed.message, text, attempt_id: saved.attemptId, progress: saved.progress, clarify_left: 0, source: 'ai' } satisfies Out);
  }
}


/** Уточнений на шаге после последнего сохранённого ответа (переспросить шаг заново можно — счёт с нуля).
 *  «Пройти урок заново» (019) — тоже с нуля: ответы удалены, а журнал Тьютора нет. */
async function clarifyCount(sql: postgres.Sql, userId: string, lessonId: string, stepId: string): Promise<number> {
  return withRestarts(async (on) => {
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from ai_messages m
       where m.user_id = ${userId} and m.lesson_id = ${lessonId} and m.step_id = ${stepId} and m.mode = 'ask'
         and m.status = 'ok' and m.reply_kind = 'question' and m.run_id is null
         and m.created_at > coalesce(greatest((select max(created_at) from attempts a
                                       where a.user_id = ${userId} and a.lesson_id = ${lessonId} and a.step_id = ${stepId}),
                                      ${lastRestart(sql, on, userId, lessonId)}), '-infinity')`;
    return n;
  });
}

/** Ответы участника, на которые Тьютор уточнял, на этом шаге после последнего сохранённого ответа и сброса урока (019), по порядку. */
async function clarifiedAnswers(sql: postgres.Sql, userId: string, lessonId: string, stepId: string): Promise<string[]> {
  return withRestarts(async (on) => {
    const rows = await sql<{ question: string }[]>`
      select question from ai_messages m
       where m.user_id = ${userId} and m.lesson_id = ${lessonId} and m.step_id = ${stepId} and m.mode = 'ask'
         and m.status = 'ok' and m.reply_kind = 'question' and m.run_id is null
         and m.created_at > coalesce(greatest((select max(created_at) from attempts a
                                       where a.user_id = ${userId} and a.lesson_id = ${lessonId} and a.step_id = ${stepId}),
                                      ${lastRestart(sql, on, userId, lessonId)}), '-infinity')
       order by m.created_at`;
    return rows.map((r) => r.question);
  });
}

/**
 * Строка тетради из ответов до уточнения и после: слова участника как есть, через пробел (не перевод строки: им
 * отделяется ответ на уточнение автора, followupPending). Если новый ответ уже содержит прежний (участник переписал
 * ответ целиком), прежний не повторяем. Без точки в конце прежнего ответа ставим точку.
 */
export function joinAnswers(parts: string[]): string {
  const norm = (t: string) => t.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const clean = parts.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
  // по целым словам: «Да» внутри «Да, это так» — повтор, а «а» внутри «начинает» — нет
  const kept = clean.filter((t, i) => !clean.slice(i + 1).some((later) => ` ${norm(later)} `.includes(` ${norm(t)} `)));
  return kept.map((t, i) => (i < kept.length - 1 && !/[.!?…]$/.test(t) ? `${t}.` : t)).join(' ');
}

/** Последнее уточнение на шаге (после последнего сохранённого ответа и сброса урока) и на что оно было — ИИ видит, что спрашивал. */
async function lastClarify(sql: postgres.Sql, userId: string, lessonId: string, stepId: string): Promise<{ asked: string; answer: string } | undefined> {
  return withRestarts(async (on) => {
    const [m] = await sql<{ question: string; answer: string }[]>`
      select question, answer from ai_messages m
       where m.user_id = ${userId} and m.lesson_id = ${lessonId} and m.step_id = ${stepId} and m.mode = 'ask'
         and m.status = 'ok' and m.reply_kind = 'question' and m.run_id is null and m.answer is not null
         and m.created_at > coalesce(greatest((select max(created_at) from attempts a
                                       where a.user_id = ${userId} and a.lesson_id = ${lessonId} and a.step_id = ${stepId}),
                                      ${lastRestart(sql, on, userId, lessonId)}), '-infinity')
       order by m.created_at desc limit 1`;
    return m ? { asked: m.answer, answer: m.question } : undefined;
  });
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
    if (!a || a.pii === true || 'watched' in a || Array.isArray(a.ok)) continue; // ok — отметки серии чтения, не текст участника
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

/** Повтор того же нажатия — прежний ответ без второго вызова ИИ; "pending" — первый запрос ещё идёт (бронь). Тот же request_id на другом шаге — ошибка клиента. */
async function repeated(sql: postgres.Sql, userId: string, row: LessonRow, step: Step, requestId: string, lang: Lang): Promise<Out | 'pending' | null> {
  const ms = await sql<{ id: string; answer: string | null; status: string; reply_kind: string | null; lesson_id: string; step_id: string; mode: string; age: number }[]>`
    select id, answer, status, reply_kind, lesson_id, step_id, mode, extract(epoch from now() - created_at)::float8 as age
      from ai_messages where user_id = ${userId} and request_id = ${requestId}`;
  let m: (typeof ms)[number] | undefined = ms[0];
  // Попытка пишется раньше журнала: параллельный повтор может застать её одну (ревью Светы, п. 3)
  const [a] = await sql<{ id: string; answer: Obj; lesson_id: string; step_id: string; age: number }[]>`
    select id, answer, lesson_id, step_id, extract(epoch from now() - created_at)::float8 as age
      from attempts where user_id = ${userId} and request_id = ${requestId}`;
  if (!m && !a) return null;
  const same = (x: { lesson_id: string; step_id: string } | undefined) => !x || (x.lesson_id === row.id && x.step_id === step.id);
  if (!same(m) || !same(a) || (m && m.mode !== 'ask')) throw new HttpError(409, 'request_reused', 'Обновите приложение и попробуйте ещё раз.');
  // Бронь без итога (ревью Светы к #119, после слияния). Обрыв процесса не должен держать request_id вечно:
  // — попытка уже лежит дольше ATTEMPT_ORPHAN_S — журнал не дописался: бронь снимаем, отвечаем по попытке;
  // — попытки нет, бронь старше PENDING_DEAD_S — мёртвая: снимаем, запрос идёт заново;
  // — иначе первый запрос ещё идёт: ответа пока нет.
  if (m?.status === 'pending') {
    const orphan = a && a.age > ATTEMPT_ORPHAN_S;
    if (!orphan && m.age <= PENDING_DEAD_S) return 'pending';
    await sql`delete from ai_messages where id = ${m.id} and status = 'pending'`;
    if (!a) return null;
    m = undefined;
  }
  const message = m?.answer ?? '';
  const left = Math.max(0, ASK_MAX_CLARIFY - (await clarifyCount(sql, userId, row.id, step.id)));
  if (m && !a) {
    if (m.reply_kind === 'crisis') return { verdict: 'say', kind: 'crisis', message, clarify_left: left, source: m.status === 'refused' ? 'crisis' : 'ai', repeated: true };
    if (m.status === 'blocked') return { verdict: 'say', kind: 'blocked', message, clarify_left: left, source: 'blocked', repeated: true };
    if (m.reply_kind === 'question') return { verdict: 'clarify', message, clarify_left: left, source: 'ai', repeated: true };
    if (m.reply_kind === 'explain') return { verdict: 'help', message, clarify_left: left, source: 'help', repeated: true };
    if (m.reply_kind === 'redirect') return { verdict: 'say', message, clarify_left: left, source: 'ai', repeated: true };
  }
  const accepted = m?.status === 'ok';
  const progress = await lessonProgress(sql, userId, row.id, row.content);
  return {
    verdict: accepted ? 'accept' : 'fallback',
    message: message || askFallback(step, lang),
    text: typeof a?.answer.text === 'string' ? a.answer.text : '',
    ...(a ? { attempt_id: a.id } : {}),
    progress,
    clarify_left: 0,
    source: accepted ? 'ai' : 'fallback',
    repeated: true,
  };
}
