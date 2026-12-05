// A13: видео частями — шаг показывает часть общего ролика [с, по]; часть без своей ссылки играет ролик ближайшей части выше со своим роликом.
// Решение Светы 05.12: ролик не режем, плеер начинает с нужной секунды и останавливается в конце части. Без базы.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { applyFiles, type LessonFile } from "../api/_lib/lessonFiles";
import { levelsOf, publicLesson, stepsOf } from "../api/_lib/lessons";
import { embedPart, partOf, partSources, videoEmbed } from "../api/_lib/video";
import { validateLesson, type Obj } from "../scripts/lessons";

const CONTENT = resolve(__dirname, "..", "..", "content");
const read = (p: string) =>
  JSON.parse(readFileSync(resolve(CONTENT, p), "utf8")) as Obj;

test("partOf: [с, по] в секундах, с < по, не больше 6 ч, один знак после запятой", () => {
  assert.deepEqual(partOf([0, 61]), [0, 61]);
  assert.deepEqual(partOf([82.5, 194]), [82.5, 194]);
  for (const bad of [
    [61, 61],
    [62, 61],
    [-1, 5],
    [0, 21601],
    [0.25, 3],
    ["0", 5],
    [0],
    [0, 5, 9],
    null,
    "x",
    { 0: 1, 1: 2 },
    [0, Infinity],
    [NaN, 3],
  ]) {
    assert.equal(partOf(bad), null, JSON.stringify(bad));
  }
});

test("YouTube играет только часть: start и end в плеере; другим площадкам часть не добавляется", () => {
  const yt = embedPart(
    videoEmbed("https://youtu.be/dQw4w9WgXcQ?t=30"),
    [61, 82.4],
  );
  const u = new URL(yt.src as string);
  assert.equal(u.searchParams.get("start"), "61");
  assert.equal(u.searchParams.get("end"), "83");
  assert.equal(u.searchParams.get("rel"), "0");
  const ks = videoEmbed("https://kinescope.io/abc123XYZ");
  assert.deepEqual(embedPart(ks, [10, 20]), ks);
  const yt0 = videoEmbed("https://youtu.be/dQw4w9WgXcQ");
  assert.deepEqual(embedPart(yt0, null), yt0);
});

const vstep = (id: string, video: Obj): Obj => ({
  id,
  title: `Видео ${id}`,
  prompt: "Посмотрите часть.",
  answer_type: "video",
  hints: [],
  video: { transcript: "Текст", ...video },
});
const luk = (id: string): Obj => ({
  id,
  title: "Вопрос",
  prompt: "Какой ответ верный?",
  answer_type: "choice",
  game: "luk",
  options: ["А", "Б", "В"],
  correct: 0,
  hints: ["Подсказка"],
  feedback: { correct: "Верно", incorrect: "Мимо" },
});
const lessonOf = (steps: Obj[]) => ({
  ...read("python/01-skidka-v-kafe.json"),
  steps,
});

test("урок: части без ссылки берут ролик первого видео; своя ссылка — своя; часть отдаётся участнику", () => {
  const c = lessonOf([
    vstep("p1", { url: "https://youtu.be/dQw4w9WgXcQ", part: [0, 61] }),
    luk("l1"),
    vstep("p2", { part: [61, 82] }),
    vstep("p3", { url: "https://kinescope.io/abc123XYZ", part: [5, 9] }),
  ]);
  const out = publicLesson(c, () => 0) as { steps: Obj[] };
  const v = (i: number) => out.steps[i].video as Obj;
  assert.deepEqual(v(0).part, [0, 61]);
  assert.match(String(v(0).src), /start=0&end=61/);
  assert.equal(v(2).kind, "youtube");
  assert.equal(v(2).url, "https://youtu.be/dQw4w9WgXcQ");
  assert.match(String(v(2).src), /start=61&end=82/);
  assert.equal(v(2).inherited, true);
  assert.equal(v(3).kind, "kinescope"); // своя ссылка
  assert.equal(v(3).inherited, undefined);
  // уровни для кабинета: номер части, наследует ли ролик
  const lv = levelsOf(stepsOf(c));
  assert.deepEqual(
    lv.map((x) => [
      x.kind,
      x.part ?? null,
      x.inherits ?? false,
      x.has_video ?? null,
    ]),
    [
      ["video", [0, 61], false, true],
      ["luk", null, false, null],
      ["video", [61, 82], "p1", true],
      ["video", [5, 9], false, true],
    ],
  );
});

