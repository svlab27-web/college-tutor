// Кто открыл приложение.
// В Telegram роль знает сервер (session.js → GET /api/me): куратор / администратор — сразу в кабинет,
// студент — в уроки; по личной ссылке сервер сам привязывает Telegram. Экран «Кто вы?» — только
// для демо: вне Telegram или если этот Telegram ещё не заведён куратором.
'use strict';
(function(){
  const KEY='my-college-role';
  const tg=window.Telegram&&window.Telegram.WebApp;
  const sp=(tg&&tg.initDataUnsafe&&tg.initDataUnsafe.start_param)||'';
  const q=new URLSearchParams(location.search);
  const get=()=>{try{return localStorage.getItem(KEY)}catch(e){return null}};
  const set=v=>{try{v?localStorage.setItem(KEY,v):localStorage.removeItem(KEY)}catch(e){}};
  // ?view=report&period&date — кнопка «Открыть отчёт» из Telegram (docs/teacher-report.md, разд. 4); role и choose кабинету не нужны
  const toTeacher=()=>{const p=new URLSearchParams(location.search);p.delete('role');p.delete('choose');const qs=p.toString();location.replace('teacher.html'+(qs?'?'+qs:'')+location.hash)};

  // Автор открыл свой курс по ссылке («👁 Посмотреть как ученик» в кабинете): полоска сверху и путь обратно в кабинет
  const pupilBar=()=>{const add=()=>{if(document.getElementById('pupil-bar'))return;const b=document.createElement('div');b.id='pupil-bar';
    b.style.cssText='position:sticky;top:0;z-index:60;box-sizing:border-box;height:44px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;background:#1d2433;color:#fff;font:600 13px/1.3 system-ui,sans-serif';
    const s=document.createElement('span');s.textContent='👁 Вы смотрите курс как ученик';const k=document.createElement('button');k.type='button';k.textContent='← В кабинет';
    k.style.cssText='border:0;border-radius:10px;padding:6px 10px;background:#fff;color:#1d2433;font:600 13px system-ui,sans-serif;cursor:pointer';
    k.onclick=()=>location.replace('teacher.html'+location.hash);b.append(s,k);document.body.prepend(b);
    const css=document.createElement('style');css.textContent='.lv-hud{top:44px!important}';document.head.appendChild(css); // панель урока — под полоской
    // уроки дорисовывают свой экран в начало body — полоску держим первой; она липкая, панель урока прилипает под ней
    new MutationObserver(()=>{if(document.body.firstElementChild!==b)document.body.prepend(b)}).observe(document.body,{childList:true})};
    document.body?add():document.addEventListener('DOMContentLoaded',add)};
  const inTg=!!(tg&&tg.initData);
  if(inTg&&window.MeReady&&!q.has('choose')){
    // Пока сервер не ответил, кто вошёл, — не показываем страницу (куратор не увидит мельком экран студента)
    const root=document.documentElement;root.style.visibility='hidden';
    const reveal=()=>{root.style.visibility=''};setTimeout(()=>(window.EdReady||Promise.resolve()).then(()=>{if(!(window.Ed&&window.Ed.expert))reveal()}),4000); // сервер молчит — показываем демо, когда ясно, что не expert (в expert демо колледжа нет)
    window.MeReady.then(me=>{
      if(!(me&&me.registered&&me.user&&(me.user.role==='teacher'||me.user.role==='admin')))reveal();
      // Автор открыл ссылку своего курса — смотрит курс участником (анкета, уроки, тьютор); кабинет — из меню бота
      const st=me&&me.join&&me.join.status;
      const asPupil=/^[cp]_/.test(sp)&&(st==='course'||st==='joined'||st==='already_yours');
      if(me&&me.registered&&asPupil&&st==='course'&&window.Ed&&window.Ed.joinForm){reveal();window.Ed.joinForm(me);return}
      if(me&&me.registered){
        const staff=me.user&&(me.user.role==='teacher'||me.user.role==='admin');
        set(staff&&!asPupil?'teacher':'student');
        if(staff&&!asPupil){toTeacher();return}
        if(staff){reveal();pupilBar()}
        window.showJoinNotice&&window.showJoinNotice(me);
        return;
      }
      if(me&&me.join&&me.join.status!=='course'&&window.showJoinNotice)window.showJoinNotice(me); // ссылка не сработала — объясняем, дальше демо
      // Эксперт: без ссылки на курс — не демо колледжа, а «откройте ссылку на курс»; нет связи — «нет связи» (#108)
      const Ed=window.Ed;
      if(Ed&&Ed.expert&&me&&me.join&&me.join.status==='course'&&Ed.joinForm){reveal();Ed.joinForm(me);return} // ссылка курса — анкета (②б)
      if(Ed&&Ed.expert){reveal();Ed.gate(me?'link':'offline',document.documentElement.lang,me&&window.joinReason?window.joinReason(me):'');return} // причина ссылки — в самой заглушке
      demo(me&&me.join?'student':'');
    });
    return;
  }
  demo('');

  function demo(force){
  if(q.has('choose'))set(null);
  // Явный вход по ссылке важнее сохранённого выбора
  if(force==='student'){set('student');return}
  if(sp==='teacher'||q.get('role')==='teacher'){set('teacher');toTeacher();return}
  if(sp==='student'||sp.indexOf('g_')===0||sp.indexOf('i_')===0||q.get('role')==='student'){set('student');return}
  const saved=get();
  if(saved==='teacher'){toTeacher();return}
  if(saved==='student')return;

  // Выбора ещё не было — показываем экран
  let lang=null;try{lang=localStorage.getItem('my-college-lang')}catch(e){}
  if(lang!=='ru'&&lang!=='kk'){const u=tg&&tg.initDataUnsafe&&tg.initDataUnsafe.user;lang=u&&/^kk/i.test(u.language_code||'')?'kk':'ru'}
  const T={ru:{brand:'Мой колледж',who:'Кто вы?',student:'Я студент',studentSub:'Уроки, подсказки, мой прогресс',teacher:'Я преподаватель',teacherSub:'Группы, ссылки для студентов, прогресс, план занятий',note:'Демо-версия: в сервисе роль определяется по приглашению колледжа.'},
           kk:{brand:'Менің колледжім',who:'Сіз кімсіз?',student:'Мен студентпін',studentSub:'Сабақтар, кеңестер, менің прогресім',teacher:'Мен оқытушымын',teacherSub:'Топтар, студенттерге сілтемелер, прогресс, сабақ жоспары',note:'Демо-нұсқа: сервисте рөл колледждің шақыруы бойынша анықталады.'}}[lang];
  function show(){
    const st=document.createElement('style');
    st.textContent='.role-bg{position:fixed;inset:0;z-index:40;background:var(--bg,#f5f6f1);display:grid;place-items:center;padding:20px;overflow:auto}.role{max-width:420px;width:100%;text-align:center}.role-logo{width:52px;height:52px;border-radius:16px;background:#21614c;color:#e0ef94;display:grid;place-items:center;font-size:30px;margin:0 auto 12px}.role h1{font-size:26px;letter-spacing:-.8px;margin:0 0 4px}.role h2{font-size:17px;font-weight:600;color:var(--muted,#687872);margin:0 0 20px}.role-btn{display:block;width:100%;text-align:left;border:1px solid var(--line,#dfe5dc);background:var(--white,#fff);color:var(--ink,#182c29);border-radius:14px;padding:16px 18px;margin:10px 0;cursor:pointer}.role-btn b{display:block;font-size:17px}.role-btn span{font-size:13px;color:var(--muted,#687872)}.role-btn.main{background:#21614c;border-color:#21614c;color:#fff}.role-btn.main span{color:#d3e1d9}.role-note{font-size:12px;color:var(--muted,#687872);margin-top:16px}.role-lang{display:inline-flex;gap:2px;border:1px solid var(--line,#dfe5dc);border-radius:20px;padding:2px;margin-top:14px}.role-lang button{border:0;background:none;padding:4px 10px;border-radius:16px;font-size:11px;font-weight:700;color:var(--muted,#687872);cursor:pointer}.role-lang button.on{background:#21614c;color:#fff}';
    document.head.appendChild(st);
    const bg=document.createElement('div');bg.className='role-bg';bg.setAttribute('role','dialog');bg.setAttribute('aria-modal','true');bg.setAttribute('aria-labelledby','role-who');
    bg.innerHTML=`<div class="role"><div class="role-logo" aria-hidden="true">↗</div><h1>${T.brand}</h1><h2 id="role-who">${T.who}</h2>
      <button type="button" class="role-btn main" data-role="student"><b>🎓 ${T.student}</b><span>${T.studentSub}</span></button>
      <button type="button" class="role-btn" data-role="teacher"><b>👩‍🏫 ${T.teacher}</b><span>${T.teacherSub}</span></button>
      <div class="role-lang" role="group" aria-label="Язык · Тіл"><button type="button" data-l="ru" class="${lang==='ru'?'on':''}">РУС</button><button type="button" data-l="kk" class="${lang==='kk'?'on':''}">ҚАЗ</button></div>
      <p class="role-note">${T.note}</p></div>`;
    bg.addEventListener('click',e=>{
      e.stopPropagation();
      const l=e.target.closest('[data-l]');if(l){try{localStorage.setItem('my-college-lang',l.dataset.l)}catch(err){}location.reload();return}
      const b=e.target.closest('[data-role]');if(!b)return;
      set(b.dataset.role);
      if(b.dataset.role==='teacher')toTeacher();else bg.remove();
    });
    document.body.appendChild(bg);
  }
  document.readyState==='loading'?document.addEventListener('DOMContentLoaded',show):show();
  }
})();
