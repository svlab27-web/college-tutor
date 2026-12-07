// A12: Тьютор в уроке у эксперта — позы, реакции на ответ, серия верных с первой попытки, подсказка при промахе. Без базы.
// Приложение участника — один файл без сборки (app/learn.js): функции A12 вынимаем из него и запускаем в песочнице,
// остальное проверяем по разметке.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const APP = resolve(__dirname, '..', '..', 'app');
const js = readFileSync(resolve(APP, 'learn.js'), 'utf8');

/** Исходник функции из learn.js по имени: от «function имя(» до парной скобки. */
function fnSrc(name: string): string {
  const at = js.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  let i = js.indexOf('{', at), depth = 0;
  for (; i < js.length; i++) {
    if (js[i] === '{') depth++;
    else if (js[i] === '}' && --depth === 0) break;
  }
  return js.slice(at, i + 1);
}

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const T = {
  tutor: 'Тьютор', lukHit: '🎯 В цель!', lukMiss: 'Мимо.', rOk: 'Верно!', rOkLate: 'Верно! Разобрались.', rMiss: 'Пока не так.', partsBad: 'Часть неверна.',
  rSeries: (n: number) => `🔥 ${n} подряд`,
};
function sandbox(game: boolean): Obj {
  const ctx: Obj = {
    S: { game, series: 0, hints: {}, first: {} }, T,
    esc: (x: string) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  };
  vm.runInNewContext(`const TI=n=>\`img/tutor/\${n}.webp\`;${fnSrc('tSay')}${fnSrc('reactHtml')}${fnSrc('gameMark')}
    this.tSay=tSay;this.reactHtml=reactHtml;this.gameMark=gameMark;`, ctx);
  return ctx;
}

test('серия: верно с первой попытки +1, не с первой и промах — с нуля; 3-й и 5-й подряд — прыжок; видео и «нейтрально» не считаются', () => {
  const c = sandbox(true);
  const step = (id: string, extra: Obj = {}) => ({ id, answer_type: 'choice', hints: ['подсказка'], ...extra });
  const mark = (s: Obj, correct: boolean | null, fresh = true) => { const r: Obj = { correct }; c.gameMark(s, r, fresh); return r; };
  assert.equal(mark(step('a'), true).series, 1);
  assert.equal(mark(step('b'), true).series, 2);
  const r3 = mark(step('c'), true);
  assert.equal(r3.series, 3);
  assert.match(c.reactHtml(step('c'), r3, ''), /img\/tutor\/jump\.webp[\s\S]*🔥 3 подряд/);
  assert.equal(mark(step('v', { answer_type: 'video' }), true).series, undefined); // просмотр видео — не ответ
  assert.equal(c.S.series, 3);
  assert.equal(mark(step('n'), null).series, undefined);
  assert.equal(mark(step('d'), true, false).series, 0); // верно, но не с первой попытки — серия прерывается
  assert.equal(c.S.series, 0);
  assert.equal(mark(step('e'), true).series, 1);
  assert.match(c.reactHtml(step('e'), { correct: true, first: true, series: 1 }, ''), /happy\.webp[\s\S]*<strong>Верно!<\/strong>(?![\s\S]*🔥)/);
  const miss = mark(step('f'), false);
  assert.equal(c.S.series, 0);
  assert.equal(c.S.hints.f, 1, 'промах — первая подсказка сразу открыта');
  assert.equal(miss.first, false);
  const ind = step('g', { independent: true });
  mark(ind, false);
  assert.equal(c.S.hints.g, undefined, 'в самостоятельной подсказок нет');
});

