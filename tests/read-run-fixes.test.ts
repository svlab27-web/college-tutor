// Замечания чистового прогона курса чтения (Светлана 12.12):
// п. 2 — в Telegram на компьютере микрофон не даётся приложению: не «проверьте разрешение», а куда перейти;
// п. 3 — подсказка до «Послушать» говорит, что дальше: нажать кнопку и отметить, верно ли прочитали;
// п. 4, 9 — английское в задании и пояснении персонажа шрифтом кирпичиков, синим; что персонаж прочитал неверно (поле шага wrong) — красным;
// п. 6 — после попадания в выстреле со звуком ещё раз звучит верный ответ;
// п. 8 — пройденный шаг чтения: звуки кирпичиками, «Нажмите на кирпичик, чтобы послушать», «↻ Пройти шаг ещё раз».

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { publicStep, type Step } from '../api/_lib/lessons';
import { validateLesson, type Obj } from '../scripts/lessons';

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
const constSrc = (name: string) => { const m = new RegExp(`const ${name}=[^\\n]*`).exec(learn); assert.ok(m, name); return m[0]; };
const esc = (x: unknown) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const sandbox = (brik: boolean, extra: Any = {}) => {
  const ctx: Any = { esc, brik: () => brik, ...extra };
  vm.runInNewContext(`${['cubeCls', 'enMark', 'pr'].map(constSrc).join('\n')}\nthis.pr=pr;`, ctx);
  return ctx;
};

test('английское в задании: синим шрифтом кирпичиков, что персонаж прочитал неверно — красным', () => {
  const c = sandbox(true);
  const s = { wrong: ['tis'] };
  assert.equal(c.pr('Он прочитал «s i t» как «tis». Прав ли он?', s),
    'Он прочитал «<span class="lv-en">s</span> <span class="lv-en">i</span> <span class="lv-en">t</span>» как «<span class="lv-en bad">tis</span>». Прав ли он?');
  assert.equal(c.pr('Читаем: s-i-t, sit.', s), 'Читаем: <span class="lv-en">s</span>-<span class="lv-en">i</span>-<span class="lv-en">t</span>, <span class="lv-en">sit</span>.');
  assert.equal(c.pr('Звук a & t', undefined), 'Звук <span class="lv-en">a</span> &amp; <span class="lv-en">t</span>'); // сущности не ломаются
  assert.equal(sandbox(false).pr('Он прочитал s i t', s), 'Он прочитал s i t'); // вне курса с Бриком — как было
  // span, не b: в пузыре персонажа <b> — строка с именем (display:block), буквы вставали столбиком
  assert.match(learn, /\.lv-en\{font-family:Andika,"Golos",sans-serif;font-weight:700;font-size:1\.12em;letter-spacing:\.02em;color:#012169\}\.lv-en\.bad\{color:#C8102E\}/);
  assert.match(learn, /\$\{w\?`<p>\$\{pr\(w,s\)\}<\/p>`:''\}/); // пояснение после попадания
});

test('поле wrong: только у выстрела «Лука», английские слова из задания; сервер отдаёт его ученику', () => {
  const lesson = (step: Obj): Obj => ({ lesson: { subject: 'read-x', slug: '01-t', title: 'Урок', skill: 'Навык', minutes: 10 }, steps: [step] });
  const luk = { id: 'l1', title: 'Проверка', prompt: 'Он прочитал «s i t» как «tis». Прав ли он?', answer_type: 'choice', game: 'luk', options: ['Да', 'Нет'], expected: 1, hints: ['Слева направо'] };
  const errs = (step: Obj) => validateLesson(lesson(step)).filter((e) => e.includes('.wrong'));
  assert.deepEqual(errs({ ...luk, wrong: ['tis'] }), []);
  assert.equal(errs({ ...luk, wrong: ['tin'] }).length, 1); // слова нет в задании
  assert.equal(errs({ ...luk, wrong: ['та'] }).length, 1); // не английское
  assert.equal(errs({ ...luk, wrong: 'tis' }).length, 1); // не массив
  const { game, ...plain } = luk; void game;
  assert.equal(errs({ ...plain, wrong: ['tis'] }).length, 1); // не «Лук»
  assert.deepEqual(publicStep({ ...luk, wrong: ['tis'] } as unknown as Step, 0).wrong, ['tis']);
});

test('микрофон в Telegram на компьютере: на карточке сказано, куда перейти', () => {
  assert.match(learn, /noMicDesk:'В Telegram на компьютере микрофон не работает\. Откройте курс в Telegram на телефоне или в Telegram Web в браузере\.'/);
  assert.match(learn, /const tgDesk=\(\)=>\{const p=window\.Telegram&&Telegram\.WebApp&&Telegram\.WebApp\.platform;return p==='tdesktop'\|\|p==='macos'\};/);
  assert.match(learn, /const noMic=\(\)=>\{if\(tgDesk\(\)\)\{x\.noMic=R\.noMicDesk;if\(rdHere\(s\)\)lesson\(\)\}else say\(R\.noMic\)\};/);
  assert.equal((learn.match(/say\(R\.noMic\)/g) || []).length, 1); // все три отказа идут через noMic()
  assert.match(learn, /x\.heard=x\.shown=x\.miss=x\.tr=false;x\.noMic=null;/); // на следующей карточке сообщения нет
});

test('подсказка до «Послушать»: что нажать и что дальше', () => {
  assert.match(learn, /first:b=>`Сначала прочитайте сами, потом нажмите «\$\{b\?R\.listenBrik:R\.listen\}» и отметьте, верно ли прочитали\.`/);
});

test('попадание со звуком: после удара звучит верный ответ (звук мишени или слово из вопроса)', () => {
  const timers: (() => void)[] = [], said: string[] = [];
  const c: Any = { S: { view: 'luk' }, setTimeout: (f: () => void) => { timers.push(f); return 0; }, voice: (v: Any) => said.push(v.audio || v.text) };
  vm.runInNewContext(fnSrc('lukEcho'), c);
  const t = (j: number) => ({ dataset: { shot: String(j) } });
  c.lukEcho({ say: { options: [{ text: 'а', lang: 'ru-RU' }, { text: 'a', audio: '/a.mp3' }] } }, t(1));
  c.lukEcho({ say: { q: { text: 'pin', audio: '/pin.mp3' } } }, t(2));
  c.lukEcho({ prompt: 'Прав ли он?' }, t(1)); // без звука — тишина
  timers.forEach((f) => f());
  assert.deepEqual(said, ['/a.mp3', '/pin.mp3']);
  c.S.view = 'map'; timers.length = 0; said.length = 0; // ушли с тира — не звучит
  c.lukEcho({ say: { q: { text: 'pin' } } }, t(0)); timers.forEach((f) => f());
  assert.deepEqual(said, []);
  assert.match(learn, /SND\('hit'\);lukEcho\(s,t\)\};/);
  assert.match(learn, /SND\(miss\?'miss':'hit'\);if\(!miss\)lukEcho\(s,t\);return\}/);
});

