// /api/cron/reports (#88): тревожные и отчёт не зависят друг от друга — сбой одного не отменяет другой.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cronRun } from '../api/_lib/routes/cron';

test('сбой тревожных — отчёт всё равно идёт, ответ 500 с кодом без текста ошибки', async () => {
  let reports = 0;
  const r = await cronRun({
    crisis: async () => {
      throw new Error('relation "crisis_alerts" does not exist secret=XYZ');
    },
    reports: async () => {
      reports++;
      return { mode: 'groups', sent: 2 };
    },
  });
  assert.equal(reports, 1);
  assert.equal(r.ok, false);
  assert.deepEqual(r.body, { mode: 'groups', sent: 2, crisis: { error: 'internal' } });
  assert.ok(!JSON.stringify(r.body).includes('XYZ'));
});

test('сбой отчёта — тревожные уже ушли; оба выключены — off', async () => {
  const r = await cronRun({ crisis: async () => ({ mode: 'on', sent: 1 }), reports: async () => Promise.reject(new Error('db')) });
  assert.deepEqual([r.ok, r.body], [false, { error: 'internal', crisis: { mode: 'on', sent: 1 } }]);
  assert.deepEqual(await cronRun({ crisis: null, reports: null }), { ok: true, body: { mode: 'off', crisis: { mode: 'off' } } });
});