test('реакция на промах: поза «подсказка», текст сервера экранирован, подсказки урока внутри; «Верно!» сервера не повторяем', () => {
  const c = sandbox(true);
  const h = c.reactHtml({ id: 'a', answer_type: 'choice' }, { correct: false, feedback: '<b>x</b> не так', parts: { choice: false } }, '<p>💡 п</p>');
  assert.match(h, /class="lv-tsay miss"><img class="lv-pose" src="img\/tutor\/hint\.webp" alt="" aria-hidden="true">/);
  assert.match(h, /<strong>&lt;b&gt;x&lt;\/b&gt; не так<\/strong> Часть неверна\.<p>💡 п<\/p>/);
  assert.match(c.reactHtml({ id: 'l', game: 'luk' }, { correct: false }, ''), /<strong>Мимо\.<\/strong>/);
  assert.doesNotMatch(c.reactHtml({ id: 'a' }, { correct: true, first: true, feedback: 'Верно!' }, ''), /Верно!<\/strong> Верно!/);
});

test('колледж: разметка Тьютора прежняя, серии и автоподсказки нет', () => {
  const c = sandbox(false);
  assert.equal(c.tSay('happy', 'Текст'), '<div class="lv-msgs"><div class="lv-msg ai"><b>🧑‍🏫 Тьютор</b>Текст</div></div>');
  const r: Obj = { correct: false };
  c.gameMark({ id: 'a', answer_type: 'choice', hints: ['п'] }, r, true);
  assert.equal(r.first, undefined);
  assert.equal(c.S.hints.a, undefined);
  assert.match(js, /const gr=S\.game&&res&&res\.correct!==null&&s\.answer_type!=='video';/); // реакция вместо полосы ответа — только у эксперта
  assert.match(js, /S\.game&&!gr\?tSay\('hint',hl\):`<div class="lv-hints">\$\{hl\}<\/div>`/);
});

