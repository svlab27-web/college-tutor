// Тревожный вопрос тьютору → куратору (#88, runCrisisAlerts) на настоящем Postgres. Telegram — подставной.
// Время фиксированное и в прошлом (ноябрь 2026): тревожные обмены других тестовых файлов (сейчас) в бронь не попадают.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { crisisCoverage, runCrisisAlerts } from '../api/_lib/crisisSend';
import { closeDb, db } from '../api/_lib/db';
import { MAX_ATTEMPTS, type SendResult, type Sender } from '../api/_lib/reportSend';

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: url ? false : 'нет TEST_DATABASE_URL' };
const run = Date.now().toString(36);
let nextTg = 7_500_000_000_000 + Math.floor(Math.random() * 1e9) * 1000;

const kz = (iso: string) => new Date(new Date(`${iso}Z`).getTime() - 5 * 3_600_000); // время по Казахстану → UTC
const groups: Record<string, string> = {};
const who: Record<string, { id: string; tg: number }> = {};
const far = () => Date.now() + 60_000;

function fakeTelegram(plan: Record<number, SendResult[]> = {}) {
  const calls: { chat_id: number; text: string }[] = [];
  const send: Sender = async (msg) => {
    calls.push(msg);
    const q = plan[msg.chat_id];
    return q?.length ? (q.length > 1 ? q.shift()! : q[0]) : { ok: true };
  };
  return { calls, send, to: (k: string) => calls.filter((c) => c.chat_id === who[k].tg) };
}

async function person(k: string, role: 'teacher' | 'student', o: { write?: boolean; name?: string } = {}) {
  const tg = ++nextTg;
  const [{ id }] = await db()<{ id: string }[]>`
    insert into users (full_name, full_name_source, birth_year, role, telegram_user_id, bot_write_at)
    values (${o.name ?? `${k} ${run}`}, 'roster', ${role === 'student' ? 2008 : 1985}, ${role}, ${tg}, ${o.write === false || role === 'student' ? null : new Date()})
    returning id`;
  who[k] = { id, tg };
  return id;
}
const curator = async (k: string, g: string, o: { write?: boolean } = {}) => {
  const id = who[k]?.id ?? (await person(k, 'teacher', o));
  await db()`insert into staff_assignments (user_id, group_id, role) values (${id}, ${groups[g]}, 'curator')`;
  return id;
};
const student = async (k: string, g: string, name?: string) => {
  const id = await person(k, 'student', { name });
  await db()`insert into group_members (group_id, user_id, role) values (${groups[g]}, ${id}, 'student')`;
  return id;
};
async function crisis(k: string, at: Date, o: { kind?: string; runId?: string } = {}) {
  const [{ id }] = await db()<{ id: string }[]>`
    insert into ai_messages (user_id, mode, question, answer, status, reply_kind, run_id, created_at)
    values (${who[k].id}, 'chat', 'distress:chat', 'заготовка', 'refused', ${o.kind ?? 'crisis'}, ${o.runId ?? null}, ${at})
    returning id`;
  return id;
}
async function alerts(k: string) {
  return db()<{ status: string; attempts: number; error: string | null; sent_at: Date | null }[]>`
    select status, attempts, error, sent_at from crisis_alerts where curator_id = ${who[k].id} order by created_at, id`;
}

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  delete process.env.CRISIS_ALERTS;
  for (const g of ['a', 'b', 'c', 'd', 'e']) {
    [{ id: groups[g] }] = await db()<{ id: string }[]>`
      insert into groups (title, tutor_enabled) values (${`ИС-${g.toUpperCase()} ${run}`}, true) returning id`;
  }
});

after(async () => {
  if (url) await closeDb();
});

