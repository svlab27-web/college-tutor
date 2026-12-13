// Ответ педагога на «Нужна помощь»: текст для участника (helpReply.ts), форма «Ответить» в кабинете,
// разрешение боту писать у участника (app/learn.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import vm from 'node:vm';
import { REPLY_MAX, replyButton, replyText } from '../api/_lib/helpReply';

const root = join(__dirname, '..', '..');
const teacherJs = readFileSync(join(root, 'app', 'teacher.js'), 'utf8');
const learnJs = readFileSync(join(root, 'app', 'learn.js'), 'utf8');
const termsJs = readFileSync(join(root, 'app', 'terms.js'), 'utf8');

afterEach(() => {
  delete process.env.EDITION;
});

test('replyText: шаг из начала вопроса, вопрос без префикса, всё экранировано', () => {
  process.env.EDITION = 'expert';
  const t = replyText({ lesson: 'Урок <1>', question: 'Шаг «Звук a»: не слышу', answer: 'Слушайте <b>медленно</b>' }, 'ru');
  assert.equal(t, '💬 <b>Автор курса ответил на ваш вопрос</b>\nУрок: Урок &lt;1&gt;\nШаг: Звук a\nВаш вопрос: «не слышу»\n\nСлушайте &lt;b&gt;медленно&lt;/b&gt;\n\nОстались вопросы? Нажмите «Нужна помощь» в уроке.');
  assert.doesNotMatch(t, /—/, 'без длинных тире');
});

test('replyText: без урока и шага; длинный вопрос обрезан; колледж и казахский', () => {
  const t = replyText({ lesson: null, question: 'в'.repeat(500), answer: 'да' }, 'ru');
  assert.match(t, /^💬 <b>Куратор ответил на ваш вопрос<\/b>\nВаш вопрос: «в+…»\n\nда\n/);
  assert.equal(/«(в+)…»/.exec(t)![1].length, 299, 'вопрос обрезан до 300 знаков с «…»');
  const k = replyText({ lesson: 'Сабақ 1', question: 'Шаг «Бөлшек»: ?', answer: 'Иә' }, 'kk');
  assert.match(k, /Куратор сұрағыңызға жауап берді<\/b>\nСабақ: Сабақ 1\nҚадам: Бөлшек\nСіздің сұрағыңыз: «\?»/);
  assert.equal(REPLY_MAX, 1000);
});

test('replyButton: приложение участника; кривой адрес: исключение', () => {
  assert.deepEqual(replyButton('https://app.example.kz', 'ru'), { text: 'Открыть уроки', web_app: { url: 'https://app.example.kz/' } });
  process.env.EDITION = 'expert';
  assert.equal(replyButton('https://app.example.kz/', 'ru').text, 'Открыть курс');
  assert.throws(() => replyButton('не адрес', 'ru'));
});

