// Отправка отчёта педагогу — текст, обрезка, кнопка, ответы Telegram (без базы и без бота).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { periodOf, type Report } from '../api/_lib/report';
import { classify, esc, fitLines, formatReport, reportButton, reportsMode, TG_LIMIT, telegramSender, type Section } from '../api/_lib/reportSend';

const day = periodOf('day', '2026-12-02');
const week = periodOf('week', '2026-11-30');

function report(over: Partial<Report> = {}): Report {
  return {
    group_id: 'g', subject_id: 'python', period: { kind: 'day', start: '2026-12-02', from: '', to: '' },
    students_total: 24, without_consent: 0,
    active: { count: 9, hidden: 0, students: [] },
    stuck: [], terms: [], mass_errors: [], help_requests: 0, empty: false, ...over,
  };
}
const sec = (group: string, r: Report, subject = 'Python'): Section => ({ group, subject, report: r });

test('REPORTS_ACCESS: по умолчанию groups; off / all; опечатка — off', () => {
  const was = process.env.REPORTS_ACCESS;
  try {
    delete process.env.REPORTS_ACCESS;
    assert.equal(reportsMode(), 'groups');
    process.env.REPORTS_ACCESS = ' ALL ';
    assert.equal(reportsMode(), 'all');
    process.env.REPORTS_ACCESS = 'off';
    assert.equal(reportsMode(), 'off');
    process.env.REPORTS_ACCESS = 'yes';
    assert.equal(reportsMode(), 'off');
  } finally {
    if (was === undefined) delete process.env.REPORTS_ACCESS;
    else process.env.REPORTS_ACCESS = was;
  }
});

test('за день: одно сообщение, разделы по группам, пустые пропускаем; всё пусто — не шлём', () => {
  const full = report({
    stuck: [{ lesson_id: 'l', lesson: 'Скидка', step_id: 's1', step: 'Знак', count: 4, hidden: 1, students: [] }],
    terms: [{ term: 'остаток', stumbled: 5, resolved: 3 }],
    mass_errors: [{ lesson_id: 'l', step_id: 's1', part: 'choice', value: '0', students: 7, answered: 12, lesson: 'Скидка', step: 'Знак', answer: '1) >', feedback: 'input() всегда возвращает строку' }],
    help_requests: 2,
  });
  const text = formatReport([sec('Тест ИС-00', full), sec('ИС-21', report({ empty: true }))], day, 'ru')!;
  assert.match(text, /^📊 Отчёт за 02\.12\n\n<b>Python · Тест ИС-00<\/b>\nЗанимались: 9 из 24/);
  assert.match(text, /Застряли: «Скидка», шаг «Знак» — 4/);
  assert.match(text, /Термины: «остаток» — 5 \(прояснили 3\)/);
  assert.match(text, /Массовая ошибка: «Скидка», шаг «Знак» — «1\) &gt;», 7 из 12 \(«input\(\) всегда возвращает строку»\)/);
  assert.match(text, /Обращения: 2/);
  assert.ok(!text.includes('ИС-21')); // пустой раздел пропущен
  assert.equal(formatReport([sec('ИС-21', report({ empty: true }))], day, 'ru'), null);
});

test('за неделю — шлём и пустую; «не отвечали» с «ни разу», непрояснённые термины', () => {
  const r = report({ empty: true, active: { count: 0, hidden: 0, students: [] }, inactive: { days: 5, count: 3, never: 1, hidden: 0, students: [] }, terms_unresolved: [{ term: 'цикл', students: 2 }] });
  const text = formatReport([sec('ИС-21', r)], week, 'ru')!;
  assert.match(text, /^📊 Неделя 30\.11–06\.12/);
  assert.match(text, /Не отвечали 5\+ дней: 3 \(ни разу — 1\)/);
  assert.match(text, /Не прояснили: «цикл» — 2/);
});

test('в сообщении нет имён и id студентов — только числа', () => {
  const r = report({ active: { count: 2, hidden: 0, students: [{ id: 'id-anya', name: 'Аня Петрова', steps_done: 3, lessons_done: 1 }] } });
  const text = formatReport([sec('ИС', r)], day, 'ru')!;
  assert.ok(!text.includes('Аня') && !text.includes('id-anya'));
});

test('экранирование: названия групп, уроков, терминов, ответов', () => {
  assert.equal(esc('a<b>&c'), 'a&lt;b&gt;&amp;c');
  const r = report({ terms: [{ term: '<script>', stumbled: 1, resolved: 0 }] });
  const text = formatReport([sec('ИС <21> & Ко', r, 'Py<b>')], day, 'ru')!;
  assert.ok(text.includes('<b>Py&lt;b&gt; · ИС &lt;21&gt; &amp; Ко</b>'));
  assert.ok(text.includes('«&lt;script&gt;»'));
  assert.ok(!/<(?!\/?b>)/.test(text)); // других тегов нет
});

