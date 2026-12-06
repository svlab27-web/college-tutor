// Фирменный вид режима эксперта (html.ed-expert, класс ставит terms.js): цвета онлайн-школы (тёмно-синий, золото,
// светлый фон), шрифты Unbounded (заголовки) + Golos Text (текст). Решение Светы 05.12 (A2, 63624).
// Колледж не меняется: все правила только под html.ed-expert. Шрифты свои (app/fonts, OFL), без Google Fonts.
// Тёмной темы у фирменного вида нет: в expert тема всегда светлая (terms.js, index.html, teacher.js).
// Подключается сразу после terms.js. Правила с префиксом html.ed-expert сильнее стилей learn.js без префикса,
// поэтому порядок вставки не важен; --green с !important: index.html ставит его в style у <html>.
(function(){
  const F=(fam,file,w,range)=>`@font-face{font-family:'${fam}';font-weight:${w};font-style:normal;font-display:swap;src:url('fonts/${file}.woff2') format('woff2');unicode-range:${range}}`;
  const LAT='U+0000-00FF,U+2000-206F,U+2122',CYR='U+0400-045F,U+0490-0491,U+2116';
  const E='html.ed-expert';
  const css=[
    F('Brand Unbounded','unbounded-latin','400 900',LAT),F('Brand Unbounded','unbounded-cyr','400 900',CYR),
    F('Brand Golos','golos-latin','400 700',LAT),F('Brand Golos','golos-cyr','400 700',CYR),
    // Палитра: тёмно-синий #14213D, золото #C9A24A, фон #FBF8F1
    `${E}{--green:#14213D!important;--lime:#E3C77E!important;--bg:#FBF8F1;--ink:#1B2540;--muted:#5B6478;--line:#E6E0D2;--white:#fff;--orange:#B3261E;`+
      `--card:#fff;--soft:#F3EEE2;--ok-bg:#F6EFD9;--ok:#14213D;--warn-bg:#FBF1E4;--warn:#8A4B12;`+
      `--brand-h:'Brand Unbounded',system-ui,sans-serif;--brand-b:'Brand Golos',system-ui,sans-serif;color-scheme:light}`,
    `${E} body{font-family:var(--brand-b);background:var(--bg);color:var(--ink)}`,
    `${E} :is(h1,h2,.lv-brand,.logo){font-family:var(--brand-h);font-weight:700;letter-spacing:-.3px}`,
    `${E} .lv-head h1{font-size:22px;line-height:1.25}${E} .lv h2{font-size:20px;line-height:1.3}`,
    `${E} :focus-visible{outline-color:#C9A24A}`,
    // Кнопки, аватар, карточки
    `${E} .primary:hover{background:#1E2F55}${E} .secondary{background:var(--soft);color:var(--green)}`,
    `${E} .logo-mark{background:#14213D;color:#E3C77E}${E} .avatar{background:#EDE7DA}${E} .input{border-color:#D9D1BF}`,
    `${E} .toast{background:#14213D}${E} .modal-backdrop{background:#14213D66}`,
    `${E} .feedback{background:#F6F1E4;color:var(--ink)}${E} .feedback.neutral{background:var(--soft);color:var(--ink)}`,
    `${E} .choice:hover{border-color:#C9A24A;background:#FFFDF8}${E} .choice.selected{background:#F6EFD9;border-color:#C9A24A}`,
    `${E} .status,${E} .dialog-line.student,${E} .nav button.active{background:var(--soft)}`,
    `${E} .concept{background:#F6F1E4;border-left-color:#C9A24A}${E} .tutor-card{background:#fff}`,
    // Кабинет автора (teacher.html): там зелёный вписан цветом, не переменной
    `${E} :is(nav button.active,.imp-tabs button.on){background:#14213D;border-color:#14213D}${E} nav button.active .count{color:#14213D}`,
    `${E} .primary,${E} .bar:not(.low):not(.mid) i,${E} .lang-switch button.active{background:#14213D}${E} :is(.drop.over,.drop:hover){border-color:#14213D}${E} .lime{color:#14213D}`,
    // Прогресс: пройдено — синий, сейчас — золото
    `${E} .track span,${E} .lv-bar{background:var(--line)}${E} .track span.done,${E} .lv-bar span{background:#14213D}${E} .track span.current{background:#C9A24A}`,
    // Реплики: Тьютор — белое облачко с подписью синим, участник — тёмно-синее
    `${E} .lv-msg.ai{background:#fff;border-color:var(--line);box-shadow:0 2px 0 var(--line)}${E} .lv-msg.ai b{color:#1E2F55}`,
    `${E} .lv-msg.me{background:#14213D;color:#fff}${E} .lv-msg.me :is(b,small,a,button){color:#E3C77E}`,
    `${E} .lv-typing i{background:#1E2F55}`,
    `${E} .lv-hints p{background:#F6F1E4}`,
    // Верно — синий с золотой подложкой, неверно — красный бренда; зелёного в фирменном виде нет
    `${E} .lv-opt.ok{border-color:#14213D;background:#F6EFD9}${E} .lv-done{color:#1E2F55}`,
    `${E} .lv-opt.bad,${E} .lv-num input.bad{border-color:#B3261E}`,
    `${E} .lv-lab{border-color:var(--line);background:#FFFDF8}${E} .lv-term{color:#1E2F55}${E} .lv-terms button{border-color:var(--line)}`,
    `${E} .lv-streak i{color:#14213D}`,
    // Тьютор (серебристый) на кремовом фоне сливался с карточкой: тёмно-синий контур и мягкая тень по форме фигурки (замечание Эльвиры 06.12)
    `${E} :is(.lv-hero,.lv-pose,.lv-endpose,.lv-ctut,.lv-podhero){filter:drop-shadow(0 0 1px rgba(20,33,61,.9)) drop-shadow(0 0 1px rgba(20,33,61,.5)) drop-shadow(0 6px 10px rgba(20,33,61,.3))}`,
    // Тьютор с луком в тире — вариант A из макета 06.12 (решение Светланы): контур плотнее, тень под ногами (lv-ashadow), без ореола
    `${E} .lv-archer{filter:drop-shadow(0 0 1px #14213D) drop-shadow(0 0 1px #14213D) drop-shadow(0 0 1.5px #14213D) drop-shadow(0 4px 6px rgba(20,33,61,.4))}`,
    // Плашка «Вы вошли в поток» (session.js): цвет и шрифт вписаны в style элемента, поэтому !important
    `${E} .join-notice{font-family:var(--brand-b)!important}${E} .join-notice.ok{background:#F6EFD9!important;color:#14213D!important}`,
    // Конфетти: четвёртый цвет (светло-зелёный) — светлое золото; цвет задан в style, поэтому !important
    `${E} .lv-conf:nth-child(4n){background:#E3C77E!important}`,
  ].join('\n');
  const st=document.createElement('style');st.id='brand-expert';st.textContent=css;
  (document.head||document.documentElement).appendChild(st);
})();
