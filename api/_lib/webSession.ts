// Вход в кабинет автора курса из браузера (режим «эксперт», #108; миграция 015, docs/web-login.md).
// Решение Светланы 04.12: «полноценный продукт, круче Спринта». Как в Спринте — без паролей, через Telegram;
// сверх Спринта: сессия в cookie, которую скрипт страницы не прочитает (HttpOnly), выход отсюда и «везде сразу»,
// сессия гаснет и без действий (2 ч), и через 12 ч; о каждом входе бот пишет автору.
//
//   Telegram (бот /cabinet или кнопка «В браузере» в кабинете) → одноразовая ссылка teacher.html#login=<ключ>, 5 мин
//   → POST /api/web/login { token } → cookie __Host-ct_web (HttpOnly, Secure, SameSite=Strict, 12 ч)
//   → запросы кабинета без initData: маршрутизатор находит сессию и передаёт её как вход сотрудника (session.ts).
//
// В базе — только sha256 ключей. Колледж этим не пользуется: всё за isExpert().

import { createHash, randomBytes } from 'node:crypto';
import type postgres from 'postgres';
import { INIT_DATA_HEADER, type TelegramIdentity } from './auth';
import { env } from './env';

type Sql = postgres.Sql | postgres.TransactionSql;

export const LOGIN_TTL_MIN = 5;
export const SESSION_HOURS = 12;
export const IDLE_HOURS = 2;
export const COOKIE = '__Host-ct_web';
const RAW = /^[A-Za-z0-9_-]{43}$/; // 32 байта base64url
const SEEN_EVERY_MS = 5 * 60_000; // last_seen_at обновляем не чаще раза в 5 минут

const hashOf = (purpose: string, raw: string) => createHash('sha256').update(`${purpose}:${raw}`).digest('hex');
const newRaw = () => randomBytes(32).toString('base64url');
export const isRawKey = (v: unknown): v is string => typeof v === 'string' && RAW.test(v);

/**
 * Одноразовая ссылка входа для сотрудника (userId), выданная из Telegram telegramUserId: вход сработает, только
 * пока у сотрудника тот же Telegram. origin — адрес приложения без слеша в конце.
 */
export async function createLoginLink(sql: Sql, userId: string, telegramUserId: number, origin: string): Promise<string> {
  const raw = newRaw();
  await sql`
    insert into web_login_tokens (token_hash, user_id, telegram_user_id, expires_at)
    values (${hashOf('login', raw)}, ${userId}, ${telegramUserId}, now() + make_interval(mins => ${LOGIN_TTL_MIN}))`;
  return `${origin}/teacher.html#login=${raw}`;
}

export interface WebLogin {
  sessionKey: string;
  telegramUserId: number;
}

/**
 * Ключ из ссылки → новая сессия. Ключ гаснет сразу (повтор, вторая вкладка — нет). Сотрудник должен быть
 * действующим и с Telegram. null — ключ неверный, просрочен, использован или человек больше не сотрудник.
 */
export async function consumeLogin(sql: postgres.Sql, raw: string): Promise<WebLogin | null> {
  return sql.begin(async (tx) => {
    const [t] = await tx<{ user_id: string; telegram_user_id: string }[]>`
      update web_login_tokens set used_at = now()
       where token_hash = ${hashOf('login', raw)} and used_at is null and expires_at > now()
       returning user_id, telegram_user_id::text`;
    if (!t) return null;
    const [u] = await tx<{ telegram_user_id: string }[]>`
      select telegram_user_id::text from users
       where id = ${t.user_id} and role in ('teacher', 'admin') and disabled_at is null
         and telegram_user_id = ${t.telegram_user_id}::bigint`;
    if (!u) return null;
    const sessionKey = newRaw();
    await tx`
      insert into web_sessions (token_hash, user_id, telegram_user_id, expires_at)
      values (${hashOf('session', sessionKey)}, ${t.user_id}, ${u.telegram_user_id}::bigint,
              now() + make_interval(hours => ${SESSION_HOURS}))`;
    return { sessionKey, telegramUserId: Number(u.telegram_user_id) };
  });
}

