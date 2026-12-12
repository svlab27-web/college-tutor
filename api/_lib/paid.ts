// Платный курс эксперта: доступ после оплаты в Акселе (миграция 023, docs/edition.md «Оплата через Аксель»).
// Схема — как в Спринте (obuchalka-miniapps, api/_lib/access.ts):
//   1. Покупка в Акселе → узел сценария «Веб-хук» → GET/POST /api/aksel?secret=…&course=c_…&token=#Contact.ID#&order=#Order.Id#&email=…
//      secret — AKSEL_WEBHOOK_SECRET с сервера (вписывает человек, в код и логи не попадает);
//      course — платная ссылка курса (course_links.paid), к которой относится продукт Акселя.
//   2. Сообщение «Оплата прошла» → кнопка t.me/<бот>/<приложение>?startapp=p_#Contact.ID#.
//      Новый Telegram — анкета (ФИО и согласие), участник в базе — сразу в поток; срок — access_days ссылки.
//   3. Повторная оплата (новый заказ) — ещё один срок: прибавляется при следующем открытии кнопки.
// Почему #Contact.ID#, а не GUID: #Function.NewGuid36# Аксель создаёт заново в каждом узле — в веб-хуке и в сообщении
// коды разные, а номер контакта одинаковый во всех узлах сценария (опыт Спринта, 25.11).

import { timingSafeEqual } from 'node:crypto';
import type postgres from 'postgres';
import { addMember, closed, findLink, isCourseToken, joinCourseAsUser } from './courseLinks';
import { db } from './db';
import { isExpert } from './edition';
import { env } from './env';
import { json } from './http';
import type { JoinResult } from './invites';

type Sql = postgres.Sql | postgres.TransactionSql;

const CONTACT = /^[A-Za-z0-9_-]{16,62}$/; // как paid_access_contact_format (023)
const START = /^p_([A-Za-z0-9_-]{16,62})$/;

/** Номер контакта Акселя из start_param (p_…) — или null. */
export function paidContact(startParam: string | undefined): string | null {
  const m = startParam ? START.exec(startParam) : null;
  return m ? m[1] : null;
}

interface PaidRow {
  course_link: string;
  paid_count: number;
  used_count: number;
  user_id: string | null;
}

async function findPaid(sql: Sql, contact: string, lock = false): Promise<PaidRow | undefined> {
  const [row] = lock
    ? await sql<PaidRow[]>`
        select course_link, paid_count, used_count, user_id from paid_access where contact_id = ${contact} for update`
    : await sql<PaidRow[]>`
        select course_link, paid_count, used_count, user_id from paid_access where contact_id = ${contact}`;
  return row;
}

/** Кнопку оплаты открыл Telegram, которого нет в базе: только смотрим. course — анкета (POST /api/join). */
export async function previewPaid(sql: Sql, contact: string): Promise<JoinResult> {
  if (!isExpert()) return { status: 'invalid' };
  const pay = await findPaid(sql, contact);
  if (!pay) return { status: 'not_paid' };
  if (pay.user_id) return { status: 'used' };
  const link = await findLink(sql, pay.course_link);
  return closed(link, true) ?? { status: 'course', group: { id: link!.group_id, title: link!.group_title } };
}

/**
 * Кнопку оплаты открыл участник, который уже в базе: в поток (или продление срока) без анкеты.
 * Сотрудник — как по самой ссылке курса: автор своего потока смотрит курс участником, оплату не трогаем.
 */