test("источник части: ближайшая часть выше со своим роликом; вступление без part источником не бывает", () => {
  const own = (v: Record<string, unknown>) => "url" in v;
  const steps = [
    vstep("intro", { url: "https://youtu.be/aaaaaaaaaaa" }), // короткое вступление, не часть
    vstep("a1", { url: "https://youtu.be/bbbbbbbbbbb", part: [0, 60] }),
    luk("l1"),
    vstep("a2", { part: [60, 120] }),
    vstep("b1", { url: "https://kinescope.io/abc123XYZ", part: [0, 30] }), // вторая лекция
    vstep("b2", { part: [30, 90] }),
  ];
  assert.deepEqual(partSources(steps, own), [-1, -1, -1, 1, -1, 4]);
  const out = publicLesson(lessonOf(steps), () => 0) as { steps: Obj[] };
  assert.equal((out.steps[3].video as Obj).url, "https://youtu.be/bbbbbbbbbbb"); // не вступление
  assert.equal((out.steps[5].video as Obj).kind, "kinescope");
  assert.deepEqual(
    levelsOf(stepsOf(lessonOf(steps))).map((x) => x.inherits ?? null),
    [null, null, null, "a1", null, "b1"],
  );
  // первая часть без ссылки (эксперт загрузит файл) — корень: следующие части наследуют у неё, а не у вступления
  assert.deepEqual(
    partSources(
      [
        steps[0],
        vstep("c1", { part: [0, 10] }),
        vstep("c2", { part: [10, 20] }),
      ],
      own,
    ),
    [-1, -1, 1],
  );
});

test("файл автора у первой части играет и в частях без своего ролика; свой файл части — свой", () => {
  const savedTok = process.env.BOT_TOKEN;
  process.env.BOT_TOKEN = "test-bot-token-for-signing"; // подпись ссылки на файл до 20 МБ
  const lesson = {
    id: "L",
    steps: [
      {
        id: "p1",
        answer_type: "video",
        video: {
          kind: "link",
          src: null,
          url: null,
          transcript: "Т",
          part: [0, 61],
        },
      },
      { id: "l1", answer_type: "choice", game: "luk" },
      {
        id: "p2",
        answer_type: "video",
        video: {
          kind: "link",
          src: null,
          url: null,
          transcript: "Т",
          part: [61, 82],
        },
      },
      {
        id: "p3",
        answer_type: "video",
        video: {
          kind: "youtube",
          src: "x",
          url: "https://youtu.be/dQw4w9WgXcQ",
          inherited: true,
          transcript: "Т",
          part: [82, 194],
        },
      },
      {
        id: "p4",
        answer_type: "video",
        video: {
          kind: "kinescope",
          src: "y",
          url: "https://kinescope.io/abc123XYZ",
          transcript: "Т",
          part: [194, 285],
        },
      },
      {
        id: "x",
        answer_type: "video",
        video: { kind: "link", src: null, url: null, transcript: "Т" },
      }, // не часть — не наследует
    ],
  };
  const f = (o: Partial<LessonFile>): LessonFile => ({
    id: "11111111-2222-4333-8444-555555555555",
    subject_id: "python",
    slug: "s",
    slot: "step:p1",
    kind: "video",
    file_id: "F",
    url: null,
    title: "Видео",
    mime: "video/mp4",
    size: 1000,
    created_at: new Date(),
    ...o,
  });
  try {
    const out = applyFiles(lesson, [f({})], 7) as { steps: Obj[] };
    const v = (i: number) => out.steps[i].video as Obj;
    assert.equal(v(0).kind, "tg");
    assert.deepEqual(v(0).part, [0, 61]);
    assert.equal(v(2).kind, "tg"); // наследует файл
    assert.deepEqual(v(2).part, [61, 82]);
    assert.equal(v(2).file, v(0).file);
    assert.match(
      String(v(2).src),
      /^\/api\/lesson-file\?f=11111111-2222-4333-8444-555555555555&e=\d+&s=/,
    ); // плеер по подписанной ссылке
    assert.equal(v(3).kind, "tg"); // ссылка была унаследована от первого видео — файл автора важнее
    assert.deepEqual(v(3).part, [82, 194]);
    assert.equal(v(4).kind, "kinescope"); // своя ссылка части остаётся
    assert.equal(v(5).kind, "link"); // не часть — ничего не наследует
    // свой файл у части — свой
    const own = applyFiles(
      lesson,
      [
        f({}),
        f({
          id: "11111111-2222-4333-8444-555555555556",
          slot: "step:p2",
          file_id: "G",
        }),
      ],
      7,
    ) as { steps: Obj[] };
    assert.notEqual(
      (own.steps[2].video as Obj).file,
      (own.steps[0].video as Obj).file,
    );
    // часть со своим файлом — источник для следующей части без ролика
    const chain = {
      id: "L",
      steps: [
        lesson.steps[0],
        lesson.steps[2],
        {
          id: "p5",
          answer_type: "video",
          video: {
            kind: "link",
            src: null,
            url: null,
            transcript: "Т",
            part: [82, 90],
          },
        },
      ],
    };
    const ch = applyFiles(
      chain,
      [
        f({}),
        f({
          id: "11111111-2222-4333-8444-555555555556",
          slot: "step:p2",
          file_id: "G",
        }),
      ],
      7,
    ) as { steps: Obj[] };
    assert.equal(
      (ch.steps[2].video as Obj).file,
      (ch.steps[1].video as Obj).file,
    );
  } finally {
    if (savedTok === undefined) delete process.env.BOT_TOKEN;
    else process.env.BOT_TOKEN = savedTok;
  }
});