test('картинки поз: каждая, на которую ссылается код, есть, не тяжелее 40 КБ; лишних нет', () => {
  const used = new Set<string>();
  for (const m of js.matchAll(/TI\('([a-z0-9-]+)'\)/g)) used.add(m[1]);
  for (const m of js.matchAll(/'(happy|hint|jump|walk|bow|listen|clarify|encourage|calm)'/g)) used.add(m[1]);
  const files = readdirSync(resolve(APP, 'img', 'tutor')).map((f) => f.replace(/\.webp$/, ''));
  const ahead = ['welcome']; // новое лицо 06.12: приветствие закрытой v2 лежит заранее, для главной курса
  assert.deepEqual([...used, ...ahead].sort(), files.sort());
  for (const n of used) {
    const f = resolve(APP, 'img', 'tutor', `${n}.webp`);
    assert.ok(existsSync(f) && statSync(f).size < 40_000, n);
  }
  for (const m of js.matchAll(/<img class="lv-(pose|hero|endpose|av|archer)[^>]*>/g)) assert.match(m[0], /alt="" aria-hidden="true"/, m[0]); // поза — украшение
});

test('«Лук», карта, финал, тёмная тема Telegram, без движения по настройке', () => {
  // Тьютор с луком стоит в сцене тира (tests/luk-range.test.ts), в пузыре над ней только его слова; на итоге серии всегда прыжок
  assert.match(js, /const aim=!res&&!done\?`<div class="lv-msgs"><div class="lv-msg ai"><b>\$\{T\.tutor\}<\/b>\$\{k===0\?T\.lukHow:T\.lukAim\}<\/div><\/div>`:'';/);
  assert.match(js, /<span class="lv-archerbox" style="grid-row:\$\{Math\.ceil\(\(s\.options\|\|\[\]\)\.length\/2\)\+1\}"><img class="lv-archer" src="\$\{TI\('bow'\)\}" alt="" aria-hidden="true"><i class="lv-ashadow"><\/i><\/span>/);
  assert.match(js, /<img class="lv-endpose" src="\$\{TI\('jump'\)\}" alt="" aria-hidden="true"><h2>\$\{T\.lukDone\}/);
  assert.match(js, /<img class="lv-hero\$\{h0\.f\?' flip':''\}" src="\$\{TI\('walk'\)\}" style="left:\$\{h0\.l\};top:\$\{h0\.t\}px" alt="" aria-hidden="true">/); // стоит у текущей остановки
  // финал урока у эксперта — медаль урока с лучами, как в закрытой v2 (tests/lesson-medal.test.ts); Тьютор — на карте и в «Луке»
  assert.match(js, /<section class="card lv-end lv-win">\$\{confetti\(\)\}<div class="lv-mdl" aria-hidden="true">/);
  assert.match(js, /html\[data-theme=dark\] \.lv-tsay\.miss \.lv-msg\.ai\{/); // тема приложения — data-theme (Telegram), не системная
  assert.doesNotMatch(js, /prefers-color-scheme:dark\)\{\.lv-tsay/);
  assert.match(js, /@media \(prefers-reduced-motion:reduce\)\{\.lv-tsay\.jump \.lv-pose,\.lv-hero\.hop\{animation:none\}\.lv-hero\{transition:none\}\}/);
});

test('личный вопрос: последняя реплика Тьютора с позой по вердикту', () => {
  assert.match(js, /pose:j\.verdict==='clarify'\?'clarify':j\.verdict==='help'\?'hint':j\.kind==='crisis'\?'calm':'listen'/);
  assert.match(js, /j\.verdict==='accept'\?'happy':'listen'\)/);
  assert.match(js, /S\.game&&i===lastAi\?tSay\(m\.pose\|\|'listen',esc\(m\.text\)\)/);
});

test('тексты реакций — на двух языках, без длинного тире в русских', () => {
  for (const k of ['rOk', 'rOkLate', 'rMiss', 'lukAim', 'rSeries']) {
    assert.equal((js.match(new RegExp(`[\\s,{]${k}:`, 'g')) ?? []).length, 2, k);
  }
  for (const line of js.split('\n').filter((l) => /rOk:|rSeries:/.test(l))) assert.ok(!line.includes('—'), line.slice(0, 60));
});

test('финал колледжа: «До серебра» только если в уроке есть самостоятельная задача', () => {
  assert.match(js, /\$\{T\.medalNext\[md\]&&\(md!=='bronze'\|\|L\.steps\.some\(x=>x\.independent\)\)\?` \$\{T\.medalNext\[md\]\}`:''\}/);
});

// Замечания Эльвиры 05.12 (прошла урок участником): Тьютор на карте мелкий, «Лук» без тира, в чате непонятная голова
test('карта в фирменном виде (макет 07.12): Тьютор 80×120 (05.12 Света: «мелкая фигурка теряется») стоит у остановки и смотрит на вершину, после уровня прыгает и шагает', () => {
  assert.match(js, /\.lv-hero\{position:absolute;z-index:3;width:80px;height:120px;/);
  // кадр макета 390×400: две верхние остановки как в макете, остальные ниже по склону через 96 px
  assert.match(js, /const MAPW=390,MSTEP=96,MTOP=\[\[262,196\],\[112,318\]\],MSUM=\{l:124,y:102,d:22\},MFEET=\[40,70,90\];/);
  // урок пройден целиком — Тьютор на вершине слева от флажка (Светлана 07.12), над сценой запас 22 px под голову
  assert.match(js, /h0=all\?\{l:mx\(MSUM\.l\),t:MSUM\.y-110,f:false\}:heroAt\(hi\)/);
  // x — доля ширины макета (390 px): на 390 как там, на 360 и 320 сжимается и не обрезается
  assert.match(js, /const mx=x=>`\$\{\(x\/MAPW\*100\)\.toFixed\(2\)\}%`;/);
  assert.match(js, /const H=400\+Math\.max\(0,sn-2\)\*MSTEP;/);
  // Тьютор поднимается к вершине (ошибка на проде 07.12: справа стоял выше остановки, на небе, «спускался»): ступни ниже центра
  // остановки, сбоку от кружка с отступом по его ширине; слева — лицом вправо, справа — отражён, лицом к остановке и вершине
  assert.match(js, /const feetY=i=>\{const \[x,y\]=pos\(i\);return y\+MFEET\[x<200\?0:y===MTOP\[0\]\[1\]\?2:1\]\};/);
  assert.match(js, /const heroAt=i=>\{const \[x\]=pos\(i\),w=\(hw\[i\]\|\|22\)\+10;return x<200\?\{l:`calc\(\$\{mx\(x\)\} - \$\{w\+64\}px\)`,t:feetY\(i\)-110,f:false\}:\{l:`calc\(\$\{mx\(x\)\} \+ \$\{w-16\}px\)`,t:feetY\(i\)-110,f:true\}\}/);
  assert.match(js, /\.lv-hero\.flip\{scale:-1 1\}/);
  assert.match(js, /\.lv-world\{position:relative;height:var\(--h\);max-width:390px;margin:0 auto\}/);
  assert.match(js, /@keyframes lvjump\{40%\{transform:translateY\(-40px\) rotate\(-6deg\)\}100%\{transform:none\}\}/); // hop закрытой v2
  // прыжок только сразу после пройденного этапа и не по настройке «меньше движения»; потом шаги walk/walk-2 по 220 мс 1,1 с
  assert.match(js, /jump=!!h&&from>=0&&from!==sci&&!matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches/);
  assert.match(js, /setInterval\(\(\)=>\{h\.src=k\+\+%2\?TI\('walk'\):TI\('walk-2'\)\},220\);S\.mapT\.push\(t\);at\(\(\)=>\{clearInterval\(t\);h\.src=TI\('walk'\);h\.classList\.remove\('hop'\)\},1100\)/);
});

test('«Лук» как тир в закрытой v2: мишени покачиваются, кольцо вздрагивает, «+1 ⭐» всплывает, конфетти на итоге', () => {
  // сцена: небо и земля; земля — полоса 24px внизу, чуть выше тени под ногами Тьютора (решение Светланы 06.12)
  assert.match(js, /\.lv-targets\{[^}]*padding:18px 12px 0;[^}]*background:linear-gradient\(180deg,#a9c1e8,#e7edf7 calc\(100% - 24px\),#e2cf9f calc\(100% - 24px\),#cdb27a\)\}/);
  // нечётная последняя мишень (3 из 3) — по центру под двумя верхними, треугольником; подписи не наезжают — ряды сетки.
  // Мишени — единственные <button> сцены: надпись «мимо» (span), появляясь в сцене, не сдвигает мишень
  assert.match(js, /\.lv-target:nth-of-type\(odd\):last-of-type\{grid-column:1\/span 2;justify-self:center;width:calc\(50% - 6px\)\}/);
  assert.match(js, /<button type="button" class="lv-target\$\{/);
  assert.doesNotMatch(js, /\.lv-target(\.hit)? \.tag|lvlate2/); // подписей под карточками нет (макет 06.12)
  assert.match(js, /\.lv-target\.miss \.t\{background:#f6e3dc\}/); assert.match(js, /\.lv-target\.hit \.t\{background:var\(--green\);color:#fff;box-shadow:none\}/); // итог виден цветом карточки
  assert.doesNotMatch(js, /margin-top:26px/);
  assert.match(js, /\.lv-target\{[^}]*animation:lvsway 4s ease-in-out infinite\}/);
  assert.match(js, /@keyframes lvsway\{50%\{transform:translateY\(-8px\)\}\}/);
  // попадание (макет 06.12): кольцо вздрагивает, вспышка, искры; стрела SVG остаётся в мишени; промах — надпись «мимо»
  assert.match(js, /\.lv-target \.ring\.lv-wob\{animation:lvwob \.5s ease-out\}/);
  assert.match(js, /@keyframes lvspark\{/);
  assert.match(js, /@keyframes lvflash\{/);
  assert.match(js, /@keyframes lvmimo\{/);
  assert.match(js, /\.lv-arw\{background:url\("data:image\/svg\+xml,/);
  assert.doesNotMatch(js, /content:'➶'/); // стрела-значок прежнего тира
  assert.match(js, /@keyframes lvrise\{/);
  assert.match(js, /@keyframes lvfall\{to\{transform:translateY\(720px\) rotate\(540deg\)\}\}/);
  // «+1 ⭐» только у свежего попадания с первого выстрела (звезда засчитана), не при пересмотре
  assert.match(js, /\$\{isHit&&fly&&starsFor\(s\)===3&&lukPlus\(s\)\?'<span class="lv-plus" aria-hidden="true">\+1 ⭐<\/span>':''\}/); // не больше трёх за серию (п. 11)
  assert.match(js, /<section class="card lv-luksum">\$\{confetti\(\)\}\$\{k3\?`<span class="lv-plus" aria-hidden="true">\+\$\{k3\} ⭐<\/span>`:''\}/);
  assert.match(js, /const confetti=\(\)=>`<div class="lv-confw" aria-hidden="true">/);
  // без движения по настройке системы: мишени стоят, Тьютор на итоге не подпрыгивает, конфетти и летящей стрелы нет
  assert.match(js, /@media \(prefers-reduced-motion:reduce\)\{\.lv-target,\.lv-plus,\.lv-luksum \.lv-endpose,\.lv-mimo\{animation:none\}\.lv-confw,\.lv-arrow,\.lv-spark,\.lv-flash\{display:none\}\}/);
  assert.match(js, /html\[data-theme=dark\] \.lv-targets\{/);
});

test('чат «Спросить тьютора»: у эксперта последний ответ с Тьютором целиком, без круглой головы; в колледже как раньше', () => {
  const run = (game: boolean) => {
    const ctx: Obj = {
      S: { game, canSave: true, tutorOn: true, marked: {}, lesson: { terms: [] }, lastAttempt: {}, tutor: {} },
      T: { ...T, fromLesson: '📘 Из урока', explain: 'Объясни', ask: 'Спросить', left: (n: number) => `${n}`, tutorPh: '', send: '', cancel: '', gotIt: 'Понятно', terms: '', thinking: '…' },
      esc: (x: string) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
      codeSpans: (h: string) => h, isPers: () => false,
    };
    vm.runInNewContext(`const TI=n=>\`img/tutor/\${n}.webp\`;const tName=${js.match(/const tName=(.*?);/)![1]};
      ${fnSrc('tSay')}${fnSrc('tutorOf')}${fnSrc('tutorHtml')}this.tutorHtml=tutorHtml;this.tutorOf=tutorOf;`, ctx);
    const s = { id: 's1', answer_type: 'choice' };
    ctx.tutorOf(s).msgs = [{ who: 'me', text: 'Вопрос 1' }, { who: 'ai', text: 'Ответ 1' }, { who: 'me', text: 'Вопрос 2' }, { who: 'ai', text: 'Ответ <2>' }, { who: 'ai', text: 'Из урока', fb: true }];
    return ctx.tutorHtml(s, null) as string;
  };
  const g = run(true);
  assert.doesNotMatch(g, /avatar-80|lv-av/);
  assert.equal((g.match(/<img /g) ?? []).length, 1, 'фигура одна, у последнего ответа Тьютора');
  assert.match(g, /<div class="lv-tsay"><img class="lv-pose" src="img\/tutor\/clarify\.webp" alt="" aria-hidden="true"><div class="lv-msg ai"><b>Тьютор<\/b>Ответ &lt;2&gt;<\/div><\/div>/);
  assert.match(g, /<div class="lv-msg ai"><b>Тьютор<\/b>Ответ 1<\/div>/); // прежний ответ с подписью
  assert.match(g, /<div class="lv-msg ai fb"><b>📘 Из урока<\/b>Из урока<\/div>/); // запасной ответ не от Тьютора, без фигуры
  const c = run(false);
  assert.doesNotMatch(c, /<img /);
  assert.equal((c.match(/<b>🧑‍🏫 Тьютор<\/b>/g) ?? []).length, 2);
  assert.ok(!existsSync(resolve(APP, 'img', 'tutor', 'avatar-80.webp')), 'голова больше нигде не нужна');
});
