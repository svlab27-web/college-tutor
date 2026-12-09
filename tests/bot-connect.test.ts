// Ссылка курса без подключённого бота: кнопка «Разрешить боту писать мне» прямо в карточке (63586).
// Раньше карточка отправляла во «Обращения», а там у эксперта кнопка «Подключить» видна только с «Бережным режимом».

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const js = readFileSync(resolve(__dirname, '..', '..', 'app', 'teacher.js'), 'utf8');
const api = readFileSync(resolve(__dirname, '..', '..', 'api', '_lib', 'routes', 'courseLink.ts'), 'utf8');

test('карточка «Ссылка курса»: без бота — подсказка и кнопка разрешения здесь же, не во «Обращениях»', () => {
  assert.match(js, /\$\{st\.connected\?'':curOf\(\)\?`<div class="mwarn" style="margin-top:8px">\$\{CL\.bot\}<\/div><button class="btn primary" style="margin-top:8px" data-act="clbot">\$\{CL\.botBtn\}<\/button>`:`<div class="mwarn" style="margin-top:8px">\$\{CL\.botCurator\}<\/div>`\}/);
  // ревью: администратор не куратор потока — кнопки нет (его разрешение ссылку не откроет), объясняем, кто должен
  assert.match(js, /const curOf=\(\)=>\{const g=LIVE&&LIVE\.groups\.find\(x=>x\.id===LIVE\.gid\);return !!\(g&&g\.curator\)\};/);
  assert.match(js, /if\(\/\^cl\(copy\|share\|pupil\|new\|cancel\|revoke\|save\|bot\)\$\/\.test\(a\)\)\{clAct\(a,b\);return\}/);
  // Telegram спрашивает разрешение → сервер отмечает → ссылки всех потоков перечитываются; «Готово» — только если ссылка открылась
  assert.match(js, /api\('POST','\/teacher\/telegram'\)\.then\(r=>\{REP\.tg=r;LIVE\.cl=\{\};LIVE\.cl\[gid\]=\{loading:true\};render\(\);/);
  assert.match(js, /toast\(x\.connected\?CL\.botDone:CL\.botCurator\)/);
  assert.match(js, /if\(!inTg\)\{toast\(CL\.botOnlyTg\);return\}\n\s*if\(!tg\.requestWriteAccess\|\|!tg\.isVersionAtLeast\('6\.9'\)\)\{toast\(CL\.botOld\);return\}/); // браузер и старый Telegram — разные подсказки
  // тексты: не отправляют во «Обращения», без длинных тире
  const texts = /bot:'[^\n]*\n[^\n]*\n[^\n]*\n[^\n]*botCurator:'[^']*'/.exec(js);
  assert.ok(texts);
  assert.ok(!/Обращения/.test(texts[0]));
  assert.ok(!texts[0].includes('—'));
  const msg = /'bot_not_connected',\s*'([^']*)'/.exec(api);
  assert.ok(msg);
  assert.ok(!/Обращения/.test(msg[1]) && !msg[1].includes('—'), msg[1]);
});

test('«👁 Посмотреть как ученик»: автор открывает весь курс по ссылке курса; в режиме участника — полоска и «← В кабинет»', () => {
  assert.ok(js.includes('data-act="clpupil">${CL.pupil}</button>'));
  assert.ok(js.includes("if(a==='clpupil'&&l&&l.url){if(inTg&&tg.openTelegramLink){try{tg.openTelegramLink(l.url);return}catch(e){}}window.open(l.url,'_blank','noopener');return}"));
  const role = readFileSync(resolve(__dirname, '..', '..', 'app', 'role.js'), 'utf8');
  assert.ok(role.includes('if(staff){reveal();pupilBar()}'));
  assert.ok(role.includes("location.replace('teacher.html'+location.hash)")); // initData в хэше — кабинет откроется без перезапуска
});
