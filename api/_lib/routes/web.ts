// Кабинет автора курса в браузере (режим «эксперт», #108; webSession.ts, миграция 015, docs/web-login.md).
// POST /api/web/link        — из Telegram (кабинет, кнопка «В браузере»): одноразовая ссылка входа, 5 мин
// POST /api/web/login       — { token } из ссылки → cookie сессии; бот пишет автору о входе
// POST /api/web/logout      — выйти в этом браузере
// POST /api/web/logout-all  — выйти во всех браузерах (из Telegram или из браузера)
// В колледже — 404.

import { db } from '../db';
import { brand, isExpert } from '../edition';
import { env } from '../env';
import { HttpError, json } from '../http';
import { readJson, requireIdentity, requireTelegram } from '../session';
import { requireStaff } from '../staff';
import {
  consumeLogin,
  cookieKey,
  createLoginLink,
  deviceOf,
  isRawKey,
  LOGIN_TTL_MIN,
  revokeAll,
  revokeSession,
  sameSite,
  sessionCookie,
} from '../webSession';

/** Адрес приложения: APP_URL (если задан), иначе тот, на который пришёл запрос. */
export function appOrigin(req: Request): string {
  const configured = env('APP_URL');
  try {
    if (configured) return new URL(configured).origin;
  } catch {
    // опечатка в APP_URL — берём адрес запроса
  }
  return new URL(req.url).origin;
}

/** Сообщение автору в Telegram. Подменяется в тестах; сбой отправки вход не ломает. */
export const notifier = {
  send: async (chatId: number, text: string): Promise<void> => {
    const token = env('BOT_TOKEN');
    if (!token) return;
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(3000),
    });
  },
};

/** «04.12 16:40» по времени Казахстана (UTC+5) */
const kzStamp = (d: Date) => {
  const t = new Date(d.getTime() + 5 * 3600_000).toISOString();
  return `${t.slice(8, 10)}.${t.slice(5, 7)} ${t.slice(11, 16)}`;
};

/** Вход из браузера — только у эксперта; в колледже адресов нет (404). */
function requireExpert(): void {
  if (!isExpert()) throw new HttpError(404, 'not_found', 'Нет такого адреса.');
}

export async function postWebLink(req: Request): Promise<Response> {
  requireExpert();
  const identity = requireTelegram(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const url = await createLoginLink(sql, staff.id, identity.telegramUserId, appOrigin(req));
  return json(200, { url, expires_min: LOGIN_TTL_MIN });
}

export async function postWebLogin(req: Request): Promise<Response> {
  requireExpert();
  if (!sameSite(req)) throw new HttpError(403, 'cross_site', 'Откройте ссылку для входа целиком.');
  const body = await readJson(req);
  if (!isRawKey(body.token)) throw new HttpError(400, 'bad_token', 'Ссылка для входа неполная. Получите новую в боте: /cabinet.');
  const ua = req.headers.get('user-agent');
  const sql = db();
  // Прежняя сессия этого браузера (вошёл заново) — закрыть, чтобы не висела до конца срока
  const previous = cookieKey(req);
  if (previous) await revokeSession(sql, previous);
  const login = await consumeLogin(sql, body.token, ua);
  if (!login) {
    throw new HttpError(401, 'login_expired', 'Ссылка для входа устарела или уже открыта. Получите новую в боте: /cabinet.');
  }
  const now = new Date();
  try {
    await notifier.send(
      login.telegramUserId,
      `Вход в кабинет «${brand()}» из браузера: ${kzStamp(now)} (время Казахстана), ${deviceOf(ua)}.\n` +
        'Если это не вы — отправьте мне /logout_all: выйду из кабинета во всех браузерах.',
    );
  } catch (e) {
    console.error('web login notify', (e as Error)?.message); // вход всё равно состоялся
  }
  return json(200, { ok: true }, { 'set-cookie': sessionCookie(login.sessionKey) });
}

export async function postWebLogout(req: Request): Promise<Response> {
  requireExpert();
  if (!sameSite(req)) throw new HttpError(403, 'cross_site', 'Выйти можно только со страницы кабинета.');
  const key = cookieKey(req);
  if (key) await revokeSession(db(), key);
  return json(200, { ok: true }, { 'set-cookie': sessionCookie(null) });
}

export async function postWebLogoutAll(req: Request): Promise<Response> {
  requireExpert();
  const identity = requireIdentity(req);
  const sql = db();
  const staff = await requireStaff(sql, identity.telegramUserId);
  const closed = await revokeAll(sql, staff.id);
  return json(200, { ok: true, closed }, identity.web ? { 'set-cookie': sessionCookie(null) } : {});
}
