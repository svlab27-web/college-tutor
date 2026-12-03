// «Когда присылать» (#97) — окно сотрудника по часам Казахстана, без базы.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_WINDOW, inWindow, kzHour, mayDeliver, parseWindow, windowOf, windowStart } from '../api/_lib/notifyWindow';
import { dueReport, lastWeekReport, periodOf } from '../api/_lib/report';

test('kzHour: UTC+5, через полночь', () => {
  assert.equal(kzHour(new Date('2026-12-02T02:00:00Z')), 7);
  assert.equal(kzHour(new Date('2026-12-02T18:59:00Z')), 23);
  assert.equal(kzHour(new Date('2026-12-02T19:00:00Z')), 0);
});

test('inWindow: [с, до); через полночь; с = до — круглосуточно', () => {
  const w = { from: 7, to: 9 };
  assert.deepEqual([6, 7, 8, 9].map((h) => inWindow(h, w)), [false, true, true, false]);
  const night = { from: 22, to: 6 };
  assert.deepEqual([21, 22, 23, 0, 5, 6].map((h) => inWindow(h, night)), [false, true, true, true, true, false]);
  for (let h = 0; h < 24; h++) assert.equal(inWindow(h, { from: 8, to: 8 }), true);
});

test('windowOf: не задано — утро по умолчанию 07–09', () => {
  assert.deepEqual(DEFAULT_WINDOW, { from: 7, to: 9 });
  assert.deepEqual(windowOf(null, null), DEFAULT_WINDOW);
  assert.deepEqual(windowOf(20, 22), { from: 20, to: 22 });
  assert.deepEqual(windowOf(0, 0), { from: 0, to: 0 }); // 0 — не «не задано»
});

test('parseWindow: часы 0–23, null — сброс, undefined — не менять, прочее — 400', () => {
  assert.deepEqual(parseWindow({ from: 0, to: 23 }), { from: 0, to: 23 });
  assert.equal(parseWindow(null), null);
  assert.equal(parseWindow(undefined), undefined);
  for (const bad of [{ from: 24, to: 1 }, { from: 1.5, to: 2 }, { from: '1', to: 2 }, {}, 'утро', [1, 2], 5]) {
    assert.throws(() => parseWindow(bad), (e: { status?: number }) => e.status === 400, JSON.stringify(bad));
  }
});

test('lastWeekReport: прошлая неделя — всю текущую неделю; в понедельник = dueReport', () => {
  const mon = new Date('2026-11-30T02:00:00Z');
  assert.deepEqual(lastWeekReport(mon), dueReport(mon));
  for (const iso of ['2026-12-01T02:00:00Z', '2026-12-04T15:00:00Z', '2026-12-06T18:00:00Z']) {
    assert.equal(lastWeekReport(new Date(iso)).start, '2026-11-23', iso);
  }
  assert.equal(lastWeekReport(new Date('2026-12-06T19:30:00Z')).start, '2026-11-30'); // пн 07.12 00:30 по Казахстану
});

// Время по Казахстану → Date (UTC+5)
const kz = (d: string, h: number, m = 7) => new Date(Date.parse(`${d}T00:00:00Z`) + ((h - 5) * 60 + m) * 60_000);

test('windowStart: начало идущего окна — ночное началось вчера вечером, круглосуточное — в свой час', () => {
  assert.equal(windowStart(kz('2026-12-04', 8), { from: 7, to: 9 }), kz('2026-12-04', 7, 0).getTime());
  assert.equal(windowStart(kz('2026-12-04', 10), { from: 7, to: 9 }), null);
  assert.equal(windowStart(kz('2026-12-04', 0), { from: 22, to: 6 }), kz('2026-12-03', 22, 0).getTime());
  assert.equal(windowStart(kz('2026-12-04', 23), { from: 22, to: 6 }), kz('2026-12-04', 22, 0).getTime());
  assert.equal(windowStart(kz('2026-12-04', 0), { from: 8, to: 8 }), kz('2026-12-03', 8, 0).getTime());
  assert.equal(windowStart(kz('2026-12-04', 8), { from: 8, to: 8 }), kz('2026-12-04', 8, 0).getTime());
});

test('mayDeliver: отчёт за 03.12 — в начале окна 04.12, не ночным запуском в 00:07', () => {
  const due = periodOf('day', '2026-12-03').to.getTime(); // 04.12 00:00 по Казахстану
  const at = (h: number, w: { from: number; to: number }, d = '2026-12-04') => mayDeliver(kz(d, h), w, due);
  // круглосуточно с 08:00: ночью — нет, в 08:07 — да
  assert.deepEqual([at(0, { from: 8, to: 8 }), at(7, { from: 8, to: 8 }), at(8, { from: 8, to: 8 }), at(15, { from: 8, to: 8 })], [false, false, true, true]);
  // ночное 22 → 6: в 00:07 идёт окно, начавшееся до полуночи, — нет; вечером 04.12 — да, и после полуночи 05.12 (повтор) — да
  assert.deepEqual([at(0, { from: 22, to: 6 }), at(22, { from: 22, to: 6 }), at(1, { from: 22, to: 6 }, '2026-12-05')], [false, true, true]);
  // утро по умолчанию
  assert.deepEqual([at(6, DEFAULT_WINDOW), at(7, DEFAULT_WINDOW), at(9, DEFAULT_WINDOW)], [false, true, false]);
  // 0 → 0: с полуночи — сразу
  assert.equal(at(0, { from: 0, to: 0 }), true);
});
