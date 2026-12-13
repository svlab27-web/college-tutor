// «Нужна помощь» → педагогу в Telegram: текст, кнопка, ночь, выключатель (helpNotify.ts) и вкладка «Обращения» кабинета.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { helpAlertsOn, helpButton, helpText, quietHour, stepOf } from '../api/_lib/helpNotify';
import { telegramSender } from '../api/_lib/reportSend';

const root = join(__dirname, '..', '..');
const teacherJs = readFileSync(join(root, 'app', 'teacher.js'), 'utf8');
const termsJs = readFileSync(join(root, 'app', 'terms.js'), 'utf8');

afterEach(() => {
  delete process.env.EDITION;
  delete process.env.HELP_ALERTS;
});

test('stepOf: шаг из начала текста обращения (так пишет app/learn.js)', () => {
  assert.equal(stepOf('Шаг «Звук a»: не слышу'), 'Звук a');
  assert.equal(stepOf('Шаг «Читаем «cat»»: трудно'), 'Читаем «cat»');
  assert.equal(stepOf('просто вопрос'), null);
  assert.equal(stepOf('Мой Шаг «x»: y'), null);
});

test('helpText: имя (экранировано), группа или поток, урок и шаг; без урока и без имени', () => {
  const t = helpText({ name: 'Иванова <b>Анна</b>', group: 'ИС-21', lesson: 'Урок 1', step: 'Звук a' }, 'ru');
  assert.equal(t, '🙋 <b>Иванова &lt;b&gt;Анна&lt;/b&gt;</b> просит помощи\nГруппа: ИС-21\nУрок: Урок 1\nШаг: Звук a\n\nТекст обращения читайте в кабинете, на вкладке «Обращения».');
  process.env.EDITION = 'expert';
  const e = helpText({ name: null, group: 'Поток 1', lesson: null, step: 'X' }, 'ru');
  assert.match(e, /^🙋 <b>[^<]+<\/b> просит помощи\nПоток: Поток 1\n\nТекст обращения/);
  assert.doesNotMatch(e, /Урок|Шаг/, 'без урока шаг не пишем');
  assert.doesNotMatch(t + e, /—/, 'без длинных тире');
});

test('helpText kk (колледж) и длинные названия обрезаются', () => {
  const k = helpText({ name: 'Асқар', group: 'Топ-1', lesson: 'Сабақ 2', step: 'Бөлшек' }, 'kk');
  assert.match(k, /Асқар<\/b> көмек сұрайды\nТоп: Топ-1\nСабақ: Сабақ 2\nҚадам: Бөлшек\n\nӨтініш мәтінін кабинеттен/);
  const long = helpText({ name: 'Я'.repeat(300), group: 'Г'.repeat(300), lesson: null, step: null }, 'ru');
  assert.ok(long.length < 400);
  assert.match(long, /Я…<\/b>/);
});

test('helpButton: кабинет на «Обращениях» потока; адрес приложения сохраняется', () => {
  const b = helpButton('https://app.example.kz/index.html?x=1', 'g-1', 'ru');
  const u = new URL(b.web_app.url);
  assert.equal(u.pathname, '/index.html');
  assert.equal(u.searchParams.get('x'), '1');
  assert.equal(u.searchParams.get('view'), 'help');
  assert.equal(u.searchParams.get('group'), 'g-1');
  assert.equal(b.text, 'Открыть обращения');
  assert.throws(() => helpButton('не адрес', 'g', 'ru'));
});

test('quietHour: с 22:00 до 8:00 по Казахстану (UTC+5)', () => {
  const kz = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 10, h - 5, m));
  assert.equal(quietHour(kz(21, 59)), false);
  assert.equal(quietHour(kz(22)), true);
  assert.equal(quietHour(kz(3)), true);
  assert.equal(quietHour(kz(7, 59)), true);
  assert.equal(quietHour(kz(8)), false);
  assert.equal(quietHour(kz(14)), false);
});