test('кабинет: «Ответить» только у «Нужна помощь», форма, отправка и ответы под обращением', () => {
  const src = teacherJs.slice(teacherJs.indexOf('function liveHelp()'), teacherJs.indexOf('const open=H.filter'));
  assert.match(src, /\$\{h\.kind==='help'\?`<button class="btn secondary" data-act="hreply" data-h="\$\{esc\(h\.id\)\}">\$\{TH\.reply\}<\/button>`:''\}/);
  assert.match(src, /\$\{reps\(h\)\}\$\{HR\.id===h\.id\?form\(h\):/);
  assert.match(src, /<textarea class="i" data-hr rows="4" maxlength="1000" style="min-height:110px;font:inherit"/);
  assert.match(src, /↩ \$\{esc\(r\.staff_name\|\|TH\.replyYou\)\}/);
  assert.match(teacherJs, /if\(a==='hrsend'\)\{const id=b\.dataset\.h,text=HR\.draft\.trim\(\);/);
  assert.match(teacherJs, /api\('POST','\/curator\/help\/'\+encodeURIComponent\(id\)\+'\/reply',\{text\}\)/);
  assert.match(teacherJs, /h\.replies=\(h\.replies\|\|\[\]\)\.concat\(\[r\.reply\]\);h\.status=r\.status/);
  assert.match(teacherJs, /\.catch\(e=>\{HR\.busy=false;render\(\);toast\(e\.message\|\|T\.errGeneric\)\}\)/, 'ошибку сервера показываем, набранное не теряется');
  assert.match(teacherJs, /if\(e\.target\.dataset\.hr!==undefined\)HR\.draft=e\.target\.value/);
  assert.doesNotMatch(teacherJs + termsJs, /скоро; пока ответьте/, 'старое «скоро» убрано');
  assert.match(termsJs, /TH:\{[^}]*write:'Ответ придёт участнику в Telegram от бота, а обращение будет отмечено решённым\.',replyPh:'Напишите ответ участнику'/);
});

// allowBot из app/learn.js в песочнице с подставным Telegram
function allowBot(tg: unknown): () => Promise<boolean> {
  const i = learnJs.indexOf('  let botAsked=false,botOk=false;');
  const src = learnJs.slice(i, learnJs.indexOf('\n', learnJs.indexOf('}})}', i)));
  return vm.runInNewContext(`${src};allowBot`, { tg, Promise, setTimeout, clearTimeout }) as () => Promise<boolean>;
}
const fakeTg = (allows: boolean, ok = true) => {
  const calls: number[] = [];
  return { calls, tg: { initDataUnsafe: { user: { id: 1, allows_write_to_pm: allows } }, isVersionAtLeast: () => true,
    requestWriteAccess: (cb: (x: boolean) => void) => { calls.push(1); setTimeout(() => cb(ok), 5); } } };
};

test('участник: бот уже может писать: окна нет; не может: Telegram спрашивает раз за заход; отказ не мешает', async () => {
  const yes = fakeTg(true);
  assert.equal(await allowBot(yes.tg)(), true);
  assert.equal(yes.calls.length, 0);
  const no = fakeTg(false);
  const ask = allowBot(no.tg);
  assert.equal(await ask(), true);
  assert.equal(await ask(), true);
  assert.equal(no.calls.length, 1, 'второе обращение за заход: окно не повторяется');
  const refuse = fakeTg(false, false);
  const ask2 = allowBot(refuse.tg);
  assert.equal(await ask2(), false);
  assert.equal(await ask2(), false);
  assert.equal(refuse.calls.length, 1);
  assert.equal(await allowBot(undefined)(), false);
  await allowBot({ initDataUnsafe: {}, requestWriteAccess: () => assert.fail('нет пользователя: не спрашиваем'), isVersionAtLeast: () => true })();
  await allowBot({ initDataUnsafe: { user: { allows_write_to_pm: false } }, requestWriteAccess: () => assert.fail('старый Telegram'), isVersionAtLeast: () => false })();
});

test('участник: разрешение спрашиваем только для «Нужна помощь», до отправки; «ответ придёт» только если бот может писать', () => {
  const send = learnJs.slice(learnJs.indexOf('  async function sendHelp(btn){'), learnJs.indexOf('  function keepInputs()'));
  assert.match(send, /btn\.disabled=true;\n    const bot=!isName&&await allowBot\(\);\n    const r=await api\('\/api\/help'/);
  assert.match(send, /say\(isName\?T\.nameSent:bot\?T\.helpSentBot:T\.helpSent\)/);
  assert.match(termsJs, /helpSent:'Отправлено\. Автор курса увидит ваше сообщение\.',helpSentBot:'Отправлено\. Автор курса увидит ваше сообщение\. Ответ придёт в Telegram, в чат с ботом\.'/);
  assert.match(learnJs, /helpSentBot:'Отправлено\. Куратор увидит ваше сообщение\. Ответ придёт в Telegram, в чат с ботом\.'/);
});
