// Синхронизация уроков: content/**/*.json → lessons, *.kk.json → lesson_translations (docs/api.md, п. 3).
//
//   npm run lessons:check   — только проверка файлов (без базы; так же в CI на каждом PR)
//   npm run lessons:sync    — проверка + запись в базу из DATABASE_URL (одна транзакция)
//
// Правила:
//   • предметы из content/subjects.json → subjects (id, title, title_kk, position) — до уроков; предмет, которого
//     больше нет в файле, не удаляем (на него ссылаются уроки и назначения педагогов);
//   • урок — одна запись lessons (subject_id, slug, version = 1); повторный запуск обновляет её,
//     id не меняется — прогресс и попытки студентов не теряются;
//   • is_published = status «approved» (утверждает преподаватель); approved_by — из файла;
//   • перевод kk — в lesson_translations со своим status (draft / review / approved);
//   • уроки, которых больше нет в content/, не удаляем (на них ссылаются попытки) — только сообщаем;
//   • термины урока (terms) → topics (source = 'file', slug = урок) и topic_terms (docs/ai-dialog.md, разд. 2а):
//     термин обновляется на месте (id не меняется — на него ссылается learning_events), убранный из файла — удаляется
//     (в learning_events ссылка станет null). Тема из файла остаётся status = 'draft': утверждение урока — в lessons
//     (is_published), а topics.approved_by — uuid педагога, он есть только у тем из конструктора;
//   • хоть одна ошибка в файлах — в базу ничего не пишем.
// Строку подключения берём из окружения, в репозиторий и логи она не попадает.

import { resolve } from 'node:path';
import type postgres from 'postgres';
import { closeDb, db } from '../api/_lib/db';
import { loadContent, loadPlans, type LessonPair, type Obj, type Subject } from './lessons';

export interface SyncReport {
  subjects: string[]; // новые или изменённые
  renamed: string[]; // #102: у существующего предмета сменилось название — правила ИИ другие, нужна «Проверка ИИ»
  inserted: string[];
  updated: string[];
  unchanged: string[];
  translations: string[];
  terms: number;
  notInContent: string[];
}

export type Term = { term: string; definition: string };
export const termsOf = (c: Obj): Term[] =>
  (Array.isArray(c.terms) ? (c.terms as Obj[]) : []).map((x) => ({ term: String(x.term).trim(), definition: String(x.definition).trim() }));

// #102: название предмета попадает в правила ИИ-тьютора («тьютор по предмету «…»»), PROMPT_VERSION при этом прежний —
// поэтому о смене названия говорим вслух. null — название не менялось.
export const RENAMED_HINT = 'Название предмета изменилось — правила ИИ другие, прогоните «Проверку ИИ»';
export function renameOf(id: string, old: { title: string; title_kk: string | null }, s: Pick<Subject, 'title' | 'title_kk'>): string | null {
  const q = (x: string | null | undefined) => (x == null ? '—' : `«${x}»`);
  const parts: string[] = [];
  if (old.title !== s.title) parts.push(`${q(old.title)} → ${q(s.title)}`);
  if ((old.title_kk ?? null) !== (s.title_kk ?? null)) parts.push(`kk ${q(old.title_kk)} → ${q(s.title_kk)}`);
  return parts.length ? `${id}: ${parts.join('; ')}` : null;
}

