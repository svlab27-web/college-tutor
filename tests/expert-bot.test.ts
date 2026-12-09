// Вход из бота эксперта (кабинет его программ): initData, подписанный EXPERT_BOT_TOKEN, принимается наравне со своим ботом
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { INIT_DATA_HEADER, signInitData } from '../api/_lib/auth';
import { requireTelegram } from '../api/_lib/session';

const OWN = '123456789:TEST_ONLY_own_bot_token';
const EXPERT = '987654321:TEST_ONLY_expert_bot_token';
const OTHER = '555555555:TEST_ONLY_foreign_bot_token';

function req(token: string): Request {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: 4242, language_code: 'ru' }),
    start_param: 'c_test',
  };
  const params = new URLSearchParams(fields);
  params.set('hash', signInitData(fields, token));
  return new Request('https://x/api/me', { headers: { [INIT_DATA_HEADER]: params.toString() } });
}

afterEach(() => {
  delete process.env.BOT_TOKEN;
  delete process.env.EXPERT_BOT_TOKEN;
});

test('свой бот: вход как раньше, без пометки expert', () => {
  process.env.BOT_TOKEN = OWN;
  process.env.EXPERT_BOT_TOKEN = EXPERT;
  const id = requireTelegram(req(OWN));
  assert.equal(id.telegramUserId, 4242);
  assert.equal(id.bot, undefined);
});

test('бот эксперта: тот же человек и start_param, пометка expert', () => {
  process.env.BOT_TOKEN = OWN;
  process.env.EXPERT_BOT_TOKEN = EXPERT;
  const id = requireTelegram(req(EXPERT));
  assert.equal(id.telegramUserId, 4242);
  assert.equal(id.startParam, 'c_test');
  assert.equal(id.bot, 'expert');
});

test('без EXPERT_BOT_TOKEN вход из бота эксперта не принимается', () => {
  process.env.BOT_TOKEN = OWN;
  assert.throws(() => requireTelegram(req(EXPERT)), (e: any) => e.status === 401);
});

test('чужой бот не принимается и при заданном EXPERT_BOT_TOKEN', () => {
  process.env.BOT_TOKEN = OWN;
  process.env.EXPERT_BOT_TOKEN = EXPERT;
  assert.throws(() => requireTelegram(req(OTHER)), (e: any) => e.status === 401);
});
