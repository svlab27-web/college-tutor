// A15: личный вопрос Тьютора (open) и тетрадь в приложении участника — что держит app/learn.js. Без базы.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const js = readFileSync(resolve(__dirname, '..', '..', 'app', 'learn.js'), 'utf8');

test('шаг open: запрос ask с request_id, 409 и обрыв — тем же request_id; без тьютора — обычный ответ', () => {
  assert.match(js, /mode:'ask',request_id:rid,answer:text/);
  assert.match(js, /const wait=r&&r\.status===409&&r\.j&&r\.j\.error==='in_progress';if\(!wait&&r\)break;/);
  assert.match(js, /answer:text,lang\}\)\},55000\)/); // клиент ждёт дольше, чем сервер ждёт первый запрос (~40 с)
  assert.match(js, /const L=S\.lesson,rid=uuid\(\);/); // один request_id на нажатие
  // тьютор выключили посреди урока — тот же ответ обычным путём
  assert.match(js, /r\.j\.error==='tutor_off'\|\|r\.j\.error==='no_consent'\)\)\{S\.tutorOn=false;if\(r\.j\.error==='no_consent'\)S\.canSave=false;ai=false;r=null\}/);
  assert.match(js, /api\('\/api\/answer',\{method:'POST',body:JSON\.stringify\(\{lesson_id:L\.id,step_id:s\.id,request_id:rid,hints_used:S\.hints\[s\.id\]\|\|0,lang,answer:text\}\)\}\)/);
});

test('личные данные: ответ убираем из переписки и возвращаем в поле; не записано — тоже в поле', () => {
  assert.match(js, /if\(j\.kind==='blocked'\)\{a\.msgs\.splice\(-2,1\);a\.draft=text\}/);
  assert.match(js, /const keep=m=>\{a\.msgs\.pop\(\);a\.draft=text;/);
  assert.match(js, /r\.j\.error==='pii_in_answer'&&r\.j\.message\?r\.j\.message:srvMsg\(r\)/); // и на казахском
});

test('на шаге open нет «Объясни мой ответ», «Спросить тьютора» и кнопки «Проверить»', () => {
  assert.match(js, /s\.answer_type!=='video'&&s\.answer_type!=='open'&&!isPers\(s\)\)btns\.push/);
  assert.match(js, /!t\.open&&s\.answer_type!=='open'&&!isPers\(s\)\)btns\.push/);
  assert.match(js, /\$\{s\.answer_type==='open'\|\|isPers\(s\)\?'':`<button type="button" class="btn primary" data-act="check"/); // и у личных заданий A15б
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
