// План 07.12, пп. 17–18 — как в Спринте Обучалки: «←» на каждом шаге уровня (spDockBtns / spBack) и
// «Пройти урок / курс заново» с подтверждением (spRestartLink). Приложение участника (app/learn.js) —
// вынутыми функциями в песочнице, вокруг — заглушки.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fnSrc(name: string): string {
  const at = learn.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  let i = learn.indexOf('{', at), depth = 0;
  for (; i < learn.length; i++) {
    if (learn[i] === '{') depth++;
    else if (learn[i] === '}' && --depth === 0) break;
  }
  return learn.slice(at, i + 1);
}
function constSrc(name: string): string {
  const m = new RegExp(`const ${name}=[^\\n]*`).exec(learn);
  assert.ok(m, name);
  return m[0];
}
const ru = learn.slice(learn.indexOf('const T={ru:{'), learn.indexOf('},kk:{'));
const txt = (k: string) => { const m = new RegExp(`[\\s,]${k}:('[^']*')`).exec(ru); assert.ok(m, k); return m[1]; };

// Урок: v1 | l11 l12 («Лук») | t1 | l21 («Лук», один выстрел) | t2
const st = (id: string, extra: Any = {}) => ({ id, title: id, answer_type: 'choice', ...extra });
const steps = [st('v1', { answer_type: 'video' }), st('l11', { game: 'luk' }), st('l12', { game: 'luk' }), st('t1', { answer_type: 'open' }), st('l21', { game: 'luk' }), st('t2', { answer_type: 'open' })];

function client(extra: Any = {}, o: Any = {}): Any {
  const calls: Any[] = [];
  const rec = (name: string) => (...a: unknown[]) => { calls.push([name, ...a]); };
  const ctx: Any = {
    S: { game: true, canSave: true, lesson: { id: 'les-1', steps }, idx: 0, view: 'step', lukSum: false, solved: new Set(steps.map((s) => s.id)), neutral: new Set(), helpOpen: 'x', subject: 'mk', ...extra },
    calls, JSON,
    showLuk: rec('showLuk'), showMap: rec('showMap'), enterLvl: rec('enterLvl'), stopMap: rec('stopMap'), open: rec('open'), reloadList: rec('reloadList'), say: rec('say'),
    srvMsg: (r: Any) => (r && r.j && r.j.message) || 'Не удалось',
    api: async (path: string, init: Any) => { calls.push(['api', path, JSON.parse(init.body)]); return o.reply === undefined ? { ok: true, status: 200, j: { ok: true } } : o.reply; },
    tg: o.tg ?? {},
    window: { confirm: (t: string) => { calls.push(['confirm', t]); return o.yes ?? true; } },
    root: { querySelector: (q: string) => (o.card === false ? null : { insertAdjacentHTML: (_w: string, h: string) => calls.push(['insert', q, h]) }) },
  };
  vm.runInNewContext(`const T={stepBack:${txt('stepBack')},lRestart:${txt('lRestart')},lRestartQ:${txt('lRestartQ')},cRestart:${txt('cRestart')},cRestartQ:${txt('cRestartQ')},cfNo:${txt('cfNo')},cfYes:${txt('cfYes')}};
    ${['passed', 'lvSteps', 'lvPassed', 'lvOf'].map(constSrc).join('\n')}
    let restarting=false;
    ${['levels', 'backBtn', 'withBack', 'fwdBtn', 'isSkip', 'stepBack', 'addRestart', 'askConfirm'].map(fnSrc).join('\n')}
    async ${fnSrc('restart')}
    this.api2={withBack,stepBack,addRestart,askConfirm,restart};`, ctx);
  return ctx;
}

