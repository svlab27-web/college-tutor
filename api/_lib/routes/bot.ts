// POST /api/bot — вебхук Telegram. Проверяем X-Telegram-Bot-Api-Secret-Token (TG_WEBHOOK_SECRET).
// Telegram повторяет запрос при любом ответе, кроме 200, поэтому на непонятные обновления — 200 без действия.
// Режим «эксперт»: /cabinet — ссылка входа в кабинет из браузера, /logout_all — выйти во всех браузерах
// (webSession.ts, docs/web-login.md). Им нужна база; остальное (bot.ts) — без базы, как было.

import { handleUpdate, type BotReply } from '../bot';
import { db } from '../db';
import { isExpert } from '../edition';
import { env, requireEnv } from '../env';
import { json, sameSecret } from '../http';
import { findStaff } from '../staff';
import { lessonFileReply, missingTable } from '../lessonFiles';
import { appOrigin, createLoginLink, LOGIN_TTL_MIN, revokeAll } from '../webSession';

const SECRET_HEADER = 'x-telegram-bot-api-secret-token';

export async function postBot(req: Request): Promise<Response> {
  if (!sameSecret(req.headers.get(SECRET_HEADER), requireEnv('TG_WEBHOOK_SECRET'))) {
    return json(401, { error: 'unauthorized' });
  }

  let update: unknown;
  try {
    update = await req.json();
  } catch {
    return json(200, {});
  }

  if (isExpert()) {
    // Сбой базы — ответить всё равно 200: иначе Telegram будет слать команду снова и снова
    const web = await webCommand(update, req).catch((e) => {
      console.error('bot web command', (e as Error)?.message);
      const chatId = (update as { message?: Msg })?.message?.chat?.id;
      return typeof chatId === 'number'
        ? ({ method: 'sendMessage', chat_id: chatId, text: 'Не получилось — попробуйте через минуту.' } as BotReply)
        : null;
    });
    if (web) return json(200, web);
    // E2a: автор прислал файл для урока (после «Загрузить через бота» в кабинете)
    const file = await lessonFileReply(db(), update, (tg) => findStaff(db(), tg)).catch((e) => {
      if (missingTable(e)) return null; // 018 ещё не применена — загрузки нет, отвечает обычный бот
      console.error('bot lesson file', (e as Error)?.message);
      const chatId = (update as { message?: Msg })?.message?.chat?.id;
      return typeof chatId === 'number'
        ? ({ method: 'sendMessage', chat_id: chatId, text: 'Не получилось сохранить файл — попробуйте через минуту.' } as BotReply)
        : null;
    });
    if (file) return json(200, file);
  }

  const reply = handleUpdate(update, {
    botUsername: env('BOT_USERNAME') ?? 'tutornvl_bot',
    appUrl: env('APP_URL'),
  });
  return json(200, reply ?? {});
}

type Msg = { chat?: { id?: number; type?: string }; from?: { id?: number }; text?: string };

/** /cabinet и /logout_all в личке; null — не эти команды (дальше обычный bot.ts). */
async function webCommand(update: unknown, req: Request): Promise<BotReply | null> {
  const m = (update as { message?: Msg })?.message;
  const chatId = m?.chat?.id;
  if (typeof chatId !== 'number' || m?.chat?.type !== 'private' || typeof m.text !== 'string') return null;
  const name = m.text.trim().split(/\s+/, 1)[0].split('@')[0].toLowerCase();
  if (name !== '/cabinet' && name !== '/logout_all') return null;
  // В личке chat.id = Telegram ID того, кто пишет
  const sql = db();
  const staff = await findStaff(sql, chatId);
  if (!staff) return { method: 'sendMessage', chat_id: chatId, text: 'Кабинет — для автора курса. Если вы участник, откройте ссылку на курс, которую прислал автор.' };
  if (name === '/logout_all') {
    const n = await revokeAll(sql, staff.id);
    return { method: 'sendMessage', chat_id: chatId, text: n ? 'Готово: все входы в кабинет из браузеров закрыты.' : 'Открытых входов в браузере не было. Ссылки для входа тоже погашены.' };
  }
  const url = await createLoginLink(sql, staff.id, chatId, appOrigin(req));
  return {
    method: 'sendMessage',
    chat_id: chatId,
    text:
      `Ссылка для входа в кабинет из браузера — одноразовая, действует ${LOGIN_TTL_MIN} минут. Не пересылайте её никому.\n` +
      'Вход продержится 12 часов (без действий — 2 часа). Выйти во всех браузерах — /logout_all.',
    reply_markup: { inline_keyboard: [[{ text: 'Открыть кабинет в браузере', url }]] },
  };
}
