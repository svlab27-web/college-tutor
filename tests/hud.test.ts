// Верхняя панель и звуки у эксперта (п. 4 списка 63614, ТЗ Эльвиры 06.12; образец — hud() и SND закрытой v2).
// Без базы: приложение участника (app/learn.js) — вынутыми функциями в песочнице и по разметке.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const APP = resolve(__dirname, '..', '..', 'app');
const learn = readFileSync(resolve(APP, 'learn.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fnSrc(name: string): string {
  const at = learn.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  let i = learn.indexOf('{', learn.indexOf(')', at)), depth = 0; // тело — после списка параметров (там бывает opts={})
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
// Русские тексты панели — прямо из таблицы T приложения
const ru = learn.slice(learn.indexOf('const T={ru:{'), learn.indexOf('},kk:{'));
const txt = (k: string) => { const m = new RegExp(`[\\s,]${k}:('[^']*'|n=>\`[^\`]*\`)`).exec(ru); assert.ok(m, k); return m[1]; };

// Урок: видео, «Лук» из двух выстрелов (один этап), обычный шаг — 2 этапа на карте
const steps = [
  { id: 'v1', answer_type: 'video', stage: 'Часть 1' },
  { id: 'l1', answer_type: 'choice', game: 'luk', stage: 'Часть 1' },
  { id: 'l2', answer_type: 'choice', game: 'luk', stage: 'Часть 1' },
  { id: 't1', answer_type: 'open' },
];

function client(extra: Any = {}, reply: Any = {}): Any {
  const ctx: Any = {
    S: { game: true, lesson: { steps }, view: 'map', lukSum: false, solved: new Set<string>(), neutral: new Set<string>(), first: {}, hints: {}, progress: null, canSave: false, stats: null, ...extra },
    mute: false, chestBtn: () => '', // сундучок в шапке — tests/sound-chest-first-ok.test.ts
    window: { ApiHeaders: () => ({}) }, AbortController, setTimeout, clearTimeout,
    fetch: async () => ({ ok: true, status: 200, json: async () => reply }),
  };
  vm.runInNewContext(`const plural=${/const plural=([^\n]*);/.exec(learn)![1]};
    const T={hudBack:${txt('hudBack')},hudDays:${txt('hudDays')},sndOn:${txt('sndOn')},sndOff:${txt('sndOff')},medalLesson:${txt('medalLesson')}};
    ${['passed', 'lvSteps', 'lvPassed', 'lukHits', 'lvStars', 'stageOf'].map(constSrc).join('\n')}
    ${['starsFor', 'levels', 'stations', 'hud', 'dayDone'].map(fnSrc).join('\n')}
    async ${fnSrc('api')}
    this.render=o=>hud(o);this.day=()=>dayDone();this.send=(p,o)=>api(p,o);`, ctx);
  return ctx;
}

test('панель: «‹ Назад» там, где есть куда вернуться; на финале, итоге серии и вне урока — без него', () => {
  const c = client();
  assert.match(c.render(), /^<div class="lv-hud"><button type="button" class="lv-hback" data-act="list">‹ Назад<\/button>/); // карта → список уроков
  for (const v of ['step', 'luk']) { c.S.view = v; assert.match(c.render(), /class="lv-hback" data-act="map"/, v); } // уровень → карта
  c.S.view = 'luk'; c.S.lukSum = true; assert.doesNotMatch(c.render(), /lv-hback/); // итог серии «Лука»
  c.S.lukSum = false; c.S.view = 'end'; assert.doesNotMatch(c.render(), /lv-hback/); // финал урока
  const l = client({ lesson: null, view: 'list', canSave: true, stats: { streak_days: 0 } });
  const h = l.render();
  assert.doesNotMatch(h, /lv-hback|⭐|🔥|lv-pill|lv-mmini/); // вне урока: кольца нет, звёзд и серии нет нигде (Светлана 07.12), звук есть
  assert.match(h, /^<div class="lv-hud"><button type="button" class="lv-snd" data-act="snd" aria-label="Выключить звук">🔊<\/button><\/div>$/);
  // главная курса может передать своё кольцо; звёзды из o больше не показываются
  const r = l.render({ stars: [5, 18], ring: 0.5 });
  assert.match(r, /stroke-dashoffset="47"/); assert.doesNotMatch(r, /⭐/);
  assert.equal(client({ game: false }).render(), ''); // колледж: панели нет
  // 🔥 нет ни у кого: ни у гостя, ни у участника с серией (Светлана 07.12)
  for (const x of [{ canSave: false, stats: { streak_days: 3 } }, { canSave: true, stats: null }, { canSave: true, stats: { streak_days: 2, active_today: true } }])
    assert.doesNotMatch(client(x).render(), /🔥|lv-pill/);
});

test('панель: звёзд «⭐ N/M» в уроке нет (Светлана 07.12), кольцо — доля пройденных этапов', () => {
  const c = client({ solved: new Set(['v1', 'l1', 'l2']), first: { v1: true, l1: true, l2: false } });
  assert.doesNotMatch(c.render(), /⭐|lv-pill/);
  assert.match(c.render(), /stroke-dasharray="94" stroke-dashoffset="47"/); // 1 из 2 этапов
  c.S.solved.add('t1'); c.S.first.t1 = true;
  assert.match(c.render(), /stroke-dashoffset="0"/);
  assert.doesNotMatch(c.render(), /⭐/);
});

test('серия дней считается по-прежнему (в панели её нет): первый сохранённый ответ за день продлевает её сразу', () => {
  // чужие числа не ломают панель: кольцо без NaN
  const g = client({ lesson: null }).render({ stars: ['2', 'x'], ring: NaN });
  assert.match(g, /stroke-dashoffset="94"/);
  const c = client({ canSave: true, stats: { streak_days: 2, active_today: false } });
  c.day(); assert.deepEqual({ ...c.S.stats }, { streak_days: 3, active_today: true });
  c.day(); assert.equal(c.S.stats.streak_days, 3); // второй ответ за день — без изменений
  const d = client({ canSave: false, stats: { streak_days: 2, active_today: false } });
  d.day(); assert.equal(d.S.stats.streak_days, 2); // прогресс не сохраняется — попытка не пишется, серия та же
  const k = client({ game: false, canSave: true, stats: { streak_days: 2, active_today: false } });
  k.day(); assert.deepEqual({ ...k.S.stats }, { streak_days: 2, active_today: false }); // колледж: dayDone ничего не меняет
});

test('панель: 🔥 прибавляется только за записанную попытку: ответ на шаг и вопрос тьютору (mode ask); saved:false — нет', async () => {
  const st = () => ({ canSave: true, stats: { streak_days: 2, active_today: false } });
  const no = client(st(), { correct: null, help: true, saved: false, progress: null }); // «не знаю» на открытом шаге
  await no.send('/api/answer', {}); assert.equal(no.S.stats.streak_days, 2);
  const yes = client(st(), { correct: true, saved: true, attempt_id: 'a1', progress: null });
  await yes.send('/api/answer', {}); assert.deepEqual({ ...yes.S.stats }, { streak_days: 3, active_today: true });
  const ask = client(st(), { verdict: 'accept', message: '', attempt_id: 'a2', clarify_left: 0 }); // ответ через тьютора пишет попытку (saveAttempt)
  await ask.send('/api/tutor', {}); assert.equal(ask.S.stats.streak_days, 3);
  const say = client(st(), { verdict: 'clarify', message: '?', clarify_left: 1 }); // уточнение — попытки нет
  await say.send('/api/tutor', {}); assert.equal(say.S.stats.streak_days, 2);
  const other = client(st(), { attempt_id: 'a3' }); // другие запросы серию не трогают
  await other.send('/api/lessons', {}); assert.equal(other.S.stats.streak_days, 2);
});

test('панель: кнопка звука 🔊/🔇 с подписью; выбор хранится на устройстве; панель сверху при прокрутке', () => {
  const c = client(); c.mute = true;
  assert.match(c.render(), /<button type="button" class="lv-snd" data-act="snd" aria-label="Включить звук">🔇<\/button>/);
  assert.match(learn, /let mute=\(\(\)=>\{try\{return localStorage\.getItem\(MUTE\)==='1'\}catch\(e\)\{return false\}\}\)\(\);/); // по умолчанию звук включён
  assert.match(learn, /if\(a==='snd'\)\{mute=!mute;try\{localStorage\.setItem\(MUTE,mute\?'1':'0'\)\}catch\(err\)\{\}/);
  assert.match(learn, /\.lv-hud\{position:sticky;top:0;/);
  assert.match(learn, /\$\{esc\(ini\|\|'·'\)\}<\/span><\/span><\/header>`\}\$\{hud\(\)\}/); // во всех экранах участника — через шапку; на карте шапки нет, панель есть
  assert.match(learn, /\.lv-hud~\.lv-head>\.btn\.plain\[data-act\]\{display:none\}/); // одна «назад», в панели
});

test('звуки как SND закрытой v2: тоны без файлов, вибрация, после первого касания; выключены — тишина и без вибрации', () => {
  const src = learn.slice(learn.indexOf('const SND=(()=>{'), learn.indexOf('})();', learn.indexOf('const SND=(()=>{')) + 5);
  const log: Any[] = [];
  const osc = () => ({ type: '', frequency: {}, connect: (x: Any) => x, start: (t: number) => log.push(['tone', t]), stop: () => {} });
  const gain = () => ({ gain: { setValueAtTime: () => {}, linearRampToValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: (x: Any) => x });
  const listeners: Record<string, () => void> = {};
  let made = 0;
  const ctx: Any = {
    S: { game: true }, mute: true, log,
    addEventListener: (e: string, f: () => void) => { listeners[e] = f; },
    navigator: { vibrate: (p: Any) => log.push(['vib', p]), audioSession: { type: 'auto' } },
    window: { AudioContext: function () { made++; const a: Any = { state: 'running', currentTime: 0, destination: {}, createOscillator: osc, createGain: gain, resume: () => { a.state = 'running'; log.push(['resume']); return Promise.resolve(); }, suspend: () => { a.state = 'suspended'; log.push(['suspend']); return Promise.resolve(); } }; return a; } },
  };
  vm.runInNewContext(`${src}\nthis.SND=SND;`, ctx);
  ctx.SND.arm();
  listeners.touchend();
  assert.equal(made, 0); // 🔇 — звук даже не готовим
  ctx.mute = false;
  ctx.SND('hit');
  assert.deepEqual(log, [['vib', 30]]); // до касания звука нет (требование iPhone), вибрация есть
  listeners.touchend();
  assert.equal(made, 1);
  assert.equal(ctx.navigator.audioSession.type, 'ambient'); // iPhone: как фоновый звук, беззвучный режим его глушит
  log.length = 0; ctx.SND('hit');
  assert.deepEqual(log.filter((x) => x[0] === 'tone').length, 2);
  log.length = 0; ctx.SND('medal');
  assert.deepEqual(log.filter((x) => x[0] === 'tone').length, 5);
  assert.equal(JSON.stringify(log.find((x) => x[0] === 'vib')), '["vib",[40,60,40,60,90]]');
  ctx.mute = true; log.length = 0; ctx.SND('win');
  assert.deepEqual(log, []); // 🔇 — ни звука, ни вибрации
  ctx.SND.mute(true); assert.deepEqual(log, [['suspend']]); // 🔇 — звук останавливаем сразу
  ctx.mute = false; log.length = 0; ctx.SND.mute(false); assert.deepEqual(log, [['resume']]); // 🔊 — в том же нажатии
  log.length = 0; ctx.S.game = false; ctx.SND('step');
  assert.deepEqual(log, []); // колледж — без звуков
  // где звучит: попадание/промах — в тире (lukShoot), уровень пройден, итог серии, медаль урока, включение звука
  assert.match(learn, /if\(!was&&li>=0&&lvPassed\(ls\[li\]\)\)SND\(fin\?'medal':'step'\);/);
  assert.match(learn, /else\{S\.lukSum=true;SND\('win'\)\}showLuk\(true\)/);
  assert.match(learn, /SND\.mute\(mute\);if\(!mute\)SND\('step'\);return\}/);
  assert.match(learn, /if\(expert\)SND\.arm\(\);/);
});

test('вход в уровень с карты: видео этапа показываем всегда, даже просмотренное (Светлана 07.12)', () => {
  assert.match(learn, /const isVidLv=lv=>!!lv&&!lv\.luk&&S\.lesson\.steps\[lv\.idx\[0\]\]\.answer_type==='video';/);
  // кнопка этапа ведёт на первый уровень этапа, если это видео; после видео — тир с первого непройденного выстрела (enterLvl)
  assert.match(learn, /const st=ss\[stOfLv\(ss,i\)\],j=st\?st\.lv\[0\]:i;\n      if\(j<i&&isVidLv\(ls\[j\]\)\)\{enterLvl\(j\);if\(!lvPassed\(lv\)\)S\.flow=true;return\}\n      enterLvl\(i\)\}/); // lvlGo: и с карты, и после повтора прошлого урока
  assert.match(learn, /if\(wuWant\(i\)\)return;[^\n]*\n      lvlGo\(i\);return\}/);
  // живая проверка 07.12: видео просмотрено раньше, тир нет — конец части обязан сам открыть тир (partEnd смотрит S.flow)
  assert.match(learn, /if\(!S\.game\|\|!S\.flow\|\|!S\.solved\.has\(s\.id\)/);
  assert.match(learn, /if\(lv\.luk\)\{const j=lv\.idx\.find\(k=>!passed\(S\.lesson\.steps\[k\]\)\);S\.idx=j===undefined\?lv\.idx\[0\]:j;showLuk\(true\);return\}/);
});