export async function joinPaidAsUser(sql: postgres.Sql, user: { id: string; role: string }, contact: string, ready = true): Promise<JoinResult> {
  if (!isExpert()) return { status: 'invalid' };
  if (user.role !== 'student') {
    const pay = await findPaid(sql, contact);
    return pay ? joinCourseAsUser(sql, user, pay.course_link, ready) : { status: 'not_paid' };
  }
  return sql.begin(async (tx) => {
    const pay = await findPaid(tx, contact, true);
    if (!pay) return { status: 'not_paid' };
    if (pay.user_id && pay.user_id !== user.id) return { status: 'used' };
    const link = await findLink(tx, pay.course_link, true);
    const no = closed(link, true);
    if (no) return no;
    const group = { id: link!.group_id, title: link!.group_title };
    const periods = pay.paid_count - pay.used_count;
    const claim = () => tx`
      update paid_access set user_id = ${user.id}, used_count = paid_count, claimed_at = coalesce(claimed_at, now())
       where contact_id = ${contact}`;
    const [mine] = await tx`select 1 from group_members where group_id = ${link!.group_id} and user_id = ${user.id}`;
    if (!mine) {
      await addMember(tx, link!, user.id, periods, true);
      await claim();
      return { status: 'joined', group };
    }
    if (periods <= 0) return { status: 'already_yours', group };
    // Новая оплата — ещё срок: от сегодняшней даты «доступ до» или от неё самой, если она ещё впереди. Бессрочный — как есть
    if (link!.access_days !== null) {
      await tx`
        update group_members
           set access_until = case when access_until is null then null
                                   else greatest(access_until, now()) + make_interval(days => ${link!.access_days * periods}::int) end
         where group_id = ${link!.group_id} and user_id = ${user.id}`;
    }
    await claim();
    return { status: 'extended', group };
  });
}

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Поля веб-хука: адрес (?…), JSON или форма — как пришлёт Аксель. */
async function fields(req: Request): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  new URL(req.url).searchParams.forEach((v, k) => {
    out[k] = v;
  });
  if (req.method !== 'POST') return out;
  const text = await req.text().catch(() => '');
  if (!text) return out;
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    new URLSearchParams(text).forEach((v, k) => {
      out[k] ??= v;
    });
  }
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    for (const [k, v] of Object.entries(body)) if (out[k] === undefined && (typeof v === 'string' || typeof v === 'number')) out[k] = String(v);
  }
  return out;
}

/**
 * GET/POST /api/aksel — Аксель после оплаты. Повтор того же заказа ничего не меняет; новый заказ того же контакта —
 * ещё один срок доступа. Ответ без подробностей: адрес знает только Аксель.
 */
export async function postAksel(req: Request): Promise<Response> {
  if (!isExpert()) return json(404, { error: 'not_found' });
  const need = env('AKSEL_WEBHOOK_SECRET') ?? '';
  const f = await fields(req);
  const secret = req.headers.get('x-aksel-secret') ?? f.secret ?? '';
  if (need.length < 16 || !secret || !sameSecret(secret, need)) return json(403, { ok: false, error: 'forbidden' });
  const contact = (f.token ?? '').trim();
  const course = (f.course ?? '').trim();
  if (!CONTACT.test(contact)) return json(400, { ok: false, error: 'token: #Contact.ID# из Акселя' });
  if (!isCourseToken(course)) return json(400, { ok: false, error: 'course: платная ссылка курса c_…' });
  const order = (f.order ?? '').trim().slice(0, 100);
  const email = (f.email ?? '').trim().slice(0, 200) || null;
  const sql = db();
  const link = await findLink(sql, course);
  if (!link || !link.paid) return json(400, { ok: false, error: 'course: нет такой платной ссылки' });
  // Без номера заказа повтор не отличить от новой оплаты — считаем одной оплатой (не продлеваем)
  const [row] = await sql<{ result: string }[]>`
    insert into paid_access as p (contact_id, course_link, email, orders)
    values (${contact}, ${course}, ${email}, ${order ? [order] : []})
    on conflict (contact_id) do update
       set paid_count = p.paid_count + 1,
           orders = p.orders || excluded.orders,
           email = coalesce(excluded.email, p.email),
           paid_at = now()
     where ${order} <> '' and not (${order} = any (p.orders))
    returning (case when xmax = 0 then 'created' else 'renewed' end) as result`;
  return json(200, { ok: true, result: row?.result ?? 'exists' });
}