test('длиннее 4096 — режем по целым строкам и дописываем «…полностью — в отчёте»', () => {
  const sections = Array.from({ length: 120 }, (_, i) => sec(`Группа ${i}`, report({ terms: [{ term: 'т'.repeat(40), stumbled: 1, resolved: 0 }] })));
  const text = formatReport(sections, day, 'ru')!;
  assert.ok(text.length <= TG_LIMIT);
  assert.ok(text.endsWith('\n…полностью — в отчёте'));
  // ни одна строка не обрезана посередине: у каждой <b> есть </b>
  for (const line of text.split('\n')) assert.equal((line.match(/<b>/g) ?? []).length, (line.match(/<\/b>/g) ?? []).length);
  assert.equal(fitLines(['a', 'b'], '…'), 'a\nb'); // короткое — без хвоста
  assert.equal(fitLines(['aaaa', 'bbbb', 'cccc'], '…', 10), 'aaaa\n…');
});

test('казахский: заголовок и строки на kk', () => {
  const text = formatReport([sec('ИС-21', report({ help_requests: 1 }))], day, 'kk')!;
  assert.match(text, /^📊 02\.12 есебі/);
  assert.match(text, /Оқығандар: 24 ішінен 9/);
  assert.match(text, /Өтініштер: 1/);
});

test('кнопка — web_app с параметрами отчёта, без startapp', () => {
  const b = reportButton('https://example.test/app/', day, 'ru');
  assert.equal(b.text, 'Открыть отчёт');
  const u = new URL(b.web_app.url);
  assert.deepEqual([u.searchParams.get('view'), u.searchParams.get('period'), u.searchParams.get('date')], ['report', 'day', '2026-12-02']);
  assert.ok(!b.web_app.url.includes('startapp'));
});

test('ответы Telegram: 200 — да; 429, 5xx, сеть, наш 400 — повтор; 403 и 400 «chat not found» — навсегда', () => {
  assert.deepEqual(classify(200), { ok: true });
  assert.deepEqual(classify(429), { ok: false, permanent: false, code: '429' });
  assert.deepEqual(classify(502), { ok: false, permanent: false, code: '502' });
  assert.deepEqual(classify('network'), { ok: false, permanent: false, code: 'network' });
  assert.deepEqual(classify(403), { ok: false, permanent: true, code: '403' });
  assert.deepEqual(classify(400, 'Bad Request: chat not found'), { ok: false, permanent: true, code: '400' });
  assert.deepEqual(classify(400, "Bad Request: can't parse entities"), { ok: false, permanent: false, code: '400_request' });
  assert.deepEqual(classify(400), { ok: false, permanent: false, code: '400_request' });
});

test('telegramSender: HTML, кнопка, токен только в адресе; сбой сети — временный', async () => {
  const calls: { url: string; body: any }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return new Response('{"ok":true}', { status: 200 });
  }) as unknown as typeof fetch;
  const send = telegramSender('123:TEST_ONLY', fake);
  const r = await send({ chat_id: 42, text: '<b>x</b>', button: reportButton('https://example.test/', day, 'ru') }, 5000);
  assert.deepEqual(r, { ok: true });
  assert.equal(calls[0].url, 'https://api.telegram.org/bot123:TEST_ONLY/sendMessage');
  assert.equal(calls[0].body.parse_mode, 'HTML');
  assert.equal(calls[0].body.chat_id, 42);
  assert.ok(calls[0].body.reply_markup.inline_keyboard[0][0].web_app.url.startsWith('https://example.test/'));
  assert.ok(!JSON.stringify(calls[0].body).includes('TEST_ONLY'));

  const down = telegramSender('t', (async () => { throw new Error('ECONNRESET'); }) as unknown as typeof fetch);
  assert.deepEqual(await down({ chat_id: 1, text: 'x' }, 5000), { ok: false, permanent: false, code: 'network' });
});

test('ответ словом не из частых ошибок — без текста студента, только числом (ревью Эльвиры 03.12)', () => {
  const r = report({
    mass_errors: [
      { lesson_id: 'l', step_id: 't1', part: 'text', value: '', answer_hidden: true, students: 4, answered: 10, lesson: 'Артикли', step: 'Яблоко', answer: '', feedback: null },
      { lesson_id: 'l', step_id: 't2', part: 'text', value: 'a apple', students: 3, answered: 10, lesson: 'Артикли', step: 'Груша', answer: 'a apple', feedback: 'Перед гласным — an.' },
    ],
  });
  const ru = formatReport([sec('ИС-00', r)], day, 'ru')!;
  assert.match(ru, /шаг «Яблоко» — одинаковый ответ словом \(не из частых ошибок урока\), 4 из 10/);
  assert.match(ru, /шаг «Груша» — «a apple», 3 из 10 \(«Перед гласным — an\.»\)/);
  assert.match(formatReport([sec('ИС-00', r)], day, 'kk')!, /бірдей сөзбен жауап/);
});