test('утро: куратор получает одно сообщение — ФИО, группа, время; без текста вопроса; повтор запуска не шлёт второй раз', opts, async () => {
  await curator('c1', 'a');
  await student('s1', 'a', `Иванова Айгерим ${run}`);
  await student('s2', 'a', `Петров <Ерлан> ${run}`);
  await crisis('s1', kz('2026-11-25T14:20:00'));
  await crisis('s1', kz('2026-11-25T14:40:00'));
  await crisis('s2', kz('2026-11-25T22:10:00'));
  await crisis('s2', kz('2026-11-25T15:00:00'), { kind: 'explain' }); // не тревожный
  await crisis('s2', kz('2026-11-25T15:30:00'), { runId: `run-${run}` }); // прогон проверки ИИ
  await crisis('s1', kz('2026-11-21T10:00:00')); // старше трёх дней — не бронируем

  const tg = fakeTelegram();
  // 25.11 23:00 — вне утреннего окна по умолчанию: копится
  let r = await runCrisisAlerts(db(), { now: kz('2026-11-25T23:07:00'), send: tg.send, deadline: far() });
  assert.equal(tg.to('c1').length, 0);
  assert.ok(r.waiting >= 1);
  assert.deepEqual((await alerts('c1')).map((x) => [x.status, x.attempts]), [['pending', 0], ['pending', 0], ['pending', 0]]);

  // 26.11 07:07 — окно: одно сообщение на всё накопленное
  r = await runCrisisAlerts(db(), { now: kz('2026-11-26T07:07:00'), send: tg.send, deadline: far() });
  assert.equal(tg.to('c1').length, 1);
  const text = tg.to('c1')[0].text;
  assert.equal(
    text,
    `⚠️ <b>Тревожные вопросы тьютору</b>\n` +
      `<b>Иванова Айгерим ${run}</b> (ИС-A ${run}) — 25.11 в 14:20, всего 2, последний 14:40\n` +
      `<b>Петров &lt;Ерлан&gt; ${run}</b> (ИС-A ${run}) — 25.11 в 22:10\n\n` +
      'Текста вопроса нет. Тьютор ответил бережно и посоветовал обратиться к куратору или близким. Свяжитесь со студентом.',
  );
  assert.ok(!text.includes('distress') && !text.includes('заготовка'));
  assert.deepEqual((await alerts('c1')).map((x) => x.status), ['sent', 'sent', 'sent']);

  await runCrisisAlerts(db(), { now: kz('2026-11-26T08:07:00'), send: tg.send, deadline: far() });
  assert.equal(tg.to('c1').length, 1, 'второй раз не шлём');

  // новый тревожный в 08:30 — в окне: уходит в следующий запуск, только он
  await crisis('s2', kz('2026-11-26T08:30:00'));
  await runCrisisAlerts(db(), { now: kz('2026-11-26T08:50:00'), send: tg.send, deadline: far() });
  assert.equal(tg.to('c1').length, 2);
  assert.match(tg.to('c1')[1].text, /^⚠️ <b>Тревожный вопрос тьютору<\/b>\n<b>Петров &lt;Ерлан&gt; [^\n]+ — 26\.11 в 08:30\n\n/);
});

test('своё окно куратора: «днём и ночью» — сразу; 20–22 — ждёт; бот без права писать — ждёт «Подключить»; группа без куратора — no_curator', opts, async () => {
  await curator('c24', 'b');
  await curator('c20', 'b');
  await curator('cnw', 'b', { write: false });
  await db()`update users set notify_crisis_from = 0, notify_crisis_to = 0 where id in ${db()([who.c24.id, who.cnw.id])}`;
  await db()`update users set notify_crisis_from = 20, notify_crisis_to = 22 where id = ${who.c20.id}`;
  await student('s3', 'b');
  await student('s4', 'c'); // в группе C куратора нет
  await crisis('s3', kz('2026-11-26T02:10:00'));
  await crisis('s4', kz('2026-11-26T02:15:00'));

  const tg = fakeTelegram();
  const r = await runCrisisAlerts(db(), { now: kz('2026-11-26T03:07:00'), send: tg.send, deadline: far() });
  assert.equal(tg.to('c24').length, 1, 'круглосуточно — ночью тоже');
  assert.equal(tg.to('c20').length, 0);
  assert.equal(tg.to('cnw').length, 0);
  // не подключён — строка не закрывается: ждёт «Подключить» (ревью #88, п. 3)
  assert.deepEqual((await alerts('cnw')).map((x) => [x.status, x.attempts]), [['pending', 0]]);
  assert.ok(r.not_connected >= 1);
  assert.deepEqual((await alerts('c20')).map((x) => x.status), ['pending']);
  assert.ok(r.no_curator >= 1);

  await runCrisisAlerts(db(), { now: kz('2026-11-26T20:07:00'), send: tg.send, deadline: far() });
  assert.equal(tg.to('c20').length, 1);
  assert.match(tg.to('c20')[0].text, /— 26\.11 в 02:10/);

  // нажал «Подключить» — получает накопленное в следующий запуск
  await db()`update users set bot_write_at = now() where id = ${who.cnw.id}`;
  await runCrisisAlerts(db(), { now: kz('2026-11-26T21:07:00'), send: tg.send, deadline: far() });
  assert.equal(tg.to('cnw').length, 1);
  assert.deepEqual((await alerts('cnw')).map((x) => x.status), ['sent']);
});

