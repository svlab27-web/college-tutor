// Карта курса у эксперта (ТЗ Эльвиры п. 6, 06.12): поля урока icon, short, short_acc в lessons:check
// и экран курса из app/learn.js в песочнице vm (острова, вкладки курсов, прыжок Тьютора, «‹ Предыдущий урок»). Без базы.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { structureDiff, structureOf, validateLesson, type Obj } from '../scripts/lessons';

const base = JSON.parse(readFileSync(resolve(__dirname, '..', '..', 'content', 'python/01-skidka-v-kafe.json'), 'utf8')) as Obj;
const learn = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');
const asEdition = (ed: string, fn: () => void) => {
  const saved = process.env.EDITION;
  process.env.EDITION = ed;
  try { fn(); } finally { if (saved === undefined) delete process.env.EDITION; else process.env.EDITION = saved; }
};
const errs = (extra: Obj) => validateLesson({ ...base, ...extra }).filter((e) => /^(icon|short|short_acc):/.test(e));

test('lessons:check: icon, short, short_acc — только у эксперта', () => asEdition('college', () => {
  assert.deepEqual(errs({}), []);
  const e = errs({ icon: '🧭', short: 'Практика 1' }).join('\n');
  assert.match(e, /icon: карта курса — только в режиме «эксперт»/);
  assert.match(e, /short: карта курса — только в режиме «эксперт»/);
}));

test('lessons:check: icon — эмодзи, short и short_acc — строки до 30 знаков', () => asEdition('expert', () => {
  assert.deepEqual(errs({ icon: '🧭', short: 'Практика 1', short_acc: 'Практику 1' }), []);
  assert.deepEqual(errs({ icon: '👩🏽‍💻' }), []);
  assert.match(errs({ icon: 'П1' }).join('\n'), /icon: значок-эмодзи острова/);
  assert.match(errs({ icon: '' }).join('\n'), /icon: значок-эмодзи/);
  assert.match(errs({ short: '' }).join('\n'), /short: непустая строка до 30 знаков/);
  assert.match(errs({ short_acc: 'x'.repeat(31) }).join('\n'), /short_acc: непустая строка до 30 знаков/);
  assert.match(errs({ short: 5 }).join('\n'), /short:/);
}));

test('перевод: значок острова тот же', () => {
  const ru = { ...base, icon: '🧭' };
  assert.deepEqual(structureDiff(structureOf(ru), structureOf({ ...ru })), []);
  assert.deepEqual(structureDiff(structureOf(ru), structureOf({ ...ru, icon: '🗺' })), ['icon']);
});

// ── Экран курса в песочнице: list() и всё до prevLessonBtn из learn.js; вокруг — заглушки приложения ──
const from = learn.indexOf('  function list(){');
const to = learn.indexOf('\n', learn.indexOf('  const prevLessonBtn=L=>'));
const code = learn.slice(from, to) + '\n;globalThis.api={list,useIslands,prevLessonOf,prevLessonBtn,helloSeen};';
// T: любой ключ — и строка (имя ключа), и функция (имя ключа с аргументами)
const T = new Proxy({}, {
  get: (_, k) => {
    if (k === 'subjects') return {};
    const f = (...a: unknown[]) => `${String(k)}(${a.join(',')})`;
    f.toString = () => String(k);
    return f;
  },
});
type Rec = Record<string, unknown>;
type L = Rec & { id?: string; subject: string; slug: string };
const lesson = (subject: string, slug: string, extra: Rec = {}): L =>
  ({ id: `id-${slug}`, subject, slug, title: `Урок ${slug}`, subject_title: `Курс ${subject}`, is_published: true, progress: null, ...extra });
