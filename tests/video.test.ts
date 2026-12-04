// Шаг «видео» (#110): ссылка → плеер как в Спринте, проверка урока, отметка «посмотрел», текст видео тьютору. Без базы.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { BadAnswer, checkAnswer, publicStep, type Step } from '../api/_lib/lessons';
import { buildMessages, VIDEO_TEXT_MAX, videoText } from '../api/_lib/tutor';
import { videoEmbed } from '../api/_lib/video';
import { structureDiff, structureOf, validateLesson, type Obj } from '../scripts/lessons';

const CONTENT = resolve(__dirname, '..', '..', 'content');
const read = (p: string) => JSON.parse(readFileSync(resolve(CONTENT, p), 'utf8')) as Obj;

const YT = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0';

test('ссылка → плеер: YouTube, Google Диск, Kinescope, Vimeo, файл; остальное — кнопка', () => {
  for (const u of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&feature=share',
    'https://youtube.com/watch?v=dQw4w9WgXcQ',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?si=abc',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    'https://www.youtube.com/live/dQw4w9WgXcQ',
  ]) assert.deepEqual(videoEmbed(u), { kind: 'youtube', src: YT }, u);
  const drive = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQ/preview';
  assert.deepEqual(videoEmbed('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQ/view?usp=sharing'), { kind: 'drive', src: drive });
  assert.deepEqual(videoEmbed('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQ'), { kind: 'drive', src: drive });
  assert.deepEqual(videoEmbed('https://kinescope.io/abc123XYZ'), { kind: 'kinescope', src: 'https://kinescope.io/embed/abc123XYZ' });
  assert.deepEqual(videoEmbed('https://kinescope.io/embed/abc123XYZ'), { kind: 'kinescope', src: 'https://kinescope.io/embed/abc123XYZ' });
  assert.deepEqual(videoEmbed('https://vimeo.com/123456789'), { kind: 'vimeo', src: 'https://player.vimeo.com/video/123456789' });
  assert.deepEqual(videoEmbed('https://cdn.example.kz/v/lesson1.MP4'), { kind: 'file', src: 'https://cdn.example.kz/v/lesson1.MP4' });
  // Аксель, страница курса, неполная ссылка YouTube — кнопка «Смотреть видео ↗»
  for (const u of ['https://aksel.kz/course/12/lesson/3', 'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/@channel', 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQ']) {
    assert.deepEqual(videoEmbed(u), { kind: 'link', src: null }, u);
  }
  // не https, логин в адресе, пробелы, мусор — ни плеера, ни ссылки
  for (const u of ['http://youtu.be/dQw4w9WgXcQ', 'javascript:alert(1)', 'https://user:pw@youtu.be/dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ x', 'https://localhost/a.mp4', 42, null]) {
    assert.deepEqual(videoEmbed(u), { kind: 'link', src: null }, String(u));
  }
  // ревью: начало ролика, плейлист, закрытые ссылки Vimeo и Диска, несколько аккаунтов Google
  assert.equal(videoEmbed('https://youtu.be/dQw4w9WgXcQ?t=150').src, `${YT}&start=150`);
  assert.equal(videoEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=2m30s').src, `${YT}&start=150`);
  assert.equal(videoEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=abc').src, YT);
  assert.equal(videoEmbed('https://www.youtube.com/embed/videoseries?list=PL123').kind, 'link');
  assert.equal(videoEmbed('https://vimeo.com/123456789/abcdef1234').src, 'https://player.vimeo.com/video/123456789?h=abcdef1234');
  assert.equal(videoEmbed('https://player.vimeo.com/video/123456789?h=abc').src, 'https://player.vimeo.com/video/123456789?h=abc');
  assert.equal(videoEmbed('https://vimeo.com/123456789/a"b').src, 'https://player.vimeo.com/video/123456789');
  assert.equal(videoEmbed('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQ/view?resourcekey=0-xYz').src, `${drive}?resourcekey=0-xYz`);
  assert.equal(videoEmbed('https://drive.google.com/file/u/0/d/1AbCdEfGhIjKlMnOpQ/view').src, drive);
  // Аксель: адрес плеера — плеер; страница курса и app.xlcrm.ai — кнопкой
  assert.deepEqual(videoEmbed('https://v.xlsite.ai/v/AbC_12-x'), { kind: 'xl', src: 'https://v.xlsite.ai/v/AbC_12-x' });
  assert.deepEqual(videoEmbed('https://v.xlsite.ai/v/AbC?autoplay=1'), { kind: 'xl', src: 'https://v.xlsite.ai/v/AbC' });
  for (const u of ['https://app.xlcrm.ai/video/AbC', 'https://v.xlsite.ai/v/AbC/extra', 'https://v.xlsite.ai/x/AbC', `https://v.xlsite.ai/v/${'a'.repeat(41)}`, 'https://xlsite.ai/v/AbC']) {
    assert.equal(videoEmbed(u).kind, 'link', u);
  }
  // хитрые хосты — не YouTube
  assert.equal(videoEmbed('https://youtube.com.evil.kz/watch?v=dQw4w9WgXcQ').kind, 'link');
  assert.equal(videoEmbed('https://notyoutube.com/watch?v=dQw4w9WgXcQ').kind, 'link');
});

const video = (o: Record<string, unknown> = {}): Obj => ({
  id: 'v1',
  title: 'Мастер-класс',
  prompt: 'Посмотрите видео — дальше вопросы по нему.',
  answer_type: 'video',
  hints: [],
  video: { url: 'https://youtu.be/dQw4w9WgXcQ', minutes: 12, transcript: 'Сегодня разберём, как назначить цену.' },
  ...o,
}) as Obj;
const withVideo = (s: Obj) => {
  const c = read('python/01-skidka-v-kafe.json');
  (c.steps as Obj[]).unshift(s);
  return c;
};

test('lessons:check — правильный шаг «видео» проходит', () => {
  assert.deepEqual(validateLesson(withVideo(video())), []);
  // minutes — не обязательно; Аксель — просто ссылка
  assert.deepEqual(validateLesson(withVideo(video({ video: { url: 'https://aksel.kz/x', transcript: 'Текст' } }))), []);
});

test('lessons:check — ошибки шага «видео»', () => {
  const errs = (s: Obj) => validateLesson(withVideo(s)).join('\n');
  assert.match(errs(video({ video: undefined })), /steps\[0\]\.video: нужен \{ url, transcript, minutes\? \}/);
  assert.match(errs(video({ video: { url: 'http://youtu.be/x', transcript: 't' } })), /video\.url: ссылка https/);
  assert.match(errs(video({ video: { url: 'https://youtu.be/x', transcript: 't', minutes: 0 } })), /video\.minutes/);
  assert.match(errs(video({ video: { url: 'https://youtu.be/x', transcript: 't', minutes: 2.5 } })), /video\.minutes/);
  assert.match(errs(video({ video: { url: 'https://youtu.be/x' } })), /video\.transcript: текст видео/);
  assert.match(errs(video({ video: { url: 'https://youtu.be/x', transcript: 'я'.repeat(20001) } })), /не длиннее 20000/);
  assert.match(errs(video({ video: { url: 'https://youtu.be/x', transcript: 't', poster: 'p' } })), /лишние поля poster/);
  assert.match(errs(video({ independent: true })), /видео не бывает самостоятельной/);
  assert.match(errs(video({ hints: ['смотри внимательно'] })), /у видео подсказок нет/);
  assert.match(errs(video({ options: ['a', 'b'], expected: 0 })), /у видео нет ответа — уберите options, expected/);
  // video у другого шага
  const c = read('python/01-skidka-v-kafe.json');
  (c.steps as Obj[])[0].video = { url: 'https://youtu.be/x', transcript: 't' };
  assert.match(validateLesson(c).join('\n'), /steps\[0\]\.video: только у шага с answer_type video/);
});

test('перевод: видео остаётся видео, ссылка может быть своя (казахская версия ролика)', () => {
  const ru = withVideo(video());
  const kk = withVideo(video({ video: { url: 'https://youtu.be/AAAAAAAAAAA', transcript: 'Бүгін бағаны талдаймыз.' } }));
  assert.deepEqual(structureDiff(structureOf(ru), structureOf(kk)), []);
  const noVideo = withVideo(video({ answer_type: 'text', video: undefined }));
  assert.ok(structureDiff(structureOf(ru), structureOf(noVideo)).includes('steps[0].video'));
});

test('урок для браузера: плеер собран сервером, текст видео — ученику', () => {
  const out = publicStep(video() as Step, 0);
  assert.deepEqual(out.video, {
    kind: 'youtube',
    src: YT,
    url: 'https://youtu.be/dQw4w9WgXcQ',
    minutes: 12,
    transcript: 'Сегодня разберём, как назначить цену.',
  });
  const link = publicStep(video({ video: { url: 'https://aksel.kz/x', transcript: 't' } }) as Step, 0);
  assert.deepEqual(link.video, { kind: 'link', src: null, url: 'https://aksel.kz/x', transcript: 't' });
  // ссылка — разобранная: «HTTPS://» браузер принял бы за не-https и не показал бы кнопку
  assert.equal((publicStep(video({ video: { url: 'HTTPS://Aksel.kz/x', transcript: 't' } }) as Step, 0).video as Obj).url, 'https://aksel.kz/x');
  // у обычного шага поля video нет, даже если оно попало в файл
  assert.equal(publicStep({ ...(video() as Step), answer_type: 'choice' }, 0).video, undefined);
});

test('отметка «посмотрел»: { watched: true } — засчитано; остальное — не ответ', () => {
  const s = video() as Step;
  assert.deepEqual(checkAnswer(s, 0, { watched: true }, 'ru'), { correct: true, feedback: 'Отмечено: видео просмотрено.', stored: { watched: true } });
  assert.equal(checkAnswer(s, 0, { watched: true }, 'kk').feedback, 'Белгіленді: бейне қаралды.');
  for (const bad of [true, 'watched', {}, { watched: 'yes' }, { watched: false }, { watched: true, extra: 1 }, null]) {
    assert.throws(() => checkAnswer(s, 0, bad, 'ru'), BadAnswer, JSON.stringify(bad));
  }
});

test('тьютор: текст одного видео — своего шага или ближайшего перед ним; длинный обрезан; без видео — ничего', () => {
  const q = (id: string): Obj => ({ id, title: 'Вопрос', prompt: 'Какую цену назвали?', answer_type: 'text', hints: [] });
  const v2 = video({ id: 'v2', title: 'Второй ролик', video: { url: 'https://youtu.be/x', transcript: 'Второе видео: скидки.' } });
  const lesson = { title: 'Цена', skill: 'Ценообразование', story: 'Эксперт выбирает цену.', steps: [q('q0'), video(), q('q1'), v2, q('q2')] };
  const sys = (id: string) =>
    buildMessages({ lang: 'ru', subject: 'Маркетинг', lesson, step: (lesson.steps as Obj[]).find((s) => s.id === id) as Step, mode: 'chat', question: 'что говорили в видео?', history: [] })[1].content;
  // после первого видео — его текст, второго нет
  assert.match(sys('q1'), /Текст видео «Мастер-класс» \(что говорит педагог в ролике\):\nСегодня разберём, как назначить цену\./);
  assert.ok(!sys('q1').includes('Второе видео'));
  // после второго — только второе (расход ИИ: один ролик на запрос)
  assert.ok(sys('q2').includes('Второе видео: скидки.') && !sys('q2').includes('Сегодня разберём'));
  // на самом шаге «видео» — его текст; до первого видео — ничего
  assert.ok(sys('v2').includes('Второе видео') && !sys('v2').includes('Сегодня разберём'));
  assert.ok(!sys('q0').includes('Текст видео'));
  assert.equal(videoText({ steps: [] }, 'x'), '');
  assert.equal(videoText(lesson, 'нет-такого'), '');
  const long = videoText({ steps: [video({ video: { url: 'https://youtu.be/x', transcript: '😀'.repeat(VIDEO_TEXT_MAX + 5) } })] }, 'v1');
  assert.ok(long.endsWith('…'));
  assert.equal(Array.from(long.split('\n')[1]).length, VIDEO_TEXT_MAX + 1); // по символам, пара суррогатов не разрезана
});
