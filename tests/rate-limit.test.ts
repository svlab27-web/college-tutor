// Окна лимитов — без базы.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KZ_OFFSET_SEC, secondsLeft, windowStart } from '../api/_lib/rateLimit';

test('окно — начало минуты и суток по UTC', () => {
  const now = new Date('2026-11-30T14:37:25.500Z');
  assert.equal(windowStart(now, 60).toISOString(), '2026-11-30T14:37:00.000Z');
  assert.equal(windowStart(now, 86_400).toISOString(), '2026-11-30T00:00:00.000Z');
});

test('до следующего окна — целые секунды, не меньше 1', () => {
  assert.equal(secondsLeft(new Date('2026-11-30T14:37:25.500Z'), 60), 35);
  assert.equal(secondsLeft(new Date('2026-11-30T14:37:59.999Z'), 60), 1);
  assert.equal(secondsLeft(new Date('2026-11-30T23:00:00.000Z'), 86_400), 3600);
});

test('сутки — по времени Казахстана: окно с 00:00 Алматы (19:00 UTC)', () => {
  assert.equal(windowStart(new Date('2026-11-30T18:59:59Z'), 86_400, KZ_OFFSET_SEC).toISOString(), '2026-11-29T19:00:00.000Z');
  assert.equal(windowStart(new Date('2026-11-30T19:00:00Z'), 86_400, KZ_OFFSET_SEC).toISOString(), '2026-11-30T19:00:00.000Z');
  assert.equal(secondsLeft(new Date('2026-11-30T18:00:00Z'), 86_400, KZ_OFFSET_SEC), 3600);
});
