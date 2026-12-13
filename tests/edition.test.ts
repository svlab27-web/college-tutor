// Режим установки (#108): EDITION=college | expert. college — всё дословно как было; expert — слова онлайн-школы.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleUpdate } from '../api/_lib/bot';
import { formatCrisis } from '../api/_lib/crisisSend';
import { brand, courseLinkUrl, edition, editionInfo } from '../api/_lib/edition';
import { piiBlockMessage, piiHiddenMessage, PII_BLOCK_MESSAGE, PII_HIDDEN_MESSAGE } from '../api/_lib/pii';
import { say } from '../api/_lib/terms';
import { crisisText, enoughText, fallbackReply, PROMPT_VERSION, promptVersion, rules } from '../api/_lib/tutor';

// Переменные на время теста; вернуть как было
async function withEnv(vars: Record<string, string | undefined>, fn: () => void | Promise<void>) {
  const was = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  try {
    for (const [k, v] of Object.entries(vars)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    await fn();
  } finally {
    for (const [k, v] of Object.entries(was)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
}

const cfg = { botUsername: 'tutornvl_bot', appUrl: 'https://college-tutor.vercel.app' };
const msg = (text: string) => ({ message: { chat: { id: 42, type: 'private' }, text } });
const crisisItem = { student_id: 's1', name: null, groups: 'Поток 1', first: new Date('2026-12-03T09:20:00Z'), last: new Date('2026-12-03T09:20:00Z'), count: 1 };

test('EDITION: не задан — college; expert; регистр и пробелы; опечатка — college (прод не меняет режим случайно)', async () => {
  await withEnv({ EDITION: undefined }, () => assert.equal(edition(), 'college'));
  await withEnv({ EDITION: ' Expert ' }, () => assert.equal(edition(), 'expert'));
  await withEnv({ EDITION: 'college' }, () => assert.equal(edition(), 'college'));
  await withEnv({ EDITION: 'experts' }, () => assert.equal(edition(), 'college'));
});

test('название: college — «Мой колледж» (SCHOOL_NAME не влияет); expert — SCHOOL_NAME, без него «Онлайн-школа», длинное — 60 знаков', async () => {
  await withEnv({ EDITION: undefined, SCHOOL_NAME: 'Школа Анны' }, () => assert.deepEqual(editionInfo(), { edition: 'college', school_name: 'Мой колледж' }));
  await withEnv({ EDITION: 'expert', SCHOOL_NAME: '  Школа   Анны ' }, () => assert.deepEqual(editionInfo(), { edition: 'expert', school_name: 'Школа Анны' }));
  await withEnv({ EDITION: 'expert', SCHOOL_NAME: undefined }, () => assert.equal(brand(), 'Онлайн-школа'));
  await withEnv({ EDITION: 'expert', SCHOOL_NAME: 'я'.repeat(100) }, () => assert.equal(Array.from(brand()).length, 60));
});

test('college: тексты прежние дословно — бот, ошибки, правила ИИ, тревожное, версия правил', async () => {
  await withEnv({ EDITION: undefined }, () => {
    assert.equal(
      handleUpdate(msg('/help'), cfg)?.text,
      'Это AI-тьютор «Мой колледж».\n\n• Чтобы войти, откройте свою личную ссылку от куратора группы.\n' +
        '• Уроки, подсказки и прогресс — в приложении: кнопка «Мой колледж» внизу или кнопка под этим сообщением.\n' +
        '• Застряли в задании — нажмите «Нужна помощь» в уроке, куратор увидит.',
    );
    assert.equal(handleUpdate(msg('/start'), cfg)?.reply_markup?.inline_keyboard[0][0].text, 'Открыть «Мой колледж»');
    assert.equal(handleUpdate(msg('/start i_AbCdEfGh12345678'), cfg)?.text, 'Откройте приложение — вы попадёте в свою группу.');
    assert.equal(say('staffOnly'), 'Кабинет доступен сотрудникам колледжа.');
    assert.equal(say('tutorOff'), 'Тьютор пока не включён для твоей группы. Пользуйся подсказками урока.');
    assert.match(rules('Python', 'ru'), /^Ты — тьютор студента колледжа по предмету «Python»\./);
    assert.match(rules('Python', 'ru'), /через пример из жизни студента колледжа,/);
    assert.match(rules('Python', 'ru'), /Обращайся к студенту на «ты» \(по-казахски — на «сен»\)\.\nПол студента неизвестен: о нём не пиши/);
    assert.equal(fallbackReply({ id: 's', title: 't', prompt: 'p', answer_type: 'choice', hints: [] } as never, 0, 'ru'), 'Перечитай условие и попробуй ответить — потом разберём вместе.');
    assert.equal(crisisText('ru', undefined), 'Если тебе сейчас тяжело — не нужно оставаться с этим в одиночку. Напиши своему куратору или близкому человеку.');
    assert.equal(crisisText('kk', undefined), 'Қазір саған қиын болса — сен жалғыз емессің. Кураторыңа немесе жақын адамыңа жаз.');
    assert.equal(promptVersion(), PROMPT_VERSION);
    for (const l of ['ru', 'kk'] as const) assert.deepEqual([piiBlockMessage(l), piiHiddenMessage(l)], [PII_BLOCK_MESSAGE[l], PII_HIDDEN_MESSAGE[l]]);
    assert.match(formatCrisis([crisisItem], 'ru').text, /<b>Студент без ФИО<\/b>[\s\S]*обратиться к куратору или близким\. Свяжитесь со студентом\.$/);
  });
});

test('expert: название школы и «автор курса» — бот, ошибки, правила ИИ, тревожное; своя версия правил', async () => {
  await withEnv({ EDITION: 'expert', SCHOOL_NAME: 'Школа Анны' }, () => {
    const help = handleUpdate(msg('/help'), cfg)?.text ?? '';
    assert.match(help, /^Это AI-тьютор «Школа Анны»\./);
    assert.match(help, /личную ссылку на курс/);
    assert.ok(!/колледж|куратор|групп/i.test(help), help);
    assert.equal(handleUpdate(msg('/start'), cfg)?.reply_markup?.inline_keyboard[0][0].text, 'Открыть «Школа Анны»');
    assert.equal(handleUpdate(msg('/start i_AbCdEfGh12345678'), cfg)?.text, 'Откройте приложение — вы попадёте на свой курс.');
    for (const k of ['staffOnly', 'adminOnly', 'notRegistered', 'rosterOnly', 'tutorOff', 'reviewerOnly', 'botEnter', 'botHelpAsk', 'botJoin'] as const) {
      assert.ok(!/колледж|куратор|групп|методист/i.test(say(k)), `${k}: ${say(k)}`);
    }
    const r = rules('Английский для путешествий', 'ru');
    assert.match(r, /^Ты — тьютор участника онлайн-курса «Английский для путешествий»\./);
    assert.match(r, /через пример из повседневной жизни,/);
    assert.ok(!/колледж/i.test(r));
    assert.equal(crisisText('ru', '150'), 'Если вам сейчас тяжело, не нужно оставаться с этим в одиночку. Напишите близкому человеку или автору курса. Телефон обратной связи: 150.');
    assert.match(crisisText('kk', undefined), /курс авторына жазыңыз\.$/);
    assert.match(r, /на «вы» \(по-казахски — на «сіз»\)/);
    assert.ok(!/на «ты»|«сен»|объясни своими/.test(r), 'эксперт — на «вы»');
    assert.equal(fallbackReply({ id: 's', title: 't', prompt: 'p', answer_type: 'choice', hints: [] } as never, 0, 'ru'), 'Перечитайте условие и попробуйте ответить, потом разберём вместе.');
    assert.equal(enoughText('ru'), 'Давайте попробуем ответить, потом разберём.');
    assert.equal(say('tutorOff'), 'Тьютор пока не включён для вашего потока. Пользуйтесь подсказками урока.');
    assert.equal(promptVersion(), `${PROMPT_VERSION}-expert4`);
    assert.match(piiBlockMessage('ru'), /^Уберите из вопроса .* Пишите только вопрос по уроку\.$/);
    assert.match(piiHiddenMessage('kk'), /жазыңыз\.$/);
    for (const l of ['ru', 'kk'] as const) assert.ok(!/(?:Убери |пиши |жаз\.|алып таста —)/.test(piiBlockMessage(l) + piiHiddenMessage(l)), l);
    const c = formatCrisis([crisisItem], 'ru').text;
    assert.match(c, /<b>Участник без ФИО<\/b>/);
    assert.match(c, /к близким или к автору курса\. Свяжитесь с участником\.$/);
    assert.match(formatCrisis([crisisItem], 'kk').text, /Қатысушымен байланысыңыз\.$/);
  });
});

test('Ссылка курса: у эксперта с COURSE_APP_URL — приложение бота эксперта; иначе и в college — свой бот тьютора', async () => {
  const app = 'https://t.me/prorostonlinebot/masterclass';
  await withEnv({ EDITION: 'expert', COURSE_APP_URL: app, BOT_USERNAME: 'nvl_course_test_bot' }, () =>
    assert.equal(courseLinkUrl('c_abc'), 'https://t.me/prorostonlinebot/masterclass?startapp=c_abc'));
  await withEnv({ EDITION: 'expert', COURSE_APP_URL: app + '/', BOT_USERNAME: 'x_bot' }, () =>
    assert.equal(courseLinkUrl('c_abc'), 'https://t.me/prorostonlinebot/masterclass?startapp=c_abc'));
  await withEnv({ EDITION: 'expert', COURSE_APP_URL: undefined, BOT_USERNAME: 'nvl_course_test_bot' }, () =>
    assert.equal(courseLinkUrl('c_abc'), 'https://t.me/nvl_course_test_bot?startapp=c_abc'));
  for (const bad of ['http://t.me/prorostonlinebot/masterclass', 'https://evil.example/x/y', 'https://t.me/prorostonlinebot', 'https://t.me/a/b?x=1'])
    await withEnv({ EDITION: 'expert', COURSE_APP_URL: bad, BOT_USERNAME: 'nvl_course_test_bot' }, () =>
      assert.equal(courseLinkUrl('c_abc'), 'https://t.me/nvl_course_test_bot?startapp=c_abc', bad));
  await withEnv({ EDITION: 'college', COURSE_APP_URL: app, BOT_USERNAME: undefined }, () =>
    assert.equal(courseLinkUrl('c_abc'), 'https://t.me/tutornvl_bot?startapp=c_abc'));
});