test("lessons:check: part проверяется; часть без ссылки после первого видео — можно и в колледже", () => {
  const saved = process.env.EDITION;
  process.env.EDITION = "college";
  try {
    const ok = lessonOf([
      vstep("p1", { url: "https://youtu.be/dQw4w9WgXcQ", part: [0, 61] }),
      luk("l1"),
      vstep("p2", { part: [61, 82] }),
    ]);
    assert.deepEqual(
      validateLesson(ok).filter((e) => /video/.test(e)),
      [],
    );
    const bad = lessonOf([
      vstep("p1", { url: "https://youtu.be/dQw4w9WgXcQ", part: [61, 10] }),
    ]);
    assert.match(validateLesson(bad).join("\n"), /video\.part/);
    // первое видео без ссылки в колледже — ошибка, даже если это часть: наследовать не у кого
    const first = lessonOf([vstep("p1", { part: [0, 61] })]);
    assert.match(validateLesson(first).join("\n"), /video\.url/);
    // вступление без part источником не служит: первая часть без ссылки — ошибка
    const intro = lessonOf([
      vstep("i", { url: "https://youtu.be/dQw4w9WgXcQ" }),
      vstep("p1", { part: [0, 61] }),
    ]);
    assert.match(validateLesson(intro).join("\n"), /steps\[1\]\.video\.url/);
  } finally {
    if (saved === undefined) delete process.env.EDITION;
    else process.env.EDITION = saved;
  }
});

test("приложение участника: часть встаёт в конце и ведёт дальше; тексты на двух языках", () => {
  const js = readFileSync(
    resolve(__dirname, "..", "..", "app", "learn.js"),
    "utf8",
  );
  assert.match(js, /data-from="\$\{p\[0\]\}" data-to="\$\{p\[1\]\}"/);
  // конец части: ролик сам дошёл до конца (перемотка не считается), ролик короче части — его конец
  assert.match(
    js,
    /const partStop=v=>Math\.min\(\+v\.dataset\.to,v\.duration-\.3\)/,
  );
  assert.match(
    js,
    /if\(t>=end\)\{v\.pause\(\);if\(p!==undefined&&p<end&&t-p<1\.5\)partEnd\(s\)\}/,
  );
  assert.match(js, /S\.autoMark=\{\};S\.partDone=null;/); // новый урок — новый счёт (id шагов повторяются)
  for (const k of [
    "vPart",
    "vRange",
    "vPartHow",
    "vWatchOn",
    "vRewatch",
    "toMap",
  ])
    assert.equal(
      (js.match(new RegExp(`[\\s,{]${k}:`, "g")) ?? []).length,
      2,
      k,
    );
  assert.match(js, /data-act="lwatch"/);
  assert.match(js, /data-act="lrew"/);
});