export function sessionCookie(key: string | null): string {
  return key
    ? `${COOKIE}=${key}; Path=/; Max-Age=${SESSION_HOURS * 3600}; HttpOnly; Secure; SameSite=Strict`
    : `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}

export function cookieKey(req: Request): string | undefined {
  const header = req.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) {
      const value = v.join('=');
      return RAW.test(value) ? value : undefined;
    }
  }
  return undefined;
}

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

/**
 * Запрос с того же сайта: страница кабинета, а не чужой сайт (SameSite=Strict уже не шлёт cookie с чужих
 * сайтов — это второй замок). Изменяющие запросы — только с заголовком Origin своего адреса.
 * Свой адрес — адрес запроса или APP_URL: на своём сервере Caddy принимает https, а до node запрос доходит
 * как http://… (server/index.ts), и браузерный Origin https://… с адресом запроса не совпал бы (ревью Эльвиры 63196).
 */
export function sameSite(req: Request): boolean {
  const site = req.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return false;
  const origin = req.headers.get('origin');
  if (origin) return origin === new URL(req.url).origin || origin === appOrigin(req);
  return req.method === 'GET' || req.method === 'HEAD';
}

/**
 * Куда пускает сессия браузера: только кабинет — адреса куратора, администратора, отчёта педагога, свой профиль
 * и названия уроков (для «Прогресса») на чтение, «выйти везде». Уроки с ответами, тьютор (платный ИИ), анкета,
 * согласие, обращения — только из Telegram (ревью Эльвиры 63196: белый список вместо чёрного).
 */
export function webAllowed(path: string, method: string): boolean {
  if (path.startsWith('/api/curator/') || path.startsWith('/api/admin/') || path.startsWith('/api/teacher/')) return true;
  if (method === 'GET' && (path === '/api/me' || path === '/api/lessons')) return true;
  return method === 'POST' && path === '/api/web/logout-all';
}

/** Вход по cookie: сессия действует, человек — действующий сотрудник. Только без initData (Telegram важнее). */
export async function sessionIdentity(sql: Sql, req: Request): Promise<TelegramIdentity | null> {
  if (req.headers.get(INIT_DATA_HEADER)) return null;
  const key = cookieKey(req);
  if (!key || !sameSite(req)) return null;
  const [s] = await sql<{ id: string; telegram_user_id: string; last_seen_at: Date }[]>`
    select s.id, u.telegram_user_id::text, s.last_seen_at
      from web_sessions s join users u on u.id = s.user_id
     where s.token_hash = ${hashOf('session', key)} and s.revoked_at is null and s.expires_at > now()
       and s.last_seen_at > now() - make_interval(hours => ${IDLE_HOURS})
       and u.role in ('teacher', 'admin') and u.disabled_at is null and u.telegram_user_id = s.telegram_user_id`;
  if (!s) return null;
  if (Date.now() - new Date(s.last_seen_at).getTime() > SEEN_EVERY_MS) {
    await sql`update web_sessions set last_seen_at = now() where id = ${s.id}`;
  }
  return { telegramUserId: Number(s.telegram_user_id), authDate: Math.floor(Date.now() / 1000), web: true };
}

/** Выйти в этом браузере. */
export async function revokeSession(sql: Sql, key: string): Promise<void> {
  await sql`update web_sessions set revoked_at = now() where token_hash = ${hashOf('session', key)} and revoked_at is null`;
}

/** Выйти везде: все сессии сотрудника и неиспользованные ссылки входа. Сколько сессий закрыли. */
export async function revokeAll(sql: Sql, userId: string): Promise<number> {
  await sql`update web_login_tokens set used_at = now() where user_id = ${userId} and used_at is null`;
  const r = await sql`update web_sessions set revoked_at = now() where user_id = ${userId} and revoked_at is null`;
  return r.count;
}

/** «Chrome · macOS» — для сообщения о входе; сам заголовок в сообщение не попадает. */
export function deviceOf(ua: string | null): string {
  if (!ua) return 'неизвестный браузер';
  const browser = /Edg\//.test(ua) ? 'Edge' : /YaBrowser/.test(ua) ? 'Яндекс Браузер' : /OPR\//.test(ua) ? 'Opera'
    : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'браузер';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS'
    : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} · ${os}` : browser;
}