test('HELP_ALERTS: off (любым регистром): выключено, остальное: включено', () => {
  assert.equal(helpAlertsOn(), true);
  process.env.HELP_ALERTS = ' OFF ';
  assert.equal(helpAlertsOn(), false);
  process.env.HELP_ALERTS = 'on';
  assert.equal(helpAlertsOn(), true);
  process.env.HELP_ALERTS = 'ofF';
  assert.equal(helpAlertsOn(), false);
});

test('telegramSender: silent → disable_notification, иначе поля нет', async () => {
  const bodies: any[] = [];
  const send = telegramSender('T', (async (_u: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response('{}', { status: 200 });
  }) as typeof fetch);
  await send({ chat_id: 1, text: 'a', silent: true }, 1000);
  await send({ chat_id: 1, text: 'b' }, 1000);
  assert.equal(bodies[0].disable_notification, true);
  assert.equal('disable_notification' in bodies[1], false);
});

test('кабинет: на «Обращениях» одна карточка Telegram для обращений и тревожных, кнопка «Подключить»', () => {
  const src = teacherJs.slice(teacherJs.indexOf('function liveHelp()'), teacherJs.indexOf('const open=H.filter'));
  assert.match(src, /hp=!!\(tgS&&tgS\.help_on\)/, 'карточка обращений: только если сервер их пересылает (HELP_ALERTS)');
  assert.match(src, /const cc=!tgS\|\|!\(hp\|\|cr\)\?'':tgS\.connected\?`<div class="card">\$\{hp\?`<span class="muted">\$\{TH\.tgOn\}<\/span>`:''\}\$\{cr\?/);
  assert.match(src, /<b>\$\{hp\?TH\.tgOff:CT\.off\}<\/b><div class="muted">\$\{\[hp\?TH\.tgSub:'',cr\?CT\.sub:''\]\.filter\(Boolean\)\.join\(' '\)\}/);
  assert.equal((src.match(/data-act="rtg"/g) || []).length, 1, 'одна кнопка на оба вида');
  assert.match(teacherJs, /tgOn:'✓ Бот сообщает вам в Telegram о новых обращениях: имя студента, группа/);
  assert.match(teacherJs, /tgOn:'✓ Бот сізге Telegram-да жаңа өтініштер туралы хабарлайды: студенттің/);
  assert.match(teacherJs, /tgOff:'Бот пока не сообщает вам о новых обращениях',tgSub:'Когда студент нажмёт/);
  assert.match(teacherJs, /tgOff:'Бот сізге жаңа өтініштер туралы әзірге хабарламайды',tgSub:'Студент «Көмек керек»/);
  assert.match(termsJs, /TH:\{[^}]*tgOn:'✓ Бот сообщает вам в Telegram о новых обращениях: имя участника, поток/, 'у эксперта: «участник» и «поток»');
  assert.match(termsJs, /TH:\{[^}]*tgSub:'Когда участник нажмёт «Нужна помощь», бот сразу пришлёт вам в Telegram его имя, поток/);
});

test('кабинет: ?view=help&group= открывает «Обращения» нужного потока', () => {
  assert.match(teacherJs, /const HELP_OPEN=\(function\(\)\{const q=new URLSearchParams\(location\.search\);return q\.get\('view'\)==='help'\?\{group:q\.get\('group'\)\|\|''\}:null\}\)\(\);/);
  const start = teacherJs.slice(teacherJs.indexOf('function liveStart()'), teacherJs.indexOf('if(inTg)liveStart();'));
  assert.match(start, /if\(HELP_OPEN&&T\.tabs\.help\)\{const g=LIVE\.groups\.find\(x=>x\.id===HELP_OPEN\.group\);if\(g&&g\.id!==LIVE\.gid\)\{LIVE\.gid=g\.id;loadHelp\(g\.id\)\}\s*tab='help';/);
  assert.ok(start.indexOf('HELP_OPEN&&') < start.indexOf('REP.open&&'), 'раньше отчёта');
});
