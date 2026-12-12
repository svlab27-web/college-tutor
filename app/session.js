// Вход в сервис (docs/api.md, п. 1). Открыли из Telegram — спрашиваем сервер «кто я»:
// GET /api/me с подписанным initData. По личной ссылке (startapp=i_…) сервер сам привязывает
// Telegram к студенту / куратору, которого завёл куратор / администратор (start_param — из initData).
// Ответ — в window.MeReady (Promise): null — демо (вне Telegram, нет сети, сервер недоступен).
// Роль и согласие решают role.js и consent.js по этому ответу; экран «Кто вы?» — только для демо.
'use strict';
(function(){
  const tg=window.Telegram&&window.Telegram.WebApp;
  const initData=tg&&tg.initData||'';
  window.ApiHeaders=()=>({'x-telegram-init-data':initData,'content-type':'application/json'});
  // Режим установки (#108): из ответа /api/me; нет ответа или вне Telegram — из /api/edition (без входа)
  const Ed=window.Ed;
  // /api/edition — сразу, параллельно с /api/me: без базы отвечает быстрее, и прототип колледжа не мелькнёт в expert
  // Не дольше 4 с: завис — считаем college, как раньше (MeReady и таймеры показа не ждут его дольше; ревью Эльвиры 63174, п. 3).
  // Осознанно: если в expert сам /api/edition (без базы) дольше 4 с, а /api/me упал, — покажется демо колледжа (как до ①б).
  // Таймер — через Promise.race: в старых webview нет AbortController; он только обрывает запрос, если есть.
  const ctl=window.AbortController?new AbortController():null;
  const ED=!Ed?Promise.resolve(null):Promise.race([
    fetch('/api/edition',ctl?{signal:ctl.signal}:{}).then(r=>r.ok?r.json():null).then(info=>{Ed.set(info);return info}).catch(()=>null),
    new Promise(r=>setTimeout(()=>{if(ctl)ctl.abort();r(null)},4000))]);
  window.EdReady=ED; // role.js, learn.js: прежде чем показать прототип колледжа по таймеру — дождаться режима
  window.MeReady=!initData?Promise.resolve(null):
    fetch('/api/me',{headers:window.ApiHeaders()})
      .then(r=>r.ok?r.json():null)
      .catch(()=>null)
      .then(me=>me?(Ed&&Ed.set(me),me):ED.then(()=>null));
  // Эксперт: /api/me молчит 12 с (база не отвечает) — заглушка «нет связи», как в кабинете автора (ревью Эльвиры 63174, п. 1).
  // В college — как раньше: через 4 с прототип, ответ сервера подхватывается, когда придёт.
  // Сервер ответил позже (холодный старт) — заглушку по таймеру снимаем, экран под ней уже собран.
  if(initData&&Ed){let answered=false,byTimer=false;const done=me=>{answered=true;if(byTimer&&me)Ed.ungate()};
    window.MeReady.then(done,()=>done(null));
    setTimeout(()=>{if(!answered&&Ed.expert){byTimer=true;Ed.gate('offline',document.documentElement.lang==='kk'?'kk':lang)}},12000)}

  let lang=null;try{lang=localStorage.getItem('my-college-lang')}catch(e){}
  if(lang!=='ru'&&lang!=='kk'){const u=tg&&tg.initDataUnsafe&&tg.initDataUnsafe.user;lang=u&&/^kk/i.test(u.language_code||'')?'kk':'ru'}
  const T={ru:{
    joined:g=>`Вы вошли в группу «${g}». Добро пожаловать!`,
    already_yours:g=>`Вы уже в группе «${g}».`,
    used:'Этой ссылкой уже воспользовались. Если это были не вы — попросите у куратора новую ссылку.',
    revoked:'Эта ссылка больше не действует. Попросите у куратора новую.',
    expired:'Срок ссылки истёк. Попросите у куратора новую.',
    invalid:'Ссылка не найдена. Проверьте, что открыли её целиком, или попросите у куратора новую.',
    already_registered:'Ваш Telegram уже привязан к другой записи. Если это ошибка — напишите куратору.',
    paid_only:'Ссылка открывается после оплаты.',not_paid:'Оплата ещё не дошла. Подождите минуту и откройте ссылку ещё раз.',extended:g=>`Доступ к «${g}» продлён.`, // оплата — только у эксперта (paid.ts), тексты — terms.js
    demo:'Пока работает демо: прогресс не сохраняется.',ok:'Понятно'
  },kk:{
    joined:g=>`Сіз «${g}» тобына кірдіңіз. Қош келдіңіз!`,
    already_yours:g=>`Сіз «${g}» тобындасыз.`,
    used:'Бұл сілтеме бұрын пайдаланылған. Егер бұл сіз болмасаңыз — куратордан жаңа сілтеме сұраңыз.',
    revoked:'Бұл сілтеме енді жарамсыз. Куратордан жаңасын сұраңыз.',
    expired:'Сілтеменің мерзімі өтті. Куратордан жаңасын сұраңыз.',
    invalid:'Сілтеме табылмады. Оны толық ашқаныңызды тексеріңіз немесе куратордан жаңасын сұраңыз.',
    already_registered:'Сіздің Telegram басқа жазбаға байланған. Қате болса — кураторға жазыңыз.',
    paid_only:'Сілтеме төлемнен кейін ашылады.',not_paid:'Төлем әлі жетпеді. Бір минут күтіп, сілтемені қайта ашыңыз.',extended:g=>`«${g}» қолжетімділігі ұзартылды.`,
    demo:'Әзірге демо жұмыс істейді: прогресс сақталмайды.',ok:'Түсінікті'
  }}[lang];

  // Причина, почему ссылка не сработала, — текстом (для заглушки эксперта: плашка под ней скрыта). '' — нечего сказать
  window.joinReason=function(me){
    if(window.Ed)window.Ed.apply('session',T,lang);
    const j=me&&me.join;return j&&typeof T[j.status]==='string'?T[j.status]:'';
  };
  // Итог входа по ссылке — плашка сверху (успех — зелёная, у эксперта — фирменная; проблема — с подсказкой, что делать)
  window.showJoinNotice=function(me){
    if(window.Ed)window.Ed.apply('session',T,lang);
    const j=me&&me.join;if(!j||!j.status)return;
    const good=j.status==='joined'||j.status==='already_yours'||j.status==='extended'; // extended — новая оплата продлила срок (paid.ts)
    // Эксперт: только что заполнил анкету (terms.js, Ed.joinForm) — после перезагрузки сервер скажет already_yours, а это вход
    let fresh=false;try{fresh=j.status==='already_yours'&&sessionStorage.getItem('ed-joined')!==null;sessionStorage.removeItem('ed-joined')}catch(e){}
    const msg=good?T[fresh?'joined':j.status](j.group?j.group.title:''):`${T[j.status]||T.invalid} ${T.demo}`.trim();
    const el=document.createElement('div');el.setAttribute('role','status');el.className='join-notice'+(good?' ok':' warn'); // фирменный вид эксперта перекрашивает по классу (brand.js)
    el.style.cssText='position:fixed;left:12px;right:12px;top:12px;z-index:60;max-width:560px;margin:0 auto;border-radius:14px;padding:12px 14px;font:600 14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;box-shadow:0 12px 30px #0003;display:flex;gap:12px;align-items:flex-start;'+(good?'background:#e4f1d8;color:#24492f':'background:#fff1e6;color:#7a3f1a');
    el.innerHTML=`<span style="flex:1"></span><button type="button" style="border:0;background:#ffffffb3;border-radius:9px;padding:6px 10px;font:inherit;cursor:pointer;color:inherit">${T.ok}</button>`;
    el.firstChild.textContent=msg;
    el.querySelector('button').onclick=()=>el.remove();
    const put=()=>{document.body.appendChild(el);if(good)setTimeout(()=>el.remove(),6000)};
    document.body?put():document.addEventListener('DOMContentLoaded',put);
  };
  // Эксперт: курс — только в Telegram (решение Светы 04.12); демо колледжа вне Telegram не показываем
  // Пока режим неизвестен — страница скрыта (не дольше 4 с, дальше — как раньше, college)
  if(!initData&&Ed){const root=document.documentElement,show=()=>root.classList.remove('ed-wait');
    root.classList.add('ed-wait');setTimeout(show,4000);
    ED.then(()=>{if(Ed.expert)Ed.gate('browser',lang)}).then(show,show)}
})();
