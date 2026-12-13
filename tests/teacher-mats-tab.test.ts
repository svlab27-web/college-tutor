// Кабинет автора курса: раздел «Материалы» (Светлана 13.12: «не вижу в кабинете раздел, где загружаются материалы»). Раньше карточка
// «Материалы урока» стояла в самом низу «Прогресса» и пропадала, пока в потоке нет участников. Теперь своя вкладка сразу после
// «Прогресса»: загружать видео и файлы можно до первых участников. Без базы: вынутые функции кабинета в песочнице и разбор кода.
// Названия уроков выдуманные.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const teacher = readFileSync(resolve(__dirname, '..', '..', 'app', 'teacher.js'), 'utf8');
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const fnSrc = (name: string) => {
  const at = teacher.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  let i = teacher.indexOf('{', at), depth = 0;
  for (; i < teacher.length; i++) {
    if (teacher[i] === '{') depth++;
    else if (teacher[i] === '}' && --depth === 0) break;
  }
  return teacher.slice(at, i + 1);
};
const constSrc = (name: string) => { const m = new RegExp(`const ${name}=[^\\n]*`).exec(teacher); assert.ok(m, name); return m[0]; };
const TMsrc = (() => { const at = teacher.indexOf('const TM={'); const end = teacher.indexOf('}[lang];', at); return teacher.slice(at, end + 8); })();

const lesson = (id: string, title: string, extra: Any = {}) => ({ id, title, levels: [{ kind: 'task', title: `Задание ${title}`, steps: ['s1'] }], files: [], can_upload: true, ...extra });
function load(LIVE: Any | null, MP: Any = {}): Any {
  const loads: string[] = [];
  const ctx: Any = {
    lang: 'ru', LIVE, MP, T: { noGroups: 'Вас пока не добавили в поток.', group: 'Поток', errGeneric: 'Не получилось.' },
    TP: { loading: 'Загружаю…', retry: 'Повторить', noLessons: 'Уроков пока нет.' },
    plural: (n: number, f: string[]) => f[0], loadProgress: (gid: string) => loads.push(gid),
    matsCard: (l: Any) => `[материалы ${l.id}]`, loads,
  };
  vm.runInNewContext(`${constSrc('esc')}\n${TMsrc}\n${constSrc('lessonSel')}\n${fnSrc('mats')}\nthis.mats=mats;this.TM=TM;`, ctx);
  return ctx;
}

test('раздел «Материалы»: заголовок, выбор урока и карточка «Материалы урока»; участники не нужны', () => {
  const P = { files_ready: true, students: [], lessons: [lesson('L1', 'Урок 1'), lesson('L2', 'Урок 2'), { id: 'L3', title: 'Без карты', levels: [] }] };
  const c = load({ gid: 'g1', groups: [{ id: 'g1', title: 'Поток 1' }], pr: { g1: P } });
  const h = c.mats();
  assert.match(h, /^<h1>Материалы курса<\/h1>/);
  assert.match(h, /<select class="i" id="lmap" aria-label="Урок"><option value="L1" selected>Урок 1<\/option><option value="L2" >Урок 2<\/option><\/select>/); // урок без уровней — не в списке
  assert.match(h, /\[материалы L1\]$/);
  assert.doesNotMatch(h, /id="lgrp"/); // один поток — без выбора потока
  assert.equal(c.TM.matsTab, 'Материалы');
  // выбранный урок — тот же, что в «Прогрессе» (MP.lesson общий)
  assert.match(load({ gid: 'g1', groups: [{ id: 'g1', title: 'Поток 1' }], pr: { g1: P } }, { lesson: 'L2' }).mats(), /\[материалы L2\]$/);
  // один урок — его название вместо списка
  assert.match(load({ gid: 'g1', groups: [{ id: 'g1', title: 'Поток 1' }], pr: { g1: { ...P, lessons: [lesson('L1', 'Урок 1')] } } }).mats(), /<p style="margin:0 0 10px"><b>Урок 1<\/b><\/p>\[материалы L1\]$/);
});

test('раздел «Материалы»: несколько потоков — выбор потока; загрузка, ошибка, нет уроков, нет потока', () => {
  const two = [{ id: 'g1', title: 'Поток 1' }, { id: 'g2', title: 'Поток <2>' }];
  const first = load({ gid: 'g2', groups: two, pr: {} });
  assert.match(first.mats(), /<select class="i" id="lgrp" aria-label="Поток"><option value="g1" >Поток 1<\/option><option value="g2" selected>Поток &lt;2&gt;<\/option><\/select>/);
  assert.deepEqual([...first.loads], ['g2']); // данных нет — загружаем данные потока, как «Прогресс»
  assert.match(first.mats(), /Загружаю…/);
  assert.match(load({ gid: 'g1', groups: two, pr: { g1: 'loading' } }).mats(), /Загружаю…/);
  assert.match(load({ gid: 'g1', groups: two, pr: { g1: 'error' } }).mats(), /data-act="lretry"/);
  assert.match(load({ gid: 'g1', groups: two, pr: { g1: { lessons: [] } } }).mats(), /Уроков пока нет\./);
  assert.match(load({ gid: null, groups: [], pr: {} }).mats(), /Вас пока не добавили в поток\./);
  assert.match(load(null).mats(), /Загружаю…/);
});

test('вкладка: только у автора курса, сразу после «Прогресса»; «Прогресс» без карточки материалов; данные обновляются, как у «Прогресса»', () => {
  const tabs = /T\.tabs=Object\.fromEntries\(Object\.entries\(T\.tabs\)\.flatMap\(e=>e\[0\]==='progress'\?\[e,\['mats',TM\.matsTab\]\]:\[e\]\)\);/;
  assert.match(teacher, tabs);
  // строка — в ветке режима «эксперт», после удаления демо-вкладок колледжа
  const ed = teacher.indexOf("['groups','plan','tasks'].forEach(k=>delete T.tabs[k]);");
  assert.ok(ed > 0 && tabs.exec(teacher)!.index > ed && tabs.exec(teacher)!.index - ed < 200);
  const order = (o: Any) => { const T: Any = { tabs: o }, TM = { matsTab: 'Материалы' }; vm.runInNewContext(tabs.exec(teacher)![0], { T, TM, Object }); return Object.values(T.tabs).join(' · '); };
  assert.equal(order({ roster: 'Участники', progress: 'Прогресс', help: 'Обращения' }), 'Участники · Прогресс · Материалы · Обращения');
  assert.match(teacher, /return sel\+tiles\+list\+hardFlow\(rows\)\+whereCard\}/);
  assert.equal((teacher.match(/\+matsCard\(l\)/g) || []).length, 1); // карточка — только в «Материалах»
  assert.match(teacher, /\(\{groups,roster,progress,mats,plan,tasks,help,aicheck,report\}\)\[tab\]\(\)/);
  assert.match(teacher, /tab==='progress'\|\|tab==='mats'\|\|tab==='help'/); // без «демо»-сноски
  assert.match(teacher, /LIVE\.pr\[gid\]=r;if\(\(tab==='progress'\|\|tab==='mats'\)&&LIVE\.gid===gid\)render\(\)/);
  assert.match(teacher, /if\(\(tab==='progress'\|\|tab==='mats'\)&&LIVE&&LIVE\.gid&&LIVE\.pr\[LIVE\.gid\]!=='loading'\)delete LIVE\.pr\[LIVE\.gid\];/);
});