test('тексты — одобрены Светланой 07.12: «Пройти … заново?», прошлые результаты остаются в «Моей тетради»; «←» с подписью «Назад» для экранного диктора', () => {
  const c = client();
  const html = c.api2.withBack('<div class="actions"><button data-act="next">Дальше →</button></div>');
  assert.match(html, /^<div class="actions"><button type="button" class="btn secondary lv-back1" data-act="sback" aria-label="Назад">←<\/button><button data-act="next">/);
  assert.equal(txt('lRestart'), "'↺ Пройти урок заново'");
  assert.equal(txt('lRestartQ'), "'Пройти урок заново? Результаты вашего прошлого прохода зафиксированы в «Моей тетради», с ними можно будет сравнить новые.'");
  assert.equal(txt('cRestart'), "'↺ Пройти курс заново'");
  assert.equal(txt('cRestartQ'), "'Пройти курс заново? Результаты всех уроков зафиксированы в «Моей тетради», с ними можно будет сравнить новые.'");
});

test('«←»: нет ряда действий (правка личного ответа) — отдельным рядом, остальное как было', () => {
  const c = client();
  assert.equal(c.api2.withBack(''), '<div class="actions"><button type="button" class="btn secondary lv-back1" data-act="sback" aria-label="Назад">←</button></div>');
  assert.match(c.api2.withBack('<div class="lv-hints">x</div>'), /^<div class="actions"><button[^>]*data-act="sback"[^>]*>←<\/button><\/div><div class="lv-hints">x<\/div>$/);
});

test('«←», как spBack: прошлый выстрел «Лука», прошлый уровень, с первого уровня — карта урока', () => {
  // t1 (уровень 3) → прошлый уровень — «Лук» l11–l12: его последний выстрел, не первый
  let c = client({ idx: 3, view: 'step' });
  c.api2.stepBack();
  assert.equal(c.S.idx, 2);
  assert.deepEqual(c.calls.map((x: Any[]) => x[0]), ['stopMap', 'showLuk']);
  assert.deepEqual({ ...c.S.entered }, { lvl: 1, was: true }); // объект из песочницы — копией
  assert.equal(c.S.flow, false); // повтор пройденного: видео само не включится, к вопросам не прыгнем
  assert.equal(c.S.helpOpen, null);
  // l12 → l11 внутри «Лука»
  c = client({ idx: 2, view: 'luk' });
  c.api2.stepBack();
  assert.equal(c.S.idx, 1);
  assert.deepEqual(c.calls, [['showLuk', true]]);
  // l11 (первый выстрел) → уровень видео v1 обычным входом на уровень
  c = client({ idx: 1, view: 'luk' });
  c.api2.stepBack();
  assert.deepEqual(c.calls, [['enterLvl', 0]]);
  // t2 → «Лук» из одного выстрела l21
  c = client({ idx: 5, view: 'step' });
  c.api2.stepBack();
  assert.equal(c.S.idx, 4);
  // v1 — первый уровень урока: на карту, куда и «‹ Назад» в верхней панели
  c = client({ idx: 0, view: 'step' });
  c.api2.stepBack();
  assert.deepEqual(c.calls, [['showMap', true]]);
});

test('«Пройти заново»: ссылка под кнопками карточки карты; без сохранения прогресса или не у эксперта — нет', () => {
  let c = client();
  c.api2.addRestart('.lv-mcard', 'lrestart');
  assert.deepEqual(c.calls, [['insert', '.lv-mcard', '<button type="button" class="lv-restart" data-act="lrestart">↺ Пройти урок заново</button>']]);
  c = client();
  c.api2.addRestart('.lv-ccard', 'crestart');
  assert.match(c.calls[0][2], /data-act="crestart">↺ Пройти курс заново</);
  for (const extra of [{ canSave: false }, { game: false }]) {
    c = client(extra);
    c.api2.addRestart('.lv-mcard', 'lrestart');
    assert.deepEqual(c.calls, []);
  }
});