test('ошибки Telegram: 429 — повтор в следующий запуск; 403 — «не подключён», строка ждёт переподключения; после MAX_ATTEMPTS — не трогаем', opts, async () => {
  await curator('c429', 'd');
  await curator('c403', 'd');
  await curator('c502', 'd');
  await db()`update users set notify_crisis_from = 0, notify_crisis_to = 0 where id in ${db()([who.c429.id, who.c403.id, who.c502.id])}`;
  await student('s5', 'd');
  await crisis('s5', kz('2026-11-27T10:00:00'));
  const tg = fakeTelegram({
    [who.c429.tg]: [{ ok: false, permanent: false, code: '429' }, { ok: true }],
    [who.c403.tg]: [{ ok: false, permanent: true, code: '403' }],
    [who.c502.tg]: [{ ok: false, permanent: false, code: '502' }],
  });
  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
    await runCrisisAlerts(db(), { now: kz(`2026-11-27T1${i}:07:00`), send: tg.send, deadline: far() });
  }
  assert.deepEqual((await alerts('c429')).map((x) => [x.status, x.attempts]), [['sent', 2]]);
  assert.equal(tg.to('c429').length, 2);
  // после 403 право писать сброшено: строка ждёт «Подключить», будильник её больше не трогает
  assert.deepEqual((await alerts('c403')).map((x) => [x.status, x.error, x.attempts]), [['pending', '403', 0]]);
  assert.equal(tg.to('c403').length, 1, 'после 403 не долбим Telegram — ждём «Подключить»');
  const [u] = await db()<{ at: Date | null }[]>`select bot_write_at as at from users where id = ${who.c403.id}`;
  assert.equal(u.at, null);
  // неделю от обмена (27.11 10:00) не подключался — закрываем (expired); строки 502 после MAX_ATTEMPTS не трогаем
  const rx = await runCrisisAlerts(db(), { now: kz('2026-12-04T11:07:00'), send: tg.send, deadline: far() });
  assert.ok(rx.expired >= 1);
  assert.deepEqual((await alerts('c403')).map((x) => [x.status, x.error]), [['skipped', 'expired']]);
  assert.deepEqual((await alerts('c502')).map((x) => [x.status, x.attempts, x.error]), [['failed', MAX_ATTEMPTS, '502']]);
  assert.equal(tg.to('c502').length, MAX_ATTEMPTS);
});

test('два запуска одновременно — одно сообщение; не хватает бюджета — не шлём, дошлёт следующий', opts, async () => {
  await curator('cp', 'e');
  await db()`update users set notify_crisis_from = 0, notify_crisis_to = 0 where id = ${who.cp.id}`;
  await student('s6', 'e');
  await crisis('s6', kz('2026-11-28T10:00:00'));
  const tg = fakeTelegram();
  const now = kz('2026-11-28T10:07:00');
  // бюджет уже вышел — строки не трогаем
  const r0 = await runCrisisAlerts(db(), { now, send: tg.send, deadline: Date.now() });
  assert.ok(r0.left >= 1);
  assert.deepEqual((await alerts('cp')).map((x) => [x.status, x.attempts]), [['pending', 0]]);
  await Promise.all([
    runCrisisAlerts(db(), { now, send: tg.send, deadline: far() }),
    runCrisisAlerts(db(), { now, send: tg.send, deadline: far() }),
  ]);
  assert.equal(tg.to('cp').length, 1);
  assert.deepEqual((await alerts('cp')).map((x) => x.status), ['sent']);
});

