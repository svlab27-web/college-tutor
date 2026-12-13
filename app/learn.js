// Уроки с сервера (#6, docs/api.md п. 2): в Telegram студент проходит уроки из базы —
// список по неделям плана, шаги, подсказки по одной, проверка ответа на сервере, разбор ошибок,
// самостоятельная задача (вариант выбирает сервер), продолжение с того же шага.
// Ответы в браузер не приходят: checks и free_input сервер отдаёт только после верного ответа (reveal).
// Код «напиши сам» запускается в браузере (Pyodide в отдельном потоке) и в прогресс не идёт (решение #7).
// Нет Telegram, нет связи или уроков на сервере нет — остаётся прототип (демо на localStorage).
// ИИ-тьютор (POST /api/tutor, docs/ai-dialog.md): «Объясни мой ответ», «Спросить тьютора», «Что значит …?» —
// только студенту с согласиями (can_save_progress); готовых ответов тьютор не даёт, при сбое — подсказка урока.
'use strict';
(function(){
  const tg=window.Telegram&&window.Telegram.WebApp;
  if(!(tg&&tg.initData)||!window.MeReady)return;
  const lang=document.documentElement.lang==='kk'?'kk':'ru';
  const T={ru:{
    brand:'Мой колледж',all:'← Все уроки',week:n=>`Неделя ${n}`,extra:'Дополнительно',min:'мин',
    start:'Начать',cont:'Продолжить',done:'Пройден ✓',again:'Повторить',
    steps:(a,b)=>`${a} из ${b} шагов`,stepOf:(a,b)=>`Шаг ${a} из ${b}`,indep:'Самостоятельно — без подсказок',
    story:'Ситуация',theory:'Теория',check:'Проверить',hint:(a,b)=>`Подсказка ${a} из ${b}`,noHints:'Подсказки закончились',simple:'Объясни проще',
    next:'Дальше →',finish:'Завершить урок',solved:'✓ Шаг пройден',pick:'Выберите вариант ответа.',num:'Введите число.',txt:'Впишите ответ.',txtLabel:'Ваш ответ',
    browser:'Этот ответ проверяется в приложении — скоро.',fail:'Не удалось проверить. Проверьте интернет и нажмите ещё раз.',
    checks:'Проверка на значениях',input:'Значение',expect:'Должно получиться',
    code:'Напиши код сам',codeNote:'Код запускается прямо здесь. Это тренировка — в прогресс не идёт.',run:'▶ Запустить тесты',running:'Запускаем…',
    loadPy:'Загружаем Python (один раз, ~10 секунд)…',pass:'✓',failT:'✗',got:'получилось',allOk:'Все тесты пройдены!',someFail:(a,b)=>`Пройдено ${a} из ${b}. Посмотри, где не совпало.`,
    timeout:'Программа работала слишком долго — возможно, бесконечный цикл.',pyFail:'Не удалось загрузить Python. Проверьте интернет.',
    endTitle:'Урок пройден',endSteps:(a,b)=>`Шагов пройдено: ${a} из ${b}`,firstTry:'Самостоятельную задачу решил(а) с первой попытки 🎯',
    notFirst:'Самостоятельная решена — не с первой попытки. Хорошо, что дошёл(ла) до конца.',back:'К списку уроков',
    demoGuest:'Демо — прогресс не сохраняется. Чтобы сохранять, откройте личную ссылку от куратора.',
    demoConsent:'Демо — прогресс не сохраняется, пока вы не дали согласие на обработку данных.',
    demoParent:'Демо — прогресс не сохраняется, пока куратор не отметит согласие родителя.',
    offline:'Нет связи с сервером — работает демо, прогресс не сохраняется.',
    empty:'Уроков пока нет — преподаватель ещё не опубликовал их.',subjects:{python:'Программирование',math:'Высшая математика'},
    partsBad:'Неверная часть ответа отмечена.',saved:'Сохранено',notSaved:'Не сохраняется (демо)',
    help:'🙋 Нужна помощь',helpTitle:'Напишите куратору, что непонятно',helpPh:'Например: не понимаю, почему 1000 не входит в условие',send:'Отправить',cancel:'Отмена',
    helpSent:'Отправлено — куратор увидит ваше сообщение.',helpSentBot:'Отправлено. Куратор увидит ваше сообщение. Ответ придёт в Telegram, в чат с ботом.',helpDemo:'Написать куратору можно после входа по личной ссылке и согласия.',
    noInput:'input() здесь не работает: данные уже есть в коде задания.',
    labPick:'Выберите вариант ответа — и испытайте его здесь, прежде чем проверять.',labIn:'Значение',labOut:'Что посчитает программа',
    labNote:'Сравни с правилом из условия: на каком значении программа ошибается?',labAdd:'Испытать',labYour:'своё',
    medal:{gold:'🥇 Золото',silver:'🥈 Серебро',bronze:'🥉 Бронза'},
    medalWhy:{gold:'Все шаги с первой попытки и без подсказок.',silver:'Самостоятельная задача — с первой попытки.',bronze:'Урок пройден.'},
    medalNext:{silver:'До золота: все шаги с первой попытки и без подсказок.',bronze:'До серебра: самостоятельную задачу — с первой попытки.'},
    // Эксперт: одна медаль урока (название и значок — из файла урока), за пройденный урок; без поля в уроке — общий вариант
    lmDone:'Урок пройден',lmGot:'Медаль получена.',lmHow:'Чтобы её получить, пройдите все шаги.',lmName:t=>`Медаль «${t}»`,lmHi:n=>n?`Поздравляю, ${n}!`:'Поздравляю!',lmCount:(a,b)=>`Медали уроков: ${a} из ${b}`,
    resTitle:'Ваш результат в тетради',resTopic:'Моя тема',resPts:(n,m)=>`${n} из ${m} ${plural(m,['балла','баллов','баллов'])}`,
    streak:n=>`🔥 ${n} ${plural(n,['день','дня','дней'])} подряд`,streakStart:'🔥 Начни серию сегодня',streakToday:'сегодня уже занимался(ась) ✓',streakKeep:'позанимайся сегодня, чтобы не прервать',
    skills:(a,b)=>`Навыков освоено: ${a} из ${b}`,demoMedal:'В демо значок не сохраняется.',
    nameErr:'Ошибка в ФИО?',nameTitle:'Как правильно пишутся ваши фамилия, имя, отчество?',nameSent:'Отправлено — куратор исправит.',
    tutor:'Тьютор',fromLesson:'📘 Подсказка из урока',explain:'🧑‍🏫 Объясни мой ответ',explainMine:'Объясни мой ответ',ask:'💬 Спросить тьютора',askChr:'💬 Задать вопрос',reply:'Ответить тьютору',gotIt:'Понятно',
    terms:'Термины урока',whatIs:x=>`Что значит «${x}»?`,thinking:'Тьютор думает…',tutorPh:'Пиши только вопрос по уроку — без имён и личного',
    left:n=>`Ещё вопросов по этому шагу сегодня: ${n}`,tutorFail:'Тьютор не ответил. Проверь интернет и спроси ещё раз.',
    vOpen:'▶ Смотреть видео ↗',vOut:'Не показывается видео? Смотреть видео ↗',vText:'Текст видео',vDone:'Видео просмотрено — дальше',
    mapBack:'‹ К карте урока',levelOf:(a,b)=>`Шаг ${a} из ${b}`,go:'Начать шаг',goOn:'Продолжить шаг',goEnd:'Итог урока',
    askSend:'Ответить',askPh:'Ответьте своими словами. Без имён, телефонов и других личных данных',askWait:'Ответ пока готовится. Нажмите «Ответить» ещё раз через минуту.',askSaved:'📓 Записано в тетрадь',askEdit:'Изменить ответ',
    askScores:'Ваши баллы',askTyping:'Тьютор печатает…',
    tpAdd:'Добавить тему',tpPh:'Впишите тему',tpNeed:n=>`Нужно ещё ${n}`,tpDone:n=>`Готово: ${n} ${plural(n,['тема','темы','тем'])}`,tpDel:'Убрать тему',tpDup:'Такая тема уже есть.',tpFull:n=>`Не больше ${n} ${plural(n,['темы','тем','тем'])}.`,psEdit:'Изменить',psStaleSc:'Темы изменились. Оцените их заново, чтобы таблица в тетради совпадала с темами.',psStalePod:'Оценка изменилась. Проверьте тему на пьедестале заново.',psStaleMap:'нужно обновить',
    scOf:(k,n)=>`Оценка · тема ${k} из ${n}`,scHow:(a,b)=>`Оцените от ${a} до ${b} по каждому критерию. Сумму посчитаю сам.`,scSum:'Сумма баллов',scPrev:'‹ Прошлая тема',scNext:'Следующая тема',scDone:'Готово',scNoTopics:'Сначала запишите свои темы на предыдущем шаге.',scSelf:'Самооценка',scHow1:(a,b)=>`Оцените от ${a} до ${b} по каждому критерию.`,scNow:t=>`Сейчас оцениваем тему «${t}».`,scList:'Ваши темы',
    podTitle:'Ваш пьедестал тем',podPts:(n,m)=>`${n} из ${m}`,podCheck:t=>`Проверим тему «${t}». Отвечайте честно, как чувствуете.`,podQ:(k,n)=>`Самопроверка · вопрос ${k} из ${n}`,psYes:'Да',psNo:'Нет',
    podNo:'Спасибо за честный ответ, так и задумано. Если есть хотя бы одно «нет», пересмотрите оценку или проверьте другую тему: нужна тема, где на все четыре вопроса твёрдое «да».',podRescore:'Пересмотреть оценку',podOther:t=>`Проверить тему «${t}»`,podNoRows:'Сначала оцените темы на предыдущем шаге.',podChosen:t=>`Ваша тема: «${t}»`,nbLegend:(a,b,m)=>`Баллы от ${a} до ${b}, Σ: сумма из ${m}.`,nbLegend1:(a,b)=>`Баллы от ${a} до ${b}.`,selfQ:(k,n)=>`Вопрос ${k} из ${n}`,selfNo:'Спасибо за честный ответ. Доработайте то, где ответили «нет», и проверьте себя ещё раз.',selfAgain:'Проверить себя ещё раз',selfBack:t=>`‹ Вернуться к шагу «${t}»`,selfDone:'На все вопросы самопроверки вы ответили «да».',nbTopic:'Тема',lowCap:'С чего начать именно вам',
    nbTitle:'📓 Моя тетрадь',nbCopy:'Скопировать тетрадь',nbCopied:'Тетрадь скопирована.',nbCopyFail:'Не удалось скопировать. Выделите текст и скопируйте вручную.',collection:'Коллекция медалей',
    medalLesson:'Медаль урока',mapAll:'Все шаги пройдены',locked:n=>`Сначала пройдите уровень ${n}`,here:'вы здесь',
    // Эксперт: карта курса (острова уроков), как SCREENS.course в закрытой v2; «Предыдущий урок» — решение Светланы 06.12
    // приветствие перед картой курса (из закрытой версии, одобрено; Светлана 07.12: «хотя бы приветственное слово»)
    helloWho:'Тьютор',helloText:'Здравствуйте! Я Тьютор, проведу вас по мастер-классу. Буду спрашивать, подсказывать и радоваться вашим находкам. Ошибиться здесь не страшно: я подскажу, и вы попробуете ещё раз.',
    helloKick:'Приветствие',helloStar:'звёзды за каждый шаг',helloMedal:'медаль за каждый урок',helloAhead:'Что впереди',helloGo:'Начнём!',
    helloLsn:n=>`Урок ${n}`,helloDur:m=>m>=60?`≈ ${Math.floor(m/60)} ч${m%60?` ${m%60} мин`:''}`:`≈ ${m} мин`,
    crsLessons:n=>`${n} ${plural(n,['урок','урока','уроков'])}`,crsMedals:(a,b)=>`медалей уроков ${a} из ${b}`,crsStart:t=>`Начать ${t}`,crsCont:t=>`Продолжить ${t}`,
    crsAwards:'Мои награды и тетрадь',crsBack:'К карте курса',crsNow:'идёте сейчас',crsDone:'пройдено',crsSoon:'скоро',crsSoonTip:'Скоро откроется',prevLesson:'‹ Предыдущий урок',
    tpVoice:'Можно голосом: нажмите 🎤 на клавиатуре телефона.',resWhy:'Почему она',
    // Эксперт: экран «Награды» (п. 1 генпрогона 06.12), как SCREENS.awards в закрытой v2; «Ваши темы» на медали — как SCREENS.final
    nbBtn:'Тетрадь',nbSheet:'Моя тетрадь',nbNow:'идёте сейчас',nbClose:'Вернуться к шагу',nbLoading:'Загружаю прошлые уроки…',nbEmpty:'Здесь появятся ваши ответы: темы, баллы, ответы на вопросы.',nbHint:'Забыли, что записали? Ваши ответы — в «📒 Тетради» вверху.',nbHintTp:'Записанные темы останутся в «📒 Тетради» вверху: её можно открыть на любом шаге.',
    awMedals:(a,b)=>`Медали уроков · ${a} из ${b}`,awAch:(a,b)=>`Достижения · ${a} из ${b}`,awNb:'Тетрадь',awMedalTip:t=>`Медаль урока «${t}»: пройдите все шаги урока.`,awNbWait:'Результат появится после урока',
    awLuk:'Точно в цель',awLukTip:'Все выстрелы по части видео с первого раза.',awStreak:'Серия 3 дня',awStreakTip:'Заходите в урок 3 дня подряд.',resTopics:'Ваши темы',
    resReady:'Готовность',resReadyYes:'твёрдое «да»',lmMeta:(a,b,n)=>`${a} ⭐ из ${b} · ${n} ${plural(n,['шаг','шага','шагов'])}`,
    prevLv:'‹ Предыдущий шаг',mapLeft:n=>`осталось ${n}`,mapVideo:n=>`Видео ${n}`,mapShots:n=>`${n} ${plural(n,['выстрел','выстрела','выстрелов'])}`,mapMedal:'Медаль получена',mapGet:'Открыть медаль',lessonOf:(a,b)=>`Урок ${a} из ${b}`,aboutMin:n=>`≈ ${n} мин`,levelsNote:(n,t)=>t,mapDur:t=>`видео ${t}`,mapMatsLater:'Материалы можно открыть позже, начинать с них не обязательно',mapWatch:'Смотреть видео',mapAsk:n=>`Потом я задам ${n} ${plural(n,['вопрос','вопроса','вопросов'])}. Попадёте в верный ответ с первого выстрела, получите звезду.`,
    starsHow:'Звёзды: ★★★ с первой попытки без подсказок, ★★ с первой попытки с подсказкой, ★ не с первой попытки.',starsCount:(a,b)=>`⭐ ${a} из ${b}`,endLevels:(a,b)=>`Шагов пройдено: ${a} из ${b}`,starsAria:n=>`Звёзд: ${n} из 3`,
    // A14 «Лук»: серия вопросов-мишеней, звёзды уровня по попаданиям с первого выстрела
    lukName:n=>`🎯 Тир: ${n} ${plural(n,['вопрос','вопроса','вопросов'])}`,lukShot:(a,b)=>`Выстрел ${a} из ${b}`,
    lukHow:'Цельтесь в правильный ответ. Звёзды шага считаются по попаданиям с первого выстрела. Промах: появится подсказка, стреляйте ещё раз.',
    // A12: реакции Тьютора у эксперта
    rOk:'Верно!',rOkLate:'Верно! Разобрались.',rMiss:'Пока не так, это не страшно.',lukAim:'Цельтесь в правильный ответ.',
    rSeries:n=>`🔥 ${n} ${plural(n,['верный ответ','верных ответа','верных ответов'])} подряд с первой попытки`,
    lukHit:'🎯 В цель!',lukMiss:'Мимо. Прочитайте подсказку и стреляйте ещё раз.',lukMissTag:'мимо',lukHitTag:'в цель',
    hudBack:'‹ Назад',hudDays:n=>`🔥 ${n} ${plural(n,['день','дня','дней'])}`,sndOn:'Включить звук',sndOff:'Выключить звук',
    // план 07.12, п. 17–18 — как в Спринте Обучалки: «←» рядом с «Дальше →», «Пройти урок / курс заново» с подтверждением
    stepBack:'Назад',lRestart:'↺ Пройти урок заново',lRestartQ:'Пройти урок заново? Результаты вашего прошлого прохода зафиксированы в «Моей тетради», с ними можно будет сравнить новые.',
    cRestart:'↺ Пройти курс заново',cRestartQ:'Пройти курс заново? Результаты всех уроков зафиксированы в «Моей тетради», с ними можно будет сравнить новые.',cfNo:'Отмена',cfYes:'Да',
    nbPass:n=>`Проход ${n}`,nbPassNow:n=>`Проход ${n} (текущий)`,
    lukNext:'Следующий выстрел ›',lukToSum:'Итог серии ›',lukDone:'Серия пройдена',
    lukSum:(a,b)=>`В цель с первого выстрела: ${a} из ${b}`,lukRetry:n=>`Не с первого выстрела: ${n}`,
    // как в закрытой v2: «В яблочко! +1 ⭐» за попадание с первого выстрела; на итоге серии реплика о части видео и полоска до медали
    lukBull:'В яблочко! +1 ⭐',lukBullMax:'В яблочко!',lukHitLate:'Верно, не с первого выстрела.',lukPart:(a,b)=>`Часть ${a} из ${b} пройдена.`,lukOn:'Смотрим дальше, видео продолжится с этого места.',
    lukLater:'К видео вернёмся позже, оно продолжится с этого места.',lukVidEnd:'Видео досмотрено до конца.',lukToMedal:'До медали урока',
    // E2a: видео и материалы, загруженные автором курса
    vChat:'▶ Прислать видео в чат',vChatNote:'Видео большое: бот пришлёт его в чат. Посмотрите и вернитесь сюда, чтобы отметить просмотр.',
    vPart:(a,b)=>`Видео урока, часть ${a} из ${b}`,vRange:(a,b)=>`Смотрите с ${a} до ${b}`,vPartHow:'Видео само остановится в конце части, дальше вопросы.',vWatchOn:'▶ Смотреть дальше',vRewatch:'▶ Пересмотреть часть',toMap:'К карте урока',
    vSent:'Видео в чате с ботом. Посмотрите и вернитесь к уроку.',vNone:'Видео появится здесь, когда автор курса его загрузит.',
    mats:'📎 Материалы урока',matOpen:'Открыть',matChat:'Прислать в чат',matSent:'Файл в чате с ботом.',
    matsHint:'Файлы автора курса к этому уроку. Нажмите «Открыть», чтобы посмотреть или скачать файл.',
    myNbAbout:'Ваши ответы из всех уроков курса. Тьютор записывает их сам по ходу уроков.',myNbEmpty:'Пока здесь пусто: ответы появятся, когда вы начнёте выполнять задания.'
  },kk:{
    brand:'Менің колледжім',all:'← Барлық сабақтар',week:n=>`${n}-апта`,extra:'Қосымша',min:'мин',
    start:'Бастау',cont:'Жалғастыру',done:'Өтілді ✓',again:'Қайталау',
    steps:(a,b)=>`${a}/${b} қадам`,stepOf:(a,b)=>`Қадам ${a}/${b}`,indep:'Өз бетінше — кеңессіз',
    story:'Жағдай',theory:'Теория',check:'Тексеру',hint:(a,b)=>`Кеңес ${a}/${b}`,noHints:'Кеңестер бітті',simple:'Қарапайым түсіндір',
    next:'Әрі қарай →',finish:'Сабақты аяқтау',solved:'✓ Қадам өтілді',pick:'Жауап нұсқасын таңдаңыз.',num:'Сан енгізіңіз.',txt:'Жауапты жазыңыз.',txtLabel:'Сіздің жауабыңыз',
    browser:'Бұл жауап қосымшада тексеріледі — жақында.',fail:'Тексеру мүмкін болмады. Интернетті тексеріп, қайта басыңыз.',
    checks:'Мәндер бойынша тексеру',input:'Мән',expect:'Болуы керек',
    code:'Кодты өзің жаз',codeNote:'Код осы жерде іске қосылады. Бұл жаттығу — прогреске кірмейді.',run:'▶ Тесттерді іске қосу',running:'Іске қосылуда…',
    loadPy:'Python жүктелуде (бір рет, ~10 секунд)…',pass:'✓',failT:'✗',got:'шықты',allOk:'Барлық тесттер өтті!',someFail:(a,b)=>`Өтті: ${a}/${b}. Қай жерде сәйкес келмегенін қара.`,
    timeout:'Бағдарлама тым ұзақ жұмыс істеді — мүмкін, шексіз цикл.',pyFail:'Python жүктелмеді. Интернетті тексеріңіз.',
    endTitle:'Сабақ өтілді',endSteps:(a,b)=>`Өтілген қадамдар: ${a}/${b}`,firstTry:'Өз бетінше есепті бірінші әрекеттен шештің 🎯',
    notFirst:'Өз бетінше есеп шешілді — бірінші әрекеттен емес. Соңына дейін жеткенің жақсы.',back:'Сабақтар тізіміне',
    demoGuest:'Демо — прогресс сақталмайды. Сақтау үшін куратордан алған жеке сілтемені ашыңыз.',
    demoConsent:'Демо — деректерді өңдеуге келісім бермейінше прогресс сақталмайды.',
    demoParent:'Демо — куратор ата-ана келісімін белгілегенше прогресс сақталмайды.',
    offline:'Сервермен байланыс жоқ — демо жұмыс істейді, прогресс сақталмайды.',
    empty:'Әзірге сабақ жоқ — оқытушы оларды әлі жарияламаған.',subjects:{python:'Бағдарламалау',math:'Жоғары математика'},
    partsBad:'Жауаптың қате бөлігі белгіленді.',saved:'Сақталды',notSaved:'Сақталмайды (демо)',
    help:'🙋 Көмек керек',helpTitle:'Кураторға не түсініксіз екенін жазыңыз',helpPh:'Мысалы: 1000 неге шартқа кірмейтінін түсінбеймін',send:'Жіберу',cancel:'Болдырмау',
    helpSent:'Жіберілді — куратор хабарламаңызды көреді.',helpSentBot:'Жіберілді. Куратор хабарламаңызды көреді. Жауап Telegram-ға, бот чатына келеді.',helpDemo:'Кураторға жеке сілтеме арқылы кіріп, келісім бергеннен кейін жазуға болады.',
    noInput:'input() мұнда жұмыс істемейді: деректер тапсырма кодында бар.',
    labPick:'Жауап нұсқасын таңдаңыз — тексермес бұрын оны осы жерде сынап көріңіз.',labIn:'Мән',labOut:'Бағдарлама не есептейді',
    labNote:'Шарттағы ережемен салыстыр: бағдарлама қай мәнде қателеседі?',labAdd:'Сынау',labYour:'өзіңнің',
    medal:{gold:'🥇 Алтын',silver:'🥈 Күміс',bronze:'🥉 Қола'},
    medalWhy:{gold:'Барлық қадам бірінші әрекеттен, кеңессіз.',silver:'Өз бетінше есеп — бірінші әрекеттен.',bronze:'Сабақ өтілді.'},
    medalNext:{silver:'Алтынға дейін: барлық қадам бірінші әрекеттен және кеңессіз.',bronze:'Күміске дейін: өз бетінше есепті бірінші әрекеттен шеш.'},
    lmDone:'Сабақ өтілді',lmGot:'Медаль алынды.',lmHow:'Оны алу үшін барлық деңгейді өтіңіз.',lmName:t=>`«${t}» медалі`,lmHi:n=>n?`Құттықтаймын, ${n}!`:'Құттықтаймын!',lmCount:(a,b)=>`Сабақ медальдары: ${a}/${b}`,
    resTitle:'Дәптердегі нәтижеңіз',resTopic:'Сіздің тақырыбыңыз',resPts:(n,m)=>`${n}/${m} балл`,
    streak:n=>`🔥 Қатарынан ${n} күн`,streakStart:'🔥 Серияны бүгін баста',streakToday:'бүгін оқыдың ✓',streakKeep:'серия үзілмеуі үшін бүгін оқы',
    skills:(a,b)=>`Меңгерілген дағдылар: ${a}/${b}`,demoMedal:'Демода белгі сақталмайды.',
    nameErr:'Аты-жөнде қате бар ма?',nameTitle:'Тегіңіз, атыңыз, әкеңіздің аты қалай дұрыс жазылады?',nameSent:'Жіберілді — куратор түзетеді.',
    tutor:'Тьютор',fromLesson:'📘 Сабақтан кеңес',explain:'🧑‍🏫 Жауабымды түсіндір',explainMine:'Жауабымды түсіндір',ask:'💬 Тьютордан сұрау',askChr:'💬 Сұрақ қою',reply:'Тьюторға жауап беру',gotIt:'Түсінікті',
    terms:'Сабақ терминдері',whatIs:x=>`«${x}» деген не?`,thinking:'Тьютор ойлануда…',tutorPh:'Тек сабақ бойынша сұрақ жаз — есімсіз және жеке мәліметсіз',
    left:n=>`Бүгін осы қадам бойынша тағы сұрақ: ${n}`,tutorFail:'Тьютор жауап бермеді. Интернетті тексеріп, қайта сұра.',
    vOpen:'▶ Бейнені көру ↗',vOut:'Бейне көрінбей ме? Бейнені көру ↗',vText:'Бейне мәтіні',vDone:'Бейне қаралды — әрі қарай',
    mapBack:'‹ Сабақ картасына',levelOf:(a,b)=>`Деңгей ${a}/${b}`,go:'Деңгейді бастау',goOn:'Деңгейді жалғастыру',goEnd:'Сабақ қорытындысы',
    askSend:'Жауап беру',askPh:'Өз сөзіңізбен жауап беріңіз. Есімсіз, телефонсыз және басқа жеке мәліметсіз',askWait:'Жауап әлі дайындалуда. Бір минуттан кейін «Жауап беру» батырмасын қайта басыңыз.',askSaved:'📓 Дәптерге жазылды',askEdit:'Жауапты өзгерту',
    askScores:'Сіздің ұпайларыңыз',askTyping:'Тьютор жазып жатыр…',
    tpAdd:'Тақырып қосу',tpPh:'Тақырыпты жазыңыз',tpNeed:n=>`Тағы ${n} керек`,tpDone:n=>`Дайын: ${n} тақырып`,tpDel:'Тақырыпты алып тастау',tpDup:'Мұндай тақырып бар.',tpFull:n=>`${n} тақырыптан артық емес.`,psEdit:'Өзгерту',psStaleSc:'Тақырыптар өзгерді. Дәптердегі кесте сәйкес болуы үшін оларды қайта бағалаңыз.',psStalePod:'Бағалау өзгерді. Тұғырдағы тақырыпты қайта тексеріңіз.',psStaleMap:'жаңарту керек',
    scOf:(k,n)=>`Бағалау · ${n} тақырыптың ${k}-сі`,scHow:(a,b)=>`Әр критерий бойынша ${a}-ден ${b}-ге дейін бағалаңыз. Қосындыны өзім есептеймін.`,scSum:'Балдар қосындысы',scPrev:'‹ Алдыңғы тақырып',scNext:'Келесі тақырып',scDone:'Дайын',scNoTopics:'Алдымен жоғарыдағы деңгейде тақырыптарыңызды жазыңыз.',scSelf:'Өзін-өзі бағалау',scHow1:(a,b)=>`Әр критерий бойынша ${a}-ден ${b}-ге дейін бағалаңыз.`,scNow:t=>`Қазір «${t}» тақырыбын бағалаймыз.`,scList:'Сіздің тақырыптарыңыз',
    podTitle:'Тақырыптар тұғыры',podPts:(n,m)=>`${n} / ${m}`,podCheck:t=>`«${t}» тақырыбын тексерейік. Шын көңілмен жауап беріңіз.`,podQ:(k,n)=>`Өзін-өзі тексеру · ${n} сұрақтың ${k}-сі`,psYes:'Иә',psNo:'Жоқ',
    podNo:'Адал жауап, солай болуы керек. Бір «жоқ» болса да, бағалауды қайта қараңыз немесе басқа тақырыпты тексеріңіз, барлық сұраққа нақты «иә» деп жауап бергенше.',podRescore:'Бағалауды қайта қарау',podOther:t=>`«${t}» тақырыбын тексеру`,podNoRows:'Алдымен жоғарыдағы деңгейде тақырыптарды бағалаңыз.',podChosen:t=>`Сіздің тақырыбыңыз: «${t}»`,nbLegend:(a,b,m)=>`Балдар ${a}-ден ${b}-ге дейін, Σ: ${m} ішінен қосынды.`,nbLegend1:(a,b)=>`Балдар ${a}-ден ${b}-ге дейін.`,selfQ:(k,n)=>`${n} сұрақтың ${k}-сі`,selfNo:'Шын жауап бергеніңізге рахмет. «Жоқ» деген жерді пысықтап, өзіңізді қайта тексеріңіз.',selfAgain:'Қайта тексеру',selfBack:t=>`‹ «${t}» қадамына оралу`,selfDone:'Өзін-өзі тексерудің барлық сұрағына «иә» деп жауап бердіңіз.',nbTopic:'Тақырып',lowCap:'Сізге неден бастаған жөн',
    nbTitle:'📓 Менің дәптерім',nbCopy:'Дәптерді көшіру',nbCopied:'Дәптер көшірілді.',nbCopyFail:'Көшіру мүмкін болмады. Мәтінді белгілеп, қолмен көшіріңіз.',collection:'Медальдар жинағы',
    medalLesson:'Сабақ медалі',mapAll:'Барлық деңгей өтілді',locked:n=>`Алдымен ${n}-деңгейді өтіңіз`,here:'сіз осындасыз',
    helloWho:'Тьютор',helloText:'Сәлеметсіз бе! Мен Тьютормын, сізді шеберлік сабағы бойынша бастап жүремін. Сұрақ қоямын, кеңес беремін және сіздің табыстарыңызға қуанамын. Мұнда қателесу қорқынышты емес: мен кеңес беремін, сіз тағы байқап көресіз.',
    helloKick:'Сәлемдесу',helloStar:'әр қадам үшін жұлдыздар',helloMedal:'әр сабақ үшін медаль',helloAhead:'Алда не бар',helloGo:'Бастайық!',
    helloLsn:n=>`${n}-сабақ`,helloDur:m=>m>=60?`≈ ${Math.floor(m/60)} сағ${m%60?` ${m%60} мин`:''}`:`≈ ${m} мин`,
    crsLessons:n=>`${n} сабақ`,crsMedals:(a,b)=>`сабақ медальдары ${a}/${b}`,crsStart:t=>`${t}: бастау`,crsCont:t=>`${t}: жалғастыру`,
    crsAwards:'Марапаттарым мен дәптер',crsBack:'Курс картасына',crsNow:'қазір осында',crsDone:'өтілді',crsSoon:'жақында',crsSoonTip:'Жақында ашылады',prevLesson:'‹ Алдыңғы сабақ',
    tpVoice:'Дауыспен де болады: телефон пернетақтасындағы 🎤 басыңыз.',resWhy:'Неге осы',
    nbBtn:'Дәптер',nbSheet:'Менің дәптерім',nbNow:'қазір өтіп жатырсыз',nbClose:'Қадамға оралу',nbLoading:'Өткен сабақтар жүктелуде…',nbEmpty:'Мұнда жауаптарыңыз пайда болады.',nbHint:'Не жазғаныңызды ұмыттыңыз ба? Жауаптарыңыз жоғарыдағы «📒 Дәптерде».',nbHintTp:'Жазылған тақырыптар жоғарыдағы «📒 Дәптерде» сақталады.',
    awMedals:(a,b)=>`Сабақ медальдары · ${a}/${b}`,awAch:(a,b)=>`Жетістіктер · ${a}/${b}`,awNb:'Дәптер',awMedalTip:t=>`«${t}» сабағының медалі: сабақтың барлық деңгейін өтіңіз.`,awNbWait:'Нәтиже сабақтан кейін шығады',
    awLuk:'Дәл нысанаға',awLukTip:'Бейне бөлігі бойынша барлық атыс бірінші реттен.',awStreak:'3 күн қатарынан',awStreakTip:'Сабаққа 3 күн қатарынан кіріңіз.',resTopics:'Сіздің тақырыптарыңыз',
    resReady:'Дайындық',resReadyYes:'нық «иә»',lmMeta:(a,b,n)=>`${a} ⭐ / ${b} · ${n} деңгей`,
    prevLv:'‹ Алдыңғы деңгей',mapLeft:n=>`${n} қалды`,mapVideo:n=>`${n}-бейне`,mapShots:n=>`${n} атыс`,mapMedal:'Медаль алынды',mapGet:'Медальді ашу',lessonOf:(a,b)=>`${b} сабақтың ${a}-сі`,aboutMin:n=>`≈ ${n} мин`,levelsNote:(n,t)=>t,mapDur:t=>`бейне ${t}`,mapMatsLater:'Материалдарды кейін ашуға болады, олардан бастау міндетті емес',mapWatch:'Бейнені көру',mapAsk:n=>`Содан кейін ${n} сұрақ қоямын. Бірінші атыстан дұрыс жауапқа тисеңіз, жұлдыз аласыз.`,
    starsHow:'Жұлдыздар: ★★★ бірінші әрекеттен кеңессіз, ★★ бірінші әрекеттен кеңеспен, ★ бірінші әрекеттен емес.',starsCount:(a,b)=>`⭐ ${a}/${b}`,endLevels:(a,b)=>`Өтілген деңгейлер: ${a}/${b}`,starsAria:n=>`Жұлдыз: ${n}/3`,
    lukName:n=>`🏹 Садақ: ${n} сұрақ`,lukShot:(a,b)=>`Атыс ${a}/${b}`,
    lukHow:'Дұрыс жауабы бар нысананы басыңыз. Деңгей жұлдыздары бірінші атыстан дәл тигендер бойынша есептеледі. Тимесе, кеңес шығады, қайта атыңыз.',
    rOk:'Дұрыс!',rOkLate:'Дұрыс! Түсіндіңіз.',rMiss:'Әзірге дұрыс емес, оқасы жоқ.',lukAim:'Көздейміз! Дұрыс жауабы бар нысананы басыңыз.',
    rSeries:n=>`🔥 Бірінші әрекеттен қатарынан ${n} дұрыс жауап`,
    lukHit:'🎯 Дәл тиді!',lukMiss:'Тимеді. Кеңесті оқып, қайта атыңыз.',lukMissTag:'тимеді',lukHitTag:'дәл тиді',
    hudBack:'‹ Артқа',hudDays:n=>`🔥 ${n} күн`,sndOn:'Дыбысты қосу',sndOff:'Дыбысты өшіру',
    stepBack:'Артқа',lRestart:'↺ Сабақты қайта өту',lRestartQ:'Сабақты қайта өтесіз бе? Өткен өтудің нәтижелері «Менің дәптерімде» сақталды, жаңаларын олармен салыстыруға болады.',
    cRestart:'↺ Курсты қайта өту',cRestartQ:'Курсты қайта өтесіз бе? Барлық сабақтың нәтижелері «Менің дәптерімде» сақталды, жаңаларын олармен салыстыруға болады.',cfNo:'Болдырмау',cfYes:'Иә',
    nbPass:n=>`${n}-өту`,nbPassNow:n=>`${n}-өту (қазіргі)`,
    lukNext:'Келесі атыс ›',lukToSum:'Серия қорытындысы ›',lukDone:'Серия өтілді',
    lukSum:(a,b)=>`Бірінші атыстан дәл тиді: ${a}/${b}`,lukRetry:n=>`Бірінші атыстан емес: ${n}`,
    lukBull:'Дәл ортасына! +1 ⭐',lukBullMax:'Дәл ортасына!',lukHitLate:'Дұрыс, бірінші атыстан емес.',lukPart:(a,b)=>`${b} бөлімнің ${a}-бөлімі өтілді.`,lukOn:'Әрі қарай көреміз, бейне осы жерден жалғасады.',
    lukLater:'Бейнеге кейін ораламыз, ол осы жерден жалғасады.',lukVidEnd:'Бейне соңына дейін қаралды.',lukToMedal:'Сабақ медаліне дейін',
    vChat:'▶ Бейнені чатқа жіберу',vChatNote:'Бейне үлкен: бот оны чатқа жібереді. Көріп болған соң, белгі қою үшін осында оралыңыз.',
    vPart:(a,b)=>`Бейнесабақ, ${b} бөлімнің ${a}-бөлімі`,vRange:(a,b)=>`${a} бастап ${b} дейін көріңіз`,vPartHow:'Бөлім соңында бейне өзі тоқтайды, одан кейін сұрақтар.',vWatchOn:'▶ Әрі қарай көру',vRewatch:'▶ Бөлімді қайта көру',toMap:'Сабақ картасына',
    vSent:'Бейне ботпен чатта. Көріп, сабаққа оралыңыз.',vNone:'Бейне курс авторы жүктегенде осында пайда болады.',
    mats:'📎 Сабақ материалдары',matOpen:'Ашу',matChat:'Чатқа жіберу',matSent:'Файл ботпен чатта.',
    matsHint:'Курс авторының осы сабаққа арналған файлдары. Файлды көру немесе жүктеп алу үшін «Ашу» батырмасын басыңыз.',
    myNbAbout:'Курстың барлық сабақтарындағы жауаптарыңыз. Тьютор оларды сабақ барысында өзі жазып отырады.',myNbEmpty:'Әзірге бос: тапсырмаларды орындай бастағанда жауаптар осында пайда болады.'
  }}[lang];

  const plural=(n,f)=>{const a=Math.abs(n)%100,b=a%10;return a>10&&a<20?f[2]:b===1?f[0]:b>=2&&b<=4?f[1]:f[2]};
  const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const uuid=()=>(crypto.randomUUID?crypto.randomUUID():'10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c/4).toString(16)));
  async function api(path,opts={},ms=15000){
    const ac=new AbortController();const t=setTimeout(()=>ac.abort(),ms);
    const r=await fetch(path,{...opts,headers:window.ApiHeaders(),signal:ac.signal}).finally(()=>clearTimeout(t));
    const j=await r.json().catch(()=>({}));
    if(r.ok&&j&&j.attempt_id&&(path==='/api/answer'||path==='/api/tutor'))dayDone(); // попытка записана (saved:false — нет attempt_id)
    return {ok:r.ok,status:r.status,j};
  }
  // Серия дней в панели (эксперт): первая записанная попытка за день продлевает её сразу, без перезагрузки списка (сервер считает так же:
  // день занятий = день с попыткой, streakOf). Без сохранения прогресса попытка не пишется — серию не трогаем
  function dayDone(){if(!S.game)return;const st=S.stats;if(!S.canSave||!st||st.active_today)return;st.streak_days=(st.streak_days||0)+1;st.active_today=true}
  // Эксперт: звук и лёгкая вибрация, как SND в закрытой v2 — короткие тоны Web Audio без файлов; вибрация есть на Android,
  // на iPhone её нет. Звук включается после первого касания (требование iPhone). 🔊/🔇 в панели выключает и звук, и вибрацию;
  // выбор хранится на устройстве, по умолчанию звук включён. В колледже звуков нет.
  const MUTE='lv-mute';
  let mute=(()=>{try{return localStorage.getItem(MUTE)==='1'}catch(e){return false}})();
  const SND=(()=>{
    let ac=null,armed=false;
    const unlock=()=>{if(mute)return;try{if(!ac){try{if(navigator.audioSession)navigator.audioSession.type='ambient'}catch(e){}ac=new (window.AudioContext||window.webkitAudioContext)()}if(ac.state!=='running')ac.resume().catch(()=>{})}catch(e){}};
    const tone=(f,t,d,type='sine',g=.12)=>{const o=ac.createOscillator(),v=ac.createGain();o.type=type;o.frequency.value=f;v.gain.setValueAtTime(0,t);v.gain.linearRampToValueAtTime(g,t+.015);v.gain.exponentialRampToValueAtTime(.0008,t+d);o.connect(v).connect(ac.destination);o.start(t);o.stop(t+d+.03)};
    const SEQ={
      hit:[[660,0,.1],[990,.08,.16]],
      miss:[[262,0,.16,'triangle',.07],[220,.12,.2,'triangle',.06]],
      step:[[523,0,.08,'sine',.08],[784,.07,.1,'sine',.08]],
      win:[[523,0,.12],[659,.1,.12],[784,.2,.12],[1047,.3,.3]],
      medal:[[523,0,.16],[659,.13,.16],[784,.26,.16],[1047,.4,.22],[1319,.56,.5]]
    };
    const VIB={hit:30,miss:[15,40,15],step:12,win:[30,50,30],medal:[40,60,40,60,90]};
    const play=kind=>{
      if(!S.game||mute)return;
      try{if(ac&&ac.state==='running'){const n=ac.currentTime+.02;(SEQ[kind]||[]).forEach(([f,t,d,ty,g])=>tone(f,n+t,d,ty,g))}}catch(e){}
      try{if(navigator.vibrate&&(!navigator.userActivation||navigator.userActivation.hasBeenActive))navigator.vibrate(VIB[kind]||0)}catch(e){}
    };
    play.mute=m=>{try{if(m){if(ac)ac.suspend().catch(()=>{})}else unlock()}catch(e){}}; // в том же нажатии на 🔊/🔇
    play.arm=()=>{if(armed)return;armed=true;['touchend','click'].forEach(e=>addEventListener(e,unlock,{capture:true}))};
    return play;
  })();
  const say=t=>{if(typeof window.toast==='function')window.toast(t)};
  const srvMsg=r=>lang==='ru'&&r&&r.j&&r.j.message||T.fail; // тексты ошибок сервера — на русском

  // Пока не ясно, будут ли уроки с сервера, прототип не показываем — без мелькания демо-экрана (не дольше 5 с)
  const html=document.documentElement;const wait=document.createElement('style');
  wait.textContent='html.lv-wait .app{visibility:hidden}';document.head.appendChild(wait);html.classList.add('lv-wait');
  const showProto=()=>html.classList.remove('lv-wait');setTimeout(()=>(window.EdReady||Promise.resolve()).then(()=>{if(!(window.Ed&&window.Ed.expert))showProto()}),5000); // в expert прототипа колледжа нет — ждём режим

  const S={marked:{},tutor:{},busy:false,awFrom:null,code:{},out:{},labX:{},first:{},stats:null,helpOpen:null,me:null,canSave:false,list:[],subject:null,lesson:null,progress:null,idx:0,hints:{},showSimple:{},sel:{},result:{},reveal:{},solved:new Set(),firstTry:null,trOpen:{},autoMark:{},game:false,view:'list',justDone:null,neutral:new Set(),entered:null,miss:{},lukSum:false,lukAnim:null,mapT:[]};
  // Таймеры прыжка Тьютора на карте: уходим с карты (уровень, список, новая карта) — снимаем, чтобы старый прыжок не дорисовался
  const stopMap=()=>{for(const t of S.mapT){clearTimeout(t);clearInterval(t)}S.mapT=[]};
  // Кнопка «Назад» Telegram работает в Telegram 6.1+; без неё (браузер, стенд, старый клиент) над картой своя «‹ Все уроки»
  let root;

  window.MeReady.then(async me=>{
    const Ed=window.Ed,expert=!!(Ed&&Ed.expert);
    if(expert)Ed.apply('learn',T,lang); // #108: «автор курса», «Модуль n», на «вы»
    if(expert)SND.arm();
    S.game=expert; // A11 «Проходка»: у эксперта урок открывается картой уровней; колледж — как раньше
    // Автор, открывший ссылку своего курса, проходит его участником (role.js); остальные сотрудники — в кабинете
    const tgSp=(window.Telegram&&Telegram.WebApp&&Telegram.WebApp.initDataUnsafe&&Telegram.WebApp.initDataUnsafe.start_param)||'';
    const asPupil=expert&&/^[cp]_/.test(tgSp)&&me&&me.join&&(me.join.status==='joined'||me.join.status==='already_yours');
    if(me&&me.registered&&me.user&&(me.user.role==='teacher'||me.user.role==='admin')&&!asPupil){showProto();return} // куратор — в кабинете
    if(!me){showProto();whenReady(()=>say(T.offline));return}
    S.me=me;
    const r=await api('/api/lessons?lang='+lang,{},4500).catch(()=>null); // дольше — уже виден прототип, экран не подменяем
    if(!r||!r.ok||!Array.isArray(r.j.lessons)||!r.j.lessons.length){
      // эксперт: прототип колледжа не показываем — «уроков пока нет» (или «нет связи»)
      if(expert&&r&&r.ok){S.canSave=!!r.j.can_save_progress;S.list=[];whenReady(()=>{mount();showProto()});return}
      if(expert){showProto();Ed.gate('offline',lang);return}
      showProto();return} // уроков с сервера нет — прототип
    S.canSave=!!r.j.can_save_progress;S.list=r.j.lessons;S.stats=r.j.stats||null;S.soon=Array.isArray(r.j.soon)?r.j.soon:[];
    whenReady(()=>{mount();showProto()});
  });
  function whenReady(f){document.readyState==='loading'?document.addEventListener('DOMContentLoaded',f):f()}

  function mount(){
    const app=document.querySelector('.app');if(app)app.hidden=true;
    const st=document.createElement('style');
    st.textContent=`.app[hidden]{display:none!important}.lv{max-width:760px;margin:0 auto;padding:0 16px 40px}.lv-top{display:flex;align-items:center;gap:10px;height:64px;border-bottom:1px solid var(--line)}
.lv-logo{width:30px;height:30px;border-radius:9px;background:var(--green);color:var(--lime);display:grid;place-items:center;font-size:19px}.lv-brand{font-weight:800;letter-spacing:-.5px;font-size:18px;flex:1}
.lv-who{display:flex;align-items:center;gap:8px;font-size:13px}.lv-brand{white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}@media(max-width:480px){.lv-who>span:first-child{display:none}.lv-brand{font-size:16px}}.lv-who .avatar{width:32px;height:32px}
.lv-demo{margin:14px 0 0;padding:10px 14px;border-radius:11px;background:#fff1e6;color:#7a3f1a;font-size:13px;font-weight:600}
html[data-theme=dark] .lv-demo{background:#3a2518;color:#f2b48c}
.lv-tabs{display:flex;gap:8px;margin:18px 0 4px;flex-wrap:wrap}.lv-tabs button{border:1px solid var(--line);background:var(--white);color:var(--ink);border-radius:20px;padding:7px 14px;font-weight:600;font-size:13px}.lv-tabs button.on{background:var(--green);border-color:var(--green);color:#fff}
.lv-week{margin:22px 0 8px}.lv-card{display:flex;gap:14px;align-items:center;border:1px solid var(--line);background:var(--white);border-radius:14px;padding:14px 16px;margin:8px 0;cursor:pointer;color:var(--ink);text-align:left;width:100%}
.lv-card h3{margin:0 0 3px;font-size:15px}.lv-card .small{margin:0}.lv-bar{height:5px;border-radius:5px;background:#e9ece5;margin-top:8px;overflow:hidden}.lv-bar span{display:block;height:100%;background:#347654}
html[data-theme=dark] .lv-bar{background:#2a3530}.lv-go{font-size:12px;font-weight:700;color:var(--green);white-space:nowrap}
.lv-head{margin:16px 0 10px}.lv-head h1{font-size:24px;margin:6px 0}.lv-prompt{white-space:pre-wrap}.lv .code{margin:12px 0}
.lv-opt pre{margin:0;font:13px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}.lv-opt{min-width:0}
.lv-opt.ok{border-color:#3a7d4f;background:#edf5e4}html[data-theme=dark] .lv-opt.ok{background:#1f3326}.lv-top .lang-switch{margin:0}.lv-opt.bad{border-color:#c05a32}
.lv-num{display:block;margin:12px 0}.lv-num span{display:block;font-size:13px;margin-bottom:6px}.lv-num input{width:180px}.lv-text input{width:100%;max-width:420px}
.lv-num input.bad{border-color:#c05a32}.lv-hints{margin-top:12px;display:grid;gap:8px}.lv-hints p{margin:0;padding:10px 12px;border-radius:9px;background:#eef2e7;font-size:13px}
html[data-theme=dark] .lv-hints p{background:#1c2721}.lv-done{color:#39784a;font-weight:700;font-size:13px}
.lv-code textarea{width:100%;min-height:150px;font:13px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;border:1px solid var(--line);border-radius:10px;padding:12px;background:#1f302d;color:#dce9df;tab-size:4}
.lv-tests{margin-top:10px;font-size:13px}.lv-tests div{padding:4px 0;border-bottom:1px solid var(--line)}.lv-tests code{font-size:12px}
.lv-small{font-size:12px;padding:6px 0}.lv-stats{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0 0}.lv-stats span{border:1px solid var(--line);background:var(--white);border-radius:20px;padding:6px 12px;font-size:12px;font-weight:600}.lv-lab{margin:16px 0 4px;padding:14px;border:1px dashed #9cb98a;border-radius:12px;background:#f6f9ef}html[data-theme=dark] .lv-lab{background:#18221d;border-color:#4f6b48}.lv-lab table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}.lv-lab td,.lv-lab th{text-align:left;padding:6px 4px;border-bottom:1px solid var(--line)}.lv-lab th{font-size:11px;color:var(--muted);font-weight:500}.lv-lab .row{display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap}.lv-lab input{width:140px}.lv-medal{font-size:44px;line-height:1;margin-bottom:8px}.lv-term{border:0;background:none;padding:0;font:inherit;color:inherit;text-decoration:underline dotted #5c8f63 2px;text-underline-offset:3px;cursor:help}.lv-tutor{margin-top:14px;border-top:1px solid var(--line);padding-top:12px}.lv-tbtns{display:flex;gap:8px;flex-wrap:wrap}.lv-terms{margin-top:10px;display:flex;gap:6px;flex-wrap:wrap;align-items:center}.lv-terms span{font-size:12px;color:var(--muted)}.lv-terms button{border:1px dashed #9cb98a;background:transparent;color:var(--ink);border-radius:16px;padding:4px 10px;font-size:12px;cursor:pointer}.lv-msgs{display:grid;gap:8px;margin-top:10px}.lv-msg{max-width:88%;padding:10px 12px;border-radius:12px;font-size:14px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}.lv-msg.me{justify-self:end;background:#eef0ea}.lv-msg.ai{justify-self:start;background:#e6f1df;border:1px solid #cfe2c2}.lv-msg.ai b{display:block;font-size:11px;color:#3a6b4a;margin-bottom:3px}.lv-msg.ai.fb{background:#f4f1e6;border-color:#e2dcc5}.lv-msg.ai.fb b{color:#7a6a3a}html[data-theme=dark] .lv-msg.ai.fb{background:#2a2719;border-color:#4a4430}.lv-msg code{font:12.5px ui-monospace,SFMono-Regular,Consolas,monospace;background:#0000000d;border-radius:4px;padding:0 4px}.lv-msg.note{justify-self:start;background:transparent;border:0;padding:0 4px;font-size:12px;color:var(--muted)}html[data-theme=dark] .lv-msg.me{background:#26302b}html[data-theme=dark] .lv-msg.ai{background:#1c2b22;border-color:#2f4a38}html[data-theme=dark] .lv-msg.ai b{color:#9fcfa9}.lv-ask{margin-top:10px}.lv-ask textarea{width:100%;min-height:70px;border:1px solid var(--line);border-radius:10px;padding:10px;font:inherit;background:var(--white);color:var(--ink)}.lv-ask .row{display:flex;gap:8px;align-items:center;margin-top:6px;flex-wrap:wrap}.lv-ask .cnt{font-size:12px;color:var(--muted);margin-left:auto}.lv-end{text-align:center;padding:28px 10px}.lv-end .badge{margin:0 auto 16px}`;
    st.textContent+=`.lv-video{margin:14px 0 4px}.lv-frame{position:relative;width:100%;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#000}
.lv-frame iframe{position:absolute;inset:0;width:100%;height:100%;border:0}.lv-video video{display:block;width:100%;max-height:70vh;border-radius:12px;background:#000}
.lv-video .lv-small{display:inline-block;margin-top:6px}.lv-mats{display:grid;gap:8px;margin-top:8px}.lv-matd summary,.lv-mynb summary{cursor:pointer;list-style:none}.lv-matd summary::-webkit-details-marker,.lv-mynb summary::-webkit-details-marker{display:none}.lv-matd summary::before,.lv-mynb summary::before{content:'▸';display:inline-block;width:1.1em;transition:transform .15s}.lv-matd[open] summary::before,.lv-mynb details[open] summary::before{transform:rotate(90deg)}.lv-matd p{margin:6px 0 2px 1.1em;font-size:13px;color:var(--muted);white-space:pre-wrap}.lv-matsh{margin:10px 0 0;color:var(--muted)}.lv-mynb{position:relative;margin-top:10px;padding:11px 12px;border-radius:12px;background:var(--green);color:#fff}.lv-mynb summary{font-weight:700;padding-right:96px}.lv-mynb p{margin:8px 0 0 1.1em;font-size:13px;line-height:1.45;opacity:.9}.lv-mynbgo{position:absolute;right:10px;top:7px;border:0;border-radius:999px;padding:6px 14px;font:inherit;font-size:13px;font-weight:700;background:var(--lime);color:var(--green);cursor:pointer}.lv-mat{display:flex;gap:10px;align-items:center}.lv-mat .grow{flex:1;min-width:0;overflow-wrap:anywhere;font-size:14px}.lv-tr{margin:12px 0 0}.lv-tr summary{cursor:pointer;font-size:13px;font-weight:600}.lv-tr p{margin:8px 0 0}`;
    // Эксперт: медаль урока на финале — монета с лентой и вращающимися лучами, как в закрытой v2; результат из тетради
    st.textContent+=`.lv-win{position:relative;overflow:hidden;padding-top:8px;background:radial-gradient(90% 60% at 50% 18%,#f7edd3,var(--white))}.lv-win>:not(.lv-confw){position:relative;z-index:1}
.lv-mdl{position:relative;width:150px;height:150px;margin:46px auto 12px}.lv-mdl .rays{position:absolute;inset:-40px;border-radius:50%;background:repeating-conic-gradient(#e3c77e66 0 8deg,transparent 8deg 16deg);animation:lvspin 14s linear infinite}
.lv-mdl .rib{position:absolute;left:50%;top:-22px;width:60px;height:40px;margin-left:-30px;background:linear-gradient(90deg,#14213d 50%,#b3261e 50%);clip-path:polygon(0 0,100% 0,80% 100%,20% 100%)}
.lv-mdl .coin{position:absolute;inset:10px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#f1e2b8,#c9a24a 55%,#a8843a);box-shadow:inset 0 0 0 6px #e3c77e,0 8px 0 #8a6c2c;display:grid;place-items:center;font-size:52px;line-height:1}
@keyframes lvspin{to{transform:rotate(1turn)}}
.lv-hi{margin:0;font-weight:700;font-size:14px;color:var(--green)}.lv-win h1{font-size:22px;margin:4px 0 6px}.lv-win h1+p{margin:0}
.lv-res{margin:14px 0 4px;padding:12px 14px;border:2px dashed #c9a24a;border-radius:16px;background:var(--white);text-align:left}.lv-resi{margin-top:8px}.lv-resi b{display:block;font-size:13px}.lv-resi p{margin:2px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
.lv-medal.off{filter:grayscale(1);opacity:.45}
html[data-theme=dark] .lv-win{background:radial-gradient(90% 60% at 50% 18%,#3a3220,var(--white))}html[data-theme=dark] .lv-hi{color:#a9d6b8}
`;
    // Эксперт: «Награды» (п. 1 генпрогона 06.12) — сетки медалей и достижений, тетрадь курса; как .grid3, .mcell, .note в закрытой v2.
    // Под медалью урока — две кнопки в ряд, как .row2 в SCREENS.final
    st.textContent+=`.lv-aw{padding:14px 0 24px}.lv-awh{font-family:var(--brand-h,inherit);font-weight:700;font-size:17px;letter-spacing:-.3px;margin:16px 0 10px}.lv-aw>.lv-awh:first-child{margin-top:0}
.lv-grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.lv-mcell{border:0;cursor:pointer;color:var(--ink);background:var(--white);border-radius:16px;padding:10px 6px;text-align:center;font-family:inherit;font-weight:600;font-size:11.5px;line-height:1.3;overflow-wrap:anywhere}
.lv-mcell .c{width:54px;height:54px;margin:0 auto 6px;border-radius:50%;display:grid;place-items:center;font-size:24px;background:radial-gradient(circle at 35% 30%,#f1e2b8,#c9a24a 60%,#a8843a);box-shadow:0 4px 0 #8a6c2c}
.lv-mcell.lock .c{background:#e5e0d4;box-shadow:0 4px 0 #c9c2b2;filter:grayscale(1);opacity:.6}
.lv-awnote{background:var(--white);border-radius:14px;padding:10px 12px;font-size:13.5px;line-height:1.4;border-left:4px solid #14213d;margin-top:10px;overflow-wrap:anywhere}.lv-awnote.off{opacity:.6}.lv-awnote>b{display:block}
.lv-awnote .lv-nbi{margin-top:8px}.lv-awnote .lv-nbi>b{font-size:13px}.lv-row2{display:flex;gap:8px;margin-top:12px}.lv-row2 .btn{flex:1;min-width:0}
.lv-row2 .btn.secondary{background:var(--white);color:#14213d;border:2px solid var(--line);box-shadow:none}.lv-row2 .btn.primary{background:#c9a24a;color:#1b2540;border:0;box-shadow:0 4px 0 #9a7a30}.lv-row2 .btn.primary:hover{background:#d4b05c}
/* медаль урока, как SCREENS.final: подпись и ответ в одну строку («Моя тема: …») */
.lv-win .lv-resi b{display:inline;font-size:inherit}.lv-win .lv-resi b::after{content:": "}.lv-win .lv-resi p{display:inline;margin:0}
/* как .result и .k в закрытой: заголовок блока красный, строки плотно, «Ваши темы» с отступом */
.lv-win .lv-res{font-size:14.5px;line-height:1.45}.lv-win .lv-res .eyebrow{color:#b3261e;font-size:11px;font-weight:600;letter-spacing:.6px;margin-bottom:4px}.lv-win .lv-resi{margin-top:0}.lv-win .lv-resi.tp{margin-top:8px}`;
    // A11 «Проходка»: карта уровней урока
    st.textContent+=`.lv-sclist{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 6px}.lv-scit{border:1px solid var(--line);background:var(--white);border-radius:14px;padding:4px 10px;font-size:13px;color:var(--muted);overflow-wrap:anywhere}.lv-scit.ok{color:var(--ink)}.lv-scit.on{border-color:var(--green);background:var(--green);color:#fff;font-weight:600}.lv-sct{margin:4px 0 4px;font-size:22px;line-height:1.25;overflow-wrap:anywhere}
.lv-chips{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}.lv-chip{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--line);background:var(--white);border-radius:16px;padding:5px 6px 5px 12px;font-size:14px;overflow-wrap:anywhere}.lv-chip button{border:0;background:none;font-size:16px;line-height:1;padding:2px 6px;cursor:pointer;color:var(--muted)}
.lv-crit{margin-top:12px}.lv-crit .l{display:flex;justify-content:space-between;gap:8px;font-size:14px;margin-bottom:6px}.lv-crit .l b{min-width:2ch;text-align:right}.lv-sc{display:flex;flex-wrap:wrap;gap:4px}.lv-sc button{flex:1 0 26px;min-width:26px;height:34px;border:1px solid var(--line);background:var(--white);border-radius:8px;font-family:inherit;font-size:13px;font-weight:600;color:var(--ink);cursor:pointer;padding:0}.lv-sc button.on{background:var(--green);border-color:var(--green);color:#fff}.lv-sum{display:flex;justify-content:space-between;margin-top:14px;padding:10px 12px;border-radius:10px;background:var(--white);border:1px solid var(--line)}
.lv-pod{display:flex;align-items:flex-end;justify-content:center;gap:6px;margin:14px 0 4px}.lv-pod>div{flex:1;max-width:120px;text-align:center;font-size:13px;overflow-wrap:anywhere}.lv-pod .col{margin-top:6px;border-radius:10px 10px 0 0;background:var(--green);color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center}.lv-pod .p1 .col{height:84px}.lv-pod .p2 .col{height:60px;opacity:.85}.lv-pod .p3 .col{height:44px;opacity:.7}.lv-pod small{display:block;color:var(--muted)}
.lv-stbl{width:100%;border-collapse:collapse;font-size:13px;margin-top:6px}.lv-stbl th,.lv-stbl td{padding:5px 4px;border-bottom:1px solid var(--line);text-align:center}.lv-stbl th:first-child,.lv-stbl td:first-child{text-align:left;overflow-wrap:anywhere}.lv-stbl tr.win td{font-weight:700}.lv-stbl tr.lo td{background:#f6ecd2;font-weight:700}.lv-stbl tr.lo td:first-child{box-shadow:inset 3px 0 0 #c9a24a}
.lv-locap{display:flex;align-items:center;gap:6px;margin-top:8px;font-size:12px;font-weight:700;color:#14213d}.lv-locap i{width:12px;height:12px;border-radius:3px;background:#f6ecd2;box-shadow:inset 3px 0 0 #c9a24a}
.lv-near{margin-top:8px}.lv-stbl .tot{font-weight:700}
.lv-nb{margin-top:10px;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--white)}.lv-nb p,.lv-nbi p{margin:6px 0;white-space:pre-wrap;overflow-wrap:anywhere}.lv-nbook{margin:12px 0}.lv-nbi{margin-top:10px}.lv-coll{margin:16px 0 4px}.lv-cicons{display:flex;gap:6px;justify-content:center;flex-wrap:wrap;font-size:26px;line-height:1.2}.lv-cempty{color:var(--muted);font-size:22px}
.lv-mhead{display:flex;gap:12px;align-items:center}.lv-mhead .lv-medal{margin:0;font-size:38px}.lv-mhead p{margin:2px 0 0}
/* Карта урока эксперта в фирменном виде (макет страницы 1, 07.12, одобрен Светланой и Эльвирой): тёмно-синяя шапка урока,
   гора со снежной шапкой и красным флажком на вершине, тропа к вершине, остановки этапов, Тьютор у текущей. Координаты — по ширине
   макета (390 px) в процентах: на узком экране сжимаются, не обрезаются. Медали на карте нет — она сюрприз на вершине */
.lv-mapscr{margin:0 -16px}
.lv-cover{position:relative;margin:12px 12px 0;padding:18px 18px 16px;border-radius:24px;color:#fff;overflow:hidden;background:radial-gradient(120% 80% at 100% 0%,#1E2F55 0%,#14213D 60%)}
.lv-cover::before{content:"";position:absolute;inset:0;background:repeating-linear-gradient(0deg,transparent 0 27px,rgba(255,255,255,.045) 27px 28px);pointer-events:none}
.lv-cover .kick{position:relative;font-size:12px;letter-spacing:1.6px;text-transform:uppercase;color:#E3C77E;font-weight:700}
.lv-cover h1{position:relative;font-family:var(--brand-h,inherit);font-size:22px;line-height:1.15;font-weight:800;margin:6px 0 8px;color:#fff;overflow-wrap:anywhere}
.lv-cover .nw,.lv-st .nw{white-space:nowrap}.lv-cover .gl{position:relative;width:44px;height:3px;background:#C9A24A;border-radius:2px;margin:0 0 10px}
.lv-cover .goal{position:relative;margin:0;font-size:14.5px;line-height:1.4;color:#fff}
.lv-cover .row{position:relative;display:flex;gap:10px;align-items:flex-start;margin-top:12px;font-size:12.5px;line-height:1.4;color:#ffffffc0}
.lv-cover .row b{flex:0 0 auto;border:1px solid #E3C77E;color:#E3C77E;border-radius:999px;padding:1px 9px;font-weight:700;font-size:12.5px}
.lv-scene{position:relative;overflow:hidden;line-height:normal;height:var(--h);background:#FBF8F1}
.lv-world{position:relative;height:var(--h);max-width:390px;margin:0 auto}.lv-world>svg{position:absolute;left:0;top:0;width:100%}
.lv-st{position:absolute;z-index:2;transform:translate(-50%,-50%);height:44px;min-width:44px;padding:0 10px;border-radius:22px;display:flex;align-items:center;justify-content:center;gap:4px;font:inherit;font-weight:800;font-size:14px;line-height:normal;cursor:pointer;touch-action:manipulation;background:#fff;color:#14213D;border:1.5px dashed #C9A24A}
.lv-st.now{border:2px solid #B3261E;outline:1px solid #B3261E80;outline-offset:4px}.lv-st.done{background:#14213D;color:#fff;border:2px solid #14213D}.lv-st.lock{color:#5B6478;cursor:default}
.lv-st svg{width:18px;height:18px;flex:0 0 auto}.lv-st .ic{display:flex;align-items:center;gap:4px}
/* «Материалы урока» эксперта, как в макете страницы 1: «Моя тетрадь» тёмно-синей плашкой, файлы строками с ▸ и «Открыть» ссылкой */
.lv-matsx{margin:0 -6px 12px;padding:14px;border-radius:16px;border:1px solid #E6E0D2;background:#fff;box-shadow:none}.lv-matsx .mh{display:block;margin-bottom:10px;font-family:var(--brand-h,inherit);font-weight:700;font-size:15px;color:#14213D}
.lv-matsx .lv-mynb{margin-top:0;padding:12px 12px 12px 14px;border-radius:14px;background:radial-gradient(120% 120% at 100% 0%,#1E2F55 0%,#14213D 60%)}.lv-matsx .lv-mynb summary{font-size:14.5px}.lv-matsx summary::before{content:'';width:14px;height:10px;margin-right:6px;vertical-align:-1px;background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Cpath d='M3 1.5 L7 5 L3 8.5' fill='none' stroke='%233F4C6B' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") no-repeat center/10px 10px}.lv-matsx .lv-mynb summary::before{background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Cpath d='M3 1.5 L7 5 L3 8.5' fill='none' stroke='%23E3C77E' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") no-repeat center/10px 10px}
.lv-matsx .lv-mynbgo{top:8px;padding:6px 13px;font-size:12.5px;background:#C9A24A;color:#14213D;box-shadow:0 2px 0 #9a7a30}
.lv-matsx .lv-matsh{margin:12px 0 4px;font-size:13px;line-height:1.4;color:#5B6478}.lv-matsx .lv-mats{gap:0;margin-top:0}
.lv-matsx .lv-mat{align-items:flex-start;padding:11px 0;border-top:1px solid #E6E0D2}.lv-matsx .lv-mat:first-child{border-top:0}.lv-matsx .lv-mat .grow{font-size:14.5px;font-weight:600;color:#1B2540}
.lv-matsx .lv-matd p{margin:8px 0 2px 20px;font-size:13px;line-height:1.45;color:#3F4C6B}
.lv-matsx .lv-mat .btn{flex:0 0 auto;padding:0;border:0;background:none;box-shadow:none;font-weight:600;font-size:13px;color:#1E2F55;text-decoration:underline;text-underline-offset:3px}
.lv-st .nm{position:absolute;top:50%;transform:translateY(-50%);width:max-content;font-family:var(--brand-b,inherit);font-weight:600;font-size:13px;line-height:1.2;color:#1B2540;text-align:left}
.lv-st.l .nm{left:calc(100% + 12px);max-width:180px}.lv-st.t .nm{max-width:140px}.lv-st.r .nm{right:calc(100% + 12px);max-width:120px;text-align:right}
.lv-st.now .nm{font-family:var(--brand-h,inherit);font-weight:700;font-size:13.5px;color:#14213D}.lv-st.lock .nm{color:#5B6478}
.lv-st .nm small{display:block;margin-top:3px;font-family:var(--brand-b,inherit);font-size:11.5px;font-weight:600;color:#B3261E;letter-spacing:0}.lv-st .nm .st{color:#C9A24A;letter-spacing:1px;font-size:11px}
.lv-mcard .sub{margin:4px 4px 10px;font-size:13px;line-height:1.4;color:#3A4560}.lv-mcard{position:sticky;bottom:10px;z-index:4;margin:6px 10px 10px;padding:12px;border-radius:20px;background:#fff;border:1px solid #E6E0D2;box-shadow:0 6px 18px #14213d14}.lv-mcard .note{margin:10px 4px 2px;font-size:12px;line-height:1.35;color:#5B6478;text-align:center}.lv-mcard .k{font-size:11px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.6px}.lv-mcard .tt{font-family:var(--brand-h,inherit);font-weight:700;font-size:15px;line-height:1.3;margin:2px 0 8px}
.lv-start{display:block;width:100%;border:0;border-radius:16px;padding:14px;font:inherit;font-weight:700;font-size:15px;background:#c9a24a;color:#1b2540;box-shadow:0 4px 0 #9a7a30;cursor:pointer;touch-action:manipulation}.lv-start:active{transform:translateY(2px);box-shadow:0 2px 0 #9a7a30}
.lv-stars{letter-spacing:1px;font-size:13px;color:#c9a24a}.lv-stars i{font-style:normal;color:var(--line)}
.lv-tsay{display:flex;gap:6px;align-items:flex-end;margin-top:10px}.lv-msgs>.lv-tsay{margin-top:0}.lv-tsay .lv-pose{width:88px;height:132px;object-fit:contain;flex:0 0 auto}.lv-tsay .lv-msg{max-width:none;flex:1;min-width:0}
.lv-tsay .lv-msg p{margin:6px 0 0;white-space:normal}.lv-tsay .lv-ser{display:block;margin-top:6px;font-weight:700}
.lv-typing span{display:inline-flex;gap:4px;padding:4px 0}.lv-typing i{width:6px;height:6px;border-radius:50%;background:#3a6b4a;animation:lvdot 1s infinite}.lv-typing i:nth-child(2){animation-delay:.15s}.lv-typing i:nth-child(3){animation-delay:.3s}html[data-theme=dark] .lv-typing i{background:#9fcfa9}
@keyframes lvdot{50%{opacity:.25;transform:translateY(-2px)}}

.lv-tsay.miss .lv-msg.ai{background:#fbf3e2;border-color:#ecd9ad}.lv-tsay.miss .lv-msg.ai b{color:#7a5a1a}
.lv-tsay.jump .lv-pose{animation:lvbounce .8s ease-out}
.lv-hero{position:absolute;z-index:3;width:80px;height:120px;object-fit:contain;pointer-events:none;transition:left .7s cubic-bezier(.3,.7,.4,1),top .7s cubic-bezier(.3,.7,.4,1)}.lv-hero.flip{scale:-1 1}.lv-hero.hop{animation:lvjump .7s ease-out}@keyframes lvjump{40%{transform:translateY(-40px) rotate(-6deg)}100%{transform:none}}
.lv-endpose{display:block;width:150px;height:225px;object-fit:contain;margin:0 auto 4px}.lv-luksum .lv-endpose{width:128px;height:192px}
@keyframes lvbounce{0%{transform:translateY(0)}30%{transform:translateY(-14px)}55%{transform:translateY(0)}75%{transform:translateY(-5px)}100%{transform:none}}

html[data-theme=dark] .lv-tsay.miss .lv-msg.ai{background:#2a2719;border-color:#4a4430}html[data-theme=dark] .lv-tsay.miss .lv-msg.ai b{color:#e2c98a}`;
    // A14 «Лук»: тир, как в закрытой v2 (05.12): мишени в сцене покачиваются (sway), кольцо вздрагивает при попадании (hitr),
    // всплывает «+1 ⭐» (rise), на итоге серии конфетти (fall). Промах честный: стрела мимо центра, мишень бледнее.
    // Тьютор с луком стоит в сцене (lv-archer), стрела летит от лука к мишени (lukShoot); итог серии: прыжок, ✓/💡, полоска до медали.
    st.textContent+=`.lv-dots{display:flex;gap:6px;margin:2px 0 10px}.lv-dots span{width:12px;height:12px;border-radius:50%;background:var(--line)}
.lv-dots .hit{background:#c9a24a}.lv-dots .half{background:linear-gradient(90deg,#c9a24a 50%,var(--line) 50%)}.lv-dots .now{outline:2px solid var(--green);outline-offset:2px}
.lv-targets{position:relative;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 12px;margin:14px 0;padding:18px 12px 0;border-radius:16px;overflow:hidden;background:linear-gradient(180deg,#a9c1e8,#e7edf7 calc(100% - 24px),#e2cf9f calc(100% - 24px),#cdb27a)}
.lv-target{position:relative;display:flex;flex-direction:column;align-items:center;gap:6px;padding:0;border:0;background:none;color:var(--ink);font:inherit;cursor:pointer;text-align:center;min-width:0;animation:lvsway 4s ease-in-out infinite}
.lv-target:nth-child(even){animation-delay:-1.3s}.lv-target:nth-child(3n){animation-delay:-2.6s}
.lv-target:nth-of-type(odd):last-of-type{grid-column:1/span 2;justify-self:center;width:calc(50% - 6px)}
.lv-target:disabled{cursor:default;opacity:1}.lv-targets.done .lv-target:not(.hit){opacity:.85}.lv-targets.done .lv-target{animation:none}
.lv-target:focus-visible{outline:2px solid var(--green);outline-offset:4px;border-radius:12px}
.lv-target .ring{position:relative;width:72px;height:72px;border-radius:50%;background:radial-gradient(circle,#b3261e 0 18%,#fff 18% 34%,#b3261e 34% 50%,#fff 50% 66%,#b3261e 66% 82%,#fff 82%);box-shadow:0 4px 0 #0002}
.lv-target .t{display:block;width:100%;background:var(--white);border-radius:10px;padding:6px 8px;font-size:13px;font-weight:700;line-height:1.3;border:1px solid #d9d1bf;box-shadow:0 2px 0 #14213d26;overflow-wrap:anywhere;white-space:pre-wrap;-webkit-hyphens:auto;hyphens:auto}
.lv-target.miss{opacity:.9}.lv-target.miss .t{background:#f6e3dc}
.lv-target.hit .t{background:var(--green);color:#fff;box-shadow:none}
.lv-plus{position:absolute;top:-4px;right:6px;z-index:2;font-weight:900;font-size:18px;color:#c9a24a;text-shadow:0 2px 0 #fff;pointer-events:none;animation:lvrise 1.8s ease-out both}
.lv-luksum .lv-plus{top:40px;right:18%;font-size:22px;animation-iteration-count:infinite}
@keyframes lvsway{50%{transform:translateY(-8px)}}
.lv-archerbox{grid-column:1;position:relative;display:inline-flex;align-items:flex-end;justify-content:center;justify-self:start;margin:0 0 -6px -4px;pointer-events:none}
.lv-archer{position:relative;z-index:1;width:118px;height:176px;object-fit:contain}
.lv-ashadow{position:absolute;bottom:2px;left:50%;width:62%;height:12px;margin-left:-31%;border-radius:50%;background:radial-gradient(ellipse,rgba(20,33,61,.35),transparent 70%)}
.lv-arw{background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 16'%3E%3Cpath d='M15 6.6 L6 6.6 L1 1 L9 1 Z M15 9.4 L6 9.4 L1 15 L9 15 Z' fill='%23E9EDF4' stroke='%2314213D' stroke-width='1.1' stroke-linejoin='round'/%3E%3Cline x1='3' y1='8' x2='51' y2='8' stroke='%23fff' stroke-width='5' stroke-linecap='round'/%3E%3Cline x1='3' y1='8' x2='51' y2='8' stroke='%2314213D' stroke-width='3' stroke-linecap='round'/%3E%3Cpath d='M49 2.5 L63 8 L49 13.5 Z' fill='%2314213D' stroke='%23fff' stroke-width='1.4' stroke-linejoin='round'/%3E%3C/svg%3E") no-repeat center/100% 100%}
.lv-arrow{position:absolute;left:0;top:-8px;width:64px;height:16px;transform-origin:0 50%;opacity:0;pointer-events:none;z-index:5}
.lv-stuck{position:absolute;left:calc(50% - 44px);top:calc(50% - 6px);width:48px;height:12px;transform-origin:44px 50%;transform:rotate(-.6rad);z-index:3;pointer-events:none}
.lv-target .lv-plus{animation-delay:.45s}
.lv-target .ring.lv-wob{animation:lvwob .5s ease-out}
@keyframes lvwob{20%{transform:rotate(-8deg) scale(1.12)}45%{transform:rotate(6deg) scale(1.06)}70%{transform:rotate(-3deg)}100%{transform:none}}
.lv-spark{position:absolute;left:50%;top:50%;width:3px;height:14px;margin:-7px 0 0 -1.5px;background:linear-gradient(#fff6c8,#c9a24a);border-radius:2px;opacity:0;z-index:4;pointer-events:none;animation:lvspark .55s ease-out forwards}
@keyframes lvspark{0%{opacity:1;transform:rotate(var(--r)) translateY(-10px) scaleY(.6)}100%{opacity:0;transform:rotate(var(--r)) translateY(-44px) scaleY(1)}}
.lv-flash{position:absolute;left:50%;top:50%;width:90px;height:90px;margin:-45px;border-radius:50%;background:radial-gradient(circle,#fff8d6 0,#ffe08a99 35%,transparent 70%);opacity:0;pointer-events:none;z-index:2;animation:lvflash .45s ease-out}
@keyframes lvflash{0%{opacity:0;transform:scale(.4)}30%{opacity:1}100%{opacity:0;transform:scale(1.3)}}
.lv-mimo{position:absolute;z-index:6;box-sizing:border-box;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-family:var(--brand-h,inherit);font-weight:800;font-size:15px;color:#8a3b2e;background:#fff;border-radius:10px;padding:2px 10px;box-shadow:0 2px 0 #14213d26;pointer-events:none;animation:lvmimo 1.3s ease-out both}
@keyframes lvmimo{0%{opacity:0;transform:translateY(6px) scale(.9)}20%{opacity:1;transform:none}75%{opacity:1}100%{opacity:0;transform:translateY(-10px)}}
@keyframes lvlate{from{background:var(--white);color:var(--ink);box-shadow:0 2px 0 var(--line)}}
.lv-target.fly .lv-stuck:not(.in){opacity:0}.lv-target.fly .t{animation:lvlate .5s step-end}
@keyframes lvrise{0%{opacity:0;transform:translateY(10px)}30%{opacity:1}100%{opacity:0;transform:translateY(-40px)}}
.lv-luksum{text-align:center;position:relative;overflow:hidden}.lv-luksum>:not(.lv-confw):not(.lv-plus){position:relative;z-index:1}.lv-luksum .lv-medal{margin:6px auto 8px}
.lv-confw{position:absolute;inset:0;pointer-events:none}.lv-conf{position:absolute;top:-20px;width:8px;height:12px;border-radius:2px;animation:lvfall 2.6s linear infinite}
@keyframes lvfall{to{transform:translateY(720px) rotate(540deg)}}
.lv-luksum .lv-endpose{animation:lvbounce .8s ease-out}.lv-streak{display:flex;gap:6px;justify-content:center;margin:6px 0}
.lv-streak i{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-style:normal;font-weight:800;background:#c9a24a;color:#182c29}
.lv-luksum .lv-msg.ai{max-width:none;margin-top:10px;text-align:left;white-space:normal}
.lv-meterh{margin:12px 0 6px;font-size:12px;font-weight:600;color:var(--muted);text-align:left}.lv-meter{height:12px;border-radius:6px;background:var(--line);overflow:hidden}.lv-meter i{display:block;height:100%;background:linear-gradient(90deg,#c9a24a,#e3c77e)}
html[data-theme=dark] .lv-targets{background:linear-gradient(180deg,#26303f,#2a302e calc(100% - 24px),#24382a calc(100% - 24px),#1f3324)}html[data-theme=dark] .lv-target.miss .t{background:#3a2a24}html[data-theme=dark] .lv-plus{text-shadow:0 2px 0 #000}
`;
    // Эксперт: верхняя панель (hud), как в закрытой v2; остаётся сверху при прокрутке. Кнопки «назад» в шапке экрана у эксперта
    // не видны: «‹ Назад» в панели ведёт туда же (те же data-act)
    st.textContent+=`.lv-hud{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:8px;margin:0 -16px;padding:8px 12px;background:var(--white);border-bottom:1px solid var(--line);font-weight:700;font-size:13px;color:var(--ink)}
.lv-pill{display:flex;align-items:center;gap:5px;background:var(--bg);border-radius:999px;padding:5px 10px;white-space:nowrap}
.lv-hback{border:0;background:none;color:#1E2F55;font:inherit;font-weight:600;cursor:pointer;padding:4px 6px 4px 0;white-space:nowrap}
.lv-snd{margin-left:auto;border:0;background:var(--bg);border-radius:50%;width:32px;height:32px;padding:0;font-size:15px;cursor:pointer;flex:0 0 auto}
.lv-mmini{position:relative;width:30px;height:30px;flex:0 0 auto}.lv-mmini svg{position:absolute;inset:0}.lv-mmini span{position:absolute;inset:0;display:grid;place-items:center;font-size:14px}
.lv-hud~.lv-head>.btn.plain[data-act]{display:none}
.lv-nbbtn{margin-left:auto;border:0;border-radius:999px;background:var(--bg);color:#14213d;font:inherit;font-weight:700;font-size:13px;padding:7px 12px;cursor:pointer;white-space:nowrap;flex:0 0 auto}.lv-nbbtn+.lv-snd{margin-left:0}.lv-sheetbg{position:fixed;inset:0;z-index:90;background:rgba(15,20,35,.45);display:flex;align-items:flex-end;justify-content:center}.lv-sheet{background:var(--bg);color:var(--ink);width:100%;max-width:560px;max-height:84vh;overflow:auto;border-radius:18px 18px 0 0;padding:8px 16px calc(16px + env(safe-area-inset-bottom))}.lv-sheetbar{width:40px;height:4px;border-radius:2px;background:#c9c4b6;margin:0 auto 8px}.lv-sheeth{display:flex;align-items:center;gap:8px;font-size:18px}.lv-sheeth b{flex:1}.lv-sheetx{border:0;background:var(--white);border-radius:50%;width:34px;height:34px;font-size:20px;line-height:1;cursor:pointer}
@media(max-width:360px){.lv-hud{gap:6px;padding:8px 10px}.lv-pill{padding:5px 8px}}`;
    // Эксперт: карта курса (острова), как в закрытой v2; трава островов — песок фирменного вида (зелёного у эксперта нет, A2).
    // Цвета Бахытжан (Светлана 07.12): уроки — маленькие объёмные синие «таблетки» (вариант C: крышка светлее, бортик в два слоя темнее), текущий — ярко-красный с кольцом, между ними золотой пунктир
    st.textContent+=`.lv-course{position:relative;max-width:420px;margin:12px auto 0;border-radius:16px;background:#FBF8F1;border:1px solid #E6E0D2}.lv-course svg{position:absolute;left:0;top:0;width:100%;height:100%}
.lv-isl{position:absolute;width:110px;padding:0;border:0;background:none;text-align:center;font-family:inherit;font-size:12px;font-weight:600;line-height:1.25;color:var(--ink);cursor:pointer;overflow-wrap:anywhere;z-index:1}
.lv-isl .disc{display:grid;place-items:center;width:62px;height:38px;margin:0 auto 13px;border-radius:50%;font-size:18px;background:radial-gradient(70% 70% at 50% 30%,#5A71A8,#33498A 85%);box-shadow:inset 0 -3px 0 #ffffff18,0 4px 0 #22345F,0 9px 0 #14213D,0 13px 12px #14213D40}
.lv-isl.soon{color:var(--muted)}.lv-isl.soon .disc{background:radial-gradient(70% 70% at 50% 30%,#EEEAE0,#D2CCBE 85%);box-shadow:0 4px 0 #BDB6A6,0 9px 0 #A39C8C}
.lv-isl.now .disc{background:radial-gradient(70% 70% at 50% 30%,#EF7268,#CC3B30 85%);box-shadow:inset 0 -3px 0 #ffffff22,0 4px 0 #A12119,0 9px 0 #7A1610,0 13px 12px #B3261E40;outline:3px solid #B3261E;outline-offset:3px;animation:lvcpulse 1.6s infinite}@keyframes lvcpulse{50%{outline-offset:7px}}
.lv-isl small{display:block;font-size:11px;font-weight:600}.lv-isn{color:#b3261e}.lv-isd{color:#14213d}.lv-iss{color:#1e2f55}
.lv-isl:focus-visible{outline:2px solid #c9a24a;outline-offset:4px;border-radius:12px}
@media (max-width:351px){.lv-course{margin-left:-16px;margin-right:-16px;border-radius:0;border-width:1px 0}}.lv-ctut{position:absolute;width:96px;height:144px;object-fit:contain;pointer-events:none;z-index:2}.lv-ctut.flip{scale:-1 1}.lv-ctut.go{transition:left .7s ease-in-out,top .7s ease-in-out;animation:lvchop .7s ease-in-out}@keyframes lvchop{50%{transform:translateY(-26px)}}
.lv-ccard{position:sticky;bottom:10px;z-index:4;max-width:420px;margin:6px auto 10px;padding:12px;border-radius:20px;background:var(--white);box-shadow:0 6px 18px #0002}
.lv-ccard .k{font-size:11px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.6px}.lv-ccard .tt{font-family:var(--brand-h,inherit);font-weight:700;font-size:15px;margin:2px 0 8px}.lv-ccard .btn{width:100%}
.lv-mcard .lv-prevl{display:block;margin:6px auto 0}.lv-tpadd{flex:0 0 auto;align-self:stretch;min-width:48px;min-height:44px;padding:0 12px;font-size:22px;line-height:1}.lv-podhero{display:block;width:64px;height:96px;object-fit:contain;margin:0 auto -6px}

.lv-hello{max-width:420px;margin:0 auto 16px}.lv-hello .lv-cover{margin:12px 12px 0}.lv-hello .lv-cover .row{margin-top:2px}
.lv-hellotut{display:block;width:170px;height:255px;object-fit:contain;margin:-6px auto -14px;animation:lvbob 3s ease-in-out infinite}@keyframes lvbob{50%{transform:translateY(-8px)}}
.lv-hellobub{position:relative;margin:0 12px;background:var(--white);border:1px solid #E6E0D2;border-radius:18px;padding:12px 14px;font-size:14.5px;line-height:1.45;color:#14213D;box-shadow:0 4px 14px #14213D10}
.lv-hellobub::before{content:"";position:absolute;top:-9px;left:50%;width:16px;height:16px;background:var(--white);border:1px solid #E6E0D2;border-right:0;border-bottom:0;transform:translateX(-50%) rotate(45deg)}
.lv-hellobub .who{font-family:var(--brand-h,inherit);font-weight:700;font-size:12px;color:#14213D;margin-bottom:4px;letter-spacing:.3px}
.lv-hellokeys{display:flex;gap:8px;margin:12px 12px 0}.lv-hellokeys span{flex:1 1 0;min-width:0;display:flex;align-items:center;gap:6px;padding:8px 10px;border-radius:14px;background:var(--white);border:1px solid #E6E0D2;font-size:12.5px;line-height:1.3;font-weight:600;color:#1B2540}.lv-hellokeys i{font-style:normal;font-size:17px;flex:0 0 auto}
.lv-hellosect{margin:16px 16px 6px;font-size:11.5px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;color:#9a7a30}
.lv-ahead{margin:0 12px;background:var(--white);border:1px solid #E6E0D2;border-radius:18px;padding:4px 12px}
.lv-ahead summary{list-style:none;cursor:pointer}.lv-ahead summary::-webkit-details-marker{display:none}
.lv-ahead summary,.lv-ahead li{display:flex;align-items:center;gap:10px;padding:8px 0;font-size:13.5px;line-height:1.3}.lv-ahead li{border-top:1px dashed #E3C77E}
.lv-ahead ol{list-style:none;margin:0;padding:0}.lv-ahead .n{flex:0 0 auto;width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:#14213D;color:#fff;font-family:var(--brand-h,inherit);font-weight:700;font-size:11.5px}
.lv-ahead summary .n{background:#B3261E}.lv-ahead .tt{flex:1;min-width:0;font-weight:600;color:#1B2540}.lv-ahead .tt small{font-weight:500;color:var(--muted)}
.lv-ahead .nw{white-space:nowrap}.lv-ahead .m{flex:0 0 auto;font-size:12px;font-weight:700;color:#9a7a30}.lv-ahead .chev{flex:0 0 auto;color:#C9A24A;font-size:16px;transition:transform .2s}.lv-ahead[open] .chev{transform:rotate(180deg)}
.lv-hellogo{display:block;width:calc(100% - 24px);margin:14px 12px 0}
`;
    document.head.appendChild(st);
    root=document.createElement('div');root.className='lv';document.body.insertBefore(root,document.body.firstChild);
    root.addEventListener('click',onClick);root.addEventListener('input',onInput);
    // Видео: «Текст видео» не сворачивается при перерисовке; файл досмотрен до 90% — отмечаем сами (toggle и timeupdate не всплывают)
    root.addEventListener('toggle',e=>{const d=e.target;if(d&&d.dataset&&d.dataset.tr!==undefined)S.trOpen[d.dataset.tr]=d.open},true);
    // A13: часть ролика — старт с её начала (#t работает не везде), стоп в конце; конец части = «посмотрел» и дальше вопросы
    const inPart=v=>v instanceof HTMLVideoElement&&v.dataset.to!==undefined;
    // п. 5в: часть с середины ролика до ▶ — явная перемотка на её начало, иначе браузер показывает чёрный кадр (кадр не загружен)
    const toFrom=e=>{const v=e.target;if(!inPart(v))return;const a=+v.dataset.from,b=v.duration?Math.min(+v.dataset.to,v.duration-.3):+v.dataset.to;if(v.currentTime<a-.5||v.currentTime>=b-.2||(e.type==='loadedmetadata'&&v.paused&&a>0))v.currentTime=a};
    root.addEventListener('loadedmetadata',toFrom,true);root.addEventListener('play',toFrom,true);
    // Конец части: ролик сам до него дошёл или участник перемотал за конец (п. 5а генпрогона 06.12: часть досмотрена, сразу тир).
    // Перемотал раньше начала части — встаём на её начало. Ролик короче, чем записано в part, — конец части = конец ролика.
    const partStop=v=>Math.min(+v.dataset.to,v.duration-.3);
    root.addEventListener('seeked',e=>{const v=e.target;if(!inPart(v)||!v.duration)return;const t=v.currentTime;
      if(t<+v.dataset.from-.5){v.currentTime=+v.dataset.from;return}
      if(t<partStop(v)-.2)return;v.pause();v.__lt=t;const s=S.lesson&&S.lesson.steps[S.idx];if(s&&s.answer_type==='video')partEnd(s)},true);
    root.addEventListener('ended',e=>{const v=e.target;if(!inPart(v))return;const s=S.lesson&&S.lesson.steps[S.idx];
      if(s&&s.answer_type==='video'&&v.__lt!==undefined&&v.__lt>=partStop(v)-2)partEnd(s)},true);
    root.addEventListener('timeupdate',e=>{const v=e.target;if(!(v instanceof HTMLVideoElement)||!v.duration)return;
      const s=S.lesson&&S.lesson.steps[S.idx];if(!s||s.answer_type!=='video')return;
      if(inPart(v)){if(v.seeking)return;const t=v.currentTime,p=v.__lt,end=partStop(v);v.__lt=t;
        if(t>=end){v.pause();if(p!==undefined&&p<end&&t-p<1.5)partEnd(s)}return}
      if(v.currentTime/v.duration<.9)return;
      // один раз на шаг: без сети повтор — кнопкой, а не запросом на каждый тик ролика
      const b=root.querySelector('[data-act="check"]');if(b&&!b.disabled&&!S.busy&&!S.autoMark[s.id]){S.autoMark[s.id]=true;check(s,b)}},true);
    root.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('[data-tpin]')){e.preventDefault();const b=root.querySelector('[data-act="tpadd"]');b&&b.click();return}
      if(e.key==='Enter'&&e.target.matches('[data-labx]')){e.preventDefault();const b=root.querySelector('[data-act="labadd"]');b&&b.click()}});
    const subs=[...new Set(S.list.map(l=>l.subject))];S.subject=subs[0];
    list();
  }

  function header(){
    const me=S.me||{},u=tg.initDataUnsafe&&tg.initDataUnsafe.user||{};
    const name=me.registered&&me.user&&me.user.full_name?me.user.full_name:(u.first_name||'');
    const ini=name.split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0].toUpperCase()).join('');
    let demo='';
    // consent.js меняет me.needs после согласия — баннер следует за ним, S.canSave обновится при следующем запросе
    if(!S.canSave){const needs=me.needs||[];demo=!me.registered?T.demoGuest:needs.includes('consent')?T.demoConsent:needs.includes('parental_consent')?T.demoParent:''}
    // эксперт: шапки приложения нет ни на одном экране участника, как в закрытой v2: сверху только панель hud();
    // «Ошибка в ФИО?» у эксперта не нужна совсем (Светлана 06.12). Колледж — как был: шапка и кнопка в ней
    const nameBtn=me.registered&&!S.game?nameErrBtn():'';
    const nameForm=S.helpOpen==='__name'&&!S.game?nameErrForm():'';
    return `${S.game?'':`<header class="lv-top"><span class="lv-logo" aria-hidden="true">↗</span><span class="lv-brand">${T.brand}</span><span class="lang-switch" role="group" aria-label="Язык · Тіл"><button type="button" data-lang="ru" class="${lang==='ru'?'active':''}">РУС</button><button type="button" data-lang="kk" class="${lang==='kk'?'active':''}">ҚАЗ</button></span><span class="lv-who"><span>${esc(name)}</span><span class="avatar" title="${esc(name)}" aria-label="${esc(name)}">${esc(ini||'·')}</span></span></header>`}${hud()}${nameBtn?`<div style="text-align:right">${nameBtn}</div>`:''}${nameForm}${demo?`<p class="lv-demo" role="status">${demo}</p>`:''}`;
  }

  const nameErrBtn=()=>`<button type="button" class="btn plain lv-small" data-act="nameerr">${T.nameErr}</button>`;
  const nameErrForm=()=>{const me=S.me||{};return helpForm(T.nameTitle,'',me.user&&me.user.full_name||'')};
  function helpForm(title,ph,value){
    return `<div class="card" style="margin:10px 0"><b>${title}</b><textarea class="input" data-help maxlength="1000" placeholder="${esc(ph)}" style="width:100%;min-height:90px;margin-top:8px">${esc(value)}</textarea><div class="actions"><button type="button" class="btn primary" data-act="helpsend">${T.send}</button><button type="button" class="btn plain" data-act="helpclose">${T.cancel}</button></div></div>`;
  }
  const canHelp=()=>!!(S.me&&S.me.registered&&S.canSave);

  // Эксперт: верхняя панель на всех экранах участника, как hud() в закрытой v2 (п. 4 списка 63614): «‹ Назад», где есть куда
  // вернуться; 🔊/🔇; мини-медаль урока. Звёзд «⭐ 3/6» и серии «🔥 2 дня» в панели нет (Светлана 07.12: читаются как номер
  // страницы и непонятны новичку); звёзды уровней остаются на карте урока, серия дней по-прежнему считается сервером.
  // Мини-медаль — кольцо доли пройденных этапов урока; вне урока (список, главная курса) кольца нет,
  // его можно передать в o ({ring:доля}). Назад из итога серии «Лука» и с финала урока нет — как в закрытой
  function hud(o){
    if(!S.game)return '';o=o||{};
    const v=S.view,inLv=v==='step'||v==='luk'&&!S.lukSum;
    const bk=o.back!==undefined?o.back:v==='awards'?(S.awFrom?'awback':'list'):v==='xh'?'xhback':S.lesson?(v==='map'?'list':inLv?'map':null):null; // «Награды» — назад к карте курса, как hud('course')
    let ring=o.ring;
    if(S.lesson&&ring===undefined){const ls=levels(),ss=stations(ls);
      ring=ss.filter(x=>x.lv.every(j=>lvPassed(ls[j]))).length/(ss.length||1)}
    const hasRing=ring!==undefined;
    ring=Number.isFinite(ring)?ring:0;const off=Math.round(94*(1-Math.min(1,Math.max(0,ring))));
    return `<div class="lv-hud">${bk?`<button type="button" class="lv-hback" data-act="${bk}">${T.hudBack}</button>`:''}${S.lesson&&S.view!=='end'?chestBtn():''}${S.lesson&&S.view!=='end'?`<button type="button" class="lv-nbbtn" data-act="nbsheet">📒 ${T.nbBtn}</button>`:''}<button type="button" class="lv-snd" data-act="snd" aria-label="${mute?T.sndOn:T.sndOff}">${mute?'🔇':'🔊'}</button>${hasRing?`<span class="lv-mmini" title="${T.medalLesson}"><svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15" fill="none" stroke="#E6E0D2" stroke-width="4"/><circle cx="18" cy="18" r="15" fill="none" stroke="#C9A24A" stroke-width="4" stroke-dasharray="94" stroke-dashoffset="${off}" stroke-linecap="round" transform="rotate(-90 18 18)"/></svg><span aria-hidden="true">🏅</span></span>`:''}</div>`;
  }

  // ── Список уроков ─────────────────────────────────────────
  function list(){
    stopMap();S.lesson=null;S.view='list';S.awFrom=null;back(false);
    const subs=[...new Set(S.list.map(l=>l.subject))];
    const tabs=subs.length>1?`<div class="lv-tabs" role="tablist">${subs.map(s=>`<button type="button" role="tab" data-sub="${esc(s)}" class="${s===S.subject?'on':''}" aria-selected="${s===S.subject}">${esc((S.list.find(l=>l.subject===s)||{}).subject_title||T.subjects[s]||s)}</button>`).join('')}</div>`:'';
    const ls=S.list.filter(l=>l.subject===S.subject);
    if(useIslands(ls)){if(!tabs&&needHello(ls)){hello(ls);return}courseMap(ls,tabs);return} // вкладки курсов — и на карте островов (автор с курсом из своей ссылки и другими)
    const weeks=[];for(const l of ls){const w=Number.isInteger(l.week)?l.week:null;let g=weeks.find(x=>x.w===w);if(!g)weeks.push(g={w,items:[]});g.items.push(l)}
    const card=l=>{const p=l.progress,done=p&&p.completed_at,n=p?p.completed_steps:0,tot=l.steps_total||1,md=p&&p.medal;
      return `<button type="button" class="lv-card" data-open="${esc(l.id)}"><span style="flex:1"><h3>${esc(l.title)}</h3><p class="small">${esc(l.skill)} · ${Number(l.minutes)||''} ${T.min}${p?` · ${T.steps(n,tot)}`:''}</p><div class="lv-bar"><span style="width:${Math.round(100*n/tot)}%"></span></div></span><span class="lv-go">${done?(md?`${S.game?esc(lMedal(l).icon):T.medal[md].split(' ')[0]} `:'')+T.done:n?T.cont:T.start}</span></button>`};
    root.innerHTML=header()+statsBar(ls)+tabs+(ls.length?weeks.map(g=>`${S.game?'':`<div class="lv-week eyebrow">${g.w?T.week(g.w):T.extra}</div>`}${g.items.map(card).join('')}`).join(''):`<p class="empty">${T.empty}</p>`);  // эксперт: без «Модуль N» и «Дополнительно», порядок — по order
    window.scrollTo(0,0);
  }

  // Достижения — только когда прогресс сохраняется (иначе обещать нечего)
  function statsBar(ls){
    if(!S.canSave||!S.stats)return '';
    const st=S.stats,m={gold:0,silver:0,bronze:0};ls.forEach(l=>{const md=l.progress&&l.progress.medal;if(md)m[md]++});
    const done=ls.filter(l=>l.progress&&l.progress.completed_at).length;
    const streak=st.streak_days?`${T.streak(st.streak_days)} · ${st.active_today?T.streakToday:T.streakKeep}`:T.streakStart;
    if(S.game)return ''; // эксперт: серия — в верхней панели (hud), медали уроков — на главной курса
    return `<div class="lv-stats"><span>${streak}</span><span>🥇 ${m.gold} · 🥈 ${m.silver} · 🥉 ${m.bronze}</span><span>${T.skills(done,ls.length)}</span></div>`;
  }

  // ── Эксперт: карта курса — острова уроков (ТЗ Эльвиры п. 6, 06.12; как SCREENS.course в закрытой v2) ──
  // Показываем, когда опубликованных уроков больше одного; с одним уроком — список, как раньше.
  // Сверху — верхняя панель из header() (hud: без «‹ Назад», звёзд и кольца урока, урок не открыт), внизу карточка
  // «N уроков · медалей уроков X из N», как SCREENS.course в закрытой; своей строки серии и медалей (statsBar) здесь нет.
  // Пройдено — медаль урока получена; «сейчас» — первый непройденный опубликованный урок. Опубликованные уроки
  // не запираем по порядку; неопубликованный — «скоро» с замком (участнику сервер отдаёт их в soon: без id и шагов;
  // автор курса видит их в общем списке и может открыть для проверки).
  const pubOf=ls=>ls.filter(l=>l.is_published!==false);
  const useIslands=ls=>S.game&&pubOf(ls).length>1;
  const ordN=v=>Number.isInteger(v)?v:999;
  const isDone=l=>!!(l.progress&&l.progress.completed_at);
  const shortOf=l=>typeof l.short==='string'&&l.short.trim()?l.short:l.title;
  function islandsOf(ls){
    const soon=(Array.isArray(S.soon)?S.soon:[]).filter(x=>x.subject===S.subject).map(x=>({...x,soon:true}));
    const all=[...ls.map(l=>({...l,soon:l.is_published===false})),...soon]
      .sort((a,b)=>ordN(a.week)-ordN(b.week)||ordN(a.order)-ordN(b.order)||String(a.slug).localeCompare(String(b.slug)));
    const now=all.find(l=>!l.soon&&!isDone(l));
    return {all,now,st:l=>l.soon?'soon':isDone(l)?'done':l===now?'now':'open'};
  }
  // Острова: колонки (x) — из закрытой v2 (поле 320 px), дальше шестого — тем же зигзагом. Путь идёт ВВЕРХ к вершине (решение Светланы
  // 07.12): первый урок внизу, последний наверху; шаг CSTEP — между островами соседних колонок у Тьютора своя полоса. x — в %, чтобы на 320 px не налезали
  const ISL=[22,176,30,182,34,176],CSTEP=120;
  const islXY=(i,n)=>[i<ISL.length?ISL[i]:i%2?176:30,74+(n-1-i)*CSTEP]; // сверху 74 px — место под крупного Тьютора у последнего урока
  const pct=x=>`${(x/320*100).toFixed(3)}%`;
  // Тьютор (96×144, крупнее по просьбе Светланы 07.12; фигура — x 21…77, ступни — y 132) поднимается к следующему уроку: стоит у текущего
  // острова со стороны следующего, в промежутке между колонками, ступни на 64 px ниже верха острова (ниже круга); у левого острова смотрит вправо, у правого — отражён.
  // Последний урок (вершина пути, дальше уроков нет) — смотрит на сам остров
  function tutAt(i,n){const [x,y]=islXY(i,n),right=x>=150;return {left:right?`calc(${pct(x)} - 76px)`:`calc(${pct(x)} + 80px)`,top:`${y+64-132}px`,f:i>=n-1?!right:right}}
  // тропа через центры дисков (Catmull-Rom, как на карте урока): до текущего урока — сплошная тёмно-синяя, дальше — золотой пунктир
  const cpath=P=>P.slice(1).map((q,k)=>{const a=P[Math.max(0,k-1)],p=P[k],c=P[Math.min(P.length-1,k+2)],f=v=>+v.toFixed(1);
    return `C ${f(p[0]+(q[0]-a[0])/6)} ${f(p[1]+(q[1]-a[1])/6)}, ${f(q[0]-(c[0]-p[0])/6)} ${f(q[1]-(c[1]-p[1])/6)}, ${q[0]} ${q[1]}`});
  // Приветствие (эксперт): первый вход в курс — Тьютор машет рукой, кто он и как всё устроено, название курса, «Начнём!» → карта курса.
  // Показываем, пока в курсе нет ни одного начатого урока и участник не нажимал «Начнём!» на этом устройстве.
  // Светлана 07.12: приветствие при каждом открытии курса, и у новичка, и у вернувшегося; внутри одного открытия
  // (вернулся из урока на карту) второй раз не показываем
  const helloSeen=new Set();
  function needHello(ls){return S.game&&!helloSeen.has(S.subject)}
  function hello(ls){
    S.view='hello';
    // вариант A (Светлана 07.12): синяя плашка «Приветствие» + название курса + время всего курса; Тьютор машет, реплика (закрытая версия);
    // звёзды и медаль; «Что впереди» свёрнуто: видна строка урока 1, нажатие раскрывает остальные; «Начнём!» — в урок 1
    const {all}=islandsOf(ls),title=(ls[0]&&ls[0].subject_title)||'',mins=all.reduce((m,l)=>m+(Number(l.minutes)||0),0),
      nx=all.find(l=>!(l.progress&&l.progress.completed_at)); // «Начнём!»: новичок — урок 1, вернулся — первый непройденный урок, всё пройдено — карта курса
    const nums=all.filter(l=>!isIntro(l)),row=l=>`<span class="n">${isIntro(l)?esc(l.icon||'•'):nums.indexOf(l)+1}</span><span class="tt"><small>${isIntro(l)?'Перед первым уроком':T.helloLsn(nums.indexOf(l)+1)} · </small>${nwOf(l.title)}</span>${Number(l.minutes)?`<span class="m">${T.helloDur(Number(l.minutes))}</span>`:''}`;
    root.innerHTML=header()+`<section class="lv-hello"><div class="lv-cover"><div class="kick">${T.helloKick}</div>${title?`<h1>${nwOf(title)}</h1>`:''}<div class="gl"></div>`
      +(mins?`<div class="row"><b>${T.helloDur(mins)}</b></div>`:'')+`</div>`
      +`<img class="lv-hellotut" src="${TI('welcome')}" alt="" aria-hidden="true"><div class="lv-hellobub"><div class="who">${chr()?tWho():T.helloWho}</div>${chr()?esc(chr().hello||''):T.helloText}</div>`
      +`<div class="lv-hellokeys"><span><i>⭐</i>${T.helloStar}</span><span><i>🏅</i>${T.helloMedal}</span></div>`
      +(all.length?`<div class="lv-hellosect">${T.helloAhead}</div><details class="lv-ahead"><summary>${row(all[0],0)}<span class="chev" aria-hidden="true">▾</span></summary>`
        +`<ol>${all.slice(1).map((l,i)=>`<li>${row(l,i+1)}</li>`).join('')}</ol></details>`:'')
      +`<button type="button" class="lv-start lv-hellogo" data-act="hellogo"${nx&&nx.id?` data-id="${esc(nx.id)}"`:''}>${T.helloGo}</button></section>`;
    window.scrollTo(0,0)}
  function courseMap(ls,tabs){
    S.view='list';
    const {all,now,st}=islandsOf(ls),n=all.length,done=all.filter(l=>st(l)==='done').length,key=l=>l.id||l.slug;
    const pts=all.map((_,i)=>{const [x,y]=islXY(i,n);return [x+55,y+19]}),h=islXY(0,n)[1]+128,seg=cpath(pts); // п. 7б: место под подписью нижнего острова
    const isl=all.map((l,i)=>{const c=st(l),[x,y]=islXY(i,n),soon=c==='soon',ic=typeof l.icon==='string'&&l.icon?l.icon:lMedal(l).icon;
      const act=l.id?`data-open="${esc(l.id)}"`:'data-act="crssoon"'; // id у неопубликованного урока есть только в списке автора курса
      const sub=c==='now'?`<small class="lv-isn">${T.crsNow}</small>`:c==='done'?`<small class="lv-isd">${l.repeat===true?'↻ '+T.again:T.crsDone}</small>`:soon?`<small class="lv-iss">${T.crsSoon}</small>`:'';
      return `<button type="button" class="lv-isl ${c}" style="left:${pct(x)};top:${y}px" ${act}><span class="disc" aria-hidden="true">${soon?'🔒':esc(ic)}</span>${esc(shortOf(l))}${sub}</button>`}).join('');
    const ld=all.reduce((m,l,i)=>st(l)==='done'?i:m,-1),ns=all.findIndex((l,i)=>i>ld&&st(l)==='soon'); // всё опубликованное пройдено — Тьютор на тропе к следующему «скоро», как в закрытой после медали
    const ti=now?all.indexOf(now):ns>=0?ns:ld>=0?ld:n-1,tk=key(all[ti]),at=S.crsAt||(S.crsAt={}),prev=at[S.subject],won=!!prev&&done>prev.done,moved=won&&prev.key!==tk&&all.some(l=>key(l)===prev.key);
    const from=moved?tutAt(all.findIndex(l=>key(l)===prev.key),n):tutAt(ti,n),to=tutAt(ti,n);
    const nv='vector-effect="non-scaling-stroke"',path=(ti>0?`<path d="M${pts[0][0]} ${pts[0][1]} ${seg.slice(0,ti).join(' ')}" fill="none" stroke="#14213D" stroke-width="3.5" stroke-linecap="round" ${nv}/>`:'')
      +(ti<n-1?`<path d="M${pts[ti][0]} ${pts[ti][1]} ${seg.slice(ti).join(' ')}" fill="none" stroke="#C9A24A" stroke-width="5" stroke-dasharray="1 11" stroke-linecap="round" ${nv}/>`:'');
    at[S.subject]={key:tk,done};
    const tut=`<img class="lv-ctut${from.f?' flip':''}" src="${TI(won?'jump':'walk')}" style="left:${from.left};top:${from.top}" alt="" aria-hidden="true">`;
    const title=(ls[0]&&ls[0].subject_title)||'';
    const btn=now?`<button type="button" class="btn primary" data-open="${esc(now.id)}">${esc((now.progress&&now.progress.completed_steps?T.crsCont:T.crsStart)(typeof now.short_acc==='string'&&now.short_acc.trim()?now.short_acc:shortOf(now)))}</button>`
      :`<button type="button" class="btn primary" data-act="crsend" data-id="${esc(key(pubOf(ls).filter(isDone).pop()||ls[0]))}">${T.crsAwards}</button>`;
    root.innerHTML=header()+(tabs||'')+`<section class="lv-course" style="height:${h}px"><svg viewBox="0 0 320 ${h}" preserveAspectRatio="none" aria-hidden="true">${path}</svg>${isl}${tut}</section>`
      +`<div class="lv-ccard">${title?`<div class="k">${esc(title)}</div>`:''}<div class="tt">${T.crsLessons(all.filter(l=>!isIntro(l)).length)} · ${T.crsMedals(all.filter(l=>!isIntro(l)&&st(l)==='done').length,all.filter(l=>!isIntro(l)).length)}</div>${btn}</div>`+houseHtml(all,st); // дом из кубиков — под нижней карточкой: она его не закрывает (ревью 11.12)
    if(!now)addRestart('.lv-ccard','crestart'); // курс пройден — «↺ Пройти курс заново» под «Мои награды и тетрадь» (п. 17)
    window.scrollTo(0,0);
    // п. 7б: остров, где сейчас Тьютор, с подписью — над нижней карточкой; путь снизу вверх, поэтому обычно карта сразу прокручена вниз, к началу пути
    {const il=root.querySelectorAll('.lv-isl')[ti],cc=root.querySelector('.lv-ccard');if(il&&cc){const d=il.getBoundingClientRect().bottom+12-cc.getBoundingClientRect().top;if(d>0)window.scrollTo(0,d)}}
    // новая медаль: прыжок (на месте или с переходом к следующему острову); «уменьшить движение» — сразу на месте, шагом
    if(won){const im=root.querySelector('.lv-ctut');if(im){requestAnimationFrame(()=>requestAnimationFrame(()=>{im.classList.add('go');im.classList[to.f?'add':'remove']('flip');im.style.left=to.left;im.style.top=to.top}));setTimeout(()=>{im.src=TI('walk');im.classList.remove('go')},800)}
      else if(im){im.classList[to.f?'add':'remove']('flip');im.style.left=to.left;im.style.top=to.top;im.src=TI('walk')}}
  }
  // «‹ Предыдущий урок» на карте урока (в нижней карточке под «Начать уровень») — со 2-го опубликованного урока по порядку
  // (решение Светланы 06.12): прогресс и медаль прошлого урока сохраняются
  function prevLessonOf(L){const ls=pubOf(S.list.filter(l=>l.subject===L.subject)),i=ls.findIndex(l=>l.id===L.id);return i>0?ls[i-1]:null}
  const prevLessonBtn=L=>{const p=S.game&&prevLessonOf(L);return p?`<button type="button" class="btn plain lv-small lv-prevl" data-open="${esc(p.id)}">${T.prevLesson}</button>`:''};

  async function open(id,toEnd){
    const r=await api(`/api/lessons/${encodeURIComponent(id)}?lang=${lang}`).catch(()=>null);
    if(!r||!r.ok){say(srvMsg(r));return}
    S.lesson=r.j.lesson;S.progress=r.j.progress;S.canSave=!!r.j.can_save_progress;S.tutorOn=!!r.j.tutor;S.lastAttempt=r.j.last_attempts||{};S.rdOk=r.j.read_ok&&typeof r.j.read_ok==='object'?r.j.read_ok:{};
    S.notebook=r.j.notebook&&typeof r.j.notebook==='object'?{...r.j.notebook}:{};S.ask={};S.recall=r.j.recall&&typeof r.j.recall==='object'?r.j.recall:{};S.passes=Array.isArray(r.j.passes)?r.j.passes:[]; // A15: ответы на личные вопросы — тетрадь участника; recall — из другого урока (п. 9б)
    S.tutor={};S.hints={};S.showSimple={};S.sel={};S.result={};S.reveal={};S.firstTry=null;S.indepTries=0;S.code={};S.out={};S.busy=false;S.labX={};S.first={};S.series=0;
    S.solved=new Set(S.progress&&S.progress.completed||[]);for(const k in RD)delete RD[k];S.trOpen={};S.autoMark={};S.partDone=null;S.flow=false; // id шагов (s1, s2…) повторяются в уроках
    const steps=S.lesson.steps;const cur=S.progress&&S.progress.current_step;
    S.idx=Math.max(0,cur?steps.findIndex(s=>s.id===cur):0); // продолжаем с того же шага
    S.justDone=null;S.neutral=new Set();S.entered=null;S.miss={};S.lukSum=false;S.lukAnim=null;
    wuLoad(S.lesson); // курс чтения: повтор прошлого урока перед первым шагом, в фоне
    if(S.game&&toEnd&&S.progress&&S.progress.completed_at){end();return} // карта курса: «Мои награды и тетрадь» — итог пройденного урока
    S.game?showMap(true):lesson(true);
  }

  // ── Урок ──────────────────────────────────────────────────
  function lesson(toTop){
    if(S.view==='xh'&&S.xh){xhShow(toTop);return} // серия урока «сложнее всего» перерисовывается своим экраном
    const L=S.lesson,steps=L.steps,s=steps[S.idx],n=steps.length;
    const track=`<div class="track" aria-hidden="true">${steps.map((x,i)=>`<span class="${S.solved.has(x.id)?'done':i===S.idx?'current':''}"></span>`).join('')}</div>`;
    S.view='step';
    const top=`<div class="lv-head">${S.game?`<button type="button" class="btn plain" data-act="map" style="padding-left:0">${T.mapBack}</button>${prevBtn()}`:`<button type="button" class="btn plain" data-act="list" style="padding-left:0">${T.all}</button>`}${headOnce(L)?'':`<div class="eyebrow">${esc(L.skill)}</div><h1>${esc(L.title)}</h1>`}</div>`;
    const story=S.idx===0?`<section class="card" style="margin-bottom:14px"><div class="eyebrow">${T.story}</div><p class="lv-prompt" style="margin:8px 0 0">${esc(L.story)}</p>${L.material?`<details style="margin-top:10px"><summary class="small" style="cursor:pointer">${T.theory}</summary><p class="small lv-prompt" style="margin-top:8px">${esc(L.material)}</p></details>`:''}</section>`:(L.material?`<details class="small" style="margin:0 0 12px"><summary style="cursor:pointer">${T.theory}</summary><p class="lv-prompt" style="margin-top:8px">${esc(L.material)}</p></details>`:'');
    const html=header()+top+story+`<section class="card">${track}${stepHtml(s,S.idx,n)}</section>`;
    if(!keepPlayer(html))root.innerHTML=html;
    back(true);
    if(toTop)window.scrollTo(0,0);
  }

  // ── A11 «Проходка»: карта уровней урока ────────────────────
  // Уровень = шаг урока. Звёзды: сохранено — считает сервер (progress.stars), демо — по этой сессии той же формулой.
  function starsFor(s){
    const st=S.progress&&S.progress.stars;
    if(S.canSave&&st&&Number.isInteger(st[s.id]))return st[s.id];
    if(!S.solved.has(s.id))return 0;
    return S.first[s.id]!==true?1:(S.hints[s.id]||0)>0?2:3;
  }
  const starsHtml=n=>`<span class="lv-stars" role="img" aria-label="${T.starsAria(n)}">${'★'.repeat(n)}<i>${'★'.repeat(3-n)}</i></span>`;
  const passed=x=>S.solved.has(x.id)||S.neutral.has(x.id); // ответ без проверки (correct:null) — уровень пройден, без звёзд
  // A14: подряд идущие шаги game:"luk" — один уровень «Лук» (серия выстрелов); остальные шаги — уровень на шаг
  function levels(){const out=[];S.lesson.steps.forEach((x,i)=>{const p=out[out.length-1];if(x.game==='luk'&&p&&p.luk)p.idx.push(i);else out.push({luk:x.game==='luk',idx:[i]})});return out}
  const lvSteps=lv=>lv.idx.map(i=>S.lesson.steps[i]);
  // Этапы карты: подряд идущие уровни, у первого шага которых одинаковый stage (из файла урока), — одна остановка на карте.
  // Внутри этапа уровни те же (часть видео → «Лук», вопросы задания по очереди); без stage этап = уровень.
  const stageOf=lv=>{const g=S.lesson.steps[lv.idx[0]].stage;return typeof g==='string'&&g?g:null};
  function stations(ls){const out=[];ls.forEach((lv,i)=>{const g=stageOf(lv),p=out[out.length-1];if(g&&p&&p.g===g)p.lv.push(i);else out.push({g,lv:[i]})});return out}
  const stOfLv=(ss,li)=>ss.findIndex(x=>x.lv.includes(li));
  const lvNoOf=(ls,li)=>{const ss=stations(ls);return T.levelOf(stOfLv(ss,li)+1,ss.length)};
  const lvPassed=lv=>lvSteps(lv).every(passed);
  const lvOf=(ls,i)=>ls.findIndex(l=>l.idx.includes(i));
  // Звёзды «Лука» — доля попаданий с первого выстрела (★★★ у выстрела = с первой попытки без подсказки)
  const lukHits=lv=>lvSteps(lv).filter(x=>starsFor(x)===3).length;
  const lvStars=lv=>lv.luk?Math.round(3*lukHits(lv)/lv.idx.length):starsFor(S.lesson.steps[lv.idx[0]]);
  // п. 11 генпрогона: у уровня максимум 3 звезды, а выстрелов в серии бывает 4 — «+1 ⭐» только у первых трёх попаданий с первого выстрела
  const lukPlus=s=>{const ls=levels(),j=S.lesson.steps.indexOf(s),lv=ls[lvOf(ls,j)];return !lv||lv.idx.filter(i=>i<=j&&starsFor(S.lesson.steps[i])===3).length<=3};
  const curLv=ls=>{const i=ls.findIndex(l=>!lvPassed(l));return i<0?ls.length:i};
  // Перерисовать тот экран, где участник сейчас (карта, итог, «Лук», шаг, список)
  function redrawView(){if(S.view==='map')showMap();else if(S.view==='end')end();else if(S.view==='luk'&&S.lesson)showLuk();else if(S.view==='xh'&&S.xh)xhShow();else if(S.view==='step'&&S.lesson){keepInputs();lesson()}else list()}
  // Карта в фирменном виде (макет страницы 1, 07.12): основа — кадр макета 390×400 (гора, вершина с флажком наверху). Две верхние
  // остановки тропы — точно как в макете; у длинного урока остальные идут ниже по склону через MSTEP, сцена растёт вниз.
  const MAPW=390,MSTEP=96,MTOP=[[262,196],[112,318]],MSUM={l:124,y:102,d:22},MFEET=[40,70,90]; // MFEET: ступни Тьютора ниже центра остановки — слева, справа, у верхней правой (там гора уже) // MSUM: Тьютор на вершине — левый край, ступни, запас сверху
  const mx=x=>`${(x/MAPW*100).toFixed(2)}%`; // x макета → доля ширины сцены: на 390 px как там, уже — сжимается
  function mapGeo(sn){const H=400+Math.max(0,sn-2)*MSTEP;
    return {H,pos:i=>{const j=sn-1-i;return j<2?MTOP[j]:[j%2?112:262,318+(j-1)*MSTEP]}}} // j — номер остановки от вершины
  // Тропа: кривая через точки (как в макете: Catmull-Rom, концы удвоены) — от входа снизу через остановки к вершине
  function trail(P){return P.slice(1).map((q,k)=>{const p0=P[Math.max(0,k-1)],p1=P[k],p3=P[Math.min(P.length-1,k+2)],f=v=>+v.toFixed(1);
    return `C${f(p1[0]+(q[0]-p0[0])/6)},${f(p1[1]+(q[1]-p0[1])/6)} ${f(q[0]-(p3[0]-p1[0])/6)},${f(q[1]-(p3[1]-p1[1])/6)} ${q[0]},${q[1]}`})}
  // Гора из макета; ниже кадра 400 px склон продолжается (сцена длинного урока)
  function mountain(H,P,hi,all){const E=H-400,lines=[];for(let y=110;y<H;y+=28)lines.push(`<line x1="0" y1="${y}" x2="390" y2="${y}"/>`);
    const shade=`M200,52 L226,90 L246,100 L280,152 L300,166 L350,232 L410,302 L410,${H} L${(250+E*.18).toFixed(1)},${H} L250,400 L232,300 L206,206 L216,124 Z`;
    const c=trail(P),cut=all?c.length:hi+1,nv='vector-effect="non-scaling-stroke"';
    return `<svg height="${H}" viewBox="0 0 390 ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><clipPath id="lvsh"><path d="${shade}"/></clipPath></defs>`
      +`<path d="M-10,400 L-10,196 L34,150 L72,118 L104,146 L130,132 L200,400 Z M210,400 L262,140 L300,112 L332,96 L362,122 L400,148 L400,400 Z" fill="#1E2F55"/><path d="M72,118 L84,130 L76,128 L68,134 L62,126 Z M332,96 L346,110 L338,108 L330,114 L322,106 Z" fill="#fff" fill-opacity=".9"/>`
      +`<path d="M-20,${H} L-20,322 L60,244 L96,180 L118,166 L150,112 L170,96 L200,52 L226,90 L246,100 L280,152 L300,166 L350,232 L410,302 L410,${H} Z" fill="#F6EFD9" stroke="#C9A24A" stroke-width="1.5" stroke-linejoin="round" ${nv}/>`
      +`<path d="${shade}" fill="#EEE0BB"/><g clip-path="url(#lvsh)" stroke="#E3C77E" stroke-opacity=".6" stroke-width="1" ${nv}>${lines.join('')}</g>`
      +`<path d="M200,52 L226,90 L216,94 L208,108 L198,96 L188,112 L178,100 L170,96 Z" fill="#fff" stroke="#C9A24A" stroke-width="1" stroke-linejoin="round" ${nv}/>`
      +`<path d="M${P[0][0]},${P[0][1]} ${c.slice(0,cut).join(' ')}" fill="none" stroke="#14213D" stroke-width="3.5" stroke-linecap="round" ${nv}/>`
      +(cut<c.length?`<path d="M${P[cut][0]},${P[cut][1]} ${c.slice(cut).join(' ')}" fill="none" stroke="#C9A24A" stroke-width="5" stroke-dasharray="1 11" stroke-linecap="round" ${nv}/>`:'')
      +`<line x1="200" y1="54" x2="200" y2="12" stroke="#14213D" stroke-width="2.5" stroke-linecap="round" ${nv}/><path d="M201,12 L230,21 L201,30 Z" fill="#B3261E"/></svg>`}
  const IC_PLAY='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 4 L16 10 L6 16 Z" fill="currentColor"/></svg>';
  const IC_TIR='<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10" cy="10" r="8"/><circle cx="10" cy="10" r="4.5"/><circle cx="10" cy="10" r="1.3" fill="currentColor"/></svg>';
  // Шапка урока, как в макете: «Урок N из M» (по списку уроков курса), название, золотая черта, чему научится (skill), ≈ минут
  // длительность видео уровня (карточка «Уровень 1 из 2 · видео 1:20»): часть ролика [с, по] → по − с, иначе video.duration; секунды вниз
  const vidDur=x=>{const v=x&&x.video,p=v&&v.part,d=!v?0:Array.isArray(p)&&p.length===2&&p[1]>p[0]?p[1]-p[0]:typeof v.duration==='number'&&v.duration>0?v.duration:0;return Math.floor(d)};
  const nwOf=t=>esc(t).replace(/\S+-\S+/g,w=>`<span class="nw">${w}</span>`); // слово через дефис не рвём, как в макете
  // строка под навыком, как в макете: «≈ 10 мин» и «2 уровня: <levels_note>» (число — остановки карты); нет поля — только минуты
  function coverHtml(L,sn){const ls=(Array.isArray(S.list)?S.list:[]).filter(l=>l.subject===L.subject&&!isIntro(l)),k=ls.findIndex(l=>l.id===L.id),m=Number(L.minutes)|0,nt=typeof L.levels_note==='string'&&L.levels_note.trim();
    return `<div class="lv-cover">${isIntro(L)?`<div class="kick">Перед первым уроком</div>`:k>=0?`<div class="kick">${T.lessonOf(k+1,ls.length)}</div>`:''}<h1>${nwOf(L.title)}</h1><div class="gl"></div>${nt||L.skill?`<p class="goal">${esc(nt?T.levelsNote(sn,nt):L.skill)}</p>`:''}${m>0?`<div class="row"><b>${T.aboutMin(m)}</b></div>`:''}</div>`}
  function showMap(toTop){
    stopMap();
    const L=S.lesson,steps=L.steps,ls=levels(),n=ls.length,ci=curLv(ls),all=ci>=n;
    S.view='map';S.lukSum=false;S.lukAnim=null;if(S.helpOpen==='__name')S.helpOpen=null;
    const ss=stations(ls),sn=ss.length,sci=all?sn:stOfLv(ss,ci),from=S.justDone!==null?stOfLv(ss,S.justDone):-1;
    const {H,pos}=mapGeo(sn),hi=Math.min(sci,sn-1),[hx,hy0]=pos(hi),D=all?MSUM.d:0,hy=all?MSUM.y:hy0;
    // подпись остановки: stage_short из файла урока; без неё часть видео с тиром — «Видео N», иначе название этапа (или шага).
    // Полное название уровня — в нижней карточке
    let vk=0;
    const names=ss.map(st=>{const lv=ls[st.lv[0]],x=steps[lv.idx[0]],vn=x.video&&st.lv.some(j=>ls[j].luk)?++vk:0,sh=typeof x.stage_short==='string'&&x.stage_short.trim();
      return sh||(vn?T.mapVideo(vn):st.g||(lv.luk?T.lukName(lv.idx.length):x.title))});
    // остановки: сейчас — красное кольцо, «вы здесь»; дальше — пунктир; пройдено — тёмно-синий кружок ✓ и звёзды.
    // Значки этапа: ▶ — есть видео, мишень — есть тир; ни того ни другого — номер. Подпись — со стороны середины склона
    const hw=[]; // полуширина кружка остановки: два значка (▶ и мишень) — 30 px, иначе 22
    const stops=ss.map((st,i)=>{
      const lvs=st.lv.map(j=>ls[j]),done=lvs.every(lvPassed),cur=i===sci,lock=!done&&!cur&&!isSkip(),[x,y]=pos(i);
      const k=Math.min(...lvs.map(lvStars)),ix=st.lv.flatMap(j=>ls[j].idx),stale=st.lv.find(j=>ls[j].idx.some(q=>isStale(steps[q]))),go=stale!==undefined?stale:cur?ci:st.lv[0]; // устаревший шаг этапа — сразу на него
      const old=ix.some(j=>isStale(steps[j])),vid=ix.some(j=>steps[j].video),tir=lvs.some(l=>l.luk);
      const ic=done?'✓':(vid?IC_PLAY:'')+(tir?IC_TIR:'')||String(i+1);hw[i]=!done&&vid&&tir?30:22;
      const sub=old?`<small>↻ ${T.psStaleMap}</small>`:done?`<small class="st">${'⭐'.repeat(k)}${'☆'.repeat(3-k)}</small>`:cur?`<small>${T.here}</small>`:'';
      return `<button type="button" class="lv-st${done?' done':cur?' now':' lock'}${x<200?' l':' r'}${i===hi+1&&x<200&&hx>=200?' t':''}" style="left:${mx(x)};top:${y}px" data-lvl="${go}" aria-label="${esc(`${T.levelOf(i+1,sn)}. ${names[i]}. ${old?T.psStaleMap:done?T.starsAria(k):cur?T.here:T.locked(sci+1)}`)}"${lock?' aria-disabled="true"':''}><span class="ic" aria-hidden="true">${ic}</span><span class="nm" aria-hidden="true">${nwOf(names[i])}${sub}</span></button>`}).join('');
    // Тьютор (80×120, фигура — x 18…64) ПОДНИМАЕТСЯ к вершине: стоит на горе ниже текущей остановки (ступни на MFEET px ниже её центра),
    // сбоку от кружка (отступ в px — по ширине кружка, с красным кольцом) и смотрит на неё и дальше вверх по тропе: у левой остановки —
    // слева, лицом вправо; у правой — справа, отражён (лицом влево, к вершине). Подписи остановок с другой стороны кружка.
    // Урок пройден целиком — на вершине, слева от флажка (решение Светланы 07.12): над сценой запас MSUM.d, чтобы голова не обрезалась
    const feetY=i=>{const [x,y]=pos(i);return y+MFEET[x<200?0:y===MTOP[0][1]?2:1]};
    const heroAt=i=>{const [x]=pos(i),w=(hw[i]||22)+10;return x<200?{l:`calc(${mx(x)} - ${w+64}px)`,t:feetY(i)-110,f:false}:{l:`calc(${mx(x)} + ${w-16}px)`,t:feetY(i)-110,f:true}},h0=all?{l:mx(MSUM.l),t:MSUM.y-110,f:false}:heroAt(hi);
    const P=[[pos(0)[0]<200?pos(0)[0]+38:pos(0)[0]-38,H+30],...ss.map((_,i)=>pos(i)),[200,54]];
    const scene=`<div class="lv-scene" style="--h:${H+D}px"><div class="lv-world"${D?` style="--h:${H}px;top:${D}px"`:''}>${mountain(H,P,hi,all)}${stops}<img class="lv-hero${h0.f?' flip':''}" src="${TI('walk')}" style="left:${h0.l};top:${h0.t}px" alt="" aria-hidden="true"></div></div>`;
    // Нижняя карточка: «Уровень N из M · осталось K», полное название уровня (часть видео — «+ N выстрела»), «Начать уровень»;
    // есть материалы урока — под кнопкой строка из макета, что начинать с них не обязательно
    const cs=all?null:ss[sci],clv=cs&&ls[cs.lv[0]],cx=clv&&steps[clv.idx[0]],shots=cs?cs.lv.filter(j=>ls[j].luk).reduce((a,j)=>a+ls[j].idx.length,0):0;
    const dur=cs?(cs.lv.flatMap(j=>ls[j].idx).map(q=>vidDur(steps[q])).find(t=>t>0)||0):0;
    const title=all?T.mapMedal:(cs.g?esc(cs.g):clv.luk?T.lukName(clv.idx.length):esc(cx.title));
    const later=!all&&cx.video&&shots?`<p class="sub">${T.mapAsk(shots)}</p>`:''; // Светлана 07.12: строку «Материалы можно открыть позже» убрали
    const card=`<div class="lv-mcard"><div class="k">${all?T.mapAll:`${T.levelOf(sci+1,sn)}${dur?` · ${T.mapDur(mmss(dur))}`:''}`}</div><div class="tt">${title}</div>${later}${all?`<button type="button" class="lv-start" data-act="end">${T.mapGet}</button>`:`<button type="button" class="lv-start" data-lvl="${ci}">${cx.video?T.mapWatch:T.go}</button>`}${all?xhMapBtn(L):''}${prevLessonBtn(L)}${isSkip()&&!all&&ss[sci+1]?`<button type="button" class="btn plain lv-small lv-prevl" data-lvl="${ss[sci+1].lv[0]}">Следующий шаг →</button>`:''}</div>`;
    // header() на карте отдаёт только верхнюю панель и плашку демо-режима; шапка урока — тёмно-синей карточкой над сценой
    root.innerHTML=header()+`<div class="lv-mapscr">${coverHtml(L,sn)}${scene}${card}</div>`+matsHtml()+nbHtml();
    if(all)addRestart('.lv-mcard','lrestart'); // урок пройден — «↺ Пройти урок заново» (п. 17)
    S.justDone=null;
    back(true);
    const sc=root.querySelector('.lv-scene'),mc=root.querySelector('.lv-mcard'),bar=root.querySelector('.lv-hud');
    const mt=sc.getBoundingClientRect().top+window.scrollY+D,mp=mc.offsetHeight+16;
    // Только что пройден этап: Тьютор прыгает с прошлой остановки на текущую и шагает; без движения по настройке — просто стоит
    const h=sc.querySelector('.lv-hero'),jump=!!h&&from>=0&&from!==sci,[px,py]=jump?pos(from):[hx,hy];
    // Длинная сцена: страница сразу показывает Тьютора (и остановку, с которой он прыгает) между верхней панелью и карточкой;
    // если его остановка и так видна над карточкой (короткий урок, как Знакомство) — остаёмся наверху, с шапкой урока
    if(toTop){window.scrollTo(0,0);
      const a=mt+Math.min(hy,py)-125,b=mt+Math.max(all?hy:feetY(hi),jump?feetY(from):0)+5,bt=bar?bar.offsetHeight:0,bb=innerHeight-mp;
      if(b>bb)window.scrollTo(0,Math.max(0,Math.min(a-bt,(a+b)/2-(bt+bb)/2)))}
    if(jump){
      for(const p of['jump','walk-2'])new Image().src=TI(p); // кадры прыжка и шага — заранее, чтобы Тьютор не мигал при смене
      const at=(f,ms)=>S.mapT.push(setTimeout(f,ms)),f0=heroAt(from);
      h.style.transition='none';h.style.left=f0.l;h.style.top=`${f0.t}px`;h.classList[f0.f?'add':'remove']('flip');void h.offsetWidth;h.style.transition='';
      at(()=>{h.src=TI('jump');h.classList.add('hop');h.classList[h0.f?'add':'remove']('flip');h.style.left=h0.l;h.style.top=`${h0.t}px`;
        at(()=>{let k=0;const t=setInterval(()=>{h.src=k++%2?TI('walk'):TI('walk-2')},220);S.mapT.push(t);at(()=>{clearInterval(t);h.src=TI('walk');h.classList.remove('hop')},1100)},700)},350)}
  }
  // A14 «Лук»: выстрел = шаг-выбор; верный ответ знает только сервер (/api/answer). Промах честный: мишень «мимо»,
  // подсказка до следующего выстрела. A12: Тьютор с луком целится, радуется попаданию, при промахе даёт подсказку.
  const confetti=()=>`<div class="lv-confw" aria-hidden="true">${Array.from({length:18},(_,i)=>`<i class="lv-conf" style="left:${i*23%100}%;background:${['#c9a24a','#14213d','#b3261e','#8fc97f'][i%4]};animation-delay:${i%6*.4}s"></i>`).join('')}</div>`; // как в закрытой v2
  // Стрела от лука Тьютора, как в макете тира 06.12 (решение Светланы). Итог выстрела уже от сервера (экран нарисован с ним),
  // стрела только показывает выстрел. Попадание: стрела остаётся в мишени (lv-stuck), мишень вздрагивает, вспышка и искры, звук hit.
  // Промах: стрела проходит мимо кольца и тает за краем сцены, надпись «мимо», звук miss. Без движения по настройке системы — только звук
  // Светлана 08.12: анимация игры (стрела, промах, искры, конфетти, прыжки Тьютора) — всегда, и при «Уменьшении движения»
  // на телефоне: в Telegram на её iPhone тир стоял без стрелы и конфетти. Это ответ игры на действие человека, не украшение
  // попадание в выстреле со звуком (Светлана 12.12): после удара ещё раз звучит верный ответ — звук мишени или слово из вопроса
  function lukEcho(s,t){const v=s&&s.say&&((s.say.options||[])[+t.dataset.shot]||s.say.q);if(v)setTimeout(()=>{if(S.view==='luk')voice(v,v.text,undefined,'',v.lang)},550)}
  function lukShoot(s){const sc=root.querySelector('.lv-targets'),t=sc&&sc.querySelector('.lv-target.fly'),a=sc&&sc.querySelector('.lv-arrow'),b=sc&&sc.querySelector('.lv-archer');
    if(!t)return;const miss=t.classList.contains('miss'),ring=t.querySelector('.ring'),st=ring&&ring.querySelector('.lv-stuck');
    if(!a||!b||!ring||!a.animate){if(st)st.classList.add('in');SND(miss?'miss':'hit');if(!miss)lukEcho(s,t);return}
    const r=sc.getBoundingClientRect(),q=b.getBoundingClientRect(),g=ring.getBoundingClientRect(),x0=q.left-r.left+q.width*.82,y0=q.top-r.top+q.height*.42,
      x=g.left-r.left+g.width/2,y=g.top-r.top+g.height/2,gw=g.width,at=(px,py,an)=>`translate(${px}px,${py}px) rotate(${an}rad)`;
    if(!miss){const an=Math.atan2(y-y0,x-x0),L=59;
      const f=a.animate([{transform:at(x0,y0,an),opacity:1},{transform:at(x-L*Math.cos(an),y-L*Math.sin(an),an),opacity:1}],{duration:480,easing:'cubic-bezier(.2,.6,.3,1)',fill:'forwards'});
      f.onfinish=()=>{f.cancel();if(!sc.isConnected)return;if(st){st.style.transform=`rotate(${an}rad)`;st.classList.add('in')}
        ring.classList.remove('lv-wob');void ring.offsetWidth;ring.classList.add('lv-wob');
        const fl=document.createElement('i');fl.className='lv-flash';ring.appendChild(fl);setTimeout(()=>fl.remove(),500);
        for(let k=0;k<10;k++){const sp=document.createElement('i');sp.className='lv-spark';sp.style.setProperty('--r',(k*36+8)+'deg');ring.appendChild(sp);setTimeout(()=>sp.remove(),700)}
        SND('hit');lukEcho(s,t)};
      return}
    // промах (Светлана 07.12): стрела летит из лука мимо мишени (сбоку и выше кольца, как в закрытой версии) и улетает за край сцены,
    // медленно и ровно, не тая: человек видит весь полёт. Скорость постоянная; «мимо» и звук — когда стрела поравнялась с мишенью
    const dx=gw*.95,tx=x+dx<r.width-12?x+dx:x-dx,ty=y-gw*.6,an=Math.atan2(ty-y0,tx-x0),L=59,d1=Math.hypot(tx-x0,ty-y0),
      far=d1+Math.hypot(r.width,r.height)*.5,MS=far/.25,pass=Math.round(d1/far*MS);
    const f=a.animate([{transform:at(x0,y0,an),opacity:1},{transform:at(x0+(far-L)*Math.cos(an),y0+(far-L)*Math.sin(an),an),opacity:1}],{duration:MS,easing:'linear',fill:'forwards'});
    f.onfinish=()=>f.cancel();
    setTimeout(()=>{if(!sc.isConnected)return;SND('miss');const m=document.createElement('span'),c=t.getBoundingClientRect(),cl=c.left-r.left,ct=c.top-r.top;
      m.className='lv-mimo';m.textContent=T.lukMissTag;m.style.maxWidth=c.width+'px';sc.appendChild(m);const mw=m.offsetWidth,mh=m.offsetHeight;
      m.style.left=Math.max(cl,Math.min(x-mw/2,cl+c.width-mw))+'px';m.style.top=Math.max(ct,g.top-r.top-mh-2)+'px';setTimeout(()=>m.remove(),1400)},pass)}
  function showLuk(toTop){
    const L=S.lesson,ls=levels(),lv=ls[lvOf(ls,S.idx)],shots=lvSteps(lv),n=shots.length,k=lv.idx.indexOf(S.idx),s=L.steps[S.idx];
    S.view='luk';
    const top=`<div class="lv-head"><button type="button" class="btn plain" data-act="map" style="padding-left:0">${T.mapBack}</button>${prevBtn()}<div class="eyebrow">${esc(L.skill)}</div><h1>${esc(L.title)}</h1></div>`;
    const lvNo=lvNoOf(ls,ls.indexOf(lv));
    let body,shoot=null;
    if(S.lukSum){
      const hits=lukHits(lv),k3=lvStars(lv),li=ls.indexOf(lv),ss=stations(ls);
      // как в закрытой v2: Тьютор в прыжке, ✓ попадание с первого выстрела, 💡 с подсказкой; реплика о части видео (номер части из урока:
      // по порядку частей video.part); полоска «До медали урока» = доля пройденных этапов урока
      const ps=L.steps.filter(x=>x.answer_type==='video'&&partOf(x.video)),pk=isPartLv(ls[li-1])?ps.indexOf(L.steps[ls[li-1].idx[0]])+1:0;
      const say=pk?`<div class="lv-msg ai"><b>${tWho()}</b>${T.lukPart(pk,ps.length)} ${pk===ps.length?T.lukVidEnd:isPartLv(ls[li+1])?T.lukOn:T.lukLater}</div>`:'';
      const pct=Math.round(100*ss.filter(st=>st.lv.every(j=>lvPassed(ls[j]))).length/ss.length);
      const meter=`<div class="lv-meterh">${T.lukToMedal}</div><div class="lv-meter" role="progressbar" aria-label="${T.lukToMedal}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>`;
      body=`<section class="card lv-luksum">${confetti()}${k3?`<span class="lv-plus" aria-hidden="true">+${k3} ⭐</span>`:''}<div class="step-header"><span>${lvNo}</span></div><img class="lv-endpose" src="${TI('jump')}" alt="" aria-hidden="true"><h2>${T.lukDone}</h2>${starsHtml(k3)}<div class="lv-streak" aria-hidden="true">${shots.map(x=>`<i>${starsFor(x)===3?'✓':'💡'}</i>`).join('')}</div><p>${T.lukSum(hits,n)}</p>${hits<n?`<p class="small">${T.lukRetry(n-hits)}</p>`:''}${say}${meter}<div class="actions" style="justify-content:center">${(()=>{const nx=ls[ls.indexOf(lv)+1];return isPartLv(nx)&&(lvPassed(nx)||ls.indexOf(nx)===curLv(ls))?`<button type="button" class="btn primary" data-act="lwatch">${T.vWatchOn}</button><button type="button" class="btn plain" data-act="lend" data-map="1">${T.toMap}</button>`:`<button type="button" class="btn primary" data-act="lend">${T.next}</button>`})()}</div></section>`;
    }else{
      const res=S.result[s.id],hit=S.solved.has(s.id),done=passed(s),miss=S.miss[s.id]||new Set(),fly=S.lukAnim===s.id&&!!res,w=(S.reveal[s.id]||{}).why||s.why;shoot=fly?s:null;
      const prev=S.lastAttempt&&S.lastAttempt[s.id];if(!done&&!res&&prev&&prev.correct===false&&!S.hints[s.id]&&(s.hints||[]).length)S.hints[s.id]=1; // промах был в прошлый раз — подсказка снова на экране
      const dots=`<div class="lv-dots" aria-hidden="true">${shots.map((x,j)=>`<span class="${passed(x)?(starsFor(x)===3?'hit':'half'):''}${j===k?' now':''}"></span>`).join('')}</div>`;
      const targets=`<div class="lv-targets${done?' done':''}">${(s.options||[]).map((o,j)=>{
        const isHit=hit&&(res?res.answered===j:s.hit===j),isMiss=miss.has(j)&&!isHit; // пройден раньше — мишень попадания с сервера (s.hit, п. 18)
        return `<button type="button" class="lv-target${isHit?' hit':''}${fly&&res.answered===j?' fly':''}${isMiss?' miss':''}" data-shot="${j}"${isHit||isMiss?` aria-label="${esc(o)}, ${isHit?T.lukHitTag:T.lukMissTag}"`:''} ${done||isMiss||S.busy?'disabled':''}><span class="ring" aria-hidden="true">${isHit?'<i class="lv-stuck lv-arw"></i>':''}</span>${isHit&&fly&&starsFor(s)===3&&lukPlus(s)?'<span class="lv-plus" aria-hidden="true">+1 ⭐</span>':''}<span class="t">${esc(o)}</span></button>`}).join('')}<span class="lv-archerbox" style="grid-row:${Math.ceil((s.options||[]).length/2)+1}"><img class="lv-archer" src="${TI('bow')}" alt="" aria-hidden="true"><i class="lv-ashadow"></i></span><i class="lv-arrow lv-arw" aria-hidden="true"></i></div>`; // Тьютор с луком стоит на земле под мишенями (решение Светланы 06.12)
      const hs=s.hints||[],shown=S.hints[s.id]||0;
      const hl=hs.slice(0,shown).map(h=>`<p>💡 ${esc(h)}</p>`).join('');
      const hints=shown&&!res&&!done?`<div class="lv-hints">${hl}</div>`:''; // A12: промах — подсказка в реакции Тьютора; до выстрела — списком; после попадания старой подсказки нет (Эльвира 11.12, п. 14)
      const aim=!res&&!done?`<div class="lv-msgs"><div class="lv-msg ai"><b>${tWho()}</b>${k===0?T.lukHow:T.lukAim}</div></div>`:''; // Тьютор с луком уже стоит в сцене: здесь только его слова
      const fb=res&&res.correct!==null?`<div role="status">${reactHtml(s,res,res.correct===false?hl:'')}</div>`:res?`<div class="feedback${res.correct===true?'':res.correct===null?' neutral':' warn'}" role="status">${res.correct===false?esc(res.feedback||T.lukMiss):`${res.correct===true?T.lukHit+' ':''}${esc(res.feedback||'')}`}</div>`:done?`<div class="feedback" role="status">${T.lukHit}${w?` ${esc(w)}`:''}</div>`:''; // пройден раньше (другой сеанс) — без отметки мишени
      const last=nextShot(lv)===null;
      const pv=ls[ls.indexOf(lv)-1],rew=!done&&miss.size&&isPartLv(pv)?`<div class="actions"><button type="button" class="btn plain" data-act="lrew">${T.vRewatch}</button></div>`:'';
      const act=withBack(done?`<div class="actions"><button type="button" class="btn primary" data-act="lnext">${last?T.lukToSum:T.lukNext}</button></div>`:rew);
      const story=(S.idx===0&&L.story?`<section class="card" style="margin-bottom:14px"><div class="eyebrow">${T.story}</div><p class="lv-prompt" style="margin:8px 0 0">${esc(L.story)}</p></section>`:'')+(L.material?`<details class="small" style="margin:0 0 12px"><summary style="cursor:pointer">${T.theory}</summary><p class="lv-prompt" style="margin-top:8px">${esc(L.material)}</p></details>`:'');
      body=`${story}<section class="card"><div class="step-header"><span>${lvNo} · ${T.lukShot(k+1,n)}</span></div>${dots}<h2>${esc(s.title)}</h2><p class="lv-prompt${brik()?' lv-luq':''}">${pr(s.prompt,s)}</p>${lukSay(s)}${aim}${targets}${hints}${fb}${act}</section>`;
      S.lukAnim=null;
    }
    root.innerHTML=header()+top+body;
    back(true);
    if(toTop)window.scrollTo(0,0);
    if(shoot)lukShoot(shoot);
  }
  // Следующий выстрел: первый непройденный после текущего, иначе любой непройденный; серия уже пройдена — просто по порядку
  function nextShot(lv){const rest=lv.idx.filter(i=>!passed(S.lesson.steps[i])),k=lv.idx.indexOf(S.idx);
    const nx=rest.find(i=>i>S.idx);return nx!==undefined?nx:rest.length?rest[0]:k<lv.idx.length-1?lv.idx[k+1]:null}
  // Войти на уровень i (проверку «закрыт» делает вызывающий). play — сразу включить часть видео (нажатие участника, звук разрешён)
  // «‹ Предыдущий уровень» (решение Светланы 06.12): с уровня 2 и дальше — прошлый уровень карты в режиме повтора
  const prevSt=()=>{const ls=levels(),ss=stations(ls),k=stOfLv(ss,lvOf(ls,S.idx));return k>0?ss[k-1]:null};
  const prevBtn=()=>prevSt()?`<button type="button" class="btn plain" data-act="prevlv">${T.prevLv}</button>`:'';
  // Светлана 07.12: вернулся в уровень — видео показываем всегда, даже просмотренное; после него — тир с первого непройденного выстрела
  // видео уже просмотрено, а тир этапа не пройден — после конца части сразу тир, как в первый раз (без «Дальше →»)
  function lvlGo(i){const ls=levels(),ss=stations(ls),lv=ls[i];
      const st=ss[stOfLv(ss,i)],j=st?st.lv[0]:i;
      if(j<i&&isVidLv(ls[j])){enterLvl(j);if(!lvPassed(lv))S.flow=true;return}
      enterLvl(i)}
  function enterLvl(i,play){const ls=levels(),lv=ls[i];if(!lv)return;
    stopMap();S.helpOpen=null;S.entered={lvl:i,was:lvPassed(lv)};S.lukSum=false;S.flow=!!play||!lvPassed(lv);
    if(lv.luk){const j=lv.idx.find(k=>!passed(S.lesson.steps[k]));S.idx=j===undefined?lv.idx[0]:j;showLuk(true);return} // продолжаем с первого непройденного выстрела
    S.idx=lv.idx[0];S.partDone=null;lesson(true);
    if(play){const v=root.querySelector('video[data-to]');if(v)playPart(v)}}
  // п. 5б генпрогона: «Смотреть дальше» запускает следующую часть всегда. Браузер не дал звук без касания — играем без звука
  // (звук включается значком в плеере); ролик ещё грузится и встал — запускаем, когда можно играть, если участник сам не нажал паузу
  function playPart(v){const go=()=>v.play().catch(e=>{if(e&&e.name==='NotAllowedError'&&!v.muted){v.muted=true;go()}});
    let own=false;const mine=()=>{own=true};v.addEventListener('pause',mine,{once:true});go();
    v.addEventListener('canplay',()=>{v.removeEventListener('pause',mine);if(!own&&v.paused&&v.isConnected)go()},{once:true})}
  // A13: следующий уровень открыт (текущий или пройденный) — сразу на него, без карты; иначе как обычно
  function nextLvl(play){const ls=levels(),li=lvOf(ls,S.idx),nx=li+1;
    if(li>=0&&nx<ls.length&&lvPassed(ls[li])&&(lvPassed(ls[nx])||nx===curLv(ls)))enterLvl(nx,play);else leaveLevel()}
  // уровень-часть видео сразу перед уровнем i (для «Смотреть дальше» и «Пересмотреть часть»)
  const isVidLv=lv=>!!lv&&!lv.luk&&S.lesson.steps[lv.idx[0]].answer_type==='video';
  const isPartLv=lv=>!!lv&&!lv.luk&&partOf(S.lesson.steps[lv.idx[0]].video)!==null&&S.lesson.steps[lv.idx[0]].answer_type==='video';
  // Конец части: один раз за просмотр. Не отмечена — отмечаем «посмотрел»; отмечена (пересмотр) — сразу к вопросам
  async function partEnd(s,tries=0){
    if(S.partDone===s.id||S.view!=='step'||!S.lesson||S.lesson.steps[S.idx]!==s)return; // участник уже ушёл с этой части
    if(S.busy){if(tries<20)setTimeout(()=>partEnd(s,tries+1),400);return} // идёт другой запрос — дождаться, а не потерять конец части
    S.partDone=s.id;
    if(!S.solved.has(s.id)){const b=root.querySelector('[data-act="check"]');if(!b||b.disabled)return;S.autoMark[s.id]=true;await check(s,b)}
    if(!S.game||!S.flow||!S.solved.has(s.id)||S.view!=='step'||S.lesson.steps[S.idx]!==s)return; // пересмотр с карты — без прыжка к вопросам
    setTimeout(()=>{if(S.view==='step'&&S.lesson&&S.lesson.steps[S.idx]===s)nextLvl(false)},700)}
  // Выйти с уровня: пройден впервые — «прыжок» на карте; последний уровень впервые — итог урока
  // toMap — кнопка «К карте»: всегда на карту, даже внутри этапа
  function leaveLevel(toMap){
    const ls=levels(),li=lvOf(ls,S.idx),was=S.entered&&S.entered.lvl===li&&S.entered.was;S.entered=null;S.lukSum=false;
    if(li>=0&&lvPassed(ls[li])){const ss=stations(ls),nx=li+1;
      // этап не закончен — следующий его уровень, без карты (и при повторном проходе пройденного этапа)
      if(!toMap&&nx<ls.length&&stOfLv(ss,nx)===stOfLv(ss,li)&&(lvPassed(ls[nx])||nx===curLv(ls))){enterLvl(nx);return}
      if(!was)S.justDone=li}
    const fin=!was&&curLv(ls)>=ls.length;if(!was&&li>=0&&lvPassed(ls[li]))SND(fin?'medal':'step'); // звук: уровень пройден впервые, урок — медаль
    fin?end():showMap(true);
  }

  // Перерисовка шага с видео не должна перезапускать ролик (вопрос тьютору, «Что значит», отметка «посмотрел»):
  // оставляем живой плеер на месте и заменяем всё вокруг него — iframe, вынутый из страницы, загрузился бы заново.
  // У предков [data-vbox] (.lv-video, section.card) переносим все атрибуты нового дерева, не только class.
  function keepPlayer(html){
    const old=root.querySelector('[data-vbox]');if(!old)return false;
    const tpl=document.createElement('template');tpl.innerHTML=html;
    const nw=[...tpl.content.querySelectorAll('[data-vbox]')].find(x=>x.dataset.vbox===old.dataset.vbox);if(!nw)return false;
    const depth=(x,top)=>{let d=0;while(x&&x!==top){x=x.parentNode;d++}return x===top?d:-1};
    if(depth(old,root)<0||depth(old,root)!==depth(nw,tpl.content))return false;
    let o=old,n=nw;
    for(;;){
      const op=o.parentNode,np=n.parentNode;
      while(o.previousSibling)o.previousSibling.remove();while(o.nextSibling)o.nextSibling.remove();
      while(n.previousSibling)op.insertBefore(n.previousSibling,op.firstChild);while(n.nextSibling)op.appendChild(n.nextSibling);
      if(op===root)return true;
      for(const a of [...op.attributes])if(!np.hasAttribute(a.name))op.removeAttribute(a.name);
      for(const a of [...np.attributes])if(op.getAttribute(a.name)!==a.value)op.setAttribute(a.name,a.value);
      o=op;n=np;
    }
  }
  // A13: часть общего ролика [с, по]. Файл (<video>) играет только её и сам встаёт в конце; YouTube режет сервер (start/end);
  // у других площадок в iframe управлять плеером нельзя — подпись «Смотрите с … до …» и отметка кнопкой.
  const partOf=v=>Array.isArray(v&&v.part)&&v.part.length===2&&v.part.every(x=>typeof x==='number'&&x>=0)&&v.part[0]<v.part[1]?v.part:null;
  const mmss=x=>{x=Math.floor(x);return `${Math.floor(x/60)}:${String(x%60).padStart(2,'0')}`};
  function partHead(s){const p=partOf(s.video);if(!p)return '';
    const ps=S.lesson.steps.filter(x=>x.answer_type==='video'&&partOf(x.video)),k=ps.indexOf(s)+1;
    return `<div class="small muted">🎬 ${T.vPart(k,ps.length)}</div>`}
  const partAttr=v=>{const p=partOf(v);return p?{frag:`#t=${p[0]},${p[1]}`,attr:` data-from="${p[0]}" data-to="${p[1]}"`}:{frag:'',attr:''}};
  function videoHtml(s){
    const v=s.video||{};
    if(v.kind==='tg')return tgVideoHtml(s,v); // E2a: видео загрузил автор курса (файл в Telegram)
    const url=/^https:\/\//.test(v.url||'')?v.url:'',src=/^https:\/\//.test(v.src||'')?v.src:'';
    if(!url&&!src)return `<div class="lv-video"><p class="small muted">🎬 ${T.vNone}</p></div>`;
    const out=url?`<button type="button" class="btn ${v.kind==='link'||!src?'primary':'plain lv-small'}" data-act="vout">${v.kind==='link'||!src?T.vOpen:T.vOut}</button>`:'';
    const pa=partAttr(v),p=partOf(v);
    const player=!src||v.kind==='link'?'':v.kind==='file'
      ?`<video controls playsinline preload="metadata"${pa.attr} src="${esc((pa.frag?src.split('#')[0]:src)+pa.frag)}"></video>`
      :`<div class="lv-frame"><iframe src="${esc(src)}" title="${esc(s.title)}" loading="lazy" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;
    const mins=p?partHead(s)+(v.kind==='file'&&player?`<div class="small muted">${T.vPartHow}</div>`:v.kind!=='youtube'?`<div class="small muted">${T.vRange(mmss(p[0]),mmss(p[1]))}</div>`:''):v.minutes?`<div class="small muted">🎬 ${esc(v.minutes)} ${T.min}</div>`:'';
    // плеер — отдельным блоком с ключом урок/шаг/ссылка: его не трогает перерисовка (keepPlayer)
    const box=player?`<div data-vbox="${esc(S.lesson.id+'|'+s.id+'|'+src)}">${player}</div>`:'';
    const tr=v.transcript?`<details class="lv-tr" data-tr="${esc(s.id)}"${S.trOpen[s.id]?' open':''}><summary>${T.vText}</summary><p class="small lv-prompt">${esc(v.transcript)}</p></details>`:'';
    return `<div class="lv-video">${mins}${box}${out}</div>${tr}`;
  }
  // Файл до 20 МБ — плеер по подписанной ссылке на наш адрес (/api/lesson-file); больше — бот пришлёт в чат
  const ownSrc=x=>typeof x==='string'&&/^\/api\/lesson-file\?[\w=&%.-]+$/.test(x)?x:'';
  function tgVideoHtml(s,v){
    const src=ownSrc(v.src),p=partOf(v),pa=partAttr(v);
    const mins=p?partHead(s)+`<div class="small muted">${src?T.vPartHow:T.vRange(mmss(p[0]),mmss(p[1]))}</div>`:v.minutes?`<div class="small muted">🎬 ${esc(v.minutes)} ${T.min}</div>`:'';
    const tr=v.transcript?`<details class="lv-tr" data-tr="${esc(s.id)}"${S.trOpen[s.id]?' open':''}><summary>${T.vText}</summary><p class="small lv-prompt">${esc(v.transcript)}</p></details>`:'';
    const body=src?`<div data-vbox="${esc(S.lesson.id+'|'+s.id+'|'+src.split('&s=')[0])}"><video controls playsinline preload="metadata" controlslist="nodownload" disablepictureinpicture${pa.attr} src="${esc(src+pa.frag)}"></video></div>`
      :`<p class="small" style="margin:8px 0">${T.vChatNote}</p><button type="button" class="btn primary" data-act="fsend" data-file="${esc(v.file||'')}">${T.vChat}</button>`;
    return `<div class="lv-video">${mins}${body}</div>${tr}`;
  }
  // Материалы урока для участников (тетрадь, файлы): открыть по ссылке или прислать в чат
  // Колледж: только файлы, как раньше. Эксперт (страница 1 урока, план 07.12): первой строкой «📓 Моя тетрадь» — открывает
  // экран «Награды» с тетрадью курса, «‹ Назад» оттуда — снова к карте урока; пояснения у тетради и у файлов — по ▸
  // (пояснение к файлу пишет автор курса в кабинете, миграция 020)
  function matsHtml(){
    const fs=Array.isArray(S.lesson&&S.lesson.files)?S.lesson.files:[];if(!S.game&&!fs.length)return '';
    const ic={video:'🎬',audio:'🎧',photo:'🖼',document:'📄',link:'🎁'};
    const btn=f=>{if(f.kind==='link')return /^https:\/\//.test(f.url||'')?`<button type="button" class="btn secondary lv-small" data-act="lopen" data-url="${esc(f.url)}">${T.matOpen}</button>`:'';const src=ownSrc(f.src);return src?`<a class="btn secondary lv-small" href="${esc(src)}" target="_blank" rel="noopener" data-act="fopen">${T.matOpen}</a>`:`<button type="button" class="btn secondary lv-small" data-act="fsend" data-file="${esc(f.id)}">${T.matChat}</button>`};
    const nm=f=>`<span aria-hidden="true">${ic[f.kind]||'📄'}</span> ${esc(f.title)}`;
    const row=f=>S.game&&typeof f.note==='string'&&f.note.trim()
      ?`<div class="lv-mat"><details class="grow lv-matd"><summary>${nm(f)}</summary><p>${esc(f.note.trim())}</p></details>${btn(f)}</div>`
      :`<div class="lv-mat"><span aria-hidden="true">${ic[f.kind]||'📄'}</span><span class="grow">${esc(f.title)}</span>${btn(f)}</div>`;
    const files=fs.length?`<div class="lv-mats">${fs.map(row).join('')}</div>`:'';
    if(!S.game)return `<section class="card" style="margin-bottom:12px"><b>${T.mats}</b>${files}</section>`;
    // «Пока здесь пусто»: в этом уроке ответов нет и ни один урок курса, кроме этого, не пройден
    const empty=!nbItems().length&&!(Array.isArray(S.passes)&&S.passes.length)&&!S.list.some(l=>l.subject===S.lesson.subject&&l.id!==S.lesson.id&&isDone(l));
    const nb=`<div class="lv-mynb"><details><summary>${T.nbTitle}</summary><p>${chr()?T.myNbAbout.replace('Тьютор',tWho()):T.myNbAbout}${empty?` ${T.myNbEmpty}`:''}</p></details><button type="button" class="lv-mynbgo" data-act="mynb">${T.matOpen}</button></div>`;
    return `<section class="card lv-matsx"><b class="mh">${T.mats}</b>${nb}${fs.length?`<p class="small lv-matsh">${T.matsHint}</p>${files}`:''}</section>`;
  }
  async function sendFile(b){
    const id=b.dataset.file;if(!id||!S.lesson)return;b.disabled=true;
    const isVideo=S.lesson.steps.some(x=>x.video&&x.video.file===id);
    const r=await api('/api/lesson-file/send',{method:'POST',body:JSON.stringify({lesson_id:S.lesson.id,file_id:id,lang})}).catch(()=>null);
    b.disabled=false;
    if(!r){say(T.fail);return}
    if(!r.ok){say(srvMsg(r));return}
    say(isVideo?T.vSent:T.matSent);
  }
  function openOut(s){
    const u=s&&s.video&&s.video.url;if(!u||!/^https:\/\//.test(u))return;
    try{if(tg.openLink){tg.openLink(u);return}}catch(e){}
    window.open(u,'_blank','noopener');
  }

  // Кнопка «Назад» Telegram: из урока и итога — к списку (иначе Android закрывает приложение)
  let backOn=false;
  function back(on){const bb=tg.BackButton;if(!bb)return;if(on&&!backOn){bb.onClick(onBack);backOn=true}on?bb.show():bb.hide()}
  function onBack(){
    if(S.view==='xh'&&S.xh){const f=S.xh.from;S.xh=null;if(f==='map')showMap(true);else end();return} // урок «сложнее всего» — туда, откуда пришли
    if(S.game&&S.lesson&&(S.view==='step'||S.view==='luk'||S.view==='end')){S.helpOpen=null;showMap(true);return} // из уровня и с итога — на карту урока
    if(S.view==='awards'&&S.awFrom){awBack();return}
    if(S.lesson||S.view==='awards'||root.querySelector('.lv-end')){S.helpOpen=null;reloadList()}}

  // ── A12: Тьютор в уроке у эксперта (S.game) — позы и реакции, как в тестовой версии; в колледже — как раньше (значок) ──
  // Картинки — app/img/tutor (наш персонаж). Подпись «Тьютор» в пузыре; поза — украшение (alt пустой, текст в пузыре).
  // Персонаж курса (эксперт, subjects.character, миграция 022): своё имя в пузыре, свои картинки поз из папки img
  // (те же имена файлов), своё приветствие. Нет — Тьютор.
  function chr(){const c=(S.lesson&&S.lesson.character)||((S.list||[]).find(l=>l.subject===S.subject&&l.character)||{}).character;
    return c&&typeof c.name==='string'&&c.name.trim()&&typeof c.img==='string'&&CHR_IMG.test(c.img)?c:null}
  // папка картинок: путь своего сервера или https, только буквы, цифры и - _ . / (без кавычек, & и чужих схем)
  const CHR_IMG=/^(\/(?!\/)|https:\/\/[A-Za-z0-9.-]+\/)[A-Za-z0-9_\-./]*\/$/;
  function tWho(){const c=chr();return c?esc(c.name):T.tutor}
  const TI=n=>{const c=chr();return c?`${c.img}${n}.webp`:`img/tutor/${n}.webp`}; // c.img проверен CHR_IMG: экранировать нечего
  // в папке персонажа нет какой-то позы — вместо битой картинки та же поза Тьютора (ревью 11.12)
  document.addEventListener('error',e=>{const im=e.target,c=chr();if(!c||!im||im.tagName!=='IMG')return;const src=im.getAttribute('src')||'';
    if(src.startsWith(c.img)&&src.endsWith('.webp'))im.src='img/tutor/'+src.slice(c.img.length)},true);
  const tName=()=>S.game?tWho():`🧑‍🏫 ${T.tutor}`; // у эксперта без круглой «головы» avatar-80: её не узнавали (Эльвира 05.12); Тьютор целиком стоит у последнего ответа
  function tSay(pose,html,cls){return S.game?`<div class="lv-tsay${cls?' '+cls:''}">${pose?`<img class="lv-pose" src="${TI(pose)}" alt="" aria-hidden="true">`:''}<div class="lv-msg ai"><b>${tWho()}</b>${html}</div></div>`
    :`<div class="lv-msgs"><div class="lv-msg ai"><b>🧑‍🏫 ${T.tutor}</b>${html}</div></div>`}
  // Реакция на проверенный ответ: верно — радость (серия 3, 5, 7… — прыжок; текст сервера «Верно!» не повторяем),
  // промах — поза «подсказка», текст сервера (разбор типичной ошибки или «пока не так») и сразу подсказка урока
  function reactHtml(s,res,hintLines){
    if(res.correct===true){const ser=res.series||0,luk=s.game==='luk';
      const w=luk&&((S.reveal[s.id]||{}).why||s.why); // «Лук»: «В яблочко! +1 ⭐» только с первого выстрела (звезда засчитана) и «почему верно» из урока
      return tSay(ser>=3&&ser%2===1?'jump':'happy',`<strong>${luk?(starsFor(s)===3?(lukPlus(s)?T.lukBull:T.lukBullMax):T.lukHitLate):res.first?T.rOk:T.rOkLate}</strong>${ser>=2?`<span class="lv-ser">${T.rSeries(ser)}</span>`:''}${w?`<p>${pr(w,s)}</p>`:''}`,ser>=3&&ser%2===1?'jump':'')}
    return tSay('hint',`<strong>${esc(res.feedback||(s.game==='luk'?T.lukMiss:T.rMiss))}</strong>${res.parts?` ${T.partsBad}`:''}${hintLines}`,'miss')}
  // Серия верных с первой попытки (в этом заходе в урок): не с первой — серия с нуля; промах — ещё и сразу первая подсказка
  // (не в самостоятельной). Просмотр видео — не ответ: ни серии, ни реакции.
  function gameMark(s,res,fresh){if(!S.game||res.correct===null||s.answer_type==='video')return;
    res.first=res.correct===true&&fresh;
    if(res.first)res.series=S.series=(S.series||0)+1;else res.series=S.series=0;
    if(res.correct===false&&!s.independent&&!S.hints[s.id]&&(s.hints||[]).length)S.hints[s.id]=1}
  // ── Курс чтения: шаг read — «Прочитайте вслух» / «Самодиктант». Серия карточек внутри шага со счётчиком
  // «2 из 6»; «Ошибся» — слово возвращается в конце серии; запись своего голоса для сравнения с образцом.
  // Звук — голос браузера (en-GB, медленно) как заглушка до записей диктора.
  const R={first:b=>`Сначала прочитайте сами, потом нажмите «${b?R.listenBrik:R.listen}» и отметьте, верно ли прочитали.`,of:(k,n,m)=>`${m==='letters'?'Звук':m==='phrase'?'Фраза':'Слово'} ${k} из ${n}`,retry:'Ещё раз: то, что не получилось',listen:'▶ Послушать',listenBrik:'▶ Послушать Брика',ok:'✓ Прочитал(а) верно',miss:'✗ Ошибся',show:'Показать ответ',
    secret:'секретное слово: без перевода, читаем по звукам',again:m=>m==='letters'?'Повторите звук ещё раз вслух, медленно. Этот звук я верну в конце серии.':m==='phrase'?'Прочитайте фразу ещё раз вслух, медленно, слово за словом.':'Прочитайте ещё раз вслух, медленно, по звукам. Это слово я верну в конце серии.',
    rec:'Записать себя',recAgain:'Ещё раз',recing:n=>`Говорите: ${n}`,mine:'▶ Послушать себя',cmp:'Сравните на слух: Брик и вы.',
    after:b=>`Теперь нажмите «${b?R.listenBrik:R.listen}» и сравните. Потом отметьте, верно ли прочитали.`,noMic:'Микрофон недоступен: проверьте разрешение.',noMicDesk:'В Telegram на компьютере микрофон не работает. Откройте курс в Telegram на телефоне или в Telegram Web в браузере.',
    tapSay:m=>`Нажмите на ${m==='letters'&&brik()?'кирпичик':m==='phrase'?'фразу':m==='letters'?'звук':'слово'}, чтобы послушать.`,redo:'↻ Пройти шаг ещё раз',noVoice:'Звук недоступен в этом браузере.',
    saving:'Сохраняю…',saveFail:'Не получилось сохранить: нет связи.',saveAgain:'Сохранить ещё раз',clean:'Молодец, без ошибок',missN:n=>`Ошибок в серии: ${n}. Трудные слова отмечены, нажмите на слово, чтобы послушать ещё раз.`,
    dictDone:'Сверьте записи в тетради. Ошибки здесь не считаются: это тренировка руки и уха.',
    total:(m,n)=>`За тренировки Drill: ${m} ${plural(m,['ошибка','ошибки','ошибок'])} на ${n} словах.`,
    pauseGo:'⏱ Пауза 20 секунд',pauseLeft:n=>`Отдых… ${n} с`,pauseDone:'Готово! Внимание снова свежее.',
    hear:'Послушайте:',snd:n=>`▶ Звук ${n}`};
  const RD={};const rbIc=it=>it.secret?'★ ':it.pic?esc(it.pic)+' ':'';

  // Брик: большой оранжевый кубик-проводник по звукам (персонаж курса, поле урока brik). Не объясняет: ртом показывает звук.
  const KM={rest:'<path d="M15 40q8 6 16 0" stroke="#2b1d12" stroke-width="2.6" fill="none" stroke-linecap="round"/>',
    s:'<rect x="13" y="37" width="20" height="7" rx="3.5" fill="#2b1d12"/><rect x="15" y="38.3" width="16" height="2.2" fill="#fff"/><rect x="15" y="41.3" width="16" height="1.6" fill="#fff"/>',
    a:'<ellipse cx="23" cy="41" rx="9" ry="8" fill="#2b1d12"/><ellipse cx="23" cy="45" rx="5" ry="2.6" fill="#e86a7a"/>',
    t:'<ellipse cx="23" cy="41" rx="7" ry="4" fill="#2b1d12"/><ellipse cx="23" cy="38.6" rx="3.2" ry="1.6" fill="#e86a7a"/>',
    p:'<circle cx="23" cy="41" r="3.4" fill="#2b1d12"/>',o:'<ellipse cx="23" cy="41" rx="5" ry="6" fill="#2b1d12"/>',happy:'<path d="M14 38q9 10 18 0z" fill="#2b1d12"/>'};
  const kmOf=c=>c==='*'?'a':c==='!'?'happy':c==='s'?'s':'aei'.includes(c)?'a':'ou'.includes(c)?'o':'pbm'.includes(c)?'p':'t';
  const kubSvg=(sz,cls)=>`<svg class="rd-kub${cls?' '+cls:''}" width="${sz}" height="${sz}" viewBox="0 0 60 60" aria-hidden="true"><path d="M8 16 22 6h30L38 16z" fill="#ffb06b"/><path d="M38 16 52 6v38L38 54z" fill="#c95a06"/><rect x="8" y="16" width="30" height="38" rx="3" fill="#ff7a1a"/><circle cx="17" cy="28" r="3.4" fill="#2b1d12"/><circle cx="29" cy="28" r="3.4" fill="#2b1d12"/><circle cx="18" cy="27" r="1.1" fill="#fff"/><circle cx="30" cy="27" r="1.1" fill="#fff"/><g class="rd-km">${KM.rest}</g><g class="rd-kair" style="opacity:0"><path d="M44 38h10M44 42h13M44 46h9" stroke="#9aa3b8" stroke-width="1.8" stroke-linecap="round"/></g></svg>`;
  // рот персонажа в знакомстве: его звук из одной буквы (it.say) — этот звук, иначе общая анимация; одинаково при первом показе и на пройденном шаге (Эльвира 12.12)
  const meetMouth=it=>it.say&&it.say.length===1?[it.say]:['!','a','t','*','!'];
  function kubMouth(seq,sel){setTimeout(()=>{const v=document.querySelector(sel||'.rd-kub:not(.mini)');if(!v)return;const m=v.querySelector('.rd-km'),air=v.querySelector('.rd-kair');
    seq.forEach((c,i)=>setTimeout(()=>{m.innerHTML=KM[kmOf(c)];air.style.opacity=c==='s'?1:0},i*450));setTimeout(()=>{m.innerHTML=KM.rest;air.style.opacity=0},seq.length*450+900)},30)}
  const cubeCls=c=>'aeiou'.includes(c)?'v':'c';
  // курс с Бриком: английское в задании и пояснении выделяем шрифтом кирпичиков и синим (Светлана 12.12: «звук а нужно выделить»);
  // то, что персонаж прочитал неверно (поле шага wrong), — красным, чтобы разница была видна сразу: верное синим, ошибка красным
  const enMark=(t,bad)=>esc(t).replace(/(^|[^A-Za-z&#0-9])([A-Za-z]+)(?![A-Za-z])/g,(m,p,w)=>`${p}<span class="lv-en${(bad||[]).includes(w)?' bad':''}">${w}</span>`);
  const pr=(t,s)=>brik()?enMark(t,s&&Array.isArray(s.wrong)?s.wrong:null):esc(t);
  const MIC='<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="2" width="8" height="13" rx="4" fill="currentColor"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
  // Брик (кубик-проводник со ртом) — только в уроке с полем brik: true; знакомство с ним (mode meet) — всегда с ним
  const brik=()=>!!(S.lesson&&S.lesson.brik===true),kubw=sz=>brik()?`<div class="rd-kubw">${kubSvg(sz)}</div>`:'';
  // Дом из кубиков на карте курса (вариант 3, выбор Светланы 08.12): звуки урока — фундамент, каждое слово — этаж.
  // Звуки и слова — из поля урока house {sounds, words, say?} (say — как произносить звук, например s → «sss»); нет ни у одного урока — дома нет.
  function houseHtml(all,st){const fl=all.filter(l=>l.house&&typeof l.house.sounds==='string'&&Array.isArray(l.house.words));if(!S.game||!fl.length)return '';
    const HSND=S.hsnd=Object.assign({},...fl.map(l=>l.house.say&&typeof l.house.say==='object'?l.house.say:{}));
    const cb=(c,k)=>`<button type="button" class="rd-cube ${k||cubeCls(c)}" data-act="hss" data-c="${esc(c)}" ${k==='o'?' disabled':''}>${esc(c)}</button>`;
    let rows='';
    for(let i=fl.length-1;i>=0;i--){const l=fl[i],f={t:shortOf(l),sn:l.house.sounds,w:l.house.words.map(String)},c=st(l),on=c==='done'||c==='now';
      if(!on){rows+=`<div class="hs-row">${[...f.sn].map(x=>cb(x,'o')).join('')}<span class="hs-lb">${esc(f.t)}</span></div>`;continue}
      rows+=(c==='done'?[...f.w].reverse().map(w=>`<div class="hs-row"><button type="button" class="hs-w" data-act="hsw" data-t="${esc(w)}">${[...w].map(x=>`<span class="rd-cube ${cubeCls(x)}">${esc(x)}</span>`).join('')}</button></div>`).join(''):'') // этажи — только у пройденного урока (Эльвира 11.12, п. 3)
        +`<div class="hs-row hs-base">${[...f.sn].map(x=>cb(x)).join('')}<span class="hs-lb">${esc(f.t)}</span></div>`}
    return `<section class="hs"><div class="hs-k">Дом из кирпичиков</div><p class="hs-p">Звуки урока лежат в фундаменте, а каждое прочитанное слово добавляет этаж. Нажмите на кирпичик или слово, чтобы послушать.</p>`
      +`<div class="hs-house"><svg class="hs-roof" width="150" height="40" viewBox="0 0 120 34" aria-hidden="true"><path d="M4 32L60 3l56 29z" fill="none" stroke="#9aa3b8" stroke-width="1.5" stroke-dasharray="4 3"/></svg>${rows}</div></section>`}
  // Сундучок (курс с Бриком, решение Светланы 11.12): каждый выученный звук-кубик ложится в сундучок, из него достаём кубики, когда читаем слова.
  // Звуки урока — из поля house.sounds (то же, что фундамент дома). На медали новые кубики падают в сундучок; в «Собери на слух» и «Собери слово» кубики внизу лежат в открытом сундучке.
  const CH={add:a=>`${a.length===1?'Новый звук':'Новые звуки'}: ${a.join(', ')}`};
  // Сундучок с сокровищами, объёмный, в проекции кубиков (передняя стенка, правая боковая, полукруглая крышка с торцом); открытый — крышка откинута назад, изнутри золотой свет. Кубики внутри не видны.
  const CHG='<defs><linearGradient id="chxw" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a35a26"/><stop offset="1" stop-color="#5c2b0c"/></linearGradient><linearGradient id="chxg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe08a"/><stop offset=".55" stop-color="#e0a72e"/><stop offset="1" stop-color="#a8730f"/></linearGradient><radialGradient id="chxl" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff6c8"/><stop offset=".5" stop-color="#ffd24d" stop-opacity=".8"/><stop offset="1" stop-color="#ffb300" stop-opacity="0"/></radialGradient></defs>';
  const CH_OPEN='<g class="ch-o"><polygon points="38,70 188,70 196,14 46,14" fill="#4a2108" stroke="url(#chxg)" stroke-width="4" stroke-linejoin="round"/><polygon points="54,64 180,64 185,22 58,22" fill="#3a1905"/><polygon points="188.0,70.0 199.9,66.0 204.5,62.0 207.8,58.0 210.2,54.0 211.9,50.0 213.2,46.0 214.0,42.0 214.3,38.0 214.2,34.0 213.6,30.0 212.3,26.0 210.3,22.0 206.8,18.0 196.0,14.0" fill="#5a2a0b"/><polygon points="14,86 164,86 188,70 38,70" fill="#241003"/><ellipse cx="101" cy="76" rx="100" ry="34" fill="url(#chxl)"/><path d="M82 46l3 8 8 3-8 3-3 8-3-8-8-3 8-3zM134 34l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#fff8d6"/></g>';
  const CH_SHUT='<g class="ch-s"><polygon points="14.0,86.0 15.7,71.5 17.4,65.5 19.1,61.2 20.9,57.9 22.6,55.4 24.3,53.4 26.0,52.0 27.7,51.1 29.4,50.8 179.4,50.8 177.7,51.1 176.0,52.0 174.3,53.4 172.6,55.4 170.9,57.9 169.1,61.2 167.4,65.5 165.7,71.5 164.0,86.0" fill="url(#chxw)"/><polygon points="34.0,86.0 35.7,71.5 37.4,65.5 39.1,61.2 40.9,57.9 42.6,55.4 44.3,53.4 46.0,52.0 47.7,51.1 49.4,50.8 61.4,50.8 59.7,51.1 58.0,52.0 56.3,53.4 54.6,55.4 52.9,57.9 51.1,61.2 49.4,65.5 47.7,71.5 46.0,86.0" fill="url(#chxg)"/><polygon points="132.0,86.0 133.7,71.5 135.4,65.5 137.1,61.2 138.9,57.9 140.6,55.4 142.3,53.4 144.0,52.0 145.7,51.1 147.4,50.8 159.4,50.8 157.7,51.1 156.0,52.0 154.3,53.4 152.6,55.4 150.9,57.9 149.1,61.2 147.4,65.5 145.7,71.5 144.0,86.0" fill="url(#chxg)"/><polygon points="164.0,86.0 165.7,71.5 167.4,65.5 169.1,61.2 170.9,57.9 172.6,55.4 174.3,53.4 176.0,52.0 177.7,51.1 179.4,50.8 181.1,51.1 182.9,52.1 184.6,54.1 186.3,57.8 188.0,70.0" fill="#5a2a0b"/><polyline points="164.0,86.0 165.7,71.5 167.4,65.5 169.1,61.2 170.9,57.9 172.6,55.4 174.3,53.4 176.0,52.0 177.7,51.1 179.4,50.8 181.1,51.1 182.9,52.1 184.6,54.1 186.3,57.8 188.0,70.0" fill="none" stroke="url(#chxg)" stroke-width="3"/><path d="M30 74Q60 58 100 57" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="4" stroke-linecap="round"/></g>';
  const CH_BODY='<polygon points="164,86 188,70 188,130 164,146" fill="#4f2409"/><polygon points="170,82 176,78 176,138 170,142" fill="url(#chxg)" opacity=".9"/><rect x="14" y="86" width="150" height="60" fill="url(#chxw)"/><path d="M17 106h144M17 126h144" stroke="#3d1a05" stroke-opacity=".45" stroke-width="2"/><rect x="34" y="86" width="12" height="60" fill="url(#chxg)"/><rect x="132" y="86" width="12" height="60" fill="url(#chxg)"/><rect x="12" y="140" width="154" height="8" rx="3" fill="url(#chxg)"/><polygon points="166,140 190,124 190,132 166,148" fill="#a8730f"/><rect x="11" y="82" width="156" height="8" rx="3" fill="url(#chxg)"/><rect x="76" y="78" width="26" height="32" rx="6" fill="url(#chxg)" stroke="#9a6a0e" stroke-width="1.5"/><circle cx="89" cy="91" r="4.5" fill="#3a1a05"/><path d="M86.5 93h5l1.5 10h-8z" fill="#3a1a05"/>';
  const chestSvg=cls=>`<svg class="ch-svg${cls?' '+cls:''}" viewBox="0 0 220 170" aria-hidden="true">${CHG}${CH_OPEN}${CH_SHUT}${CH_BODY}</svg>`;
  // Звуки сундучка к этому уроку (решение Светланы 12.12: «изучил звук — и он в сундучок попал»). Звуки урока — house.sounds и звуки,
  // которые урок даёт прочитать по одному (letters в списке курса с сервера). old — звуки прошлых уроков курса по порядку списка, add — новые звуки урока
  const chSnd=l=>[...new Set([...(l.house&&typeof l.house.sounds==='string'?l.house.sounds:''),...(typeof l.letters==='string'?l.letters:'')])];
  function chestOf(L){if(!brik()||!L)return null; // house и letters есть у урока в списке курса (S.list), в самом уроке их нет
    const ls=(S.list||[]).filter(l=>l.subject===L.subject&&chSnd(l).length),k=ls.findIndex(l=>l.id===L.id);if(k<0)return null;
    const old=[...new Set(ls.slice(0,k).flatMap(chSnd))];return {old,add:chSnd(ls[k]).filter(c=>!old.includes(c))}}
  // звуки урока, прочитанные верно хотя бы раз (шаги read, режим letters): отметки на экране (и «верно» в повторном круге) и с сервера
  function chestOk(L){const m=new Set();for(const s of (L&&L.steps)||[])if(s.answer_type==='read'&&s.read&&s.read.mode==='letters'){
      const x=RD[s.id]||{},a=x.ok||[],g=x.got||new Set(),b=(S.rdOk&&S.rdOk[s.id])||[];
      s.read.items.forEach((it,j)=>{if((a[j]===true||g.has(j)||b[j]===true)&&/^[a-z]$/.test(it.text))m.add(it.text)})}
    return m}
  // что сейчас в сундучке: звуки прошлых уроков, выученные в этом уроке, а пройден урок — все его звуки; летящий кирпичик ещё не долетел
  const chFly=()=>S.chFly||(S.chFly=new Set());
  function chestNow(L){const c=chestOf(L);if(!c)return null;const m=chestOk(L),done=(L.steps||[]).length>0&&L.steps.every(passed);
    return [...c.old,...c.add.filter(x=>(done||m.has(x))&&!chFly().has(x))]}
  const CHT={title:'Сундучок',has:'Здесь звуки, которые вы уже прочитали верно. Нажмите на кирпичик, чтобы послушать.',empty:'Пока пусто. Прочитайте звук верно, и его кирпичик попадёт сюда.',close:'Закрыть',
    aria:n=>n?`Сундучок: ${n} ${n%10===1&&n%100!==11?'звук':n%10>=2&&n%10<=4&&(n%100<12||n%100>14)?'звука':'звуков'}`:'Сундучок: пусто'};
  // сундучок в шапке урока: закрытый, с числом звуков; нажать — лист со всеми кирпичиками
  function chestBtn(){const n=chestNow(S.lesson);return n?`<button type="button" class="lv-chb" data-act="chest" aria-label="${CHT.aria(n.length)}">${chestSvg()}<b>${n.length}</b></button>`:''}
  function chSay(c){for(const s of (S.lesson&&S.lesson.steps)||[]){const it=s.answer_type==='read'&&s.read&&s.read.mode==='letters'&&s.read.items.find(i=>i.text===c&&i.audio);if(it)return it}
    for(const l of S.list||[])if(l.house&&l.house.say&&typeof l.house.say==='object'&&l.house.say[c])return sndOf(l.house.say,c);return {say:c}}
  function chestSheet(){const n=chestNow(S.lesson);if(!n||document.getElementById('lv-sheet'))return;
    const w=document.createElement('div');w.id='lv-sheet';w.className='lv-sheetbg';
    w.innerHTML=`<div class="lv-sheet" role="dialog" aria-modal="true" aria-label="${CHT.title}"><div class="lv-sheetbar"></div><div class="lv-sheeth"><b>${CHT.title}</b><button type="button" class="lv-sheetx" data-x aria-label="${CHT.close}">×</button></div>`
      +`<div class="ch-tray ch-sheet">${chestSvg('open')}<div class="rb-tray">${n.map(c=>`<button type="button" class="rd-cube ${cubeCls(c)}" data-c="${esc(c)}">${esc(c)}</button>`).join('')}</div></div><p class="ch-p">${n.length?CHT.has:CHT.empty}</p>`
      +`<button type="button" class="btn secondary" data-x style="width:100%;margin-top:14px">${CHT.close}</button></div>`;
    const onKey=e=>{if(e.key==='Escape')close()},close=()=>{w.remove();document.removeEventListener('keydown',onKey)};
    w.addEventListener('click',e=>{const b=e.target.closest('[data-c]');if(b){const v=chSay(b.dataset.c);voice(v,v.say||v.text||b.dataset.c);return}if(e.target===w||e.target.closest('[data-x]'))close()});
    document.addEventListener('keydown',onKey);document.body.appendChild(w)}
  // первое «верно» на новом звуке урока: кирпичик с карточки летит в сундучок в шапке, сундучок подпрыгивает, число растёт
  const chestNew=(s,it)=>s.read.mode==='letters'&&/^[a-z]$/.test(it.text)&&(()=>{const c=chestOf(S.lesson),n=chestNow(S.lesson);return !!c&&c.add.includes(it.text)&&!n.includes(it.text)})();
  function chestFly(c,r){const land=()=>{chFly().delete(c);const b=root.querySelector('.lv-chb');if(!b)return;const n=chestNow(S.lesson);
      b.querySelector('b').textContent=n.length;b.setAttribute('aria-label',CHT.aria(n.length));b.classList.remove('j');void b.offsetWidth;b.classList.add('j')};
    const b=root.querySelector('.lv-chb');if(!b||!r||!document.body.animate){land();return}const q=b.getBoundingClientRect();
    const e=document.createElement('span');e.className=`rd-cube ${cubeCls(c)} ch-fly`;e.textContent=c;e.setAttribute('aria-hidden','true');document.body.appendChild(e);
    const x0=r.left+r.width/2-22,y0=r.top+r.height/2-22,x1=q.left+q.width/2-22,y1=q.top+q.height/2-22;
    const an=e.animate([{transform:`translate(${x0}px,${y0}px)`},{transform:`translate(${(x0+x1)/2}px,${Math.min(y0,y1)-50}px) rotate(-14deg) scale(.85)`,offset:.55},{transform:`translate(${x1}px,${y1}px) rotate(6deg) scale(.3)`,opacity:.7}],{duration:950,easing:'ease-in-out',fill:'forwards'});
    an.onfinish=()=>{e.remove();land()}}
  // Медаль: сундучок открыт, в него по одному падают звуки урока, которые ещё не попали туда с первого «верно», и скрываются внутри;
  // после последнего крышка закрывается: звук, ни разу не прочитанный верно, тоже ложится сюда (Светлана 12.12: «да, кладём»). Подпись — все новые звуки урока
  function chestWinHtml(L){const c=chestOf(L);if(!c||!c.add.length)return '';const m=chestOk(L),f=c.add.filter(x=>!m.has(x)),t=i=>(0.6+i*0.45).toFixed(2),shut=(0.6+f.length*0.45+0.5).toFixed(2);
    const fall=f.map((x,i)=>`<span class="rd-cube ${cubeCls(x)} ch-in" style="--x:${(i%2?1:-1)*(8+i*3)}px;animation-delay:${t(i)}s">${esc(x)}</span>`).join('');
    return `<div class="ch-win"><div class="ch ch-anim" style="--shut:${shut}s"><div class="ch-fall">${fall}</div>${chestSvg()}</div><p class="ch-p">${esc(CH.add(c.add))}</p></div>`}
  // Кубики внизу «Собери на слух» и «Собери слово»; в курсе с Бриком их достаём из открытого сундучка (он стоит над кубиками)
  function trayHtml(ls){const t=(ls||[]).map(c=>`<button type="button" class="rd-cube ${cubeCls(c)}" data-act="rbadd" data-c="${esc(c)}">${esc(c)}</button>`).join('');
    return brik()?`<div class="ch-tray">${chestSvg('open')}<div class="rb-tray">${t}</div></div>`:`<div class="rb-tray">${t}</div>`}
  // «Собери на слух» (read.ear): Брик произносит её слово, человек собирает из кубиков, «Проверить». Подсказка уровнем — темпом речи,
  // три темпа, у каждого своя запись автора: hint 0 — audio_seg (по звукам медленно), 1 — audio_mid (быстрее), 2 — audio (слитно); нет записи — голос браузера в этом темпе. Картинка и перевод — только после верной сборки.
  // Засчитывается с первой попытки; после двух неверных — «Показать ответ».
  const EAR={play:'▶ Послушать слово',check:'✓ Проверить',show:'Показать ответ',rate:[.4,.6,.85],au:['audio_seg','audio_mid','audio'],
    right:it=>`<strong>Верно!</strong> ${rbIc(it)}<strong>${esc(it.text)}</strong>${it.secret?': секретное слово, перевода нет.':it.tr?`: ${esc(it.tr)}.`:'.'}`,
    wrong:'Не совсем. Послушайте ещё раз и проверьте каждый звук по порядку.',shown:it=>`Это слово <strong>${esc(it.text)}</strong>. Послушайте ещё раз и сравните со своими кирпичиками.`};
  function earHtml(s){const r=s.read,its=r.items,x=rdOf(s);x.w=x.w||[];x.tries=x.tries||0;
    const it=its[x.q[x.p]],done=x.st==='ok'||x.st==='shown';
    const cnt=`<div class="rd-cnt"><span>${R.of(x.p+1,its.length,'word')}</span></div>`;
    const slot=done?[...it.text].map(c=>`<span class="rd-cube ${cubeCls(c)}">${esc(c)}</span>`).join(''):x.w.length?x.w.map((c,i)=>`<button type="button" class="rd-cube ${cubeCls(c)}" data-act="rbdel" data-i="${i}">${esc(c)}</button>`).join(''):`<span class="rb-ph">${RB.ph}</span>`;
    const play=`<button type="button" class="btn secondary" data-act="rbplay">${EAR.play}</button>`;
    const acts=done?play+`<button type="button" class="btn primary" data-act="rbnext">${T.next}</button>`
      :play+(x.w.length?`<button type="button" class="btn primary" data-act="rbcheck">${EAR.check}</button>`:'');
    return (x.msg?tSay(x.msgPose||'listen',x.msg,x.msgPose==='hint'?'miss':''):tSay('listen',pr(s.prompt)))+cnt
      +`${kubw(104)}<div class="rb-slot${done?' joined':''}">${slot}</div>`
      +(done?'':trayHtml(r.letters)
        +`<div class="actions"><button type="button" class="btn plain" data-act="rbclr">${RB.clr}</button>${x.tries>=2?`<button type="button" class="btn plain" data-act="rbshow">${EAR.show}</button>`:''}</div>`)
      +`<div class="actions">${acts}</div>`}
  // hl (read.hl, тренировки с меняющимся звуком): меняющийся звук красный, остальные кубики тёмно-синие. 'first' | 'last'
  const cubes=(w,big,hl)=>{const a=[...w.replace(/\s/g,'')],h=hl==='first'?0:hl==='last'?a.length-1:-1;
    return a.map((c,i)=>`<span class="rd-cube ${h<0?cubeCls(c):i===h?'v':'c'}${big?' big':''}">${esc(c)}</span>`).join('')};
  // «Собери слово» (mode build): кубики выученных звуков внизу, ученик складывает слова; подсказки по уровню read.hint: 0 много, 1 средне, 2 мало
  const RB={ph:'Нажимайте кирпичики внизу: они встанут сюда',clr:'↺ Заново',read:'▶ Прочитать слово',cnt:(k,n)=>`Найдено слов: ${k} из ${n}`,enough:'Хватит, дальше',
    empty:'Сначала поставьте кирпичики: нажмите на звуки внизу.',again:'Это слово уже есть в списке. Попробуйте другое.',
    found:(it,all)=>`<strong>${it.secret?'Есть секретное слово!':'Есть слово!'}</strong> ${rbIc(it)}<strong>${esc(it.text)}</strong>${it.secret?': перевода нет, это тренировка':it.tr?`: ${esc(it.tr)}`:''}. ${all?'Вы нашли все слова!':'Ищем дальше.'}`,
    no:w=>`Слова «${esc(w)}» в английском нет, но вы прочитали его по звукам, а это тоже тренировка. Поменяйте кирпичики местами.`,
    sum:(k,n)=>`Вы собрали ${k} из ${n} слов. Нажмите на слово, чтобы послушать ещё раз.`,esum:(k,n)=>k===n?`Все ${n} слова собраны с первой попытки! Нажмите на слово, чтобы послушать ещё раз.`:`С первой попытки: ${k} из ${n}. Слова со значком ↻ послушайте ещё раз.`,hi:'▶ Послушать'};
  function buildHtml(s){const r=s.read,its=r.items,x=rdOf(s),h=r.hint||0;x.w=x.w||[];x.f=x.f||new Set();
    const hint=w=>{const n=w.length,sh=new Set();if(h===0){sh.add(0);if(n>=3)sh.add(n-1)}else if(h===1)sh.add(0);return [...w].map((c,i)=>sh.has(i)?`<b class="${cubeCls(c)==='v'?'rb-hv':''}">${esc(c)}</b>`:'_').join(' ')};
    const list=its.map((it,j)=>x.f.has(j)?`<button type="button" class="rd-chip" data-act="rdsay" data-j="${j}" data-t="${esc(it.say||it.text)}">${rbIc(it)}${esc(it.text)}${it.tr?` <small>${esc(it.tr)}</small>`:''}</button>`
      :`<span class="rb-empty">${h<2||it.secret?rbIc(it):''}${hint(it.text)}</span>`).join('');
    const slot=x.w.length?x.w.map((c,i)=>`<button type="button" class="rd-cube ${cubeCls(c)}" data-act="rbdel" data-i="${i}">${esc(c)}</button>`).join(''):`<span class="rb-ph">${RB.ph}</span>`;
    const all=x.f.size===its.length;
    return (x.msg?tSay(x.msgPose||'listen',x.msg,x.msgPose==='hint'?'miss':''):tSay('listen',pr(s.prompt)))
      +`${kubw(104)}<div class="rb-slot${x.joined?' joined':''}">${slot}</div>`
      +trayHtml(r.letters)
      +`<div class="actions"><button type="button" class="btn secondary" data-act="rbclr">${RB.clr}</button><button type="button" class="btn primary" data-act="rbread">${RB.read}</button></div>`
      +`<div class="rd-cnt"><span>${RB.cnt(x.f.size,its.length)}</span></div><div class="rd-chips">${list}</div>`
      +(x.f.size?`<div class="actions"><button type="button" class="btn ${all?'primary':'plain'}" data-act="rbdone">${all?T.next:RB.enough}</button></div>`:'')}
  // Знакомство с Бриком (mode meet): Тьютор представляет, Брик произносит свой звук (say: 'a', решение Светланы 10.12: без английских фраз не из методики)
  // Памятка автора курса (mode memo): текст автора дословно, списки «Делать / Не делать», кнопка «Понятно» (пункт 6 разбора, 10.12)
  const memoList=r=>{const li=a=>(a||[]).map(t=>`<li>${esc(t)}</li>`).join('');return `<div class="rd-memo"><b>Делать</b><ul>${li(r.do)}</ul><b class="no">Не делать</b><ul class="no">${li(r.dont)}</ul></div>`};
  function memoHtml(s){const r=s.read;
    return tSay('listen',pr(s.prompt))+memoList(r)
      +`<div class="actions"><button type="button" class="btn primary" data-act="rbdone">Понятно</button></div>`}
  function meetHtml(s){const it=s.read.items[0],x=rdOf(s);
    return tSay('listen',pr(s.prompt))+`<div class="rd-kubw">${kubSvg(150)}</div><div class="rb-meet">${s.read.name?`<b>${esc(s.read.name)}</b>`:''}<p>${esc(it.text)}</p></div>`
      +`<div class="actions"><button type="button" class="btn secondary" data-act="rdplay">${s.read.hear?esc(s.read.hear):RB.hi}</button>${x.heard?`<button type="button" class="btn primary" data-act="rbdone">${T.next}</button>`:''}</div>`}
  // отметки серии «Прочитал / Ошибся»: только что пройденная серия, иначе последняя записанная на сервере (read_ok урока) — переживают перезагрузку
  function rdMarks(s){const x=RD[s.id];if(x&&x.p>=x.q.length)return x.ok;const o=S.rdOk&&S.rdOk[s.id];
    return Array.isArray(o)&&o.length===s.read.items.length&&o.every(v=>typeof v==='boolean')?o:null}
  function rdOf(s){const n=s.read.items.length;return RD[s.id]=RD[s.id]||{q:[...Array(n).keys()],p:0,ok:Array(n).fill(null),heard:false,shown:false,miss:false,tr:false,rec:null,recing:false}}
  // Запись автора курса: audio — звук, слово слитно или фраза; audio_seg — слово по звукам (как файлы диктора *_seg).
  // Нет записи или она не играет — голос браузера (заглушка до записей; курс без записей людям не показываем, решение Светланы 11.12)
  let AU=null;
  // звук кубика или слово дома (read.sounds, house.say): строка — как произносить голосом браузера, объект — { say?, audio? }
  const sndOf=(m,k)=>{const v=m&&typeof m==='object'?m[k]:null;return v&&typeof v==='object'?v:{say:typeof v==='string'?v:''}};
  // f: 'seg' — по звукам, нет такой записи — слитно; 'audio_…' — ровно эта запись (темп «Собери на слух»), нет — голос браузера
  function voice(it,txt,rate,f,lang){const u=it&&(f==='seg'?typeof it.audio_seg==='string'&&it.audio_seg||it.audio:f?it[f]:it.audio);
    if(typeof u==='string'&&u){try{if(AU)AU.pause();window.speechSynthesis&&window.speechSynthesis.cancel();AU=new Audio(u);AU.play().catch(()=>speak(txt,lang,rate))}catch(e){speak(txt,lang,rate)}return}
    speak(txt,lang,rate)}
  function speak(t,lang,rate){try{const ss=window.speechSynthesis;if(!ss){say(R.noVoice);return}ss.cancel();const u=new SpeechSynthesisUtterance(t);u.lang=lang||'en-GB';u.rate=rate||.7;
    const vs=ss.getVoices(),v=vs.find(v=>v.lang===u.lang)||vs.find(v=>v.lang&&v.lang.slice(0,2)===u.lang.slice(0,2));if(v)u.voice=v;ss.speak(u)}catch(e){say(R.noVoice)}}
  function rdBig(r0,it,x){const r=it._mode?{mode:it._mode,hl:it._hl,fw:it._fw}:r0,dict=r.mode==='dict'; // урок «сложнее всего»: у карточки режим её шага
    if(dict&&!x.shown)return `<div class="rd-big rd-hidden" aria-label="?">${it.text.replace(/\s/g,'').split('').map(()=>'?').join(' ')}</div>`;
    if(r.mode==='letters')return `${kubw(110)}<div class="rd-big rd-cubes">${cubes(it.text,true)}</div>`;
    if(it.blend)return `${kubw(90)}<div class="rd-big rd-blend rd-cubes${x.heard?' joined':''}">${cubes(it.text,false,r.hl)}</div>`;
    if(r.mode==='word'&&!dict)return `<div class="rd-big rd-cubes joined">${cubes(it.text,false,r.hl)}</div>`;
    if(r.mode==='phrase'){const fw=(r.fw||[]).map(w=>String(w).toLowerCase()); // служебные слова фразы серым (a, the, is), строки фразы — с новой строки
      return `<div class="rd-big rd-phrase">${String(it.text).replace(/[A-Za-z]+|[^A-Za-z]+/g,t=>/^[A-Za-z]+$/.test(t)&&fw.includes(t.toLowerCase())?`<span class="rd-fw">${esc(t)}</span>`:esc(t)).replace(/\n/g,'<br>')}</div>`}
    return `<div class="rd-big">${esc(it.text)}</div>`}
  // Тренировки Drill (поле read.drill): под названием маленький Брик говорит «drill» по-английски, рядом перевод (Светлана 09.12)
  function readHtml(s){return (s.read.drill===true&&!S.solved.has(s.id)?`<div class="rd-drill">${brik()?kubSvg(40,'mini'):''}<button type="button" class="btn secondary" data-act="rddrill">▶ Drill</button><span>тренировка</span></div>`:'')+readHtml0(s)}
  function readHtml0(s){const r=s.read,its=r.items;
    if(S.solved.has(s.id)&&!(RD[s.id]&&RD[s.id].redo))return `<p class="lv-prompt">${pr(s.prompt,s)}</p>`+readSum(s);
    const x=rdOf(s);if(x.p>=x.q.length)return S.busy?`<p class="lv-prompt">${R.saving}</p>`:`<p class="lv-prompt">${R.saveFail}</p><div class="actions"><button type="button" class="btn primary" data-act="rdsave">${R.saveAgain}</button></div>`;
    if(r.mode==='build')return r.ear?earHtml(s):buildHtml(s);if(r.mode==='meet')return meetHtml(s);if(r.mode==='memo')return memoHtml(s);
    const i=x.q[x.p],it=its[i],retry=x.p>=its.length,dict=r.mode==='dict';
    // один пункт в шаге — счётчика «1 из 1» нет (Светлана 12.12: тавтология); строка повтора «Ещё раз…» остаётся
    const cnt=its.length<2&&!retry?'':`<div class="rd-cnt"><span>${retry?R.retry:R.of(x.p+1,its.length,it._mode||r.mode)}</span><span class="rd-dots" aria-hidden="true">${its.map((_,j)=>`<span class="${x.ok[j]===true?'hit':x.ok[j]===false?'half':''}${j===i?' now':''}"></span>`).join('')}</span></div>`;
    const tr=x.tr&&it.tr?`<div class="rd-tr">${it.pic?`<span class="rd-pic" aria-hidden="true">${esc(it.pic)}</span>`:''}${r.mode==='phrase'?esc(it.tr):`<b>${esc(it.text)}</b> — ${esc(it.tr)}`}</div>`:'';
    // записал себя, а образец ещё не слушал: кнопки отметки появятся только после него, поэтому «Послушать» выделяем
    // (прогон 13.12, замечание Эльвиры: на этом месте застревали). Те же карточки у звуков, слов, фраз и урока «сложнее всего»
    const toListen=!dict&&!x.miss&&!x.tr&&!!x.rec&&!x.heard;
    const listen=`<button type="button" class="btn ${toListen?'primary':'secondary'}" data-act="rdplay">${brik()?R.listenBrik:R.listen}</button>`,next=`<button type="button" class="btn primary" data-act="rdnext">${T.next}</button>`;
    // «Записать себя» (Светлана 12.12): большая оранжевая кнопка цвета кубика Брика с микрофоном, в одном ряду с «Послушать» и того же размера
    const recb=dict?'':`<button type="button" class="btn rd-recb${x.recing?' on':''}" data-act="rdrec" ${x.recing?'disabled':''}>${MIC}<span>${x.recing?R.recing(x.recLeft||3):x.rec?R.recAgain:R.rec}</span></button>`;
    let acts;
    if(x.tr)acts=recb+next;
    else if(x.miss)acts=listen+recb+next;
    else if(dict)acts=!x.heard?listen:!x.shown?listen+`<button type="button" class="btn primary" data-act="rdshow">${R.show}</button>`:next;
    else acts=listen+recb+(x.heard?`<button type="button" class="btn primary" data-act="rdok">${R.ok}</button><button type="button" class="btn secondary rd-missb" data-act="rdmiss">${R.miss}</button>`:'');
    const rec=!dict&&x.rec?`<div class="rd-rec"><button type="button" class="btn rd-mineb" data-act="rdmine">${R.mine}</button></div>`:'';
    // подсказка над кнопками: до записи «сначала сами»; записал, образец не слушал: послушать и отметить;
    // всё послушал, в уроке с Бриком: сравнить на слух
    const hint=x.noMic||(dict||x.miss||x.tr?'':toListen?R.after(brik()):x.rec&&brik()?R.cmp:!x.heard?R.first(brik()):'');
    return (x.p===0&&!x.heard?tSay('listen',pr(s.prompt)):`<p class="lv-prompt">${pr(s.prompt)}</p>`)+cnt
      +`<div class="rd-card">${it.secret?`<div class="rd-secret">★ ${R.secret}</div>`:''}${rdBig(r,it,x)}${it.cue?`<div class="rd-cue">${esc(it.cue)}</div>`:''}${tr}</div>`
      +(x.miss?tSay('hint',R.again(it._mode||r.mode),'miss'):'')+(hint?`<p class="rd-first">${hint}</p>`:'')+`<div class="actions rd-acts">${acts}</div>`+rec}
  // итог серии: трудные слова (нажать — послушать), у счётных шагов — сумма ошибок дриллов урока и совет повторить завтра (много ошибок — темп слишком быстрый)
  function readSum(s){const r=s.read,its=r.items,x=RD[s.id]||{},ok=rdMarks(s); // отметок нет (старый ответ без них) — только слова
    // звуки в курсе с Бриком — кирпичиками своего цвета (Светлана 12.12: «где здесь прослушать?»), трудный — с красной рамкой
    const cubes=brik()&&r.mode==='letters'&&its.every(it=>/^[a-z]$/.test(it.text));
    const chips=`<div class="rd-chips${cubes?' rd-sumc':''}">${its.map((it,j)=>cubes?`<button type="button" class="rd-cube ${cubeCls(it.text)}${ok&&ok[j]===false?' bad':''}" data-act="rdsay" data-j="${j}" data-t="${esc(it.say||it.text)}">${esc(it.text)}</button>`:`<button type="button" class="rd-chip${ok&&ok[j]===false?' bad':''}" data-act="rdsay" data-j="${j}" data-t="${esc(it.say||it.text.replace(/ /g,''))}">${esc(it.blend?it.text.replace(/ /g,''):it.text)}${it.tr?` <small>${esc(it.tr)}</small>`:''}</button>`).join('')}</div>`;
    // под итогом: как послушать (если ошибок нет: при ошибках это уже сказано в реплике) и повтор шага целиком
    const tap=`<p class="rd-first">${R.tapSay(r.mode)}</p>`,redo=`<div class="actions"><button type="button" class="btn secondary rd-redo" data-act="rdredo">${R.redo}</button></div>`;
    if(r.mode==='memo')return memoList(r)+(r.done?tSay('happy',esc(r.done)):''); // пройденная памятка: список «Делать / Не делать» остаётся (Светлана 12.12)
    // знакомство с персонажем пройдено: он сам, его слова и «Послушать» остаются на экране (Светлана 12.12: «где здесь сам Брик?»)
    if(r.mode==='meet'){const it=its[0];return `<div class="rd-kubw">${kubSvg(150)}</div><div class="rb-meet">${r.name?`<b>${esc(r.name)}</b>`:''}<p>${esc(it.text)}</p></div>`
      +`<div class="actions"><button type="button" class="btn secondary" data-act="rdsay" data-j="0" data-t="${esc(it.say||it.text)}">${r.hear?esc(r.hear):RB.hi}</button></div>`+(r.done?tSay('happy',esc(r.done)):'')}
    if(r.mode==='build'){const k=ok?ok.filter(v=>v===true).length:0;return (ok?tSay('happy',r.ear?RB.esum(k,its.length):RB.sum(k,its.length)):'')+`<div class="rd-chips">${its.map((it,j)=>r.ear||!ok||ok[j]?`<button type="button" class="rd-chip" data-act="rdsay" data-j="${j}" data-t="${esc(it.say||it.text)}">${rbIc(it)}${esc(it.text)}${it.tr?` <small>${esc(it.tr)}</small>`:''}${r.ear&&ok&&ok[j]===false?' <small class="rd-ag">↻ ещё раз</small>':''}</button>`:'').join('')}</div>`}
    if(!ok)return chips+tap+redo;
    const bad=ok.filter(v=>v===false).length;let msg=r.mode==='dict'?R.dictDone:bad?R.missN(bad):r.done?esc(r.done):R.clean;
    const cs=S.lesson.steps.filter(z=>z.answer_type==='read'&&z.read.count),lastC=cs[cs.length-1];
    if(r.count&&lastC===s&&cs.every(rdMarks)){const n=cs.reduce((a,z)=>a+z.read.items.length,0),m=cs.reduce((a,z)=>a+rdMarks(z).filter(v=>v===false).length,0);
      msg+=`<p><strong>${R.total(m,n)}</strong></p>`}
    const pz=typeof r.pause==='string'&&r.pause.trim()?`<div class="rd-pause"><p>${esc(r.pause)}</p><button type="button" class="btn secondary" data-act="rdpause">${x.pz?R.pauseLeft(x.pz):x.pzDone?R.pauseDone:R.pauseGo}</button></div>`:'';
    return tSay(bad>=3?'encourage':'happy',msg)+chips+(bad?'':tap)+pz+redo}
  function rdFinish(s){const x=rdOf(s);x.heard=x.shown=x.miss=x.tr=false;x.noMic=null;if(x.rec){URL.revokeObjectURL(x.rec);x.rec=null}
    if(x.p<x.q.length){lesson();return}
    if(s.xh){xhFinish(s);return} // урок «Что далось вам сложнее всего»: итог на экране, на сервер — попытками по шагам урока (xhSave)
    if(x.redo){x.redo=false;SND('step');lesson();return} // повтор пройденного шага: на сервер не отправляем, итог — по новым отметкам
    S.busy=true;lesson();S.busy=false;check(s,{disabled:false}).finally(()=>{if(rdHere(s)&&!S.solved.has(s.id))lesson()})}
  // Telegram на компьютере не даёт микрофон приложению (проверено на прогоне 12.12: Telegram Desktop на Mac); в Telegram Web в браузере даёт
  const tgDesk=()=>{const p=window.Telegram&&Telegram.WebApp&&Telegram.WebApp.platform;return p==='tdesktop'||p==='macos'};
  // шаг s ещё на экране: таймеры записи и паузы не перерисовывают другой шаг, урок или карту
  const rdHere=s=>S.view==='xh'?!!S.xh&&S.xh.step===s:S.view==='step'&&!!S.lesson&&S.lesson.steps[S.idx]===s;
  // одна запись за раз (recing ставим до запроса микрофона: двойное нажатие не запускает второй рекордер);
  // запись относится к своей карточке: ушли дальше за 3 с — запись не привязываем и не проигрываем
  async function rdRec(s){const x=rdOf(s);if(x.recing)return;
    const noMic=()=>{if(tgDesk()){x.noMic=R.noMicDesk;if(rdHere(s))lesson()}else say(R.noMic)};
    if(!navigator.mediaDevices||!window.MediaRecorder){noMic();return}
    const p=x.p,j=x.q[x.p];x.recing=true;x.recLeft=3;lesson();
    let st;try{st=await navigator.mediaDevices.getUserMedia({audio:true})}catch(e){x.recing=false;if(rdHere(s))lesson();noMic();return}
    // запуск записи в try: в старых WebView на Android MediaRecorder или start() бросают ошибку — освобождаем микрофон и кнопку (Эльвира 12.12)
    let mr,tk;const ch=[];
    try{mr=new MediaRecorder(st);mr.ondataavailable=e=>ch.push(e.data);
      mr.onstop=()=>{clearInterval(tk);st.getTracks().forEach(t=>t.stop());x.recing=false;const same=x.p===p&&x.q[x.p]===j;
        if(same){if(x.rec)URL.revokeObjectURL(x.rec);x.rec=URL.createObjectURL(new Blob(ch,{type:mr.mimeType}))}
        if(rdHere(s))lesson();if(same)new Audio(x.rec).play().catch(()=>{})};
      mr.start();tk=setInterval(()=>{if(x.recLeft>1){x.recLeft--;if(rdHere(s))lesson()}},1000)}catch(e){clearInterval(tk);st.getTracks().forEach(t=>t.stop());x.recing=false;if(rdHere(s))lesson();noMic();return}
    setTimeout(()=>mr.state!=='inactive'&&mr.stop(),3000)}
  function readClick(a,s,b){const x=rdOf(s),it=s.read.items[x.q[x.p]];
    if(a==='rdsave'){if(x.p>=x.q.length&&!S.busy)check(s,{disabled:false});return}
    if(a==='rdsay'){const it=s.read.items[+b.dataset.j];voice(it,b.dataset.t);if(s.read.mode==='meet')kubMouth(meetMouth(it));return}
    if(a==='rdredo'){const o=RD[s.id];if(o&&o.rec)URL.revokeObjectURL(o.rec);delete RD[s.id];rdOf(s).redo=true;lesson();return}
    if(a==='rddrill'){speak('drill');kubMouth([...'dril'],'.rd-kub.mini');return}
    if(a==='rdpause'){if(x.pz)return;x.pz=20;lesson();const t=setInterval(()=>{x.pz--;if(x.pz<=0){clearInterval(t);x.pz=0;x.pzDone=true;SND('step')}if(rdHere(s))lesson()},1000);return}
    if(a==='rbadd'){if(x.w.length>=6)return;const c=b.dataset.c;x.w.push(c);x.joined=false;x.msg=null;lesson();kubMouth([c]);const v=sndOf(s.read.sounds,c);voice(v,v.say||c);return}
    if(a==='rbdel'){x.w.splice(+b.dataset.i,1);x.joined=false;lesson();return}
    if(a==='rbclr'){x.w=[];x.joined=false;x.msg=null;lesson();return}
    if(a==='rbread'){if(!x.w.length){x.msg=RB.empty;x.msgPose='hint';lesson();return}const w=x.w.join(''),seq=[...x.w];x.joined=false;x.msg=null;lesson();kubMouth([...seq,'*']);
      setTimeout(()=>{x.joined=true;const its=s.read.items,j=its.findIndex(z=>z.text===w);if(j>=0)voice(its[j],its[j].say||w);else speak(w);
        if(j>=0){const nw=!x.f.has(j);x.f.add(j);x.msgPose='happy';x.msg=nw?RB.found(its[j],x.f.size===its.length):RB.again;SND('step')}else{x.msgPose='hint';x.msg=RB.no(w)}
        if(S.view==='step')lesson()},seq.length*450+150);return}
    if(a==='rbplay'){const it=s.read.items[x.q[x.p]],h=Math.min(2,s.read.hint||0);voice(it,it.say||it.text,EAR.rate[h],EAR.au[h]);kubMouth([...it.text]);return}
    if(a==='rbcheck'){const it=s.read.items[x.q[x.p]];if(!x.w.length)return;
      if(x.w.join('')===it.text){x.ok[x.q[x.p]]=x.tries===0;x.st='ok';x.msgPose='happy';x.msg=EAR.right(it);SND('step');lesson();kubMouth([...it.text,'!'])}
      else{x.tries++;x.msgPose='hint';x.msg=EAR.wrong;lesson()}return}
    if(a==='rbshow'){const it=s.read.items[x.q[x.p]];x.ok[x.q[x.p]]=false;x.st='shown';x.msgPose='encourage';x.msg=EAR.shown(it);lesson();return}
    if(a==='rbnext'){x.p++;x.w=[];x.st=null;x.tries=0;x.msg=null;if(x.p>=x.q.length){rdFinish(s);return}lesson();return}
    if(a==='rbdone'){x.ok=s.read.items.map((_,j)=>s.read.mode==='meet'||s.read.mode==='memo'?true:x.f.has(j));x.p=x.q.length;x.msg=null;rdFinish(s);return}
    if(!it)return;
    if(a==='rdplay'){voice(it,it.say||it.text.replace(/ /g,''),undefined,it.blend?'seg':'');const m=it._mode||s.read.mode;
      if(!x.heard){x.heard=true;setTimeout(lesson,0)}
      kubMouth(m==='meet'?meetMouth(it):m==='letters'?[it.text]:it.blend?[...it.text.replace(/\s/g,''),'*']:m==='word'?['*']:[]);return}
    if(a==='rdshow'){x.shown=true;voice(it,it.say||it.text);lesson();return}
    if(a==='rdrec'){rdRec(s);return}
    if(a==='rdmine'){if(x.rec)new Audio(x.rec).play().catch(()=>{});return}
    if(a==='rdok'){const j=x.q[x.p],fly=chestNew(s,it),from=fly&&(root.querySelector('.rd-card .rd-cube')||root.querySelector('.rd-card')),r=from&&from.getBoundingClientRect();
      if(fly)chFly().add(it.text);if(x.ok[j]===null)x.ok[j]=true;(x.got=x.got||new Set()).add(j);SND('step');if(it.tr){x.tr=true;lesson()}else{x.p++;rdFinish(s)}if(fly)chestFly(it.text,r);return}
    if(a==='rdmiss'){const j=x.q[x.p];if(x.ok[j]===null){x.ok[j]=false;x.q.push(j)}x.miss=true;lesson();return}
    if(a==='rdnext'){if(s.read.mode==='dict'){const j=x.q[x.p];if(x.ok[j]===null)x.ok[j]=true}x.p++;rdFinish(s);return}}
  // «Лук» со звуком: кнопка «Послушать» у вопроса и «▶ Звук N» у вариантов (say.q, say.options)
  function lukSay(s){const v=s.say;if(!v)return '';const b=(i,l)=>`<button type="button" class="btn ${brik()?'rd-lsayb':'secondary lv-small'}" data-act="lsay" data-i="${i}">${l}</button>`;
    return `<div class="rd-lsay">${v.q?b('q',R.listen):''}${Array.isArray(v.options)?v.options.map((_,j)=>b(j,R.snd(j+1))).join(''):''}</div>`}
  {const st=document.createElement('style');st.textContent=`
.lv-xhb{justify-content:center;margin:-4px 0 14px}.lv-xhmap{display:block;width:100%;margin-top:10px}.lv-wuskip{display:block;margin:10px auto 0}
.rd-cnt{display:flex;justify-content:space-between;align-items:center;margin:10px 0 6px;font-weight:700;font-size:14px;color:#14213D}
.rd-card{border:1.5px solid #e6dcc3;border-radius:18px;background:#fff;padding:22px 14px;text-align:center;margin:6px 0 10px}
.rd-big{font-family:Andika,"Golos",system-ui,sans-serif;font-size:64px;line-height:1.1;color:#14213D;font-weight:600;letter-spacing:.02em}
.rd-big.rd-phrase{font-size:34px;line-height:1.3}.rd-fw{color:#9aa3b8}.lv-win .lv-tsay{text-align:left;margin:4px 0 14px}.rd-memo{margin:14px 0 4px;padding:16px 18px;border:1px solid #E8DFC8;border-radius:16px;background:#FFFDF7}.rd-memo b{display:block;font-size:15px;color:#012169;margin:2px 0 6px}.rd-memo b.no{color:#C8102E;margin-top:12px}.rd-memo ul{margin:0;padding-left:20px}.rd-memo li{margin:5px 0;font-size:15px;line-height:1.4}.rd-ag{color:#C2410C}.rd-first{margin:12px 0 -4px;text-align:center;font-size:14px;font-weight:600;color:#6B7590}.rd-drill{display:flex;align-items:center;gap:10px;margin:-4px 0 10px}.rd-drill .btn{flex:0 0 auto;padding:6px 14px;min-height:36px;font:700 16px Andika,"Golos",sans-serif}.rd-drill span{color:#6B7590;font-size:14px}.rd-big.rd-hidden{color:#c9bfa4;letter-spacing:.2em}
.rd-blend{display:flex;justify-content:center}.rd-blend span{transition:margin .9s cubic-bezier(.4,1.4,.5,1);margin:0 .28em}.rd-blend.joined span{margin:0}
.rd-dots span{display:inline-block;width:10px;height:10px;border-radius:50%;background:#e6dcc3;margin-left:5px}.rd-dots .hit{background:#14213D}.rd-dots .half{background:#c0392b}.rd-dots .now{box-shadow:0 0 0 2px #C9A24A}
.rd-cue{margin-top:10px;font-size:15px;color:#555}.rd-secret{display:inline-block;font-size:12px;background:#fbf3e2;color:#7a5a1a;border-radius:10px;padding:3px 9px;margin-bottom:8px}
.rd-tr{margin-top:12px;font-size:18px;animation:lvbounce .6s ease-out}.rd-pic{font-size:36px;display:block}
.rd-rec{display:flex;gap:8px;justify-content:center;margin-top:10px}.rd-mineb{flex:1;background:#fff3e8;color:#a34700;border:2px solid #ff7a1a;font-weight:700}.rd-acts{align-items:stretch}.rd-acts .btn{flex:1 1 40%;padding-left:8px;padding-right:8px;white-space:nowrap}.rd-recb{background:#ff7a1a;color:#fff;white-space:nowrap;gap:6px;box-shadow:0 3px 0 #c95a06}.rd-recb:active{transform:translateY(2px);box-shadow:0 1px 0 #c95a06}.rd-recb:disabled{opacity:1}.rd-recb.on{animation:rdrecp 1s ease-in-out infinite}@keyframes rdrecp{50%{background:#ff9a4d}}.rd-missb,html.ed-expert .rd-missb{color:#8a1c1c}
.rd-chips{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}.rd-chip{font:600 20px Andika,"Golos",sans-serif;border:1.5px solid #C9A24A;background:#fff;border-radius:14px;padding:8px 14px;color:#14213D}
.rd-chip small{font:400 13px "Golos",sans-serif;color:#666}.rd-chip.bad{border-color:#c0392b;background:#fdf0ee}.rd-sumc{gap:0;margin:8px 0 4px}.rd-sumc .rd-cube{cursor:pointer;width:34px;height:34px;font-size:22px;margin:14px 12px 0 0}.rd-cube.bad{outline:3px solid #c0392b;outline-offset:4px}.rd-redo{width:100%}
.rd-pause{border:1px dashed #C9A24A;border-radius:14px;padding:10px 12px;margin-top:10px}.rd-pause p{margin:0 0 8px}
.rd-lsay{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 4px}.rd-lsayb{flex:1 1 40%;background:#fff3e8;color:#a34700;border:2px solid #ff7a1a;font-weight:700;font-size:16px}
.lv-luq{font-size:19px;line-height:1.45;font-weight:600;color:#0f1b33}.lv-en{font-family:Andika,"Golos",sans-serif;font-weight:700;font-size:1.12em;letter-spacing:.02em;color:#012169}.lv-en.bad{color:#C8102E}
.rd-kubw{display:flex;justify-content:center;margin:4px 0 6px}
.rd-cubes{display:flex;justify-content:center;flex-wrap:wrap}
.rd-cube{position:relative;display:inline-flex;align-items:center;justify-content:center;width:52px;height:52px;margin:10px 10px 0 0;padding:0;border:0;border-radius:3px;background:var(--f);color:#fff;font:700 32px Andika,"Golos",sans-serif;box-shadow:inset 0 -4px 0 rgba(0,0,0,.18);cursor:default;transition:margin .9s cubic-bezier(.4,1.4,.5,1)}
button.rd-cube{cursor:pointer}button.rd-cube:active{transform:scale(.93)}
.rd-cube::before{content:'';position:absolute;left:0;top:-10px;width:100%;height:10px;background:var(--t);transform:skewX(-45deg);transform-origin:bottom left}
.rd-cube::after{content:'';position:absolute;top:0;right:-10px;width:10px;height:100%;background:var(--s);transform:skewY(-45deg);transform-origin:top left}
.rd-cube.big{width:84px;height:84px;font-size:56px}
.rd-cube.v{--f:#C8102E;--t:#EA6A7D;--s:#8C0A1F}.rd-cube.c{--f:#012169;--t:#4A6BC0;--s:#000F3D}
.rd-blend .rd-cube{margin:10px 16px 0 0}.rd-cubes.joined .rd-cube,.rb-slot.joined .rd-cube{margin:10px 1px 0 0}
.rb-slot{min-height:76px;border:2px dashed #e6dcc3;border-radius:16px;display:flex;justify-content:center;align-items:center;flex-wrap:wrap;padding:4px 8px 8px;margin:6px 0 10px}
.rb-slot .rd-cube{margin:10px 12px 0 0}.rb-slot.joined{border-style:solid;border-color:#ff7a1a}
.rb-ph{font-size:14px;color:#999;text-align:center}.rb-tray{display:flex;justify-content:center;flex-wrap:wrap;margin:0 0 10px}
.rb-empty{font:700 18px Andika,"Golos",sans-serif;color:#b9ae94;border:1.5px dashed #e6dcc3;border-radius:14px;padding:8px 12px;letter-spacing:.08em}.rb-empty b{color:#012169}.rb-empty b.rb-hv{color:#C8102E}
.ch{position:relative;width:200px;margin:58px auto 4px}.ch-svg{display:block;width:200px;height:155px;overflow:visible}
.ch-svg .ch-s{display:none}.ch-anim .ch-svg .ch-s{display:inline;opacity:0;animation:chshut .35s ease-in var(--shut) both}.ch-anim .ch-svg .ch-o{animation:chopen .35s ease-in var(--shut) both}
@keyframes chshut{to{opacity:1}}@keyframes chopen{to{opacity:0}}
.ch-anim{animation:chhop .5s ease-out calc(var(--shut) + .3s) both}@keyframes chhop{40%{transform:translateY(-8px) scale(1.04)}100%{transform:none}}
.ch-fall{position:absolute;left:0;right:0;top:-150px;height:228px;overflow:hidden;pointer-events:none}
.ch-fall .rd-cube{position:absolute;left:70px;bottom:0;width:44px;height:44px;margin:0;font-size:26px;animation:chin .75s cubic-bezier(.45,0,.9,.6) both}
@keyframes chin{0%{opacity:0;transform:translate(var(--x),-76px) rotate(-18deg)}12%{opacity:1}100%{opacity:1;transform:translate(0,60px) rotate(8deg)}}
.ch-win{margin:6px 0 10px;text-align:center}.ch-p{margin:2px 0 0;font-size:14px;color:#6B7590}
.ch-tray .ch-svg{width:124px;height:96px;margin:6px auto 0}.ch-sheet{margin:4px 0 0}.ch-sheet .rb-tray{justify-content:center}
.lv-chb{margin-left:auto;display:inline-flex;align-items:center;gap:3px;height:32px;border:0;border-radius:999px;background:var(--bg);color:#5c2b0c;font:inherit;font-weight:800;font-size:14px;padding:0 10px 0 4px;cursor:pointer;flex:0 0 auto}.lv-chb+.lv-nbbtn{margin-left:0}
.lv-chb .ch-svg{width:34px;height:27px}.lv-chb .ch-svg .ch-o{display:none}.lv-chb .ch-svg .ch-s{display:inline}.lv-chb.j{animation:chhop .5s ease-out}
.ch-fly{position:fixed;left:0;top:0;width:44px;height:44px;margin:0;font-size:26px;z-index:95;pointer-events:none}.ch-tray .rb-tray{position:relative}
.hs{max-width:420px;margin:0 auto 8px;padding:14px 12px 16px;border-radius:20px;background:var(--white);box-shadow:0 2px 10px #0001}.hs-k{font:800 18px Nunito,"Golos",sans-serif}.hs-p{font-size:13px;color:#4A5878;margin:4px 0 6px}
.hs-house{display:flex;flex-direction:column;align-items:center}.hs-row{display:flex;align-items:flex-end;justify-content:center;position:relative}.hs-base{border-top:3px solid #C9CFDD;padding-top:4px;margin-top:4px}
.hs-lb{position:absolute;left:100%;bottom:6px;margin-left:6px;font-size:11px;color:#6B7590;white-space:nowrap}.hs .rd-cube{width:32px;height:32px;font-size:20px;margin:7px 7px 0 0}
.hs .rd-cube::before{top:-7px;height:7px}.hs .rd-cube::after{right:-7px;width:7px}.hs .rd-cube.o{--f:#E7EAF2;--t:#F6F7FB;--s:#C9CFDD;color:#9aa3b8;cursor:default}
.hs-w{display:inline-flex;gap:0;padding:2px 4px;border:1.5px dashed transparent;border-radius:8px;background:none;cursor:pointer}.hs-w .rd-cube{margin-right:1px}.hs-w.pl{opacity:.45;border-color:#9aa3b8}
.hs .rd-cube.j{animation:hsj .3s}@keyframes hsj{50%{transform:translateY(-8px)}}
.rb-meet{background:#fff3e8;border:1.5px solid #ff7a1a;border-radius:16px;padding:12px 14px;margin:0 0 10px}.rb-meet b{color:#c95a06}.rb-meet p{margin:4px 0 0;font-size:16px;line-height:1.45}`;document.head.appendChild(st)}
  function stepHtml(s,i,n){
    const res=S.result[s.id],sel=S.sel[s.id]||{},solved=S.solved.has(s.id);
    const head=`<div class="step-header"><span>${S.game?(ls=>lvNoOf(ls,lvOf(ls,i)))(levels()):T.stepOf(i+1,n)}</span>${s.independent?`<span>${T.indep}</span>`:''}</div><h2>${esc(s.title)}</h2>`;
    const marked=markTerms(s.prompt),open=s.answer_type==='open';
    // Подсказки — по одной; «объясни проще»
    const hs=s.hints||[],shown=S.hints[s.id]||0,hl=hs.slice(0,shown).map(h=>`<p>💡 ${esc(h)}</p>`).join('');
    const gr=S.game&&res&&res.correct!==null&&s.answer_type!=='video'; // A12: у эксперта ответ комментирует Тьютор, подсказки при промахе — в его пузыре
    const hints=shown&&!(gr&&res.correct===false)&&!fuPend(s)?(S.game&&!gr?tSay('hint',hl):`<div class="lv-hints">${hl}</div>`):''; // рядом с реакцией — без второй фигуры
    // задание с Тьютором: подсказка сразу под вопросом, а не под полем ответа: после ответа она уезжала под «Записано в тетрадь» (п. 10 генпрогона)
    let body=isPers(s)?tSay(s.answer_type==='score'?'clarify':s.answer_type==='podium'?null:'listen',scSay(s)+marked.html+nbHint(s))+nearHtml(s)+persHtml(s):open?askIntro(s)+tSay('listen',marked.html+askScores(s)+nbHint(s))+nearHtml(s)+hints+askHtml(s)
      :`<p class="lv-prompt">${marked.html}</p>${s.code?`<pre class="code">${esc(s.code)}</pre>`:''}`+nearHtml(s);
    if(s.answer_type==='read')body=readHtml(s);
    S.marked[s.id]=marked.used;
    const parts=res&&res.parts||{};
    if(s.answer_type==='choice'){
      body+=`<div class="choices" role="radiogroup">${(s.options||[]).map((o,j)=>{const multi=o.includes('\n')||/^[\w.(]+[ =(><]/.test(o)&&/[=()<>]/.test(o);
        const mark=res&&res.answered===j&&sel.choice===j?('choice' in parts?(parts.choice?' ok':' bad'):res.correct===true?' ok':''):'';
        return `<button type="button" class="choice lv-opt${sel.choice===j?' selected':''}${mark}" role="radio" aria-checked="${sel.choice===j}" data-ch="${j}" ${solved&&!s.lab?'disabled':''}><span class="choice-label">${String.fromCharCode(65+j)}</span>${multi?`<pre>${esc(o)}</pre>`:`<span>${esc(o)}</span>`}</button>`}).join('')}</div>`;
    }else if(s.answer_type==='number'){
      body+=`<label class="lv-num"><input class="input${res&&parts.number===false?' bad':''}" inputmode="decimal" autocomplete="off" data-in="number" value="${esc(sel.number||'')}"></label>`;
    }else if(s.answer_type==='video'){
      body+=videoHtml(s);
    }else if(s.answer_type==='text'){
      // ответ словом / фразой — проверяет сервер; автозамена телефона не должна «исправлять» ответ за студента
      body+=`<label class="lv-num lv-text"><input class="input${res&&res.correct===false?' bad':''}" type="text" maxlength="200" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" aria-label="${T.txtLabel}" data-in="text" value="${esc(sel.text||'')}" ${solved?'disabled':''}></label>`;
    }
    if(s.lab&&!s.independent&&s.answer_type==='choice')body+=labHtml(s,sel);
    if(s.number_part){const k=s.answer_type==='number'?'part':'number';
      body+=`<label class="lv-num"><span>${esc(s.number_part.label)}</span><input class="input${res&&parts[k]===false?' bad':''}" inputmode="decimal" autocomplete="off" data-in="${k}" value="${esc(sel[k]||'')}"></label>`}
    const simple=S.showSimple[s.id]&&s.simple?`<div class="concept" style="margin:12px 0 0">${esc(s.simple)}</div>`:'';
    const fb=s.answer_type==='read'?'':gr?`<div role="status">${reactHtml(s,res,res.correct===false?hl:'')}</div>`:res?`<div class="feedback${res.correct===true?'':res.correct===null?' neutral':' warn'}" role="status">${esc(res.feedback||'')}${res.correct===false&&res.parts?` ${T.partsBad}`:''}</div>`:'';
    const last=i===n-1;
    const actions=isPers(s)&&selOf(s).edit?'':fuPend(s)?fuActs(s):`<div class="actions">${solved?`<span class="lv-done">${T.solved}</span><button type="button" class="btn primary" data-act="next">${last?T.finish:T.next}</button>`:
      `${s.answer_type==='open'||s.answer_type==='read'||isPers(s)?'':`<button type="button" class="btn primary" data-act="check" ${S.busy?'disabled':''}>${s.answer_type==='video'?T.vDone:T.check}</button>`}${!s.independent&&hs.length?`<button type="button" class="btn secondary" data-act="hint" ${shown>=hs.length?'disabled':''}>${shown>=hs.length?T.noHints:T.hint(shown+1,hs.length)}</button>`:''}${s.simple&&!s.independent?`<button type="button" class="btn plain" data-act="simple">${T.simple}</button>`:''}${res&&res.correct===null?`<button type="button" class="btn plain" data-act="next">${last?T.finish:T.next}</button>`:''}`}</div>`;
    const rv=S.reveal[s.id]||(solved?{checks:s.checks,free_input:s.free_input}:null);
    const help=S.helpOpen===s.id?helpForm(T.helpTitle,T.helpPh,''):`<div style="margin-top:8px"><button type="button" class="btn plain lv-small" data-act="help">${T.help}</button></div>`;
    return head+body+(open?'':hints)+simple+fb+(S.game?withBack(actions):actions)+tutorHtml(s,res)+help+(rv?revealHtml(s,rv):'');
  }

  // Лаборатория: та же формула, что labResult в scripts/lessons.ts (lessons:check сверяет её с checks)
  const LAB_OPS={'>':(x,t)=>x>t,'>=':(x,t)=>x>=t,'<':(x,t)=>x<t,'<=':(x,t)=>x<=t,'==':(x,t)=>x===t,'!=':(x,t)=>x!==t};
  function labResult(lab,option,options,x){
    if(lab.kind==='threshold'){const f=LAB_OPS[options[option]];if(!f)return null;return f(x,lab.threshold)?Math.round(x*lab.then_factor*100)/100:x}
    if(lab.kind==='chain'){const order=(lab.orders||[])[option];if(!order)return null;for(const [t,label] of order)if(x>=t)return label;return lab.else}
    return null;
  }
  const fmtNum=n=>Number(n).toLocaleString(lang==='kk'?'kk-KZ':'ru-RU',{maximumFractionDigits:2});
  function labHtml(s,sel){
    const lab=s.lab,xs=[...(lab.presets||[]),...(S.labX[s.id]||[])];
    const has=Number.isInteger(sel.choice);
    const val=x=>{const v=labResult(lab,sel.choice,s.options||[],x);return v===null?'—':typeof v==='number'?`${fmtNum(v)}${lab.unit?' '+esc(lab.unit):''}`:esc(v)};
    const rows=xs.map((x,i)=>`<tr><td>${fmtNum(x)}${lab.unit?' '+esc(lab.unit):''}${i>=(lab.presets||[]).length?` <span class="muted">· ${T.labYour}</span>`:''}</td><td><b>${has?val(x):'…'}</b></td></tr>`).join('');
    return `<div class="lv-lab"><b>🧪 ${esc(lab.title)}</b><p class="small" style="margin:6px 0 0">${has?T.labNote:T.labPick}</p>
      <table><thead><tr><th>${esc(lab.label)}</th><th>${T.labOut}</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="row"><input class="input" inputmode="decimal" autocomplete="off" data-labx aria-label="${esc(lab.label)}" placeholder="${esc(T.labIn)}"><button type="button" class="btn secondary" data-act="labadd">${T.labAdd}</button></div></div>`;
  }

  // ── ИИ-тьютор ─────────────────────────────────────────────
  // Термины урока в тексте шага — пунктиром; первое вхождение каждого, в любом падеже («условие» → «условии»).
  // Только студенту с согласиями: без них «Что значит …?» не работает.
  function markTerms(text){
    const plain=esc(text),used=new Set(),terms=S.canSave&&S.tutorOn&&S.lesson&&Array.isArray(S.lesson.terms)?S.lesson.terms:[];
    if(!terms.length)return {html:plain,used};
    const stem=w=>w.length>4&&/[аяыиеоуйьәіұүө]$/i.test(w)?w.slice(0,-1):w;
    const reEsc=w=>w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    let html=plain;
    terms.forEach((x,i)=>{
      if(!x||!x.term)return;
      const words=esc(x.term).trim().split(/\s+/).map(w=>reEsc(stem(w))+'[\\p{L}]{0,4}');
      const re=new RegExp('(?<![\\p{L}\\p{N}&;])('+words.join('\\s+')+')(?![\\p{L}\\p{N}])','iu');
      // не трогаем то, что уже внутри кнопки-термина
      const parts=html.split(/(<button[^>]*>.*?<\/button>)/);
      for(let k=0;k<parts.length;k+=2){if(re.test(parts[k])){parts[k]=parts[k].replace(re,`<button type="button" class="lv-term" data-term="${i}" title="${esc(T.whatIs(x.term))}">$1</button>`);used.add(i);break}}
      html=parts.join('');
    });
    return {html,used};
  }
  // `>=` в ответе ИИ — моноширинным кодом, без обратных кавычек (текст уже экранирован)
  const codeSpans=h=>h.replace(/`([^`\n]{1,60})`/g,'<code>$1</code>');
  function tutorOf(s){return S.tutor[s.id]=S.tutor[s.id]||{msgs:[],open:false,busy:false,left:null,draft:''}}
  function tutorHtml(s,res){
    if(!S.canSave||!S.tutorOn)return ''; // демо, без согласий или тьютор не включён для группы — только подсказки урока
    const t=tutorOf(s),used=S.marked[s.id]||new Set(),terms=(S.lesson.terms||[]).map((x,i)=>({...x,i})).filter(x=>x&&x.term&&!used.has(x.i));
    const btns=[];
    // «Объясни мой ответ» — по попытке этой сессии или по последней попытке с сервера (шаг проверяли раньше, #79)
    const att=res&&res.attempt_id&&res.correct!==null?{id:res.attempt_id,correct:res.correct}:(S.lastAttempt&&S.lastAttempt[s.id]?{id:S.lastAttempt[s.id].attempt_id,correct:S.lastAttempt[s.id].correct}:null);
    if(!s.independent&&att&&s.answer_type!=='video'&&s.answer_type!=='open'&&!isPers(s)&&!(s.answer_type==='read'&&s.read&&(s.read.mode==='meet'||s.read.mode==='memo')))btns.push(`<button type="button" class="btn ${att.correct?'plain':'secondary'}" data-act="tex" ${t.busy?'disabled':''}>${T.explain}</button>`);
    // всегда «Спросить тьютора» и обычной кнопкой с контуром — бледное «Ответить тьютору» принимали за выключенное (живая проверка 01.12)
    if(!s.independent&&!t.open&&s.answer_type!=='open'&&!isPers(s))btns.push(`<button type="button" class="btn secondary" data-act="task" ${t.busy?'disabled':''}>${chr()?T.askChr:T.ask}</button>`);
    const chips=terms.length?`<div class="lv-terms"><span>${T.terms}:</span>${terms.map(x=>`<button type="button" data-term="${x.i}" ${t.busy?'disabled':''}>${esc(x.term)}</button>`).join('')}</div>`:'';
    const lastAi=t.msgs.map(m=>m.who==='ai'&&!m.fb).lastIndexOf(true); // у эксперта последний ответ Тьютора с фигурой, как в пузыре «Лука»
    const wait=t.busy&&!t.nearBusy,msgs=t.msgs.length||wait?`<div class="lv-msgs" data-tmsgs>${t.msgs.map((m,i)=>m.who==='me'?`<div class="lv-msg me">${esc(m.text)}</div>`:m.who==='note'?`<div class="lv-msg note">${esc(m.text)}</div>`:S.game&&i===lastAi?tSay('clarify',codeSpans(esc(m.text))):`<div class="lv-msg ai${m.fb?' fb':''}"><b>${m.fb?T.fromLesson:tName()}</b>${codeSpans(esc(m.text))}</div>`).join('')}${wait?`<div class="lv-msg note">${T.thinking}</div>`:''}</div>`:'';
    const left=t.left!==null&&t.left<=3&&!t.busy?`<p class="small" style="margin:6px 0 0">${T.left(t.left)}</p>`:'';
    const ask=t.open&&!s.independent?`<div class="lv-ask"><textarea maxlength="500" data-tq placeholder="${esc(T.tutorPh)}">${esc(t.draft)}</textarea><div class="row"><button type="button" class="btn primary" data-act="tsend" ${t.busy?'disabled':''}>${T.send}</button><button type="button" class="btn plain" data-act="tclose">${T.cancel}</button><span class="cnt" data-tcnt>${t.draft.length}/500</span></div></div>`:'';
    const ok=t.msgs.length&&!t.busy&&!t.open?`<button type="button" class="btn plain lv-small" data-act="tok">${T.gotIt}</button>`:'';
    if(!btns.length&&!chips&&!msgs&&!ask)return ''; // поле вопроса — и в уроке без терминов (иначе «Спросить тьютора» прятал всё)
    // подчёркнутые в тексте термины — «Что значит …?» по нажатию; остальные — кнопками ниже
    return `<div class="lv-tutor">${btns.length?`<div class="lv-tbtns">${btns.join('')}</div>`:''}${chips}${msgs}${left}${ask}${ok}</div>`;
  }
  // п. 9а генпрогона: «Что значит …?» по слову в тексте вопроса — разговор сразу под вопросом, рядом со словом, а не под полем ответа
  function nearHtml(s){if(!S.canSave||!S.tutorOn)return '';const t=tutorOf(s),m=t.near||[];if(!m.length)return '';
    return `<div class="lv-msgs lv-near" data-tnear>${m.map(x=>x.who==='me'?`<div class="lv-msg me">${esc(x.text)}</div>`:x.who==='note'?`<div class="lv-msg note">${esc(x.text)}</div>`:`<div class="lv-msg ai${x.fb?' fb':''}"><b>${x.fb?T.fromLesson:tName()}</b>${codeSpans(esc(x.text))}</div>`).join('')}${t.busy&&t.nearBusy?`<div class="lv-msg note">${T.thinking}</div>`:''}</div>${t.busy?'':`<button type="button" class="btn plain lv-small" data-act="tnok">${T.gotIt}</button>`}`}
  async function askTutor(s,mode,extra,shown,near){
    const t=tutorOf(s);if(t.busy)return;
    const L=S.lesson,rid=uuid(),box=near?(t.near=t.near||[]):t.msgs; // near — «Что значит …?» по слову в тексте вопроса: разговор под вопросом
    box.push({who:'me',text:shown});t.busy=true;t.nearBusy=!!near;t.open=false;keepInputs();lesson();scrollTutor(near);
    const send=()=>api('/api/tutor',{method:'POST',body:JSON.stringify({lesson_id:L.id,step_id:s.id,mode,request_id:rid,hints_used:S.hints[s.id]||0,lang,...extra})},40000);
    let r=await send().catch(()=>null);
    if(!r)r=await send().catch(()=>null); // обрыв — тем же request_id: сервер не спросит ИИ второй раз
    t.busy=false;t.nearBusy=false;
    if(S.lesson!==L)return;
    if(!r)box.push({who:'note',text:T.tutorFail});
    else if(r.ok||r.status===429){
      if(r.j.reply)box.push({who:'ai',text:r.j.reply,fb:!!r.j.fallback||r.j.source==='fallback'}); // запасной ответ — не слова тьютора
      if(r.j.hidden_note)box.push({who:'note',text:r.j.hidden_note});
      if(Number.isInteger(r.j.exchanges_left))t.left=r.j.exchanges_left;
      if(mode==='chat'&&r.j.source!=='blocked')t.draft='';
      if(mode==='chat'&&r.j.source==='blocked'){t.open=true} // убрать личное и отправить заново
    }else box.push({who:'note',text:srvMsg(r)});
    if(S.view!=='step'||S.lesson.steps[S.idx]!==s)return; // A11: участник ушёл на карту или на другой уровень — ответ ждёт его в шаге
    keepInputs();lesson();scrollTutor(near);
  }
  function scrollTutor(near){const m=root.querySelector(near?'[data-tnear]':'[data-tmsgs]');if(m)seeEl(m.lastElementChild,false,true)}
  // Прокрутка только своей страницы (п. 3 генпрогона 06.12): scrollIntoView и focus() без preventScroll двигают и окно Telegram
  // вокруг мини-приложения: верхняя панель уезжала, внизу оставалась белая полоса. Видимое место — между панелью и низом экрана
  // (с открытой клавиатурой — по visualViewport); center — элемент посередине, иначе ровно настолько, чтобы он показался.
  function seeEl(el,center,smooth){if(!el)return;const r=el.getBoundingClientRect(),vv=window.visualViewport,vt=vv?vv.offsetTop:0,vb=vt+(vv?vv.height:innerHeight),bar=root.querySelector('.lv-hud'),top=Math.max(vt,bar?bar.getBoundingClientRect().bottom:0);
    const d=center?r.top+r.height/2-(top+vb)/2:r.bottom>vb-8?Math.min(r.bottom-vb+8,r.top-top-8):r.top<top+8?r.top-top-8:0;
    if(Math.abs(d)>1)window.scrollTo({top:Math.max(0,window.scrollY+d),behavior:smooth?'smooth':'auto'})}
  function focusIn(el,center){if(!el)return;try{el.focus({preventScroll:true})}catch(e){el.focus()}seeEl(el,center)}

  function revealHtml(s,rv){
    let h='';
    if(Array.isArray(rv.checks)&&rv.checks.length)h+=`<div style="margin-top:18px"><h3>${T.checks}</h3><table class="test-table"><thead><tr><th>${T.input}</th><th>${T.expect}</th></tr></thead><tbody>${rv.checks.map(c=>{const u=s.lab&&s.lab.unit?' '+esc(s.lab.unit):'',f=v=>typeof v==='number'?fmtNum(v)+u:esc(v);return `<tr><td>${f(c.input)}</td><td>${f(c.expect)}</td></tr>`}).join('')}</tbody></table></div>`;
    (rv.free_input||[]).forEach((f,k)=>{
      if(f.answer_type!=='code')return; // формулы — позже (#8)
      const key=`${S.idx}-${k}`;
      h+=`<div class="lv-code" style="margin-top:20px"><h3>${T.code}</h3><p class="lv-prompt">${esc(f.prompt)}</p><textarea spellcheck="false" autocapitalize="off" data-code="${key}">${esc(S.code[key]!==undefined?S.code[key]:f.starter_code||'')}</textarea><p class="small">${T.codeNote}</p><div class="actions" style="margin-top:8px"><button type="button" class="btn secondary" data-run="${key}" ${running?'disabled':''}>${T.run}</button></div><div class="lv-tests" data-out="${key}">${S.out[key]||''}</div></div>`;
    });
    return h;
  }

  function onInput(e){
    const el=e.target;if(!S.lesson)return;const s=S.lesson.steps[S.idx];
    if(el.dataset.in){(S.sel[s.id]=S.sel[s.id]||{})[el.dataset.in]=el.value;el.classList.remove('bad')}
    if(el.dataset.code)S.code[el.dataset.code]=el.value;
    if(el.matches('[data-tpin]')){const x=S.sel[s.id]=S.sel[s.id]||{};x.tpDraft=el.value;tpKeep(s,x)}
    if(el.matches('[data-oq]')){askOf(s).draft=el.value;const c=root.querySelector('[data-ocnt]');if(c)c.textContent=`${el.value.length}/1000`}
    if(el.matches('[data-tq]')){tutorOf(s).draft=el.value;const c=root.querySelector('[data-tcnt]');if(c)c.textContent=`${el.value.length}/500`}
  }

  async function onClick(e){
    const b=e.target.closest('button,a[data-act]');if(!b)return;
    if(b.dataset.sub){S.subject=b.dataset.sub;list();return}
    if(b.dataset.open){open(b.dataset.open);return}
    if(b.dataset.run){runCode(b.dataset.run,b);return}
    if(b.dataset.lvl!==undefined&&S.lesson){const ls=levels(),i=+b.dataset.lvl,lv=ls[i],ci=curLv(ls);
      if(!lv)return;const ss=stations(ls);if(!lvPassed(lv)&&i!==ci&&!isSkip()){say(T.locked(stOfLv(ss,ci)+1));return}
      if(wuWant(i))return; // курс чтения: урок не начат — сначала повтор того, что сложнее всего далось на прошлом
      lvlGo(i);return}
    const s=S.lesson&&S.lesson.steps[S.idx];
    if(b.dataset.shot!==undefined&&s&&S.view==='luk'){if(passed(s)||S.busy)return;S.sel[s.id]={choice:+b.dataset.shot};check(s,b);return}
    if(b.dataset.ch!==undefined&&s){if(S.solved.has(s.id)&&!s.lab)return;(S.sel[s.id]=S.sel[s.id]||{}).choice=+b.dataset.ch;keepInputs();lesson();return}
    if(b.dataset.lang){try{localStorage.setItem('my-college-lang',b.dataset.lang)}catch(err){}location.reload();return}
    const a=b.dataset.act;
    if(a&&/^rd/.test(a)&&S.view==='xh'&&S.xh){readClick(a,S.xh.step,b);return}
    if(a==='xhgo'){const X=S.view==='xh'&&S.xh;if(X)xhBegin(X.L,X.l,X.from,X.wu);else xhStart();return} // ещё раз — тот же список
    if(a==='wugo'||a==='wuskip'){const w=S.xh&&S.xh.wu;S.xh=null;if(!w||S.lesson!==w.L)return;S.wuSkip=w.L.id;S.view='map';lvlGo(w.lvl);return}
    if(a==='xhlater'){S.xhLater=S.lesson&&S.lesson.id;end();return}
    if(a==='xhback'){const f=S.xh&&S.xh.from;S.xh=null;if(f==='map')showMap(true);else end();return}
    if(a&&/^r[db]/.test(a)&&s&&s.answer_type==='read'&&S.view==='step'){readClick(a,s,b);return}
    if(a==='lsay'&&s&&s.say){const v=b.dataset.i==='q'?s.say.q:(s.say.options||[])[+b.dataset.i];if(v)voice(v,v.text,undefined,'',v.lang);return}
    if(a==='snd'){mute=!mute;try{localStorage.setItem(MUTE,mute?'1':'0')}catch(err){}b.textContent=mute?'🔇':'🔊';b.setAttribute('aria-label',mute?T.sndOn:T.sndOff);SND.mute(mute);if(!mute)SND('step');return}
    if(a==='nbsheet'){nbSheet();return}
    if(a==='chest'){chestSheet();return}
    if(a==='list'){S.helpOpen=null;reloadList();return}
    if(a==='crssoon'){say(T.crsSoonTip);return}
    if(a==='hss'){const c=b.dataset.c;b.classList.remove('j');void b.offsetWidth;b.classList.add('j');const v=sndOf(S.hsnd,c);voice(v,v.say||c);return}
    if(a==='hsw'){const w=b.dataset.t,v=sndOf(S.hsnd,w);voice(v,v.say||w);return}
    if(a==='mynb'&&S.lesson){S.awFrom=S.lesson;S.helpOpen=null;awards().then(()=>{if(S.view!=='awards')S.awFrom=null});return} // «Моя тетрадь» в «Материалах урока»: назад — к карте этого урока
    if(a==='awback'){awBack();return}
    if(a==='crsend'||a==='awards'){awards();return}if(a==='awtip'){awTip(b);return} // «Мои награды и тетрадь» и «Тетрадь» на медали — экран «Награды» (п. 1)
    if(a==='map'&&S.lesson){S.helpOpen=null;showMap(true);return}
    if(a==='prevlv'&&S.lesson){const st=prevSt();if(st){S.helpOpen=null;enterLvl(st.lv[0])}return}
    if(a==='sback'&&S.lesson&&(S.view==='step'||S.view==='luk')){stepBack();return}
    if(a==='sfwd'&&S.lesson&&(S.view==='step'||S.view==='luk')){stepFwd();return}
    if(a==='hellogo'){helloSeen.add(S.subject);SND('step');if(b.dataset.id)open(b.dataset.id);else list();return} // «Начнём!» — в первый непройденный урок (всё пройдено — карта курса)
    if(a==='lrestart'||a==='crestart'){restart(a,b);return}
    if(a==='end'&&S.lesson){end();return}
    if(a==='lnext'&&S.lesson&&S.view==='luk'){const ls=levels(),nx=nextShot(ls[lvOf(ls,S.idx)]);
      if(nx!==null)S.idx=nx;else{S.lukSum=true;SND('win')}showLuk(true);return}
    if(a==='lend'&&S.lesson){leaveLevel(b.dataset.map==='1');return}
    if(a==='lwatch'&&S.lesson&&S.view==='luk'){S.lukSum=false;nextLvl(true);return}
    if(a==='lrew'&&S.lesson&&S.view==='luk'){const ls=levels(),li=lvOf(ls,S.idx);if(isPartLv(ls[li-1]))enterLvl(li-1,true);return}
    if(a==='help'){if(!canHelp()){say(T.helpDemo);return}keepInputs();S.helpOpen=s.id;lesson();focusHelp();return}
    if(a==='nameerr'){S.helpOpen=S.helpOpen==='__name'?null:'__name';redrawView();focusHelp();return}
    if(a==='helpclose'){S.helpOpen=null;redrawView();return}
    if(a==='helpsend'){sendHelp(b);return}
    if(a==='labadd'){const el=root.querySelector('[data-labx]');const x=Number(String(el&&el.value||'').replace(/\s/g,'').replace(',','.'));
      if(!el||el.value.trim()===''||!Number.isFinite(x)){say(T.num);focusIn(el);return}
      const L=(S.labX[s.id]=S.labX[s.id]||[]);if(!L.includes(x)){L.push(x);if(L.length>5)L.shift()}keepInputs();lesson();return}
    if(a==='hint'){S.hints[s.id]=Math.min((S.hints[s.id]||0)+1,(s.hints||[]).length);keepInputs();lesson();return}
    if(a==='simple'){S.showSimple[s.id]=!S.showSimple[s.id];keepInputs();lesson();return}
    if(S.lesson&&S.view==='step'&&['tpadd','tpdel','psave','pedit','sc','scprev','scnext','pyes','pno','prescore','pother','pagain','pback'].includes(a)){persClick(a,b);return}
    if(a==='osend'&&S.lesson&&S.view==='step'){const s=S.lesson.steps[S.idx];if(s&&s.answer_type==='open')askSend(s);return}
    if(a==='oedit'&&S.lesson&&S.view==='step'){const s=S.lesson.steps[S.idx],x=askOf(s),v=S.notebook[s.id]||'',k=fuOf(s)?v.indexOf('\n'):-1;x.edit=true;x.draft=k<0?v:v.slice(0,k);x.fuDraft=k<0?'':v.slice(k+1);lesson();return}
    if(a==='fuhint'&&S.lesson&&S.view==='step'){const s=S.lesson.steps[S.idx];if(s)fuHint(s);return}
    if(a==='nbcopy'&&S.lesson){copyNb();return}
    if(a==='next'){S.helpOpen=null;
      if(S.game){ // A11: после уровня — на карту; последний пройденный впервые — итог урока
        if(!S.solved.has(s.id)&&S.result[s.id]&&S.result[s.id].correct===null)S.neutral.add(s.id);
        leaveLevel();return}
      if(S.idx<S.lesson.steps.length-1){S.idx++;S.partDone=null;lesson(true)}else end();return}
    if(a==='check'){check(s,b);return}
    if(a==='vout'){openOut(s);return}
    if(a==='fsend'){sendFile(b);return}
    if(a==='lopen'){const u=b.dataset.url||'';if(!/^https:\/\//.test(u))return;try{if(tg.openLink){tg.openLink(u);return}}catch(x){}window.open(u,'_blank','noopener');return} // ссылка автора в «Материалах урока» (папка бонусов и т. п.)
    if(a==='fopen'){const u=ownSrc(b.getAttribute('href'));if(u&&tg.openLink){e.preventDefault();try{tg.openLink(location.origin+u);return}catch(x){}window.open(u,'_blank','noopener')}return}
    if(b.dataset.term!==undefined&&s){const x=(S.lesson.terms||[])[+b.dataset.term];if(x)askTutor(s,'term',{term:x.term},T.whatIs(x.term),b.classList.contains('lv-term'));return} // слово в тексте вопроса — ответ под вопросом (п. 9а)
    if(a==='tex'){const res=S.result[s.id],last=S.lastAttempt&&S.lastAttempt[s.id];const id=res&&res.attempt_id||last&&last.attempt_id;if(id)askTutor(s,'explain',{attempt_id:id},T.explainMine);return}
    if(a==='task'){keepInputs();tutorOf(s).open=true;lesson();focusIn(root.querySelector('[data-tq]'),true);return}
    if(a==='tclose'){tutorOf(s).open=false;keepInputs();lesson();return}
    if(a==='tok'){const t=tutorOf(s);t.msgs=[];t.left=null;keepInputs();lesson();return}
    if(a==='tnok'){tutorOf(s).near=[];keepInputs();lesson();return}
    if(a==='tsend'){const t=tutorOf(s),q=(t.draft||'').trim();if(!q){focusIn(root.querySelector('[data-tq]'));return}askTutor(s,'chat',{question:q.slice(0,500)},q.slice(0,500));return}
  }
  function focusHelp(){focusIn(root.querySelector('[data-help]'),true)}
  // Ответ на «Нужна помощь» педагог присылает через бота (helpReply.ts). Если бот ещё не может писать участнику,
  // Telegram спросит разрешение, за один заход в приложение не больше раза (initDataUnsafe после ответа не меняется).
  // Отказ, старый Telegram или окно без ответа обращение не останавливают. true: бот точно может писать, тогда
  // участнику обещаем ответ в чате с ботом (helpSentBot), иначе прежний текст.
  let botAsked=false,botOk=false;
  function allowBot(){return new Promise(res=>{const u=tg&&tg.initDataUnsafe&&tg.initDataUnsafe.user;
    if(u&&u.allows_write_to_pm){res(true);return}
    if(botAsked){res(botOk);return}
    if(!u||!tg.requestWriteAccess||!tg.isVersionAtLeast||!tg.isVersionAtLeast('6.9')){res(false);return}
    botAsked=true;
    const t=setTimeout(()=>res(false),20000);try{tg.requestWriteAccess(ok=>{clearTimeout(t);botOk=!!ok;res(botOk)})}catch(e){clearTimeout(t);res(false)}})}
  async function sendHelp(btn){
    const ta=root.querySelector('[data-help]');const text=(ta&&ta.value||'').trim();if(!text){focusIn(ta);return}
    const isName=S.helpOpen==='__name';const s=S.lesson&&S.lesson.steps[S.idx];
    const full=isName||!s?text:`Шаг «${s.title}»: ${text}`; // урок куратор видит отдельно (lesson_id)
    btn.disabled=true;
    const bot=!isName&&await allowBot();
    const r=await api('/api/help',{method:'POST',body:JSON.stringify({kind:isName?'name_error':'help',text:full.slice(0,1000),lesson_id:!isName&&S.lesson?S.lesson.id:undefined})}).catch(()=>null);
    btn.disabled=false;
    if(!r){say(T.fail);return}
    if(!r.ok){say(srvMsg(r));return}
    S.helpOpen=null;say(isName?T.nameSent:bot?T.helpSentBot:T.helpSent);redrawView();
  }
  function keepInputs(){root.querySelectorAll('[data-in]').forEach(el=>{const s=S.lesson.steps[S.idx];(S.sel[s.id]=S.sel[s.id]||{})[el.dataset.in]=el.value})}

  async function check(s,btn){
    keepInputs();
    const sel=S.sel[s.id]||{};let answer;
    if(s.answer_type==='choice'){
      if(!Number.isInteger(sel.choice)){say(T.pick);return}
      answer=s.number_part?{choice:sel.choice,number:(sel.number||'').trim()}:sel.choice;
      if(s.number_part&&!answer.number){say(T.num);return}
    }else if(s.answer_type==='number'){
      const num=(sel.number||'').trim();if(!num){say(T.num);return}
      answer=s.number_part?{number:num,part:(sel.part||'').trim()}:num;
      if(s.number_part&&!answer.part){say(T.num);return}
    }else if(s.answer_type==='text'){
      answer=(sel.text||'').trim();if(!answer){say(T.txt);return}
    }else if(s.answer_type==='read'){
      answer={ok:rdOf(s).ok.map(v=>v!==false)};
    }else if(s.answer_type==='video'){
      answer={watched:true};
    }else{say(T.browser);return}
    if(S.busy)return;S.busy=true;btn.disabled=true;
    const L=S.lesson,rid=uuid(); // обрыв сети — повторяем тем же request_id: сервер не запишет вторую попытку
    const send=()=>api('/api/answer',{method:'POST',body:JSON.stringify({lesson_id:L.id,step_id:s.id,request_id:rid,hints_used:S.hints[s.id]||0,lang,answer})});
    let r=await send().catch(()=>null);
    if(!r)r=await send().catch(()=>null);
    S.busy=false;
    if(S.lesson!==L)return; // студент уже ушёл из урока — ответ к этому экрану не относится
    btn.disabled=false;
    const here=()=>(S.view==='step'||S.view==='luk'&&!S.lukSum)&&S.lesson.steps[S.idx]===s;
    const redraw=()=>{if(here())S.view==='luk'?showLuk():lesson();else if(S.view==='map')showMap()}; // A11: ушёл на карту или на другой уровень — экран не подменяем
    if(!r){if(here())say(T.fail);redraw();return}
    if(r.status===422){say(T.browser);redraw();return}
    if(!r.ok){say(srvMsg(r));redraw();return}
    const res={...r.j,answered:Number.isInteger(sel.choice)?sel.choice:null};S.result[s.id]=res;
    const fresh=!(s.id in S.first)&&!(S.lastAttempt&&S.lastAttempt[s.id]&&S.lastAttempt[s.id].correct===false); // первая попытка по шагу
    if(res.correct!==null&&!(s.id in S.first))S.first[s.id]=res.correct===true;
    gameMark(s,res,fresh);
    if(res.correct===true){S.solved.add(s.id);if(res.reveal)S.reveal[s.id]=res.reveal}
    if(S.game&&s.game==='luk'){ // A14: промах помечаем на мишени и сразу открываем подсказку; попадание — со стрелой
      if(res.correct===false&&res.answered!==null){(S.miss[s.id]=S.miss[s.id]||new Set()).add(res.answered);if(!S.hints[s.id]&&(s.hints||[]).length)S.hints[s.id]=1}
      if(res.correct===null)S.neutral.add(s.id);
      if(res.correct!==null)S.lukAnim=s.id} // выстрел (попадание и промах) со стрелой от лука
    if(res.progress)S.progress=res.progress;
    // С первой попытки: сохранено — знает сервер; демо — считаем сами
    if(s.independent&&res.correct!==null){S.indepTries=(S.indepTries||0)+1;if(res.correct===true&&S.firstTry===null)S.firstTry=S.indepTries===1}
    redraw();
  }

  // ── A15: личный вопрос (answer_type open, сервер A10 — docs/ai-ask.md) ──
  // Тьютор задаёт вопрос шага, участник отвечает своими словами; Тьютор уточняет или записывает ответ в тетрадь.
  // Тьютор выключен, демо или нет согласий — обычный ответ: любой непустой текст записывается как есть.
  // Задание как разговор (закрытая v2): вступление (intro), «Ваши баллы» (scores.from), уточнение автора (followup) —
  // Тьютор задаёт его после ответа без ИИ, ответ дописывается в ту же строку тетради через перевод строки, и только
  // потом «Записано в тетрадь». Пока Тьютор отвечает, у эксперта — «печатает» (три точки).
  function askOf(s){return S.ask[s.id]=S.ask[s.id]||{msgs:[],busy:false,draft:'',edit:false}}
  const fuOf=s=>s.answer_type==='open'&&s.followup&&typeof s.followup.text==='string'&&s.followup.text.trim()?s.followup:null;
  // ждём ответ на уточнение: ответ на вопрос записан, второй строки нет (open сжимает пробелы — своего перевода строки в ответе нет)
  const fuPend=s=>{const v=S.notebook[s.id];return !!fuOf(s)&&S.solved.has(s.id)&&typeof v==='string'&&!!v.trim()&&!v.includes('\n')&&!askOf(s).edit};
  const fuActs=s=>{const f=fuOf(s),a=askOf(s);return f.help&&!a.fuHint?`<div class="actions"><button type="button" class="btn secondary" data-act="fuhint" ${a.busy||a.typing?'disabled':''}>${T.hint(1,1)}</button></div>`:''};
  function fuHint(s){const a=askOf(s),f=fuOf(s);if(!f||!f.help||a.fuHint||a.busy||a.typing)return;
    a.fuHint=true;a.typing=true;lesson();
    setTimeout(()=>{a.typing=false;a.msgs.push({who:'ai',text:f.help,pose:'hint'});if(S.view==='step'&&S.lesson&&S.lesson.steps[S.idx]===s)lesson()},S.game?700:0)}
  const askIntro=s=>typeof s.intro==='string'&&s.intro.trim()?`<div class="lv-msgs"><div class="lv-msg ai"><b>${tName()}</b>${esc(s.intro)}</div></div>`:'';
  // «Ваши баллы» под вопросом: темы шага score (scores.from) из тетради по сумме баллов; без них — ответы из другого урока (askRecall, п. 9б)
  function askScores(s){const src=s.scores&&S.lesson.steps.find(x=>x.id===s.scores.from),nb=src&&src.score?nbOf(src.id):null;if(!nb||!Array.isArray(nb.rows)||!nb.rows.length)return askRecall(s);
    if(!src.score.from){const c=src.score,v=nb.rows[0].values||[];return `\n\n<strong>${T.askScores}:</strong>${c.criteria.map((cr,i)=>`\n${esc((c.short||c.criteria)[i])}: ${v[i]==null?'—':T.podPts(v[i],c.max)}`).join('')}`} // самооценка: пункт и балл
    const rs=nb.rows.map(r=>({topic:r.topic,sum:r.values.reduce((x,y)=>x+y,0)})).sort((x,y)=>y.sum-x.sum);
    return `\n\n<strong>${T.askScores}:</strong>${rs.map(r=>`\n${esc(r.topic)}: ${T.podPts(r.sum,nb.max)}`).join('')}`}
  const typingHtml=()=>S.game?`<div class="lv-msg ai lv-typing" role="status" aria-label="${T.askTyping}"><b>${tWho()}</b><span aria-hidden="true"><i></i><i></i><i></i></span></div>`:`<div class="lv-msg note">${T.thinking}</div>`;
  function askHtml(s){
    const a=askOf(s),saved=S.notebook[s.id],solved=S.solved.has(s.id),pend=fuPend(s);
    if(pend&&!a.msgs.length)a.msgs.push({who:'me',text:saved},{who:'ai',text:fuOf(s).text,pose:'clarify'}); // вернулись к уроку: ответ записан, уточнение ждёт
    const lastAi=a.msgs.map(m=>m.who).lastIndexOf('ai'); // A12: последняя реплика Тьютора с позой (уточняет, спокоен), прежние с подписью «Тьютор»
    const msgs=a.msgs.map((m,i)=>m.who==='me'?`<div class="lv-msg me">${esc(m.text)}</div>`:m.who==='note'?`<div class="lv-msg note">${esc(m.text)}</div>`:S.game&&i===lastAi?tSay(m.pose||'listen',esc(m.text)):`<div class="lv-msg ai"><b>${tName()}</b>${esc(m.text)}</div>`).join('')+(a.busy||a.typing?typingHtml():'');
    const note=solved&&saved&&!a.edit&&!pend?`<div class="lv-nb"><b>${T.askSaved}</b><p>${esc(saved)}</p><button type="button" class="btn plain lv-small" data-act="oedit">${T.askEdit}</button></div>`:'';
    const form=!solved||a.edit||!saved||pend?`<div class="lv-ask"><textarea maxlength="1000" data-oq aria-label="${T.txtLabel}" placeholder="${esc(T.askPh)}" ${a.busy?'disabled':''}>${esc(a.draft)}</textarea><div class="row"><button type="button" class="btn primary" data-act="osend" ${a.busy||S.busy?'disabled':''}>${T.askSend}</button><span class="cnt" data-ocnt>${a.draft.length}/1000</span></div></div>`:'';
    return (msgs?`<div class="lv-msgs">${msgs}</div>`:'')+note+form;
  }
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  async function askSend(s){
    const a=askOf(s);if(a.busy||a.typing||S.busy)return; // двойное нажатие — молча
    const text=(a.draft||'').trim();if(!text){say(T.txt);return}
    const L=S.lesson,rid=uuid(),fu=fuPend(s),t0=Date.now(),more=fu?{followup:true}:{}; // fu — ответ на уточнение автора
    a.msgs.push({who:'me',text});a.draft='';a.busy=true;S.busy=true;lesson();
    let r=null,ai=S.canSave&&S.tutorOn;
    if(ai){const send=()=>api('/api/tutor',{method:'POST',body:JSON.stringify({lesson_id:L.id,step_id:s.id,mode:'ask',request_id:rid,answer:text,lang,...more})},55000);
      // обрыв и «ответ ещё готовится» (409 in_progress) — тем же request_id: сервер не спросит ИИ второй раз и не запишет вторую попытку (#127).
      // Сервер ждёт первый запрос до ~40 с, поэтому ждём дольше (55 с).
      const until=Date.now()+90000; // всего не дольше полутора минут, даже на медленной сети
      for(let k=0;k<4;k++){r=await send().catch(()=>null);const wait=r&&r.status===409&&r.j&&r.j.error==='in_progress';if(!wait&&r)break;if(k<3&&Date.now()+2500<until)await sleep(2500);else break}
      // тьютор выключили или нет согласий — тот же ответ обычным путём, шаг не застревает
      if(r&&r.status===403&&r.j&&(r.j.error==='tutor_off'||r.j.error==='no_consent')){S.tutorOn=false;if(r.j.error==='no_consent')S.canSave=false;ai=false;r=null}}
    if(!ai){const send=()=>api('/api/answer',{method:'POST',body:JSON.stringify({lesson_id:L.id,step_id:s.id,request_id:rid,hints_used:S.hints[s.id]||0,lang,answer:text,...more})});
      r=await send().catch(()=>null);if(!r)r=await send().catch(()=>null)}
    if(S.game&&r&&r.ok)await sleep(Math.max(0,700-(Date.now()-t0))); // «печатает»: без ИИ ответ приходит сразу, а Тьютор как будто пишет
    if(S.lesson!==L)return; // участник уже ушёл из урока: занятость снимет новый урок (open)
    a.busy=false;S.busy=false;
    const keep=m=>{a.msgs.pop();a.draft=text;a.msgs.push({who:'note',text:m})}; // не записано — текст возвращаем в поле
    if(!r)keep(T.fail);
    else if(r.status===409&&r.j&&r.j.error==='in_progress')keep(T.askWait);
    else if(!r.ok)keep(r.j&&r.j.error==='pii_in_answer'&&r.j.message?r.j.message:srvMsg(r)); // просьбу убрать личные данные сервер пишет на языке урока
    else if(ai){const j=r.j;
      if(j.verdict==='accept'||j.verdict==='fallback')askDone(s,fu,typeof j.text==='string'&&j.text.trim()?j.text:text,j.progress,j.message,j.verdict==='accept'?'happy':'listen');
      else{a.msgs.push({who:'ai',text:j.message||'',pose:j.verdict==='clarify'?'clarify':j.verdict==='help'?'hint':j.kind==='crisis'?'calm':'listen'});if(j.kind==='blocked'){a.msgs.splice(-2,1);a.draft=text}if(j.verdict==='help'&&fu)a.fuHint=true}} // личные данные: свой ответ — в поле, исправить
    else if(r.j.help){a.msgs.push({who:'ai',text:r.j.feedback||'',pose:'hint'});if(fu)a.fuHint=true} // «не знаю»: подсказка, ответ не записан
    else if(r.j.correct===true)askDone(s,fu,typeof r.j.text==='string'&&r.j.text?r.j.text:fu?S.notebook[s.id]+'\n'+text.replace(/\s+/g,' '):text,r.j.progress,''); // демо: строку тетради собираем сами
    else keep(r.j.feedback||T.fail);
    // перерисовать то, что сейчас на экране: участник мог уйти на карту или другой уровень, пока ответ готовился
    if(S.view==='step')lesson();else if(S.view==='luk')showLuk();else if(S.view==='map')showMap();
  }
  // Ответ записан. На вопрос шага с уточнением автора Тьютор сразу уточняет (реплику ИИ не показываем: уточнение одно),
  // «Записано в тетрадь» — после ответа на уточнение. «Изменить ответ» — разговор заново, прежний ответ на уточнение — в поле.
  function askDone(s,fu,text,progress,msg,pose){const a=askOf(s),f=fuOf(s);
    if(f&&!fu){askSaved(s,text,progress,'');a.msgs.push({who:'ai',text:f.text,pose:'clarify'});a.draft=a.fuDraft||'';a.fuDraft='';a.fuHint=false;return}
    askSaved(s,text,progress,fu?'':msg,pose)}
  function askSaved(s,text,progress,msg,pose){const a=askOf(s);
    if(msg)a.msgs.push({who:'ai',text:msg,pose:pose||'happy'});
    S.notebook[s.id]=text;a.edit=false;S.solved.add(s.id);if(progress)S.progress=progress;
    if(!(s.id in S.first))S.first[s.id]=true}
  // ── A15б: личные задания — «Мои темы», «Оценка тем», «Пьедестал» (api/_lib/personal.ts) ──
  // Верного ответа нет: сервер проверяет форму и пишет в тетрадь. Темы для оценки и баллы для пьедестала — из тетради
  // (notebook) или из того, что участник сделал в этой сессии (демо).
  const PERS=['topics','score','podium'],isPers=s=>PERS.includes(s.answer_type);
  const nbOf=id=>{const e=S.notebook[id];return e&&typeof e==='object'?e:null};
  // Темы, вписанные до «Готово», телефон помнит (localStorage): закрыли приложение посреди шага — вернулись, темы на месте (Эльвира 09.12)
  const tpKey=s=>'lv-tp:'+(S.lesson&&S.lesson.id)+':'+s.id;
  function tpKeep(s,x){try{if(x&&((x.items||[]).length||x.tpDraft))localStorage.setItem(tpKey(s),JSON.stringify({items:x.items||[],draft:x.tpDraft||''}));else localStorage.removeItem(tpKey(s))}catch(e){}}
  function tpLoad(s){try{const d=JSON.parse(localStorage.getItem(tpKey(s))||'null');return {items:Array.isArray(d&&d.items)?d.items.filter(t=>typeof t==='string').slice(0,10):[],draft:d&&typeof d.draft==='string'?d.draft:''}}catch(e){return {items:[],draft:''}}}
  function tpClear(s){try{localStorage.removeItem(tpKey(s))}catch(e){}}
  const kOf=t=>t.replace(/\s+/g,' ').trim().toLowerCase();
  function selOf(s){const x=S.sel[s.id]=S.sel[s.id]||{};
    if(s.answer_type==='topics'&&!x.items){x.items=((nbOf(s.id)||{}).items||[]).slice();if(!x.items.length){const d=tpLoad(s);x.items=d.items;if(d.draft&&!x.tpDraft)x.tpDraft=d.draft}}
    if(s.answer_type==='score'&&!x.vals){x.vals={};x.i=0;const nb=nbOf(s.id);(nb&&nb.rows||[]).forEach(r=>{x.vals[kOf(r.topic||'')]=r.values.slice()})}
    if(s.answer_type==='score'&&s.score)for(const k in x.vals){const v=x.vals[k],n=s.score.criteria.length;if(v.length!==n)x.vals[k]=s.score.criteria.map((_,i)=>v[i]>=s.score.min&&v[i]<=s.score.max?v[i]:0)} // автор поменял число критериев — лишнее отрезаем, новое «не оценено"
    if(s.answer_type==='podium'&&x.q===undefined){x.q=0;x.no=false;x.pick=0}
    return x}
  const topicsFor=s=>{if(s.score&&!s.score.from)return [''];const src=s.score&&S.lesson.steps.find(x=>x.id===s.score.from);return src&&(nbOf(src.id)||{}).items||[]}; // только записанные темы: черновик при «Изменить» не в счёт
  const rowsFor=s=>{const src=s.podium&&s.podium.from&&S.lesson.steps.find(x=>x.id===s.podium.from);if(!src||!src.score||!src.score.from)return null;const nb=nbOf(src.id);if(!nb||!Array.isArray(nb.rows)||!nb.rows.length)return null;
    return {max:nb.max,src,rows:nb.rows.map(r=>({topic:r.topic,values:r.values,sum:r.values.reduce((a,b)=>a+b,0)})).sort((a,b)=>b.sum-a.sum)}};
  // Какую тему оцениваем сейчас: Тьютор называет её в пузыре, а над критериями список всех тем (Бахытжан 09.12: «не помню, какая тема»)
  function scCur(s){if(s.answer_type!=='score'||!s.score||!s.score.from)return null;const x=selOf(s);if(S.solved.has(s.id)&&!x.edit)return null;
    const ts=topicsFor(s);if(!ts.length)return null;const i=Math.min(x.i||0,ts.length-1);return {ts,i,t:ts[i],x}}
  const scSay=s=>{const c=scCur(s);return c?`<strong>${esc(T.scNow(c.t))}</strong>\n\n`:''};
  function scList(s){const c=scCur(s);if(!c||c.ts.length<2)return '';const n=s.score.criteria.length;
    return `<div class="lv-sclist" aria-label="${esc(T.scList)}">${c.ts.map((t,j)=>{const v=c.x.vals[kOf(t)]||[],ok=v.length===n&&v.every(q=>q>0);
      return `<span class="lv-scit${j===c.i?' on':ok?' ok':''}"${j===c.i?' aria-current="step"':''}>${j+1}. ${esc(t)}${ok&&j!==c.i?' ✓':''}</span>`}).join('')}</div>`}
  // Куда ведёт «нет» самопроверки: back — один шаг на все вопросы или список, по шагу на каждый вопрос (п. 14 генпрогона)
  const backOf=(c,q)=>Array.isArray(c.back)?c.back[q||0]:c.back;
  function persHtml(s){const x=selOf(s);return (x.stale&&x.edit?`<p class="feedback neutral" role="status">${s.answer_type==='score'?T.psStaleSc:T.psStalePod}</p>`:'')+persBody(s)}
  function persBody(s){
    const x=selOf(s),solved=S.solved.has(s.id)&&!x.edit,busy=S.busy?'disabled':'';
    if(s.answer_type==='topics'){const c=s.topics||{min:1,max:5},n=x.items.length;
      const chips=`<div class="lv-chips">${x.items.map((t,i)=>`<span class="lv-chip">${esc(t)}${solved?'':`<button type="button" data-act="tpdel" data-i="${i}" aria-label="${T.tpDel}">×</button>`}</span>`).join('')}</div>`;
      if(solved)return chips+`<button type="button" class="btn plain lv-small" data-act="pedit">${T.psEdit}</button>`;
      const add=n<c.max?`<div class="lv-ask"><div class="row"><input class="input" style="flex:1;min-width:0" data-tpin maxlength="80" autocomplete="off" placeholder="${esc(c.placeholder||T.tpPh)}" value="${esc(x.tpDraft||'')}">${S.game?`<button type="button" class="btn secondary lv-tpadd" data-act="tpadd" aria-label="${T.tpAdd}">＋</button>`:`<button type="button" class="btn secondary" data-act="tpadd">＋ ${T.tpAdd}</button>`}</div>${S.game?`<p class="small muted" style="margin:6px 0 0">${T.tpVoice}</p>`:''}</div>`:`<p class="small">${T.tpFull(c.max)}</p>`;
      return chips+add+`<div class="actions"><button type="button" class="btn primary" data-act="psave" ${n<c.min||S.busy?'disabled':''}>${n<c.min?T.tpNeed(c.min-n):T.tpDone(n)}</button></div>`}
    if(s.answer_type==='score'){const c=s.score,ts=topicsFor(s),self=!c.from,sumOn=c.show_sum!==false;
      if(!ts.length)return `<p class="small">${T.scNoTopics}</p>`;
      if(solved){const nb=nbOf(s.id);return (nb?scoreTable(s,nb,null):'')+`<button type="button" class="btn plain lv-small" data-act="pedit">${T.psEdit}</button>`}
      const i=Math.min(x.i||0,ts.length-1),t=ts[i],k=kOf(t),v=x.vals[k]=x.vals[k]||c.criteria.map(()=>0),sum=v.reduce((a,b)=>a+b,0),full=v.every(z=>z>0),allFull=ts.every(z=>(x.vals[kOf(z)]||[]).length===c.criteria.length&&x.vals[kOf(z)].every(q=>q>0));
      const nums=[];for(let j=c.min;j<=c.max;j++)nums.push(j);
      // подпись над критериями — из урока (title), иначе «Оценка · тема k из n»; у самооценки без тем — без названия темы
      const head=c.title?esc(c.title)+(ts.length>1?` · ${i+1}/${ts.length}`:''):self?T.scSelf:T.scOf(i+1,ts.length);
      return `<div class="eyebrow" style="margin-top:12px">${head}</div>${self?'':scList(s)+`<h3 class="lv-sct">${esc(t)}</h3>`}<p class="small">${sumOn?T.scHow(c.min,c.max):T.scHow1(c.min,c.max)}</p>`+
        c.criteria.map((cr,ci)=>`<div class="lv-crit"><div class="l"><span>${esc(cr)}</span><b>${v[ci]||''}</b></div><div class="lv-sc" role="group" aria-label="${esc(cr)}">${nums.map(j=>`<button type="button" data-act="sc" data-c="${ci}" data-v="${j}" class="${v[ci]&&j<=v[ci]?'on':''}" aria-pressed="${v[ci]===j}">${j}</button>`).join('')}</div></div>`).join('')+
        (sumOn?`<div class="lv-sum"><span>${T.scSum}</span><b>${sum} / ${c.max*c.criteria.length}</b></div>`:'')+`<div class="actions">${i>0?`<button type="button" class="btn plain" data-act="scprev">${T.scPrev}</button>`:''}${i<ts.length-1?`<button type="button" class="btn primary" data-act="scnext" ${full?'':'disabled'}>${T.scNext}</button>`:`<button type="button" class="btn primary" data-act="psave" ${allFull&&!S.busy?'':'disabled'}>${T.scDone}</button>`}</div>`}
    if(s.answer_type==='podium'){const c=s.podium,yes=esc(c.yes||T.psYes),no=esc(c.no||T.psNo),onNo=c.on_no?esc(c.on_no):null;
      if(!c.from){const qs=c.questions,nb=nbOf(s.id),head=c.title?`<div class="eyebrow" style="margin-top:12px">${esc(c.title)}</div>`:'';
        // самопроверка без тем: вопросы по одному; «нет» — текст автора и назад к шагу back; «да» на все — в тетрадь
        if(solved&&nb&&nb.done)return head+`<div class="lv-nb"><b>${T.selfDone}</b></div><button type="button" class="btn plain lv-small" data-act="pedit">${T.selfAgain}</button>`;
        if(x.no){const id=backOf(c,x.nq),bk=id&&S.lesson.steps.find(z=>z.id===id);return head+tSay('encourage',onNo||T.selfNo)+`<div class="actions"><button type="button" class="btn primary" data-act="pagain">${T.selfAgain}</button>${bk?`<button type="button" class="btn secondary" data-act="pback">${esc(T.selfBack(bk.title))}</button>`:''}</div>`}
        return head+tSay('clarify',`<span class="small muted">${T.selfQ(x.q+1,qs.length)}</span><br><strong style="display:block;margin-top:4px">${esc(qs[x.q])}</strong>`)+`<div class="actions"><button type="button" class="btn primary" data-act="pyes" ${busy}>${yes}</button><button type="button" class="btn secondary" data-act="pno" ${busy}>${no}</button></div>`}
      const r=rowsFor(s);
      if(!r)return `<p class="small">${T.podNoRows}</p>`;
      const top=r.rows.slice(0,3),pod=(z,cls,no)=>z?`<div class="${cls}">${no===1&&S.game?`<img class="lv-podhero" src="${TI('jump')}" alt="" aria-hidden="true">`:''}${esc(z.topic)}<small>${T.podPts(z.sum,r.max)}</small><div class="col">${no}</div></div>`:'';
      const stand=`<div class="eyebrow" style="margin-top:12px;text-align:center">${c.title?esc(c.title):T.podTitle}</div><div class="lv-pod">${pod(top[1],'p2',2)}${pod(top[0],'p1',1)}${pod(top[2],'p3',3)}</div>`;
      const nb=nbOf(s.id);
      if(solved&&nb)return stand+`<div class="lv-nb"><b>${esc(T.podChosen(nb.topic))}</b></div><button type="button" class="btn plain lv-small" data-act="pedit">${T.psEdit}</button>`;
      const ch=r.rows[Math.min(x.pick||0,r.rows.length-1)],qs=s.podium.questions,nx=r.rows.length>1?r.rows[((x.pick||0)+1)%r.rows.length]:null;
      if(x.no)return stand+tSay('encourage',onNo||T.podNo)+`<div class="actions"><button type="button" class="btn primary" data-act="prescore">${T.podRescore}</button>${nx?`<button type="button" class="btn secondary" data-act="pother">${esc(T.podOther(nx.topic))}</button>`:''}</div>`;
      return stand+tSay(null,`${esc(T.podCheck(ch.topic))}<br><br><span class="small muted">${T.podQ(x.q+1,qs.length)}</span><br><strong style="display:block;margin-top:4px">${esc(qs[x.q])}</strong>`)+`<div class="actions"><button type="button" class="btn primary" data-act="pyes" ${busy}>${yes}</button><button type="button" class="btn secondary" data-act="pno" ${busy}>${no}</button></div>`}
    return ''}
  async function persClick(a,b){const s=S.lesson.steps[S.idx];if(!s||!isPers(s)||S.busy)return;const x=selOf(s); // идёт запись — ничего не меняем
    if(a==='tpadd'){const inp=root.querySelector('[data-tpin]'),v=(inp?inp.value:x.tpDraft||'').replace(/\s+/g,' ').trim();if(!v)return;
      if(x.items.some(t=>kOf(t)===kOf(v))){say(T.tpDup);return}if(x.items.length>=(s.topics||{max:5}).max)return;
      x.items.push(v);x.tpDraft='';tpKeep(s,x);lesson();focusIn(root.querySelector('[data-tpin]'));return}
    if(a==='tpdel'){x.items.splice(+b.dataset.i,1);tpKeep(s,x);lesson();return}
    if(a==='pedit'){x.edit=true;if(s.answer_type==='podium'){x.q=0;x.no=false;x.pick=0}if(s.answer_type==='score')x.i=0;lesson();return}
    if(a==='sc'){const ts=topicsFor(s),t=ts[Math.min(x.i||0,ts.length-1)],k=kOf(t);(x.vals[k]=x.vals[k]||s.score.criteria.map(()=>0))[+b.dataset.c]=+b.dataset.v;lesson();return}
    if(a==='scprev'){x.i=Math.max(0,(x.i||0)-1);lesson(true);return}
    if(a==='scnext'){x.i=(x.i||0)+1;lesson(true);return}
    if(a==='pno'){x.nq=x.q;x.q=0;x.no=true;lesson();return} // запоминаем вопрос с «нет»: у вопроса своя точка возврата (п. 14)
    if(a==='pagain'){x.q=0;x.no=false;lesson();return}
    if(a==='pback'){const j=S.lesson.steps.findIndex(z=>z.id===backOf(s.podium,x.nq));if(j<0)return;x.q=0;x.no=false;S.idx=j;lesson(true);return}
    if(a==='pother'){const r=rowsFor(s);x.pick=r?((x.pick||0)+1)%r.rows.length:0;x.q=0;x.no=false;lesson();return}
    if(a==='prescore'){const r=rowsFor(s);if(!r)return;const j=S.lesson.steps.indexOf(r.src),sx=selOf(r.src);sx.edit=true;sx.i=0;x.no=false;x.q=0;x.pick=0;S.idx=j;lesson(true);return} // после новой оценки самопроверка снова с первой темы
    if(a==='pyes'){if(x.q<s.podium.questions.length-1){x.q++;lesson();return}
      if(!s.podium.from){persSave(s,{done:true});return}
      const r=rowsFor(s);if(!r)return;persSave(s,{topic:r.rows[Math.min(x.pick||0,r.rows.length-1)].topic});return}
    if(a==='psave'){
      if(s.answer_type==='topics'){tpClear(s);persSave(s,x.items.slice())}
      if(s.answer_type==='score'){const ts=topicsFor(s);persSave(s,ts.map(t=>s.score.from?{topic:t,values:x.vals[kOf(t)]}:{values:x.vals[kOf(t)]}))}}}
  async function persSave(s,answer){
    if(S.busy)return;S.busy=true;lesson();
    const L=S.lesson,rid=uuid(),send=()=>api('/api/answer',{method:'POST',body:JSON.stringify({lesson_id:L.id,step_id:s.id,request_id:rid,hints_used:S.hints[s.id]||0,lang,answer})});
    let r=await send().catch(()=>null);if(!r)r=await send().catch(()=>null);
    S.busy=false;if(S.lesson!==L)return;
    if(!r)say(T.fail);
    else if(!r.ok)say(r.j&&r.j.error==='pii_in_answer'&&r.j.message?r.j.message:srvMsg(r));
    else if(r.j.correct===true){const x=selOf(s);
      const before=JSON.stringify(nbOf(s.id));
      S.notebook[s.id]=s.answer_type==='topics'?{items:answer}:s.answer_type==='score'?{rows:answer,max:s.score.max*s.score.criteria.length}:answer.done?{done:true}:{topic:answer.topic};
      x.edit=false;x.stale=false;S.solved.add(s.id);if(r.j.progress)S.progress=r.j.progress;if(!(s.id in S.first))S.first[s.id]=true;
      if(s.answer_type==='podium'){x.q=0;x.no=false}
      if(before!=='null'&&before!==JSON.stringify(S.notebook[s.id])&&staleAfter(s)){const j=S.lesson.steps.findIndex(d=>isPers(d)&&S.sel[d.id]&&S.sel[d.id].stale);
        if(S.view==='step'&&S.lesson.steps[S.idx]===s&&j>=0){S.idx=j;lesson(true);return}}} // сразу к шагу, который надо обновить
    if(S.view==='step')lesson();else if(S.view==='luk')showLuk();else if(S.view==='map')showMap()}
  // Темы или оценка изменились после записи — зависимые шаги (from) снова открыты для правки: старая таблица и пьедестал
  // остаются в тетради, пока участник не запишет новые; на шаге — пояснение, почему
  function staleAfter(src){let any=false;for(const d of S.lesson.steps){const c=d.score||d.podium;if(!isPers(d)||!c||c.from!==src.id||!S.notebook[d.id])continue;
    const y=selOf(d);y.edit=true;y.stale=true;any=true;if(d.answer_type==='score')y.i=0;if(d.answer_type==='podium'){y.q=0;y.no=false;y.pick=0}staleAfter(d)}return any}
  const isStale=x=>isPers(x)&&!!(S.sel[x.id]&&S.sel[x.id].stale);
  // Таблица оценки для тетради: темы × критерии (номера, легенда ниже), Σ; выбранная на пьедестале тема выделена
  // п. 12 генпрогона (решение Светланы 07.12): в самооценке подсвечены 2–3 пункта с наименьшими баллами — «с чего начать».
  // Не больше трёх, при равных баллах — по порядку списка; пункт с наибольшим баллом таблицы не подсвечиваем (всё поровну — подсветки нет)
  const lowOf=v=>{const ok=v.filter(Number.isFinite),hi=Math.max(...ok);return new Set(v.map((x,i)=>[x,i]).filter(([x])=>Number.isFinite(x)&&x<hi).sort((a,b)=>a[0]-b[0]||a[1]-b[1]).slice(0,3).map(([,i])=>i))};
  function scoreTable(s,nb,win){const c=s.score,n=c.criteria.length,sumOn=c.show_sum!==false,leg=sumOn?T.nbLegend(c.min,c.max,nb.max||c.max*n):T.nbLegend1(c.min,c.max);
    // самооценка без тем: пункт и балл строками (короткое название, полное — в подсказке)
    if(!c.from){const v=(nb.rows[0]||{}).values||[];
      const lo=S.game?lowOf(v):new Set();
      return `${lo.size?`<div class="lv-locap"><i aria-hidden="true"></i>${T.lowCap}</div>`:''}<table class="lv-stbl">${c.criteria.map((cr,i)=>`<tr${lo.has(i)?' class="lo"':''}><td title="${esc(cr)}">${esc((c.short||c.criteria)[i])}</td><td class="tot">${v[i]==null?'':v[i]}</td></tr>`).join('')}${sumOn?`<tr><td>Σ</td><td class="tot">${v.reduce((a,b)=>a+b,0)}</td></tr>`:''}</table><div class="small muted" style="margin-top:4px">${leg}</div>`}
    const heads=c.criteria.map((_,i)=>`<th title="${esc((c.short||c.criteria)[i])}">${i+1}</th>`).join('');
    const rows=nb.rows.map(r=>({...r,sum:r.values.reduce((a,b)=>a+b,0)})).sort((a,b)=>b.sum-a.sum);
    return `<table class="lv-stbl"><tr><th>${T.nbTopic}</th>${heads}${sumOn?'<th>Σ</th>':''}</tr>${rows.map(r=>`<tr class="${win&&kOf(win)===kOf(r.topic)?'win':''}"><td>${esc(r.topic)}</td>${r.values.map(v=>`<td>${v}</td>`).join('')}${sumOn?`<td class="tot">${r.sum}</td>`:''}</tr>`).join('')}</table><div class="small muted" style="margin-top:4px">${c.criteria.map((cr,i)=>`${i+1}. ${esc(cr)}`).join('<br>')}<br>${leg}</div>`}
  // Тетрадь: ответы участника на личные вопросы урока, по порядку шагов
  // Пункт тетради: текст (для копирования) и разметка; оценка — таблицей
  const winTopic=()=>{const p=S.lesson.steps.find(x=>x.answer_type==='podium'&&typeof (nbOf(x.id)||{}).topic==='string');return p?nbOf(p.id).topic:null}; // самопроверка ({done}) темы не даёт
  function nbItems(){const out=[],lb=x=>typeof x.result_label==='string'&&x.result_label.trim()?x.result_label:x.title; // ответ — короткой подписью, как в «Ваш результат в тетради» (п. 8б)
    for(const x of S.lesson.steps){const e=S.notebook[x.id];if(!e)continue;
      if(x.answer_type==='open'&&typeof e==='string')out.push({t:lb(x),a:e,h:`<p>${esc(e)}</p>`});
      else if(x.answer_type==='topics'&&e.items)out.push({t:x.title,a:e.items.map(z=>'• '+z).join('\n'),h:`<p>${esc(e.items.map(z=>'• '+z).join('\n'))}</p>`});
      else if(x.answer_type==='score'&&e.rows&&x.score&&!x.score.from){const c=x.score,v=(e.rows[0]||{}).values||[];
        out.push({t:x.title,a:c.criteria.map((cr,i)=>`${(c.short||c.criteria)[i]}: ${v[i]==null?'—':T.podPts(v[i],c.max)}`).join('\n'),h:scoreTable(x,e,null)})}
      else if(x.answer_type==='score'&&e.rows&&x.score){const sumOn=x.score.show_sum!==false,rs=e.rows.map(r=>({topic:r.topic,values:r.values,sum:r.values.reduce((a,b)=>a+b,0)})).sort((a,b)=>b.sum-a.sum);
        out.push({t:x.title,a:rs.map(r=>`${r.topic}: ${sumOn?T.podPts(r.sum,e.max):r.values.join(', ')}`).join('\n'),h:scoreTable(x,e,winTopic())})}
      else if(x.answer_type==='podium'&&e.topic)out.push({t:x.title,a:T.podChosen(e.topic),h:`<p>${esc(T.podChosen(e.topic))}</p>`})
      else if(x.answer_type==='podium'&&e.done)out.push({t:x.title,a:T.selfDone,h:`<p>${esc(T.selfDone)}</p>`})}
    return out}
  // Прошлые проходы (эксперт, 021, решение Светланы 07.12): «Пройти заново» не теряет ответы. Есть прошлые — сверху
  // текущий «Проход N (текущий)», ниже прошлые от нового к старому: рядом то, с чем сравнивать. Нет — тетрадь как раньше.
  const pastOf=ps=>(Array.isArray(ps)?ps:[]).filter(p=>p&&Number.isInteger(p.pass)&&p.notebook&&typeof p.notebook==='object').sort((a,b)=>b.pass-a.pass);
  function nbPasses(n,cur){const ps=pastOf(n.passes);if(!ps.length)return [{t:'',it:cur}];
    return [{t:T.nbPassNow(ps[0].pass+1),it:cur,now:true},...ps.map(p=>({t:T.nbPass(p.pass),it:nbWith({steps:n.steps,notebook:p.notebook},nbItems)}))].filter(b=>b.it.length)}
  function nbBlocks(n){const row=x=>`<div class="lv-nbi"><b>${esc(x.t)}</b>${x.h}</div>`;
    return nbPasses(n,nbWith(n,nbItems)).map(b=>b.t?`<div class="lv-nbpass${b.now?' now':''}"><div class="lv-nbph">${esc(b.t)}</div>${b.it.map(row).join('')}</div>`:b.it.map(row).join('')).join('')}
  // Подсказка в пузыре Тьютора: где снова увидеть свои ответы (кнопка «📒 Тетрадь» в панели) — там, где их надо вспомнить
  function nbHint(s){if(!S.game)return '';const t=s.answer_type;
    if(t==='topics')return '\n\n'+esc(T.nbHintTp);
    return t==='score'||t==='podium'||t==='open'&&(s.scores||s.recall)?'\n\n'+esc(T.nbHint):''}
  // «📒 Тетрадь» с любого шага: шторка поверх шага (шаг не перерисовываем — вписанное и видео на месте). Сверху этот урок
  // (ответы из памяти урока), ниже прошлые уроки из GET /api/notebook — как тетрадь на экране «Награды»
  async function nbSheet(){const L=S.lesson;if(!L||document.getElementById('lv-sheet'))return;
    const cur=nbBlocks({steps:L.steps,notebook:S.notebook,passes:S.passes});
    const w=document.createElement('div');w.id='lv-sheet';w.className='lv-sheetbg';
    w.innerHTML=`<div class="lv-sheet" role="dialog" aria-modal="true" aria-label="${esc(T.nbSheet)}"><div class="lv-sheetbar"></div><div class="lv-sheeth"><b>${esc(T.nbSheet)}</b><button type="button" class="lv-sheetx" data-x aria-label="${esc(T.nbClose)}">×</button></div>`
      +`<div class="lv-awnote"><b>${esc(L.title)} · ${esc(T.nbNow)}</b>${cur||`<p class="small muted" style="margin:6px 0 0">${esc(T.nbEmpty)}</p>`}</div><div data-more><p class="small muted">${esc(T.nbLoading)}</p></div>`
      +`<button type="button" class="btn secondary" data-x style="width:100%;margin-top:14px">${esc(T.nbClose)}</button></div>`;
    const onKey=e=>{if(e.key==='Escape')close()},close=()=>{w.remove();document.removeEventListener('keydown',onKey)};
    w.addEventListener('click',e=>{if(e.target===w||e.target.closest('[data-x]'))close()});document.addEventListener('keydown',onKey);
    document.body.appendChild(w);
    const r=await api('/api/notebook?lang='+lang).catch(()=>null),more=w.querySelector('[data-more]');if(!more)return;
    const titleOf=id=>{const l=(S.list||[]).find(x=>x.id===id);return l?l.title:''};
    const other=r&&r.ok&&Array.isArray(r.j.lessons)?r.j.lessons.filter(n=>n.id!==L.id).map(n=>{const h=nbBlocks(n),t=titleOf(n.id);return h&&t?`<div class="lv-awnote"><b>${esc(t)}</b>${h}</div>`:''}).filter(Boolean):[];
    more.innerHTML=other.join('')}
  function nbHtml(){const h=nbBlocks({steps:S.lesson.steps,notebook:S.notebook,passes:S.passes});if(!h)return '';
    return `<section class="card lv-nbook"><div class="eyebrow">${T.nbTitle}</div>${h}<button type="button" class="btn plain lv-small" data-act="nbcopy">${T.nbCopy}</button></section>`}
  function copyNb(){const bl=nbPasses({steps:S.lesson.steps,passes:S.passes},nbItems()).map(b=>(b.t?b.t+'\n\n':'')+b.it.map(x=>`${x.t}\n${x.a}`).join('\n\n'));
    const txt=S.lesson.title+'\n\n'+bl.join('\n\n');
    (navigator.clipboard&&navigator.clipboard.writeText?navigator.clipboard.writeText(txt):Promise.reject()).then(()=>say(T.nbCopied),()=>say(T.nbCopyFail))}
  // Коллекция медалей: по медали за каждый урок этого курса (предмета), пустой кружок — урок ещё без медали
  function collectionHtml(md){const ls=(Array.isArray(S.list)?S.list:[]).filter(l=>l.subject===S.lesson.subject);if(ls.length<2)return '';
    const icon=l=>{const m=l.id===S.lesson.id?md:l.progress&&l.progress.medal;return m&&S.game?esc(lMedal(l).icon):m&&T.medal[m]?T.medal[m].split(' ')[0]:'<span class="lv-cempty">○</span>'};
    return `<div class="lv-coll"><div class="eyebrow">${T.collection}</div><div class="lv-cicons">${ls.map(l=>`<span title="${esc(l.title)}">${icon(l)}</span>`).join('')}</div></div>`}
  // Эксперт: одна медаль урока — название и значок из файла урока (lesson.medal), за пройденный урок; без поля — общий вариант
  const lMedal=l=>{const m=l&&l.medal;return m&&typeof m.icon==='string'&&m.icon&&typeof m.title==='string'&&m.title?{icon:m.icon,title:m.title,own:true}:{icon:'🏅',title:T.lmDone,own:false}};
  // «Ваш результат в тетради» на финале: по порядку шагов урока — тема с пьедестала и её баллы из оценки (сумма из максимума),
  // ответы на личные вопросы (open): подпись шага (result_label, иначе заголовок) и ответ как есть (уточнение Тьютора — с новой строки). Тексты — из урока и тетради
  function resultHtml(){const out=[];
    // Как в закрытой v2 (63712): «Моя тема» с пьедестала одной строкой с баллами, ниже «Почему она». Только первый вопрос
    // (open) после пьедестала и только если его первая строка — сама тема (можно с хвостом «, N из M»): тогда показываем
    // одно уточнение «почему» (после переноса строки), без повтора темы. Остальные ответы — как есть.
    const pod=S.lesson.steps.find(x=>x.answer_type==='podium'&&S.notebook[x.id]&&typeof S.notebook[x.id].topic==='string'&&S.notebook[x.id].topic.trim()),pt=pod?kOf(S.notebook[pod.id].topic):null;
    const whyStep=pod?S.lesson.steps.slice(S.lesson.steps.indexOf(pod)+1).find(x=>x.answer_type==='open'):null;
    const isTopic=h=>kOf(h).replace(/,\s*\d+\s*из\s*\d+(\s+балл[а-яё]*)?\.?$/,'')===pt;
    for(const x of S.lesson.steps){const e=S.notebook[x.id];if(!e)continue;
      if(x===pod){const r=rowsFor(x),w=r&&r.rows.find(z=>kOf(z.topic)===pt),m=r&&(r.max||r.src.score.max*r.src.score.criteria.length);
        out.push(`<div class="lv-resi"><b>${T.resTopic}</b><p>${esc(e.topic)}${w&&m?`, ${T.resPts(w.sum,m)}`:''}</p></div>`)}
      else if(x.answer_type==='open'&&typeof e==='string'&&e.trim()){const nl=e.indexOf('\n'),head=nl<0?e:e.slice(0,nl);
        if(x===whyStep&&isTopic(head)){const why=nl<0?'':e.slice(nl+1).trim();if(why)out.push(`<div class="lv-resi"><b>${T.resWhy}</b><p>${esc(why)}</p></div>`);continue}
        out.push(`<div class="lv-resi"><b>${esc(typeof x.result_label==='string'&&x.result_label.trim()?x.result_label:x.title)}</b><p>${esc(e)}</p></div>`)}}
    if(pod)out.push(`<div class="lv-resi"><b>${T.resReady}</b><p>${T.resReadyYes}</p></div>`); // тема на пьедестале сохраняется только после «да» на все вопросы — как «Готовность: твёрдое «да»» в закрытой
    const rt=pod&&rowsFor(pod);if(rt)out.push(`<div class="lv-resi tp"><b>${T.resTopics}</b><p>${rt.rows.map(z=>`${esc(z.topic)} ${z.sum}`).join(' · ')}</p></div>`); // «Ваши темы» с суммой, как в SCREENS.final закрытой
    return out.length?`<div class="lv-res"><div class="eyebrow">${T.resTitle}</div>${out.join('')}</div>`:''}
  // Эксперт: финал урока как в закрытой v2 — медаль урока с лучами и конфетти, «Поздравляю!» без имени (решение Светланы 07.12:
  // из Telegram приходило латиницей, п. 6 генпрогона),
  // звёзды урока, «Ваш результат в тетради». Золота, серебра и бронзы у эксперта нет
  // Курс чтения: поле урока win {sounds, say, shaky} (ревью 11.12: полем урока, а не последнего шага). Медаль — за то, что усвоено (решение Светланы 10.12).
  // Ошибки — сумма «Ошибся» в счётных шагах (Drill), как в итоге серии. 3 и больше (REPEAT_AT на сервере) — совет повторить завтра и «↻ Повторить» на карте курса (repeat в списке уроков).
  // Отметки — rdMarks: после перезагрузки и на другом телефоне берутся с сервера (read_ok).
  function readWin(L){const w=L&&L.win;if(!w||!(w.sounds>0))return null;
    const cs=L.steps.filter(z=>z.answer_type==='read'&&z.read.count),n=cs.reduce((a,z)=>a+z.read.items.length,0),
      has=cs.length&&cs.every(rdMarks),m=has?cs.reduce((a,z)=>a+rdMarks(z).filter(v=>v===false).length,0):null;
    const meta=`${w.sounds} ${plural(w.sounds,['звук','звука','звуков'])}`+(n?` · ${n} ${plural(n,['слово','слова','слов'])} в тренировке`:'')+(m===null?'':` · ошибок: ${m}`);
    return {m:m||0,meta,say:m>=3&&w.shaky?w.shaky:w.say}}
  // ── Курс чтения: урок «Что далось вам сложнее всего» (Светлана 12.12; передовой опыт: Lexia Guided Practice, Little Wandle Keep-up —
  // коротко, только своё, не обязательно). Список — карточки «Прочитал / Ошибся» урока (звуки, слова, фразы) с «Ошибся» в последней серии
  // шага, без повторов, по порядку урока, до 8. Предложение — на медали («Попробовать ещё раз» / «Позже») и кнопкой на карте пройденного урока.
  // Серия — та же, что в уроке; итог уходит на сервер попытками по шагам урока (xhPosts): прочитанное верно из списка уходит на любом устройстве
  const XH_MODES=['letters','word','phrase'];
  const xhName=it=>String(it.blend?it.text.replace(/ /g,''):it.text).replace(/\s+/g,' ').trim();
  // mk — отметки другого урока ({id шага: [true/false…]}, read_ok с сервера): id шагов в уроках повторяются, поэтому не RD
  function xhOk(s,mk){if(s.answer_type!=='read'||!s.read||!XH_MODES.includes(s.read.mode))return null;if(!mk)return rdMarks(s);const o=mk[s.id];
    return Array.isArray(o)&&o.length===s.read.items.length&&o.every(v=>typeof v==='boolean')?o:null}
  // _st, _j — шаг и карточка, откуда взята (для итога на сервер, xhPosts)
  function xhList(L,mk){if(!brik()||!L||!Array.isArray(L.steps))return [];const seen=new Set(),out=[];
    L.steps.forEach(s=>{const ok=xhOk(s,mk);if(!ok)return;
      s.read.items.forEach((it,j)=>{const nm=xhName(it);if(ok[j]!==false||!nm||seen.has(nm))return;seen.add(nm);out.push({...it,_mode:s.read.mode,_hl:s.read.hl,_fw:s.read.fw,_st:s.id,_j:j})})});
    return out.slice(0,8)}
  // Итог серии → попытки по шагам урока L, как обычная серия шага (ревью Эльвиры к #181): кабинет («Трудное»), доп. урок и повтор
  // в начале следующего урока видят один итог на любом устройстве. По шагу: ok — отметки всего шага, где «Ошибся» по слову из серии
  // заменено итогом; only — какие карточки читали сейчас. Прочитал верно — верно везде, где было «Ошибся»; снова «Ошибся» — одна
  // ошибка, у карточки, откуда слово взято (слово могло стоять в двух шагах, а прочитали его один раз)
  function xhPosts(L,l,marks,mk){const res=new Map();l.forEach((it,j)=>{if(typeof marks[j]==='boolean')res.set(xhName(it),{v:marks[j],st:it._st,j:it._j})});
    const out=[];L.steps.forEach(s=>{const o=xhOk(s,mk);if(!o)return;const ok=o.slice(),only=[];
      s.read.items.forEach((it,j)=>{const r=o[j]===false&&res.get(xhName(it));if(!r)return;
        if(r.v){ok[j]=true;only.push(j)}else if(r.st===s.id&&r.j===j)only.push(j)});
      if(only.length)out.push({step:s,ok,only})});
    return out}
  // слова Светланы: «Сложнее всего вам дались эти звуки: …», «Эти звуки даются пока вам сложно: … Давайте мы с вами ещё раз попробуем.»
  // [кто — им. п., дался, даётся, кого — вин. п.]: звуки, слова, фразы или вперемешку; один пункт — единственное число
  const XHT={title:'Что далось вам сложнее всего',go:'Попробовать ещё раз',later:'Позже',next:'Дальше →',
    // вперемешку — каждая часть со своим числом: «этот звук и эти слова дались» (корректор 12.12: «p, tap» — не «эти звуки и слова»)
    who(l){const snd=l.filter(i=>i._mode==='letters'),oth=l.filter(i=>i._mode!=='letters'),ph=oth.every(i=>i._mode==='phrase');
      const S1=n=>n===1?['этот звук','дался','этот звук']:['эти звуки','дались','эти звуки'],
        O1=n=>ph?(n===1?['эта фраза','далась','эту фразу']:['эти фразы','дались','эти фразы']):(n===1?['это слово','далось','это слово']:['эти слова','дались','эти слова']);
      if(snd.length&&oth.length){const a=S1(snd.length),b=O1(oth.length);return [`${a[0]} и ${b[0]}`,'дались','даются',`${a[2]} и ${b[2]}`]}
      const w=snd.length?S1(snd.length):O1(oth.length);return [w[0],w[1],l.length===1?'даётся':'даются',w[2]]},
    names:l=>l.map(xhName).join(', '),up:t=>t.charAt(0).toUpperCase()+t.slice(1),dot:t=>/[.!?…]$/.test(t)?t:t+'.', // фраза в конце списка — без второй точки
    medal:l=>{const w=XHT.who(l);return `Сложнее всего вам ${w[1]} ${w[0]}: ${XHT.dot(XHT.names(l))} Мы попробуем ещё раз, и у вас точно получится.`},
    intro:l=>{const w=XHT.who(l);return `${XHT.up(w[0])} ${w[2]} пока вам сложно: ${XHT.dot(XHT.names(l))} Давайте мы с вами ещё раз попробуем.`},
    ok:'Вот видите, получилось! Теперь можно идти дальше.',
    // nx — следующий урок есть и ещё не начат: только тогда обещаем повтор в его начале
    again:(l,nx)=>nx?`${XHT.up(XHT.who(l)[3])} я верну вам в начале следующего урока.`:'К повтору можно вернуться в любой момент: кнопка «Что далось вам сложнее всего» есть на карте урока.',
    // повтор в начале следующего урока
    wuIntro:l=>{const w=XHT.who(l);return `На прошлом уроке сложнее всего вам ${w[1]} ${w[0]}: ${XHT.dot(XHT.names(l))} Давайте мы с вами ещё раз попробуем.`},
    wuOk:'Вот видите, получилось! Теперь переходим к новому уроку.',
    wuAgain:l=>'К повтору можно вернуться в любой момент: кнопка «Что далось вам сложнее всего» есть на карте прошлого урока. А теперь переходим к новому уроку.',
    wuGo:'Начать урок →',wuSkip:'Пропустить повтор'};
  // «получилось» на этом устройстве — только когда прогресс не сохраняется (демо, нет согласия); иначе итог на сервере (xhSave)
  const xhKey=L=>'xh-ok:'+L.id;
  const xhDone=(L,l)=>{if(S.canSave)return false;try{return localStorage.getItem(xhKey(L))===XHT.names(l)}catch(e){return false}};
  function xhOffer(L){const l=xhList(L);if(!l.length||S.xhLater===L.id||xhDone(L,l))return '';
    return tSay('encourage',pr(XHT.medal(l)),'lv-xh')+`<div class="actions lv-xhb"><button type="button" class="btn primary" data-act="xhgo">${XHT.go}</button><button type="button" class="btn secondary" data-act="xhlater">${XHT.later}</button></div>`}
  function xhMapBtn(L){const l=xhList(L);return l.length&&!xhDone(L,l)?`<button type="button" class="btn secondary lv-small lv-xhmap" data-act="xhgo">${XHT.title}</button>`:''}
  // L — урок, чьё «сложнее всего» читаем (ключ «получилось»); wu — повтор в начале следующего урока: {L — этот урок, lvl — шаг, к которому шли}
  function xhBegin(L,l,from,wu){const id='xh:'+L.id,o=RD[id];if(o&&o.rec)URL.revokeObjectURL(o.rec);delete RD[id];
    S.xh={L,from,l,done:null,wu:wu||null,step:{id,answer_type:'read',xh:true,prompt:(wu?XHT.wuIntro:XHT.intro)(l),read:{mode:l[0]._mode,items:l}}};S.view='xh';xhShow(true)}
  function xhStart(){const L=S.lesson,l=xhList(L);if(l.length)xhBegin(L,l,S.view==='map'?'map':'end')}
  // следующий урок курса есть и ещё не начат
  function xhNext(L){const ls=pubOf((S.list||[]).filter(l=>l.subject===L.subject)),i=ls.findIndex(l=>l.id===L.id),n=i>=0?ls[i+1]:null,p=n&&n.progress;
    return !!n&&!(p&&(p.completed_steps||p.completed_at))}
  // ── Повтор в начале урока (Светлана 12.12: «в начале второго урока обязательно начать с того, что не получилось»). Урок ещё не начат,
  // на прошлом уроке есть «сложнее всего» (отметки с сервера, read_ok) и там не всё получилось — перед первым шагом короткая серия из него.
  // «Пропустить повтор» — сразу к шагу. Загружается в фоне при открытии урока; не успело — урок без повтора
  async function wuLoad(L){S.wu=null;const P=S.game&&brik()&&!S.solved.size&&!(S.progress&&S.progress.completed_at)&&prevLessonOf(L);if(!P)return;
    const r=await api(`/api/lessons/${encodeURIComponent(P.id)}?lang=${lang}`).catch(()=>null);
    if(!r||!r.ok||S.lesson!==L||!r.j||!r.j.lesson)return;if(!r.j.read_ok||typeof r.j.read_ok!=='object')r.j.read_ok={};const PL=r.j.lesson,l=xhList(PL,r.j.read_ok);
    if(l.length&&!xhDone(PL,l))S.wu={L,P:PL,mk:r.j.read_ok}}
  // mk — отметки прошлого урока: итог повтора пишем и в них, вернулся с повтора «‹ Назад» — список уже без прочитанного верно
  function wuWant(i){const W=S.wu,L=S.lesson;if(!W||W.L!==L||S.solved.size||S.wuSkip===L.id)return false;const l=xhList(W.P,W.mk);
    if(!l.length||xhDone(W.P,l))return false;xhBegin(W.P,l,'map',{L,lvl:i,mk:W.mk});return true}
  function xhFinish(s){const x=rdOf(s),X=S.xh,ok=x.ok.every(v=>v!==false),mk=X.wu&&X.wu.mk;X.done={ok,marks:x.ok.slice()};SND('step');
    if(ok&&!S.canSave)try{localStorage.setItem(xhKey(X.L),XHT.names(X.l))}catch(e){}
    xhSave(X.L,xhPosts(X.L,X.l,x.ok,mk),mk);xhShow(true)}
  // итог серии: отметки урока на экране — сразу (сводка шага, карта, медаль), на сервер — по шагу, как в check(); обрыв — тем же request_id
  async function xhSave(L,ps,mk){for(const p of ps){if(mk)mk[p.step.id]=p.ok;else if(S.lesson===L){S.rdOk[p.step.id]=p.ok;const x=RD[p.step.id];if(x&&x.p>=x.q.length)x.ok=p.ok.slice()}}
    if(!S.canSave)return;
    for(const p of ps){const rid=uuid(),send=()=>api('/api/answer',{method:'POST',body:JSON.stringify({lesson_id:L.id,step_id:p.step.id,request_id:rid,hints_used:0,lang,answer:{ok:p.ok,only:p.only}})});
      if(!await send().catch(()=>null))await send().catch(()=>null)}}
  function xhShow(toTop){const X=S.xh,s=X.step;S.view='xh';
    const top=`<div class="lv-head"><button type="button" class="btn plain" data-act="xhback" style="padding-left:0">${T.mapBack}</button><h1>${XHT.title}</h1></div>`;
    let body;
    if(X.done){const m=X.done.marks,md=[...new Set(X.l.map(i=>i._mode))],tap=md.length===1?`<p class="rd-first">${R.tapSay(md[0])}</p>`:'';
      const chips=`<div class="rd-chips${md.length===1&&md[0]==='letters'?' rd-sumc':''}">${X.l.map((it,j)=>it._mode==='letters'&&/^[a-z]$/.test(it.text)?`<button type="button" class="rd-cube ${cubeCls(it.text)}${m[j]===false?' bad':''}" data-act="rdsay" data-j="${j}" data-t="${esc(it.say||it.text)}">${esc(it.text)}</button>`
        :`<button type="button" class="rd-chip${m[j]===false?' bad':''}" data-act="rdsay" data-j="${j}" data-t="${esc(it.say||it.text.replace(/ /g,''))}">${esc(xhName(it))}</button>`).join('')}</div>`;
      const say=X.wu?(X.done.ok?tSay('happy',XHT.wuOk):tSay('encourage',pr(XHT.wuAgain(X.l)))):X.done.ok?tSay('happy',XHT.ok):tSay('encourage',pr(XHT.again(X.l,xhNext(X.L))));
      body=say+chips+tap+`<div class="actions">${X.done.ok?'':`<button type="button" class="btn secondary" data-act="xhgo">${XHT.go}</button>`}${X.wu?`<button type="button" class="btn primary" data-act="wugo">${XHT.wuGo}</button>`:`<button type="button" class="btn primary" data-act="list">${XHT.next}</button>`}</div>`}
    else body=readHtml0(s);
    root.innerHTML=header()+top+`<section class="card">${body}</section>`+(X.wu&&!X.done?`<button type="button" class="btn plain lv-small lv-wuskip" data-act="wuskip">${XHT.wuSkip}</button>`:'');back(true);if(toTop)window.scrollTo(0,0)}
  function winHtml(extra){
    const L=S.lesson,ls=levels(),ss=stations(ls),lm=lMedal(L);
    const total=ss.reduce((a,st)=>a+Math.min(...st.lv.map(j=>lvStars(ls[j]))),0);
    const wn=readWin(L);
    return `<section class="card lv-end lv-win">${confetti()}<div class="lv-mdl" aria-hidden="true"><i class="rays"></i><i class="rib"></i><span class="coin">${esc(lm.icon)}</span></div><p class="lv-hi">${esc(T.lmHi(''))}</p><h1>${esc(lm.own?T.lmName(lm.title):lm.title)}</h1><p class="small">${wn?`${total} ⭐ · ${wn.meta}`:T.lmMeta(total,3*ss.length,ss.length)}${S.canSave?'':' · '+T.notSaved}</p>${wn?tSay(wn.m>=3?'encourage':'happy',esc(wn.say)):''}${wn?chestWinHtml(L):''}${xhOffer(L)}${extra}${resultHtml()}<div class="lv-row2"><button type="button" class="btn secondary" data-act="awards">${T.awNb}</button><button type="button" class="btn primary" data-act="list">${useIslands(S.list.filter(l=>l.subject===S.lesson.subject))?T.crsBack:T.back}</button></div></section>`}

  function end(){
    const L=S.lesson,tot=L.steps.length,n=S.solved.size;const p=S.progress;
    const ft=p&&p.independent?p.independent.first_try:S.firstTry;
    const indepSolved=L.steps.some(s=>s.independent&&S.solved.has(s.id)),indepHtml=indepSolved?`<p>${ft?T.firstTry:T.notFirst}</p>`:'';
    if(S.game){back(true);S.view='end';S.justDone=null;root.innerHTML=header()+winHtml(indepHtml);window.scrollTo(0,0);return} // эксперт: одна медаль урока; тетрадь — на экране «Награды» (п. 8а)
    // Значок колледжа: сохранено — считает сервер; демо — по этой сессии, той же формулой
    let md=p&&p.medal!==undefined?p.medal:null;
    if(!S.canSave&&n===tot){const hints=Object.values(S.hints).reduce((a,b)=>a+b,0),all=L.steps.every(s=>S.first[s.id]===true);
      md=all&&hints===0?'gold':ft?'silver':'bronze'}
    const medal=md?`<div class="lv-medal" aria-hidden="true">${T.medal[md].split(' ')[0]}</div><h2>${T.medal[md].split(' ').slice(1).join(' ')}</h2><p class="small">${T.medalWhy[md]}${T.medalNext[md]&&(md!=='bronze'||L.steps.some(x=>x.independent))?` ${T.medalNext[md]}`:''}${S.canSave?'':` ${T.demoMedal}`}</p>`:''; // нет самостоятельной — серебра не бывает, «до серебра» не пишем (как на карте)
    back(true);
    root.innerHTML=header()+`<section class="card lv-end">${medal||'<div class="badge" aria-hidden="true">🏁</div>'}<h1>${T.endTitle}</h1><p>${esc(L.title)}</p><p class="small">${T.endSteps(n,tot)} · ${S.canSave?T.saved:T.notSaved}</p>${indepHtml}${collectionHtml(md)}<div class="actions" style="justify-content:center"><button type="button" class="btn primary" data-act="list">${T.back}</button></div></section>`+nbHtml();
    S.view='end';
    window.scrollTo(0,0);
  }

  // ── Эксперт: «Награды» — медали уроков, достижения и тетрадь курса, как SCREENS.awards в закрытой v2 (п. 1 генпрогона 06.12) ──
  // Медали — по урокам курса (без медали и «скоро» — под замком). Достижения: «Точно в цель» (серия «Лука» сбита с первого
  // выстрела), «Серия 3 дня», достижения уроков из файла (achievement: за урок, с all — за курс); «Ответа голосом» нет
  // (решение Светланы 07.12). Тетрадь — уроки с ответами, и пройденные, и те, что ещё идут (решение Светланы 07.12),
  // ответы с короткими подписями. Уроки и тетрадь — свежие (GET /api/notebook).
  async function awards(){
    if(S.lesson)S.subject=S.lesson.subject;
    const v0=S.view,L0=S.lesson;
    const [rl,rn]=await Promise.all([api('/api/lessons?lang='+lang).catch(()=>null),api('/api/notebook?lang='+lang).catch(()=>null)]);
    if(S.view!==v0||S.lesson!==L0)return; // пока грузилось, участник ушёл на другой экран
    const bad=[rl,rn].find(r=>!r||!r.ok);if(bad!==undefined){say(srvMsg(bad));return}
    S.list=rl.j.lessons;S.canSave=!!rl.j.can_save_progress;S.stats=rl.j.stats||null;S.soon=Array.isArray(rl.j.soon)?rl.j.soon:[];
    stopMap();S.lesson=null;S.view='awards';S.helpOpen=null;back(true);
    S.aw={lessons:Array.isArray(rn.j.lessons)?rn.j.lessons:[],luk:typeof rn.j.luk_perfect==='boolean'?rn.j.luk_perfect:null};
    root.innerHTML=header()+awardsHtml();window.scrollTo(0,0);
  }
  function awardsHtml(){
    const ls=S.list.filter(l=>l.subject===S.subject),{all}=islandsOf(ls),A=S.aw||{lessons:[],luk:null};
    const cell=(ic,t,on,tip)=>`<button type="button" class="lv-mcell${on?'':' lock'}" data-act="awtip" data-tip="${esc(tip)}"><span class="c" aria-hidden="true">${esc(ic)}</span>${esc(t)}</button>`;
    const md=all.map(l=>l.soon?cell(typeof l.icon==='string'&&l.icon?l.icon:'🔒',shortOf(l),false,T.crsSoonTip):cell(lMedal(l).icon,lMedal(l).title,isDone(l),T.awMedalTip(shortOf(l))));
    const days=Math.max(0,Number(S.stats&&S.stats.streak_days)|0),allDone=all.length>0&&all.every(l=>!l.soon&&isDone(l));
    const ach=[...(A.luk!==null?[['🎯',T.awLuk,A.luk,T.awLukTip]]:[]),['🔥',T.awStreak,days>=3,T.awStreakTip],
      ...all.filter(l=>!l.soon&&l.achievement).map(l=>{const a=l.achievement;return [a.icon,a.title,a.all?allDone:isDone(l),a.tip]})];
    const nbOfL=l=>A.lessons.find(x=>x.id===l.id);
    // уроки с ответами: пройденные, те, что ещё идут (решение Светланы 07.12), и начатые заново с прошлыми проходами (021)
    const nb=all.filter(l=>!l.soon&&nbOfL(l)).map(l=>{const h=nbBlocks(nbOfL(l));
      return h?`<div class="lv-awnote"><b>${esc(l.title)}</b>${h}</div>`:''}).filter(Boolean);
    const nx=all.find(l=>!l.soon&&!isDone(l)&&nbOfL(l)); // пока ответов нет ни в одном уроке — как в закрытой: «Результат появится после урока»
    const wait=nx?`<div class="lv-awnote off"><b>${esc(nx.title)}</b>${T.awNbWait}</div>`:'';
    return `<section class="lv-aw"><h2 class="lv-awh">${T.awMedals(all.filter(isDone).length,all.length)}</h2><div class="lv-grid3">${md.join('')}</div>`
      +`<h2 class="lv-awh">${T.awAch(ach.filter(x=>x[2]).length,ach.length)}</h2><div class="lv-grid3">${ach.map(x=>cell(...x)).join('')}</div><div class="lv-awnote lv-awtip" role="status" hidden></div>`
      +`<h2 class="lv-awh">${T.awNb}</h2>${nb.length?nb.join(''):wait}</section>`;
  }
  // Подсказка под значком: что сделать, чтобы получить (как data-tip в закрытой), без перерисовки экрана
  // «Награды», открытые из «Материалов урока»: назад — к карте того же урока (ответы и прогресс урока не перезагружаем)
  function awBack(){const L=S.awFrom;S.awFrom=null;if(!L){reloadList();return}S.lesson=L;S.subject=L.subject;showMap(true)}
  function awTip(b){const t=root.querySelector('.lv-awtip');if(t){t.hidden=false;t.textContent=b.dataset.tip||''}}
  // Тетрадь другого урока (экран «Награды»): те же nbItems по шагам и тетради урока из GET /api/notebook
  function nbWith(n,fn){const L=S.lesson,N=S.notebook;S.lesson={steps:Array.isArray(n.steps)?n.steps:[],title:''};S.notebook=n.notebook&&typeof n.notebook==='object'?n.notebook:{};
    try{return fn()}finally{S.lesson=L;S.notebook=N}}
  // Ответы из другого урока под вопросом (recall в файле урока, п. 9б): «Ваши шаги из Практики 2» в Выводах, как «Ваши баллы» в П3
  function askRecall(s){const r=S.recall&&S.recall[s.id];if(!r||!Array.isArray(r.items)||!r.items.length)return '';
    return `\n\n<strong>${esc(r.title)}:</strong>${r.items.map(x=>`\n${esc(x.label)}: ${esc(x.text)}`).join('')}`}

  async function reloadList(){
    const r=await api('/api/lessons?lang='+lang).catch(()=>null);
    if(r&&r.ok&&Array.isArray(r.j.lessons)){S.list=r.j.lessons;S.canSave=!!r.j.can_save_progress;S.stats=r.j.stats||null;S.soon=Array.isArray(r.j.soon)?r.j.soon:[]}
    list();
  }

  // ── План 07.12, п. 17–18: шаг назад и «Пройти заново», как в Спринте Обучалки (marathon/sprint.js) ──
  // «←» — первой кнопкой в ряду действий шага (spDockBtns): с выстрела «Лука» — на прошлый выстрел, иначе на прошлый
  // уровень урока; с первого уровня — на карту урока, куда и «‹ Назад» в верхней панели (spBack: с шага 1 — на вступление).
  // Пройденный шаг показывает свой ответ: не меняли — «Дальше →» просто листает; изменили («Изменить ответ») — ответ
  // проверяется и пересохраняется, в тетради тоже. Пройденный выстрел: мишень попадания видна, звёзды не пересчитываются.
  function backBtn(){return `<button type="button" class="btn secondary lv-back1" data-act="sback" aria-label="${T.stepBack}">←</button>`}
  // ряда действий нет (правка личного ответа, ожидание уточнения) — «←» отдельным рядом
  // «→» для показа курса на стенде (TUTOR_DEMO_SKIP=1, docs/edition.md): на следующий уровень без ответа, прогресс не пишется
  function fwdBtn(){return isSkip()?`<button type="button" class="btn secondary lv-back1" data-act="sfwd" aria-label="Следующий уровень">→</button>`:''}
  function withBack(a){const row='<div class="actions">';return a.startsWith(row)?row+backBtn()+fwdBtn()+a.slice(row.length):`${row}${backBtn()}${fwdBtn()}</div>${a}`}
  function isSkip(){return !!(window.Ed&&window.Ed.skip)}
  function isIntro(l){return !!(l&&l.intro===true)}
  // Урок-знакомство в курсе с персонажем: название урока (в нём имя персонажа) только на обложке, на шагах его нет,
  // чтобы на шагах с Бриком не путать персонажа и Брика (Светлана 12.12). «▶ Теория» над шагом остаётся.
  function headOnce(L){return isIntro(L)&&!!chr()}
  function stepFwd(){const ls=levels(),li=lvOf(ls,S.idx);S.helpOpen=null;if(li<ls.length-1)enterLvl(li+1);else showMap(true)}
  function stepBack(){
    const ls=levels(),li=lvOf(ls,S.idx),lv=ls[li];S.helpOpen=null;
    if(S.view==='luk'&&lv&&lv.luk){const k=lv.idx.indexOf(S.idx);if(k>0){S.idx=lv.idx[k-1];S.lukSum=false;showLuk(true);return}}
    if(li<=0){showMap(true);return}
    const pv=ls[li-1];
    if(!pv.luk){enterLvl(li-1);return}
    // прошлый уровень — «Лук»: последний его выстрел (enterLvl начал бы с первого непройденного)
    stopMap();S.entered={lvl:li-1,was:lvPassed(pv)};S.lukSum=false;S.flow=false;S.idx=pv.idx[pv.idx.length-1];showLuk(true)}
  // «Пройти урок заново» / «Пройти курс заново»: ссылка цветом акцента под кнопками нижней карточки карты (spRestartLink).
  // Сервер удаляет ответы, звёзды и медали; серия дней остаётся, ответы прошлого прохода — в тетради (021).
  function addRestart(sel,kind){const c=S.game&&S.canSave&&root.querySelector(sel);
    if(c)c.insertAdjacentHTML('beforeend',`<button type="button" class="lv-restart" data-act="${kind}">${kind==='lrestart'?T.lRestart:T.cRestart}</button>`)}
  // Подтверждение, как pageConfirm в Спринте: в Telegram — окно на самой странице (родное окно Telegram не открывается, если
  // приложение открыто переходом в том же окне, например автором из кабинета; confirm() разрешён не везде), вне Telegram — confirm
  function askConfirm(text){
    if(!(tg&&tg.initData)){let ok=false;try{ok=window.confirm(text)}catch(e){}return Promise.resolve(!!ok)}
    if(document.querySelector('.lv-pc'))return Promise.resolve(false); // окно уже открыто: второе нажатие — молча
    return new Promise(res=>{
      const w=document.createElement('div');w.className='lv-pc';
      w.innerHTML=`<div class="lv-pcbox" role="dialog" aria-modal="true"><p class="lv-pctext"></p><div class="lv-pcrow"><button type="button" class="btn secondary" data-pc="0">${T.cfNo}</button><button type="button" class="btn primary" data-pc="1">${T.cfYes}</button></div></div>`;
      w.querySelector('.lv-pctext').textContent=text;
      const done=ok=>{w.remove();res(ok)};
      w.addEventListener('click',e=>{const b=e.target.closest('[data-pc]');if(b)done(b.dataset.pc==='1');else if(e.target===w)done(false)});
      document.body.appendChild(w);w.querySelector('[data-pc="1"]').focus()})}
  let restarting=false;
  async function restart(kind,btn){
    const L=S.lesson,one=kind==='lrestart';if(restarting||one&&!L)return;
    if(!(await askConfirm(one?T.lRestartQ:T.cRestartQ)))return;
    restarting=true;btn.disabled=true;
    const r=await api('/api/restart',{method:'POST',body:JSON.stringify(one?{lesson_id:L.id}:{subject:S.subject})}).catch(()=>null);
    restarting=false;btn.disabled=false;
    if(!r||!r.ok){say(srvMsg(r));return}
    if(one){if(S.lesson===L)open(L.id);return} // урок с начала: карта, первый уровень; список уроков обновится при выходе на карту курса
    reloadList(); // карта курса: «медалей уроков 0 из N», Тьютор у первого острова
  }
  (()=>{const st=document.createElement('style');st.textContent=`.btn.lv-back1{flex:0 0 auto;width:48px;min-width:48px;padding-left:0;padding-right:0;font-size:20px;line-height:1}
button.lv-restart{display:block;margin:8px auto 0;border:0;background:none;color:var(--green);font:inherit;font-size:15px;text-decoration:underline;text-underline-offset:3px;cursor:pointer;padding:8px}
.lv-targets.done .lv-target.hit:not(.fly) .lv-stuck{opacity:1}
.lv-pc{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:20px}
.lv-pcbox{background:#fff;color:var(--ink);border-radius:16px;padding:20px;max-width:360px;width:100%;box-shadow:0 10px 30px rgba(0,0,0,.25)}
.lv-nbpass{margin-top:12px;padding-top:10px;border-top:1px solid var(--line)}.lv-nbpass:first-of-type{border-top:0;padding-top:0}
.lv-nbph{font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--muted)}.lv-nbpass.now .lv-nbph{color:var(--ink)}
.lv-pctext{margin:0 0 16px;font-size:16px;line-height:1.45}.lv-pcrow{display:flex;gap:10px}.lv-pcrow .btn{flex:1;margin:0}`;document.head.appendChild(st)})(); // пройденный выстрел без полёта — стрела в мишени

  // ── Код «напиши сам»: Pyodide в отдельном потоке, тесты tests[].call / expect (docs/api.md п. 3) ──
  const PYODIDE='https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';
  const RUNNER=`
import sys, io, json
def _run(code, tests_json, no_input):
    tests = json.loads(tests_json)
    buf = io.StringIO(); old = sys.stdout; sys.stdout = buf
    def _no_input(*a):
        raise RuntimeError(no_input)
    ns = {"__name__": "__main__", "input": _no_input}; err = None
    try:
        exec(code, ns)
    except BaseException as e:
        err = type(e).__name__ + ": " + str(e)
    finally:
        sys.stdout = old
    out = []
    for t in tests:
        if err:
            out.append({"ok": False, "got": err}); continue
        try:
            if t["call"] == "__stdout__":
                got = buf.getvalue()
                ok = isinstance(t["expect"], str) and got.rstrip("\\n") == t["expect"].rstrip("\\n")
            else:
                got = eval(t["call"], ns); ok = got == t["expect"]
            out.append({"ok": ok, "got": repr(got)})
        except BaseException as e:
            out.append({"ok": False, "got": type(e).__name__ + ": " + str(e)})
    return json.dumps(out)
`;
  const WORKER=`importScripts('${PYODIDE}pyodide.js');let py;
self.onmessage=async e=>{try{if(!py){py=await loadPyodide({indexURL:'${PYODIDE}'});py.runPython(${JSON.stringify(RUNNER)})}
const f=py.globals.get('_run');self.postMessage({ok:true,res:JSON.parse(f(e.data.code,JSON.stringify(e.data.tests),e.data.noInput))})}catch(err){self.postMessage({ok:false,error:String(err)})}}`;
  let worker=null,ready=false,running=false;
  function runCode(key,btn){
    if(running)return; // один запуск за раз: иначе ответ первого придёт во второй
    const [idx,k]=key.split('-').map(Number);const s=S.lesson.steps[idx];if(!s)return;
    const rv=S.reveal[s.id]||{free_input:s.free_input};const f=(rv.free_input||[])[k];if(!f)return;
    const ta=root.querySelector(`[data-code="${key}"]`);const code=ta?ta.value:(S.code[key]||'');
    const L=S.lesson;const show=html=>{S.out[key]=html;if(S.lesson===L){const o=root.querySelector(`[data-out="${key}"]`);if(o)o.innerHTML=html;root.querySelectorAll('[data-run]').forEach(x=>x.disabled=running)}};
    running=true;show(esc(ready?T.running:T.loadPy));
    if(!worker)worker=new Worker(URL.createObjectURL(new Blob([WORKER],{type:'text/javascript'})));
    const done=html=>{clearTimeout(timer);running=false;show(html)};
    const timer=setTimeout(()=>{worker.terminate();worker=null;ready=false;done(esc(T.timeout))},ready?8000:60000);
    worker.onmessage=e=>{
      if(!e.data.ok){done(esc(T.pyFail));return}
      ready=true;const res=e.data.res,okN=res.filter(x=>x.ok).length;
      done((f.tests||[]).map((t,i)=>`<div>${res[i].ok?T.pass:T.failT} <code>${esc(t.call==='__stdout__'?'print(...)':t.call)}</code>${res[i].ok?'':` — ${T.got} <code>${esc(res[i].got)}</code>`}</div>`).join('')+`<p style="margin-top:8px"><b>${okN===res.length?T.allOk:T.someFail(okN,res.length)}</b></p>`)};
    worker.onerror=()=>{worker=null;ready=false;done(esc(T.pyFail))};
    worker.postMessage({code,tests:f.tests||[],noInput:T.noInput});
  }
})();