test('пройденный шаг чтения: звуки кирпичиками, как послушать, «Пройти шаг ещё раз»', () => {
  const its = ['t', 'a', 's'].map((x) => ({ text: x }));
  const step = (mode: string, items = its) => ({ id: 'r1', prompt: 'Прочитайте звуки', answer_type: 'read', read: { mode, items } });
  const render = (brik: boolean, s: Any, ok: (boolean | null)[] | null) => {
    const c: Any = { esc, brik: () => brik, RD: {}, S: { lesson: { steps: [s] } }, rdMarks: () => ok, tSay: (_p: string, m: string) => `<say>${m}</say>` };
    vm.runInNewContext(`${['cubeCls'].map(constSrc).join('\n')}\nconst R={tapSay:${/tapSay:(m=>`[^`]*`)/.exec(learn)![1]},redo:'↻ Пройти шаг ещё раз',clean:'Молодец, без ошибок',missN:n=>'Ошибок: '+n,dictDone:'Сверьте'};\n${fnSrc('readSum')}`, c);
    return c.readSum(s) as string;
  };
  const clean = render(true, step('letters'), [true, true, true]);
  assert.match(clean, /<div class="rd-chips rd-sumc"><button type="button" class="rd-cube c" data-act="rdsay" data-j="0" data-t="t">t<\/button><button type="button" class="rd-cube v" data-act="rdsay" data-j="1" data-t="a">a<\/button>/);
  assert.match(clean, /<p class="rd-first">Нажмите на кирпичик, чтобы послушать\.<\/p>/);
  assert.match(clean, /<button type="button" class="btn secondary rd-redo" data-act="rdredo">↻ Пройти шаг ещё раз<\/button>/);
  const bad = render(true, step('letters'), [true, false, true]);
  assert.match(bad, /class="rd-cube v bad"/);
  assert.doesNotMatch(bad, /Нажмите на кирпичик/); // при ошибках реплика уже говорит, что слова нажимаются
  assert.match(bad, /data-act="rdredo"/);
  const words = render(true, step('words', [{ text: 'sit' }, { text: 'pin' }]), [true, true]);
  assert.match(words, /class="rd-chip" data-act="rdsay"/); // слова — плашками, как были
  assert.match(words, /Нажмите на слово, чтобы послушать\./);
  assert.match(render(false, step('letters'), [true, true, true]), /class="rd-chip"[^>]*>t<.*Нажмите на звук, чтобы послушать\./s); // без Брика кирпичиков нет
  assert.match(render(true, step('phrase', [{ text: 'Sit in.' }]), [true]), /Нажмите на фразу, чтобы послушать\./);
  assert.match(render(true, step('letters'), null), /data-act="rdredo"/); // старый ответ без отметок — тоже можно повторить
});

test('повтор пройденного шага: заново с первой карточки, на сервер не уходит', () => {
  assert.match(learn, /if\(S\.solved\.has\(s\.id\)&&!\(RD\[s\.id\]&&RD\[s\.id\]\.redo\)\)return `<p class="lv-prompt">\$\{pr\(s\.prompt,s\)\}<\/p>`\+readSum\(s\);/);
  assert.match(learn, /if\(a==='rdredo'\)\{const o=RD\[s\.id\];if\(o&&o\.rec\)URL\.revokeObjectURL\(o\.rec\);delete RD\[s\.id\];rdOf\(s\)\.redo=true;lesson\(\);return\}/);
  assert.match(learn, /if\(x\.redo\)\{x\.redo=false;SND\('step'\);lesson\(\);return\}[^\n]*\n {4}S\.busy=true;/); // повтор закончен — итог без отправки ответа
});