test('подтверждение, как pageConfirm в Спринте: в Telegram — окно на странице («Отмена» / «Да»), вне Telegram — confirm', async () => {
  // мини-DOM: окно подтверждения добавляется в body, кнопки — data-pc
  const doc = () => {
    const body: Any[] = [];
    const node = (): Any => {
      const n: Any = { className: '', html: '', listeners: [] as ((e: Any) => void)[], text: '' };
      Object.defineProperty(n, 'innerHTML', { set(h: string) { n.html = h; }, get() { return n.html; } });
      n.querySelector = (q: string) => (q === '.lv-pctext' ? { set textContent(t: string) { n.text = t; } } : { focus() { n.focused = q; } });
      n.addEventListener = (_t: string, f: (e: Any) => void) => n.listeners.push(f);
      n.remove = () => body.splice(body.indexOf(n), 1);
      n.closest = () => null; // нажатие на затемнение вокруг окна
      n.press = (v: string | null) => n.listeners.forEach((f: (e: Any) => void) => f({ target: v === null ? n : { closest: () => ({ dataset: { pc: v } }) } }));
      return n;
    };
    return { body, document: { createElement: node, querySelector: (q: string) => (q === '.lv-pc' ? body[0] || null : null), body: { appendChild: (n: Any) => body.push(n) } } };
  };
  for (const [press, want] of [['1', true], ['0', false], [null, false]] as const) {
    const d = doc();
    const c = client({}, { tg: { initData: 'x', showConfirm: () => assert.fail('родное окно Telegram не используем') } });
    c.document = d.document;
    const ans = c.api2.askConfirm('Пройти урок заново? Результаты вашего прошлого прохода зафиксированы в «Моей тетради», с ними можно будет сравнить новые.');
    assert.equal(d.body.length, 1);
    const w = d.body[0];
    assert.equal(w.className, 'lv-pc');
    assert.match(w.html, /role="dialog" aria-modal="true"/);
    assert.match(w.html, /data-pc="0">Отмена<\/button><button type="button" class="btn primary" data-pc="1">Да</);
    assert.equal(w.text, 'Пройти урок заново? Результаты вашего прошлого прохода зафиксированы в «Моей тетради», с ними можно будет сравнить новые.'); // текстом, не разметкой
    assert.equal(w.focused, '[data-pc="1"]');
    // второе нажатие, пока окно открыто, — второго окна нет
    assert.equal(await c.api2.askConfirm('ещё раз'), false);
    assert.equal(d.body.length, 1);
    w.press(press); // «Да», «Отмена» или нажатие мимо окна
    assert.equal(await ans, want);
    assert.equal(d.body.length, 0);
    assert.deepEqual(c.calls, []); // confirm браузера не нужен
  }
  const c = client({}, { tg: {} });
  assert.equal(await c.api2.askConfirm('Точно?'), true);
  assert.deepEqual(c.calls, [['confirm', 'Точно?']]);
});

test('урок заново: «Отмена» — ничего; «Да» — сервер, затем урок с начала (карта); курс — карта курса', async () => {
  const btn = { disabled: false };
  let c = client({}, { yes: false });
  await c.api2.restart('lrestart', btn);
  assert.deepEqual(c.calls, [['confirm', 'Пройти урок заново? Результаты вашего прошлого прохода зафиксированы в «Моей тетради», с ними можно будет сравнить новые.']]);

  c = client();
  await c.api2.restart('lrestart', btn);
  assert.deepEqual(c.calls.slice(1), [['api', '/api/restart', { lesson_id: 'les-1' }], ['open', 'les-1']]);
  assert.equal(btn.disabled, false);

  c = client({ lesson: null });
  await c.api2.restart('crestart', btn);
  assert.deepEqual(c.calls, [['confirm', 'Пройти курс заново? Результаты всех уроков зафиксированы в «Моей тетради», с ними можно будет сравнить новые.'], ['api', '/api/restart', { subject: 'mk' }], ['reloadList']]);
});

test('урок заново: ошибка сервера — сообщение, урок не перерисован', async () => {
  const c = client({}, { reply: { ok: false, status: 503, j: { message: 'Обновление ещё не закончено. Попробуйте позже.' } } });
  await c.api2.restart('lrestart', { disabled: false });
  assert.deepEqual(c.calls.slice(1), [['api', '/api/restart', { lesson_id: 'les-1' }], ['say', 'Обновление ещё не закончено. Попробуйте позже.']]);
});
