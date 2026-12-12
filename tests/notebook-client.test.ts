// A15: личный вопрос Тьютора (open) и тетрадь в приложении участника — что держит app/learn.js. Без базы.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const js = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');

test('шаг open: запрос ask с request_id, 409 и обрыв — тем же request_id; без тьютора — обычный ответ', () => {
  assert.match(js, /mode:'ask',request_id:rid,answer:text/);
  assert.match(js, /const wait=r&&r\.status===409&&r\.j&&r\.j\.error==='in_progress';if\(!wait&&r\)break;/);
  assert.match(js, /answer:text,lang,\.\.\.more\}\)\},55000\)/); // клиент ждёт дольше, чем сервер ждёт первый запрос (~40 с)
  assert.match(js, /const L=S\.lesson,rid=uuid\(\),/); // один request_id на нажатие
  // тьютор выключили посреди урока — тот же ответ обычным путём
  assert.match(js, /r\.j\.error==='tutor_off'\|\|r\.j\.error==='no_consent'\)\)\{S\.tutorOn=false;if\(r\.j\.error==='no_consent'\)S\.canSave=false;ai=false;r=null\}/);
  assert.match(js, /api\('\/api\/answer',\{method:'POST',body:JSON\.stringify\(\{lesson_id:L\.id,step_id:s\.id,request_id:rid,hints_used:S\.hints\[s\.id\]\|\|0,lang,answer:text,\.\.\.more\}\)\}\)/);
});