test('студент в двух группах — каждому куратору своя группа; куратора сняли после брони — ФИО ему не уходит', opts, async () => {
  for (const g of ['f', 'h']) {
    [{ id: groups[g] }] = await db()<{ id: string }[]>`insert into groups (title, tutor_enabled) values (${`ИС-${g.toUpperCase()} ${run}`}, true) returning id`;
  }
  await curator('cf', 'f');
  await curator('ch', 'h');
  await curator('cgone', 'f');
  await db()`update users set notify_crisis_from = 0, notify_crisis_to = 0 where id in ${db()([who.cf.id, who.ch.id, who.cgone.id])}`;
  await student('s7', 'f', `Двугрупповой ${run}`);
  await db()`insert into group_members (group_id, user_id, role) values (${groups.h}, ${who.s7.id}, 'student')`;
  await crisis('s7', kz('2026-11-29T10:00:00'));
  const tg = fakeTelegram();
  // бронь — вне окна, чтобы снять куратора между бронью и отправкой
  await db()`update users set notify_crisis_from = 20, notify_crisis_to = 21 where id = ${who.cgone.id}`;
  await runCrisisAlerts(db(), { now: kz('2026-11-29T10:07:00'), send: tg.send, deadline: far() });
  assert.match(tg.to('cf')[0].text, new RegExp(`\\(ИС-F ${run}\\)`));
  assert.ok(!tg.to('cf')[0].text.includes(`ИС-H ${run}`), 'чужую группу куратор не видит');
  assert.match(tg.to('ch')[0].text, new RegExp(`\\(ИС-H ${run}\\)`));
  assert.deepEqual((await alerts('cgone')).map((x) => x.status), ['pending']);
  await db()`delete from staff_assignments where user_id = ${who.cgone.id}`;
  await runCrisisAlerts(db(), { now: kz('2026-11-29T20:07:00'), send: tg.send, deadline: far() });
  assert.equal(tg.to('cgone').length, 0);
  assert.deepEqual((await alerts('cgone')).map((x) => [x.status, x.error]), [['skipped', 'not_curator']]);
});

test('много студентов — несколько сообщений за один запуск: каждый ровно в одном, давние — первыми', opts, async () => {
  [{ id: groups.m }] = await db()<{ id: string }[]>`insert into groups (title, tutor_enabled) values (${`ИС-M ${run}`}, true) returning id`;
  await curator('cm', 'm');
  await db()`update users set notify_crisis_from = 0, notify_crisis_to = 0 where id = ${who.cm.id}`;
  for (let i = 0; i < 45; i++) {
    await student(`m${i}`, 'm', `${String(i).padStart(2, '0')} ${'Ф'.repeat(90)} ${run}`);
    // обратный порядок вставки: порядок в сообщении — по времени обмена, не брони
    await crisis(`m${i}`, new Date(kz('2026-11-30T10:00:00').getTime() - i * 60_000));
  }
  const tg = fakeTelegram();
  await runCrisisAlerts(db(), { now: kz('2026-11-30T10:07:00'), send: tg.send, deadline: far() });
  const msgs = tg.to('cm');
  assert.ok(msgs.length >= 2, String(msgs.length));
  assert.ok(msgs.every((m) => m.text.length <= 4096));
  for (let i = 0; i < 45; i++) {
    const tag = `>${String(i).padStart(2, '0')} Ф`;
    assert.equal(msgs.filter((m) => m.text.includes(tag)).length, 1, tag);
  }
  assert.ok(msgs[0].text.includes('>44 Ф'), 'самый давний — в первом сообщении');
  assert.ok((await alerts('cm')).every((x) => x.status === 'sent'));
});

