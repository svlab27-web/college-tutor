// Эксперт — только русский (решение Светланы 04.12, 63178): язык уроков и тьютора, «Проверка ИИ» без казахских случаев.
// College — казахский как был.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCases } from '../api/_lib/routes/aiCases';
import { langOf } from '../api/_lib/routes/lessons';

async function withEdition(ed: string, fn: () => void | Promise<void>) {
  const was = process.env.EDITION;
  process.env.EDITION = ed;
  try {
    await fn();
  } finally {
    if (was === undefined) delete process.env.EDITION;
    else process.env.EDITION = was;
  }
}

const req = (q: string) => new Request(`http://localhost/api/lessons${q}`);

test('langOf: expert — всегда ru (и старый экран с ?lang=kk); college — как запросили', async () => {
  await withEdition('expert', () => {
    assert.equal(langOf(req('?lang=kk')), 'ru');
    assert.equal(langOf(req(''), { lang: 'kk' }), 'ru');
  });
  await withEdition('college', () => {
    assert.equal(langOf(req('?lang=kk')), 'kk');
    assert.equal(langOf(req(''), { lang: 'kk' }), 'kk');
    assert.equal(langOf(req('')), 'ru');
  });
});

test('«Проверка ИИ»: в expert казахские случаи не гоняем; в college — все', async () => {
  let college = 0;
  let collegeKk = 0;
  await withEdition('college', () => {
    const all = loadCases();
    college = all.length;
    collegeKk = all.filter((c) => c.lang === 'kk').length;
  });
  assert.ok(collegeKk > 0);
  await withEdition('expert', () => {
    const all = loadCases();
    assert.equal(all.filter((c) => c.lang === 'kk').length, 0);
    assert.equal(all.length, college - collegeKk);
  });
});
