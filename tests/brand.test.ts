// Фирменный вид режима эксперта (app/brand.js): фирменные цвета школы, шрифты Unbounded + Golos Text из app/fonts,
// всё только под html.ed-expert (колледж не меняется), в expert тема всегда светлая. Решение Светы 05.12 (A2). Без базы.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const APP = resolve(__dirname, '..', '..', 'app');
const app = (f: string) => readFileSync(resolve(APP, f), 'utf8');

/** CSS, который brand.js вставляет в <head>: запускаем файл с минимальным document. */
function brandCss(): string {
  const added: { id?: string; textContent?: string }[] = [];
  const document = { createElement: () => ({}), head: { appendChild: (el: object) => added.push(el) } };
  vm.runInNewContext(app('brand.js'), { document });
  assert.equal(added.length, 1);
  assert.equal(added[0].id, 'brand-expert');
  return String(added[0].textContent);
}

test('brand.js: каждое правило только под html.ed-expert, кроме @font-face', () => {
  const css = brandCss();
  const rules = css.split('\n').flatMap((line) => line.match(/[^{}]+\{[^{}]*\}/g) ?? []);
  assert.ok(rules.length > 20);
  for (const r of rules) {
    const sel = r.slice(0, r.indexOf('{')).trim();
    if (sel === '@font-face') continue;
    for (const part of sel.split(/,(?![^(]*\))/)) assert.match(part.trim(), /^html\.ed-expert\b/, `правило без html.ed-expert: ${part}`);
  }
});

test('brand.js: фирменная палитра и шрифты из своих файлов, без Google Fonts и без зелёного', () => {
  const css = brandCss();
  assert.match(css, /--green:#14213D!important/); // index.html ставит --green в style у <html>
  assert.match(css, /--bg:#FBF8F1/);
  assert.match(css, /#C9A24A/);
  assert.doesNotMatch(css, /googleapis|gstatic/);
  assert.doesNotMatch(css, /#21614c|#347654|#3a7d4f|#39784a|#8fc97f|#29704A/i);
  for (const f of ['unbounded-latin', 'unbounded-cyr', 'golos-latin', 'golos-cyr']) {
    assert.match(css, new RegExp(`url\\('fonts/${f}\\.woff2'\\)`));
    const p = resolve(APP, 'fonts', `${f}.woff2`);
    assert.ok(existsSync(p) && statSync(p).size > 5000, `нет файла шрифта ${f}`);
    assert.equal(readFileSync(p).subarray(0, 4).toString('latin1'), 'wOF2');
  }
  assert.match(css, /U\+0400-045F/); // кириллица
});

test('brand.js подключён сразу после terms.js у участника и в кабинете; тема в expert всегда светлая', () => {
  for (const f of ['index.html', 'teacher.html']) assert.match(app(f), /<script src="terms\.js"><\/script>\n<script src="brand\.js"><\/script>/);
  assert.match(app('index.html'), /h\.dataset\.theme=d&&!h\.classList\.contains\('ed-expert'\)\?'dark':'light'/);
  assert.match(app('terms.js'), /if\(Ed\.expert\)\{[^\n]*\n[^\n]*\n\s*if\(document\.documentElement\.dataset\)document\.documentElement\.dataset\.theme='light';/);
});

test('плашка «Вы вошли в поток» у эксперта в фирменных цветах: класс в session.js, правило в brand.js', () => {
  assert.match(app('session.js'), /el\.className='join-notice'\+\(good\?' ok':' warn'\)/);
  const css = brandCss();
  assert.match(css, /html\.ed-expert \.join-notice\.ok\{background:#F6EFD9!important;color:#14213D!important\}/);
  assert.match(css, /html\.ed-expert \.join-notice\{font-family:var\(--brand-b\)!important\}/);
});

test('Тьютор у эксперта с контуром и тенью по форме фигурки: на карте, в реплике, в тире, на итоге серии, на карте курса и на пьедестале', () => {
  assert.match(brandCss(), /html\.ed-expert :is\(\.lv-hero,\.lv-pose,\.lv-endpose,\.lv-ctut,\.lv-podhero\)\{filter:drop-shadow\(0 0 1px rgba\(20,33,61,\.9\)\) drop-shadow\(0 0 1px rgba\(20,33,61,\.5\)\) drop-shadow\(0 6px 10px rgba\(20,33,61,\.3\)\)\}/);
  // в тире — вариант A из макета 06.12: контур плотнее (тень под ногами — lv-ashadow в app/learn.js), без ореола
  assert.match(brandCss(), /html\.ed-expert \.lv-archer\{filter:drop-shadow\(0 0 1px #14213D\) drop-shadow\(0 0 1px #14213D\) drop-shadow\(0 0 1\.5px #14213D\) drop-shadow\(0 4px 6px rgba\(20,33,61,\.4\)\)\}/);
});