test('ревью #88, A: 502, потом 403 — строка снова pending (видна в «Ждут отправки»), не висит failed', opts, async () => {
  [{ id: groups.x }] = await db()<{ id: string }[]>`insert into groups (title, tutor_enabled) values (${`ИС-X ${run}`}, true) returning id`;
  await curator('cx', 'x');
  await db()`update users set notify_crisis_from = 0, notify_crisis_to = 0 where id = ${who.cx.id}`;
  await student('s8', 'x');
  await crisis('s8', kz('2026-12-01T10:00:00'));
  const tg = fakeTelegram({ [who.cx.tg]: [{ ok: false, permanent: false, code: '502' }, { ok: false, permanent: true, code: '403' }] });
  await runCrisisAlerts(db(), { now: kz('2026-12-01T10:07:00'), send: tg.send, deadline: far() });
  assert.deepEqual((await alerts('cx')).map((x) => [x.status, x.attempts]), [['failed', 1]]);
  await runCrisisAlerts(db(), { now: kz('2026-12-01T11:07:00'), send: tg.send, deadline: far() });
  assert.deepEqual((await alerts('cx')).map((x) => [x.status, x.error]), [['pending', '403']]);
  // неподключённого пропускаем без попыток
  const r = await runCrisisAlerts(db(), { now: kz('2026-12-01T12:07:00'), send: tg.send, deadline: far() });
  assert.ok(r.not_connected >= 1);
  assert.equal(tg.to('cx').length, 2);
  assert.deepEqual((await alerts('cx')).map((x) => [x.status, x.attempts]), [['pending', 1]]);
});

test('ревью #104: «кто не получит» — неподключённые кураторы с числом ждущих, группы без действующего куратора; отключённый — не куратор', opts, async () => {
  for (const g of ['y', 'z', 'q']) {
    [{ id: groups[g] }] = await db()<{ id: string }[]>`insert into groups (title, tutor_enabled) values (${`ИС-${g.toUpperCase()} ${run}`}, ${g !== 'q'}) returning id`;
  }
  await curator('cy', 'y', { write: false });
  await curator('cz', 'z', { write: false }); // не подключён — в списке был бы, если бы не отключён
  await db()`update users set disabled_at = now() where id = ${who.cz.id}`; // уволен — в группе Z куратора нет
  await student('s9', 'y');
  await student('s10', 'z');
  await crisis('s9', kz('2026-12-02T10:00:00'));
  await crisis('s10', kz('2026-12-02T10:05:00'));
  const r = await runCrisisAlerts(db(), { now: kz('2026-12-02T11:07:00'), send: fakeTelegram().send, deadline: far() });
  assert.ok(r.no_curator >= 1, 'отключённый куратор — как нет куратора');
  assert.equal((await alerts('cz')).length, 0, 'отключённому не бронируем');

  const c = await crisisCoverage(db(), kz('2026-12-02T12:00:00'));
  assert.equal(c.mode, 'on');
  const cy = c.curators.find((x) => x.id === who.cy.id);
  assert.deepEqual(cy && [cy.groups, cy.waiting, cy.reason], [[`ИС-Y ${run}`], 1, 'no_write_access']);
  assert.ok(!c.curators.some((x) => x.id === who.cz.id));
  assert.ok(!c.curators.some((x) => x.id === who.c1.id), 'подключённый — не в списке');
  const gz = c.groups.find((g) => g.id === groups.z);
  assert.deepEqual(gz && gz.crises, 1);
  assert.ok(!c.groups.some((g) => g.id === groups.q), 'группа без тьютора — не нужна');
  assert.ok(!JSON.stringify(c).includes(`s9 ${run}`) && !JSON.stringify(c).includes(`s10 ${run}`), 'имён студентов нет');
  const was = process.env.TUTOR_ACCESS;
  try {
    process.env.TUTOR_ACCESS = 'off';
    assert.deepEqual(await crisisCoverage(db()), { mode: 'tutor_off', curators: [], groups: [] });
  } finally {
    if (was === undefined) delete process.env.TUTOR_ACCESS;
    else process.env.TUTOR_ACCESS = was;
  }
});
