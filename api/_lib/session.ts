// Кто делает запрос: по проверенному initData из заголовка X-Telegram-Init-Data; в режиме «эксперт» без него —
// по сессии кабинета в браузере (webSession.ts): её находит маршрутизатор и кладёт сюда (webIdentity).

import { INIT_DATA_HEADER, verifyInitData, type TelegramIdentity } from './auth';
import { requireEnv } from './env';
import { HttpError } from './http';

const WEB = new WeakMap<Request, TelegramIdentity>();

/** Маршрутизатор: у запроса действующая сессия кабинета в браузере (только expert, только без initData). */
export function setWebIdentity(req: Request, identity: TelegramIdentity): void {
  WEB.set(req, identity);
}

export function requireIdentity(req: Request): TelegramIdentity {
  if (!req.headers.get(INIT_DATA_HEADER)) {
    const web = WEB.get(req);
    if (web) return web;
  }
  return requireTelegram(req);
}

/** Только Telegram: выдать ссылку входа в браузер может открытый в Telegram кабинет, но не сам браузер. */
export function requireTelegram(req: Request): TelegramIdentity {
  const result = verifyInitData(req.headers.get(INIT_DATA_HEADER), requireEnv('BOT_TOKEN'));
  if (!result.ok) {
    throw new HttpError(401, 'unauthorized', 'Откройте приложение заново из Telegram.');
  }
  return result.identity;
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new HttpError(400, 'bad_json', 'Не удалось прочитать запрос.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'bad_json', 'Не удалось прочитать запрос.');
  }
  return body as Record<string, unknown>;
}