const done = (extra: Rec = {}) => ({ progress: { completed_at: '2026-12-06T10:00:00Z', completed_steps: 3 }, ...extra });
function screen(list: L[], opts: { subject?: string; soon?: Rec[]; crsAt?: Rec } = {}) {
  const root = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
  const restarts: [string, string][] = [];
  const S: Rec = { game: true, list, subject: opts.subject ?? list[0]?.subject, soon: opts.soon ?? [], crsAt: opts.crsAt };
  const ctx: Rec = {
    S, T, root,
    esc: (x: unknown) => String(x).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`),
    TI: (p: string) => `img/tutor/${p}.webp`,
    lMedal: () => ({ icon: '🏅' }),
    header: () => '<header></header>',
    statsBar: () => '',
    back: () => {},
    stopMap: () => {},
    addRestart: (sel: string, kind: string) => restarts.push([sel, kind]), // «↺ Пройти курс заново» (план 07.12, п. 17)
    isIntro: (l: Rec) => !!(l && l.intro === true), // «Знакомство» курса чтения (поле intro): здесь уроков с ним нет
    houseHtml: () => '', // дом из кубиков (курс чтения): у этих уроков поля house нет
    window: { scrollTo: () => {} },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: () => 0,
    setTimeout: () => 0,
  };
  vm.runInNewContext(code, ctx);
  const api = ctx.api as unknown as { list: () => void; useIslands: (ls: L[]) => boolean; prevLessonOf: (l: L) => L | null; prevLessonBtn: (l: L) => string; helloSeen: Set<unknown> };
  api.helloSeen.add(S.subject); // приветствие уже показано в этом открытии курса (его проверяет hello.test.ts), здесь — карта
  api.list();
  const html = root.innerHTML;
  // острова по порядку: состояние, подпись, что откроет нажатие
  const islands = [...html.matchAll(/<button type="button" class="lv-isl (\w+)"[^>]*?(data-open="([^"]+)"|data-act="crssoon")><span class="disc"[^>]*>([^<]*)<\/span>([^<]*)/g)]
    .map((m) => ({ st: m[1], open: m[3] ?? null, disc: m[4], label: m[5] }));
  const tabs = [...html.matchAll(/data-sub="([^"]+)"/g)].map((m) => m[1]);
  const tutor = /<img class="lv-ctut" src="img\/tutor\/(\w+)\.webp"/.exec(html)?.[1] ?? null;
  return { html, islands, tabs, tutor, api, S, restarts };
}

test('острова: порядок по order, без order — по slug в конце; «сейчас» — первый непройденный опубликованный', () => {
  const r = screen([
    lesson('mk', 'c-bez-order'),
    lesson('mk', 'b-vtoroy', { order: 2, short: 'Практика 1', short_acc: 'Практику 1', icon: '🧭' }),
    lesson('mk', 'a-bez-order'),
    lesson('mk', 'z-pervyy', { order: 1, icon: '👋', ...done() }),
  ]);
  assert.deepEqual(r.islands.map((i) => [i.st, i.label]), [
    ['done', 'Урок z-pervyy'], ['now', 'Практика 1'], ['open', 'Урок a-bez-order'], ['open', 'Урок c-bez-order'],
  ]);
  assert.deepEqual(r.islands.map((i) => i.disc), ['👋', '🧭', '🏅', '🏅']); // без значка в уроке — значок медали
  assert.equal(r.islands[1].open, 'id-b-vtoroy');
  assert.match(r.html, /class="lv-isn">crsNow</);
  assert.match(r.html, /data-open="id-b-vtoroy">crsStart\(Практику 1\)<\/button>/); // падеж — из short_acc
  assert.match(r.html, /crsLessons\(4\) · crsMedals\(1,4\)/);
  assert.equal(r.tabs.length, 0);
});

test('острова: «скоро» — неопубликованные из soon, с замком и без id; всё пройдено — «Мои награды и тетрадь»', () => {
  const r = screen([lesson('mk', '01', { order: 1, ...done() }), lesson('mk', '02', { order: 2, ...done() })], {
    soon: [{ subject: 'mk', slug: '03', title: 'Выводы', order: 3, icon: '📝' }, { subject: 'drugoy', slug: '01', title: 'Чужой', order: 1 }],
  });
  assert.deepEqual(r.islands.map((i) => [i.st, i.open, i.disc, i.label]), [
    ['done', 'id-01', '🏅', 'Урок 01'], ['done', 'id-02', '🏅', 'Урок 02'], ['soon', null, '🔒', 'Выводы'],
  ]);
  assert.match(r.html, /class="lv-iss">crsSoon</);
  assert.match(r.html, /data-act="crsend" data-id="id-02">crsAwards<\/button>/);
  // Тьютор — на тропе к первому «скоро» после пройденных, как в закрытой после медали
  // третий остров — последний, наверху (слева, x 30 из 320): Тьютор справа от него и смотрит на него (отражён) — дальше уроков нет
  assert.match(r.html, /class="lv-isl soon" style="left:9\.375%;top:74px"/);
  assert.match(r.html, /<img class="lv-ctut flip" src="img\/tutor\/walk\.webp" style="left:calc\(9\.375% \+ 80px\);top:6px"/);
});

test('путь вверх к вершине (Светлана 07.12): первый урок внизу, последний наверху; Тьютор у текущего ниже его диска, лицом к следующему', () => {
  const ls = [lesson('mk', '01', { order: 1, ...done() }), lesson('mk', '02', { order: 2 }), lesson('mk', '03', { order: 3 }), lesson('mk', '04', { order: 4 })];
  const { html } = screen(ls);
  const tops = [...html.matchAll(/class="lv-isl \w+" style="left:([\d.]+)%;top:(\d+)px"/g)].map((m) => [+m[1], +m[2]]);
  assert.deepEqual(tops.map((t) => t[1]), [434, 314, 194, 74]); // снизу вверх, шаг 120 px, сверху 74 px под крупного Тьютора
  assert.match(html, /<section class="lv-course" style="height:562px">/); // под нижним островом — место для подписи
  // текущий — второй (справа, x 176): Тьютор слева от него, в промежутке между колонками, ступни (y 132 в рамке) ниже центра круга,
  // отражён — смотрит влево, на следующий урок (третий, слева выше)
  const t = /<img class="lv-ctut( flip)?" src="img\/tutor\/walk\.webp" style="left:calc\(55\.000% - 76px\);top:(\d+)px"/.exec(html)!;
  assert.ok(t, 'Тьютор у второго острова');
  assert.equal(!!t[1], true);
  assert.ok(+t[2] + 132 >= 314 + 23, 'ступни не выше центра круга текущего урока');
  assert.ok(tops[2][0] < tops[1][0] && tops[2][1] < tops[1][1], 'следующий урок левее и выше — туда и смотрит');
  // первый урок текущий (слева) — Тьютор справа, не отражён: следующий урок правее и выше
  assert.match(screen([lesson('mk', '01', { order: 1 }), lesson('mk', '02', { order: 2 })]).html, /<img class="lv-ctut" src="img\/tutor\/walk\.webp" style="left:calc\(6\.875% \+ 80px\);top:126px"/);
  // тропа: до текущего урока — сплошная тёмно-синяя, дальше — золотой пунктир; без серого неба
  assert.match(html, /<path d="M77 453 C [^"]+" fill="none" stroke="#14213D" stroke-width="3\.5"/);
  assert.match(html, /<path d="M231 333 C [^"]+" fill="none" stroke="#C9A24A" stroke-width="5" stroke-dasharray="1 11"/);
  assert.doesNotMatch(learn, /#e4e8f1|#C9A879/);
  assert.match(learn, /\.lv-course\{[^}]*background:#FBF8F1;/);
  assert.match(learn, /\.lv-isl\.now \.disc\{background:radial-gradient\([^)]*#CC3B30 85%\);[^}]*outline:3px solid #B3261E;/);
  assert.match(learn, /\.lv-ctut\.flip\{scale:-1 1\}/);
});

test('прыжок Тьютора после новой медали — и с переходом, и на месте; без новой медали — шагом', () => {
  const ls = [lesson('mk', '01', { order: 1, ...done() }), lesson('mk', '02', { order: 2, ...done() })];
  // была одна медаль, Тьютор стоял у второго урока («сейчас»); второй пройден, «скоро» нет — Тьютор остаётся на месте
  assert.equal(screen(ls, { crsAt: { mk: { key: 'id-02', done: 1 } } }).tutor, 'jump');
  // переход к следующему острову
  const two = [lesson('mk', '01', { order: 1, ...done() }), lesson('mk', '02', { order: 2 })];
  assert.equal(screen(two, { crsAt: { mk: { key: 'id-01', done: 0 } } }).tutor, 'jump');
  assert.equal(screen(two, { crsAt: { mk: { key: 'id-02', done: 1 } } }).tutor, 'walk'); // медалей не прибавилось
  assert.equal(screen(two).tutor, 'walk'); // первый показ
  assert.equal(screen(two, { crsAt: { drugoy: { key: 'id-x', done: 0 } } }).tutor, 'walk'); // счёт другого курса не в счёт
});

test('вкладки курсов есть и на карте островов; автор видит курс из своей ссылки, неопубликованный урок открывается', () => {
  const list = [
    lesson('mk', '01', { order: 1 }), lesson('mk', '02', { order: 2 }),
    lesson('avtor', '01', { order: 1 }), lesson('avtor', '02', { order: 2, is_published: false }), lesson('avtor', '03', { order: 3 }),
  ];
  const a = screen(list);
  assert.deepEqual(a.tabs, ['mk', 'avtor']);
  assert.ok(a.html.indexOf('data-sub=') < a.html.indexOf('lv-course'), 'вкладки сразу под шапкой, над картой');
  assert.deepEqual(a.islands.map((i) => i.open), ['id-01', 'id-02']);
  const b = screen(list, { subject: 'avtor' }); // переключился на вкладку курса из своей ссылки
  assert.deepEqual(b.tabs, ['mk', 'avtor']);
  assert.match(b.html, /data-sub="avtor" class="on"/);
  assert.deepEqual(b.islands.map((i) => [i.st, i.open]), [['now', 'id-01'], ['soon', 'id-02'], ['open', 'id-03']]);
});

test('«‹ Предыдущий урок»: со 2-го опубликованного по порядку, неопубликованный пропускаем; один урок — списком, без кнопки', () => {
  const pub1 = lesson('mk', '01', { order: 1 }), hidden = lesson('mk', '02', { order: 2, is_published: false }), pub3 = lesson('mk', '03', { order: 3 });
  const sorted = screen([pub1, hidden, pub3]).api; // список с сервера уже по порядку (order)
  assert.equal(sorted.prevLessonOf(pub3)?.id, 'id-01');
  assert.equal(sorted.prevLessonOf(pub1), null);
  assert.equal(sorted.prevLessonBtn(pub1), '');
  assert.equal(sorted.prevLessonBtn(pub3), '<button type="button" class="btn plain lv-small lv-prevl" data-open="id-01">prevLesson</button>');
  assert.equal(sorted.useIslands([pub1, hidden]), false);
  assert.equal(sorted.useIslands([pub1, hidden, pub3]), true);
  const one = screen([pub1, hidden]); // опубликован один урок: список, как сейчас
  assert.equal(one.islands.length, 0);
  assert.doesNotMatch(one.html, /lv-week/); // у эксперта без «Неделя N» и «Дополнительно»
  assert.match(one.html, /class="lv-card" data-open="id-01"/);
  assert.equal(one.api.prevLessonBtn(pub1), '');
});

test('приложение: «‹ Предыдущий урок» в нижней карточке карты урока, Тьютор в прыжке на пьедестале, «Можно голосом»', () => {
  // карта урока как в закрытой (#147): шапки нет, кнопка — в карточке под «Смотреть видео» / «Начать шаг»
  assert.match(learn, /data-lvl="\$\{ci\}">\$\{cx\.video\?T\.mapWatch:T\.go\}<\/button>`\}\$\{all\?xhMapBtn\(L\):''\}\$\{prevLessonBtn\(L\)\}\$\{isSkip\(\)[^`]*`[^`]*`:''\}<\/div>`;/); // later — что будет после видео, над кнопкой
  // карта курса: верхняя панель только из header(), своей строки серии и медалей нет
  assert.match(learn, /root\.innerHTML=header\(\)\+\(tabs\|\|''\)\+`<section class="lv-course"/);
  assert.match(learn, /no===1&&S\.game\?`<img class="lv-podhero" src="\$\{TI\('jump'\)\}"/);
  // на пьедестале Тьютор один, в прыжке на 1-м месте: у вопроса и проверки темы реплика без позы, как в закрытой
  assert.match(learn, /s\.answer_type==='podium'\?null:'listen'/);
  assert.match(learn, /return stand\+tSay\(null,`\$\{esc\(T\.podCheck\(ch\.topic\)\)\}/);
  assert.match(learn, /S\.game\?`<p class="small muted" style="margin:6px 0 0">\$\{T\.tpVoice\}<\/p>`:''/);
  assert.match(learn, /prevLesson:'‹ Предыдущий урок'/);
  assert.match(learn, /tpVoice:'Можно голосом: нажмите 🎤 на клавиатуре телефона\.'/);
  // как в закрытой: у эксперта кнопка «＋» (пример в поле читается), на итоге при карте островов этого курса — «К карте курса»
  assert.match(learn, /class="btn secondary lv-tpadd" data-act="tpadd" aria-label="\$\{T\.tpAdd\}">＋<\/button>/);
  assert.match(learn, /\$\{useIslands\(S\.list\.filter\(l=>l\.subject===S\.lesson\.subject\)\)\?T\.crsBack:T\.back\}/);
  assert.match(learn, /crsBack:'К карте курса'/);
});

test('цвета Бахытжан на карте курса (Светлана 07.12): маленькие объёмные тёмно-синие «таблетки», текущий — ярко-красный, Тьютор крупнее', () => {
  assert.match(learn, /\.lv-isl \.disc\{display:grid;place-items:center;width:62px;height:38px;[^}]*background:radial-gradient\([^)]*#33498A 85%\);box-shadow:inset 0 -3px 0 #ffffff18,0 4px 0 #22345F,0 9px 0 #14213D,/);
  assert.match(learn, /\.lv-isl\.now \.disc\{background:radial-gradient\([^)]*#CC3B30 85%\);[^}]*outline:3px solid #B3261E;/);
  assert.doesNotMatch(learn, /#f1e5c2|#d2b67e|#b39463/); // «пряников» больше нет
  assert.match(learn, /\.lv-ctut\{position:absolute;width:96px;height:144px;/);
});
