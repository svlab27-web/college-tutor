// Окна лимитов — без базы.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { secondsLeft, windowStart } from '../api/_lib/rateLimit';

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
