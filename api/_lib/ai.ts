// Внешний ИИ — API в формате OpenAI (docs/decisions.md: DeepSeek). Ключ и модель — только из окружения.
// Поле user в запрос не кладём (правило 2: никаких идентификаторов студента).

import { env } from './env';

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export interface AiResult {
  text: string;
  provider: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  latencyMs: number;
  /** почему модель закончила (stop / length / content_filter …) — для разбора пустых ответов */
  finishReason: string | null;
  /** длина скрытых рассуждений модели (reasoning_content), если провайдер их отдаёт; сам текст не храним */
  reasoningLength: number;
}

export class AiUnavailable extends Error {}

const BASE_URL: Record<string, string> = { deepseek: 'https://api.deepseek.com' };

export function aiConfigured(): boolean {
  return Boolean(env('AI_API_KEY') && env('AI_MODEL') && (env('AI_BASE_URL') || BASE_URL[env('AI_PROVIDER') ?? '']));
}

/** Цена за миллион токенов — из окружения (AI_PRICE_IN / AI_PRICE_OUT, USD); не задана — стоимость не считаем. */
function cost(input: number | null, output: number | null): number | null {
  const pin = Number(env('AI_PRICE_IN'));
  const pout = Number(env('AI_PRICE_OUT'));
  if (!Number.isFinite(pin) || !Number.isFinite(pout) || !env('AI_PRICE_IN') || input === null || output === null) return null;
  return Math.round(((input * pin + output * pout) / 1e6) * 1e6) / 1e6;
}

export async function chat(
  messages: ChatMessage[],
  o: { timeoutMs: number; maxTokens?: number; temperature?: number; json?: boolean },
  fetchImpl: typeof fetch = fetch,
): Promise<AiResult> {
  const provider = env('AI_PROVIDER') ?? 'deepseek';
  const base = (env('AI_BASE_URL') ?? BASE_URL[provider] ?? '').replace(/\/+$/, '');
  const key = env('AI_API_KEY');
  const model = env('AI_MODEL');
  if (!base || !key || !model) throw new AiUnavailable('not configured');
  const started = Date.now();
  let res: Response;
  try {
    res = await fetchImpl(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        messages,
        temperature: o.temperature ?? 0.3,
        max_tokens: o.maxTokens ?? 300,
        // JSON-режим DeepSeek иногда возвращает только пробелы (живая проверка 01.12) — включаем его по запросу
        ...(o.json ? { response_format: { type: 'json_object' } } : {}),
        stream: false,
      }),
      signal: AbortSignal.timeout(o.timeoutMs),
    });
  } catch (e) {
    throw new AiUnavailable((e as Error)?.name || 'fetch');
  }
  if (!res.ok) throw new AiUnavailable(`http ${res.status}`);
  let j: {
    choices?: { message?: { content?: unknown; reasoning_content?: unknown }; finish_reason?: unknown }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  try {
    j = (await res.json()) as typeof j;
  } catch {
    throw new AiUnavailable('bad json');
  }
  const choice = j.choices?.[0];
  const text = choice?.message?.content ?? '';
  if (typeof text !== 'string') throw new AiUnavailable('no content');
  const reasoning = choice?.message?.reasoning_content;
  const finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason : null;
  const inputTokens = j.usage?.prompt_tokens ?? null;
  const outputTokens = j.usage?.completion_tokens ?? null;
  return {
    text, provider, model, inputTokens, outputTokens, costUsd: cost(inputTokens, outputTokens), latencyMs: Date.now() - started,
    finishReason, reasoningLength: typeof reasoning === 'string' ? reasoning.length : 0,
  };
}