// subjects — из content/subjects.json (loadContent); без них пишем только уроки — предметы уже должны быть в базе
export async function syncLessons(sql: postgres.Sql, lessons: LessonPair[], subjects: Subject[] = []): Promise<SyncReport> {
  const report: SyncReport = { subjects: [], renamed: [], inserted: [], updated: [], unchanged: [], translations: [], terms: 0, notInContent: [] };
  const [{ hasCharacter }] = await sql<{ hasCharacter: boolean }[]>`
    select exists (select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'subjects' and column_name = 'character') as "hasCharacter"`;
  await sql.begin(async (tx) => {
    for (const s of subjects) {
      const [old] = await tx<{ title: string; title_kk: string | null }[]>`select title, title_kk from subjects where id = ${s.id}`;
      const rn = old ? renameOf(s.id, old, s) : null;
      if (rn) report.renamed.push(rn);
      const changed = await tx`
        insert into subjects (id, title, title_kk, position)
        values (${s.id}, ${s.title}, ${s.title_kk}, ${s.position})
        on conflict (id) do update
          set title = excluded.title, title_kk = excluded.title_kk, position = excluded.position
          where subjects.title is distinct from excluded.title
             or subjects.title_kk is distinct from excluded.title_kk
             or subjects.position is distinct from excluded.position
        returning id`;
      // персонаж курса (022): поле убрали из subjects.json — снова Тьютор. До миграции колонки нет: без поля пропускаем,
      // с полем — ошибка (сначала миграция)
      const ch = s.character || hasCharacter
        ? await tx`update subjects set "character" = ${s.character ? tx.json(s.character as never) : null} where id = ${s.id} and "character" is distinct from ${s.character ? tx.json(s.character as never) : null} returning id`
        : [];
      if (changed.length || ch.length) report.subjects.push(s.id);
    }
    for (const { base, translations } of lessons) {
      const c = base.content;
      const name = `${base.subject}/${base.slug}`;
      const published = c.status === 'approved';
      const approvedBy = typeof c.approved_by === 'string' ? c.approved_by : null;
      const [row] = await tx<{ id: string; inserted: boolean; changed: boolean }[]>`
        insert into lessons (subject_id, slug, title, version, content, language, is_published, approved_by)
        values (${base.subject}, ${base.slug}, ${c.title as string}, 1, ${tx.json(c as never)}, 'ru', ${published}, ${approvedBy})
        on conflict (subject_id, slug, version) do update
          set title = excluded.title, content = excluded.content, language = excluded.language,
              is_published = excluded.is_published, approved_by = excluded.approved_by
          where lessons.content is distinct from excluded.content
             or lessons.is_published is distinct from excluded.is_published
             or lessons.approved_by is distinct from excluded.approved_by
        returning id, (xmax = 0) as inserted, true as changed`;
      if (!row) report.unchanged.push(name);
      else (row.inserted ? report.inserted : report.updated).push(name);
      const [{ id }] = row ? [row] : await tx<{ id: string }[]>`
        select id from lessons where subject_id = ${base.subject} and slug = ${base.slug} and version = 1`;

      // Термины урока → topics + topic_terms
      const terms = termsOf(c);
      const [topic] = terms.length
        ? await tx<{ id: string }[]>`
            insert into topics (subject_id, slug, version, title, language, source)
            values (${base.subject}, ${base.slug}, 1, ${c.title as string}, 'ru', 'file')
            on conflict (subject_id, slug, version) where slug is not null
              do update set title = excluded.title, updated_at = now()
            returning id`
        : await tx<{ id: string }[]>`
            select id from topics where subject_id = ${base.subject} and slug = ${base.slug} and version = 1`;
      if (topic) {
        for (const [i, x] of terms.entries()) {
          await tx`
            insert into topic_terms (topic_id, term, definition, position)
            values (${topic.id}, ${x.term}, ${x.definition}, ${i})
            on conflict (topic_id, lower(term)) do update
              set term = excluded.term, definition = excluded.definition, position = excluded.position
              where topic_terms.term is distinct from excluded.term
                 or topic_terms.definition is distinct from excluded.definition
                 or topic_terms.position is distinct from excluded.position`;
        }
        const keep = terms.map((x) => x.term.toLowerCase());
        await tx`delete from topic_terms where topic_id = ${topic.id} and not (lower(term) = any(${keep}::text[]))`;
        report.terms += terms.length;
      }

      for (const t of translations) {
        const status = t.content.status as string;
        await tx`
          insert into lesson_translations (lesson_id, language, content, status, approved_by, approved_at, updated_at)
          values (${id}, ${t.language}, ${tx.json(t.content as never)}, ${status},
                  ${typeof t.content.approved_by === 'string' ? t.content.approved_by : null},
                  ${status === 'approved' ? new Date() : null}, now())
          on conflict (lesson_id, language) do update
            set content = excluded.content, status = excluded.status, approved_by = excluded.approved_by,
                approved_at = case when excluded.status = 'approved'
                                   then coalesce(lesson_translations.approved_at, excluded.approved_at) end,
                updated_at = now()
            where lesson_translations.content is distinct from excluded.content
               or lesson_translations.status is distinct from excluded.status`;
        report.translations.push(`${name} (${t.language}, ${status})`);
      }
    }
    const known = new Set(lessons.map((l) => `${l.base.subject}/${l.base.slug}`));
    const rows = await tx<{ k: string }[]>`select subject_id || '/' || slug as k from lessons`;
    report.notInContent = rows.map((r) => r.k).filter((k) => !known.has(k));
  });
  return report;
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  const root = resolve(process.argv.find((a) => a.startsWith('--content='))?.slice(10) ?? 'content');
  const loaded = loadContent(root);
  const { lessons, subjects } = loaded;
  const plans = loadPlans(root, lessons, subjects.map((s) => s.id));
  const errors = [...loaded.errors, ...plans.errors];
  if (errors.length) {
    console.error(`Ошибки в уроках (${errors.length}) — в базу ничего не записано:`);
    for (const e of errors) console.error(`  ✗ ${e}`);
    process.exit(1);
  }
  const nT = lessons.reduce((n, l) => n + l.translations.length, 0);
  console.log(`✓ Предметы: ${subjects.map((s) => s.id).join(', ')}`);
  console.log(`✓ Уроки проверены: ${lessons.length}, переводов: ${nT}`);
  for (const l of lessons) {
    console.log(`  ${l.base.subject}/${l.base.slug} — ${l.base.content.status}${l.translations.map((t) => `, ${t.language}: ${t.content.status}`).join('')}`);
  }
  for (const p of plans.plans) {
    const w = p.content.weeks as { lessons: string[] }[];
    console.log(`✓ План ${p.path}: недель ${w.length}, уроков в плане ${w.reduce((n, x) => n + x.lessons.length, 0)}`);
  }
  if (checkOnly) return;

  try {
    const r = await syncLessons(db(), lessons, subjects);
    console.log(`✓ База: предметов новых или изменённых ${r.subjects.length}; уроков новых ${r.inserted.length}, обновлено ${r.updated.length}, без изменений ${r.unchanged.length}; переводов ${r.translations.length}; терминов ${r.terms}`);
    if (r.renamed.length) {
      console.log(`⚠ ${RENAMED_HINT} (кабинет → «Проверка ИИ» → «Запустить прогон»):`);
      for (const x of r.renamed) console.log(`  ${x}`);
    }
    if (r.notInContent.length) console.log(`  В базе есть уроки, которых нет в content/ (не удалены): ${r.notInContent.join(', ')}`);
    const draft = lessons.filter((l) => l.base.content.status !== 'approved').map((l) => `${l.base.subject}/${l.base.slug}`);
    if (draft.length) console.log(`  Ещё не опубликованы (status ≠ approved): ${draft.join(', ')}`);
  } finally {
    await closeDb();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error('Синхронизация не удалась:', (e as Error).message);
    process.exit(1);
  });
}