test('задание как разговор: вступление, «Ваши баллы», уточнение автора без ИИ, «Записано» — после ответа на уточнение', () => {
  // вступление перед вопросом и «Ваши баллы» в реплике вопроса (scores.from → тетрадь шага score, по сумме)
  // подсказка и «Что значит …?» по слову вопроса — сразу под вопросом: после ответа подсказка не уезжает под «Записано в тетрадь» (пп. 9а, 10 генпрогона)
  assert.match(js, /open\?askIntro\(s\)\+tSay\('listen',marked\.html\+askScores\(s\)\+nbHint\(s\)\)\+nearHtml\(s\)\+hints\+askHtml\(s\)/);
  assert.match(js, /return head\+body\+\(open\?'':hints\)\+simple\+fb\+\(S\.game\?withBack\(actions\):actions\)\+tutorHtml\(s,res\)/);
  assert.match(js, /function askScores\(s\)\{const src=s\.scores&&S\.lesson\.steps\.find\(x=>x\.id===s\.scores\.from\)/);
  assert.match(js, /\$\{esc\(r\.topic\)\}: \$\{T\.podPts\(r\.sum,nb\.max\)\}/); // тема участника — через esc
  assert.match(js, /<div class="lv-msg ai"><b>\$\{tName\(\)\}<\/b>\$\{esc\(s\.intro\)\}<\/div>/);
  // ответ на вопрос записан → сразу уточнение (поза «уточняет»); ответ на уточнение — с followup:true, тем же путём (ask или answer)
  assert.match(js, /if\(f&&!fu\)\{askSaved\(s,text,progress,''\);a\.msgs\.push\(\{who:'ai',text:f\.text,pose:'clarify'\}\)/);
  assert.match(js, /fu=fuPend\(s\),t0=Date\.now\(\),more=fu\?\{followup:true\}:\{\}/);
  // ждём ответ на уточнение: строка тетради без перевода строки; «Записано» и «Дальше» — только после него
  assert.match(js, /const fuPend=s=>\{const v=S\.notebook\[s\.id\];return !!fuOf\(s\)&&S\.solved\.has\(s\.id\)&&typeof v==='string'&&!!v\.trim\(\)&&!v\.includes\('\\n'\)&&!askOf\(s\)\.edit\}/);
  assert.match(js, /const note=solved&&saved&&!a\.edit&&!pend\?/);
  assert.match(js, /const form=!solved\|\|a\.edit\|\|!saved\|\|pend\?/);
  assert.match(js, /selOf\(s\)\.edit\?'':fuPend\(s\)\?fuActs\(s\):/);
  // вернулись к уроку посреди разговора — ответ и уточнение снова на экране
  assert.match(js, /if\(pend&&!a\.msgs\.length\)a\.msgs\.push\(\{who:'me',text:saved\},\{who:'ai',text:fuOf\(s\)\.text,pose:'clarify'\}\)/);
  // «Изменить ответ»: первая строка — в поле, ответ на уточнение ждёт в поле уточнения
  assert.match(js, /k=fuOf\(s\)\?v\.indexOf\('\\n'\):-1;x\.edit=true;x\.draft=k<0\?v:v\.slice\(0,k\);x\.fuDraft=k<0\?'':v\.slice\(k\+1\)/);
  // подсказка к уточнению — реплика Тьютора с позой «подсказка»; «не знаю» без ИИ — тоже подсказка, ответ не записан
  assert.match(js, /a\.msgs\.push\(\{who:'ai',text:f\.help,pose:'hint'\}\)/);
  assert.match(js, /else if\(r\.j\.help\)\{a\.msgs\.push\(\{who:'ai',text:r\.j\.feedback\|\|'',pose:'hint'\}\)/);
  // «печатает»: три точки у эксперта, без анимации по настройке; в колледже — как раньше «Тьютор думает…»
  assert.match(js, /const typingHtml=\(\)=>S\.game\?`<div class="lv-msg ai lv-typing" role="status" aria-label="\$\{T\.askTyping\}">/);
  assert.match(js, /:`<div class="lv-msg note">\$\{T\.thinking\}<\/div>`;/);
  assert.doesNotMatch(js, /prefers-reduced-motion/); // Светлана 08.12: анимация игры всегда, и при «Уменьшении движения»
  assert.match(js, /html\[data-theme=dark\] \.lv-typing i\{/);
  for (const k of ['askScores', 'askTyping']) assert.equal((js.match(new RegExp(`[\\s,{]${k}:`, 'g')) ?? []).length, 2, k);
});

test('личные данные: ответ убираем из переписки и возвращаем в поле; не записано — тоже в поле', () => {
  assert.match(js, /if\(j\.kind==='blocked'\)\{a\.msgs\.splice\(-2,1\);a\.draft=text\}/);
  assert.match(js, /const keep=m=>\{a\.msgs\.pop\(\);a\.draft=text;/);
  assert.match(js, /r\.j\.error==='pii_in_answer'&&r\.j\.message\?r\.j\.message:srvMsg\(r\)/); // и на казахском
});

test('на шаге open нет «Объясни мой ответ», «Спросить тьютора» и кнопки «Проверить»', () => {
  assert.match(js, /s\.answer_type!=='video'&&s\.answer_type!=='open'&&!isPers\(s\)&&!\(s\.answer_type==='read'&&s\.read&&\(s\.read\.mode==='meet'\|\|s\.read\.mode==='memo'\)\)\)btns\.push/); // и не на знакомстве с Бриком и памятке (Эльвира 11.12, п. 11)
  assert.match(js, /!t\.open&&s\.answer_type!=='open'&&!isPers\(s\)\)btns\.push/);
  assert.match(js, /\$\{s\.answer_type==='open'\|\|s\.answer_type==='read'\|\|isPers\(s\)\?'':`<button type="button" class="btn primary" data-act="check"/); // и у личных заданий A15б
});

test('тетрадь из ответа сервера, на карте и на финале; коллекция медалей; тексты на двух языках', () => {
  assert.match(js, /S\.notebook=r\.j\.notebook&&typeof r\.j\.notebook==='object'/);
  assert.match(js, /matsHtml\(\)\+nbHtml\(\)/);
  assert.match(js, /<\/section>`\+nbHtml\(\);/);
  assert.match(js, /\$\{collectionHtml\(md\)\}/);
  assert.match(js, /filter\(l=>l\.subject===S\.lesson\.subject\)/); // коллекция — уроки этого курса
  for (const k of ['askSend', 'askPh', 'askWait', 'askSaved', 'askEdit', 'nbTitle', 'nbCopy', 'nbCopied', 'nbCopyFail', 'collection']) {
    assert.equal((js.match(new RegExp(`[\\s,{]${k}:`, 'g')) ?? []).length, 2, k);
  }
  // в текстах для участника без длинного тире (правило Светы)
  for (const line of js.split('\n').filter((l) => /askSend:|nbTitle:/.test(l))) assert.ok(!line.includes('—'), line.slice(0, 60));
});

test('«📒 Тетрадь» на каждом шаге урока (Эльвира 09.12): шторка поверх шага, темы помнит телефон, Тьютор подсказывает, где ответы', () => {
  assert.ok(js.includes('${S.lesson&&S.view!==\'end\'?`<button type="button" class="lv-nbbtn" data-act="nbsheet">📒 ${T.nbBtn}</button>`'));
  assert.ok(js.includes("if(a==='nbsheet'){nbSheet();return}"));
  assert.ok(js.includes("async function nbSheet(){const L=S.lesson;if(!L||document.getElementById('lv-sheet'))return;"));
  assert.ok(js.includes("document.body.appendChild(w)")); // не в root: перерисовка шага шторку не трогает, шаг под ней не перерисовывается
  assert.ok(js.includes("if(s.answer_type==='topics'){tpClear(s);persSave(s,x.items.slice())}"));
  assert.ok(js.includes("x.items.push(v);x.tpDraft='';tpKeep(s,x);lesson();"));
  assert.ok(js.includes("if(!x.items.length){const d=tpLoad(s);x.items=d.items;"));
  assert.ok(js.includes("t==='score'||t==='podium'||t==='open'&&(s.scores||s.recall)?'\\n\\n'+esc(T.nbHint):''"));
  for (const k of ['nbBtn', 'nbSheet', 'nbHint', 'nbHintTp', 'nbClose']) assert.equal((js.match(new RegExp(`[\\s,{]${k}:`, 'g')) ?? []).length, 2, k);
  assert.ok(!/@media\(max-width:360px\)\{[^\n]*\.lv-sheetbg/.test(js)); // стили шторки — для всех экранов
});
