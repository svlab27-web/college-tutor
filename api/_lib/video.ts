// Шаг «видео» (#110): ссылка педагога → встроенный плеер, как в Спринте (obuchalka-miniapps, marathon: videoEmbedUrl).
// Видео лежит там, где его уже хранят (YouTube, Google Диск, Kinescope, Vimeo, Аксель): мы храним только ссылку.
// Узнали площадку — плеер в уроке; файл .mp4 / .webm — тег <video>; любая другая https-ссылка — кнопка
// «Смотреть видео ↗» (откроется в браузере телефона). Кнопка есть и под плеером: Google Диск на части Android
// играет звук без картинки, а не каждая площадка разрешает встраивание.

export type VideoKind = 'youtube' | 'drive' | 'kinescope' | 'vimeo' | 'xl' | 'file' | 'link';
export interface VideoEmbed {
  kind: VideoKind;
  src: string | null; // адрес плеера (iframe) или файла (<video>); у link — null
}

export const VIDEO_URL_MAX = 500;
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const DRIVE_ID = /^[A-Za-z0-9_-]{10,100}$/;
const KINESCOPE_ID = /^[A-Za-z0-9_-]{4,60}$/;
const VIMEO_ID = /^\d{5,12}$/;
const XL_ID = /^[A-Za-z0-9_-]{1,40}$/;
const FILE = /\.(mp4|webm|m4v)$/i;
const TOKEN = /^[A-Za-z0-9_-]{1,64}$/; // ключ закрытой ссылки: Vimeo h=, Диск resourcekey=
const tok = (v: string | null | undefined) => (v && TOKEN.test(v) ? v : null);

/** Начало ролика из ссылки YouTube: t=150, t=2m30s, start=150 → секунды. */
function startOf(u: URL): number | null {
  const t = u.searchParams.get('t') ?? u.searchParams.get('start');
  if (!t) return null;
  const m = /^(?:(\d{1,2})h)?(?:(\d{1,3})m)?(?:(\d{1,5})s?)?$/.exec(t);
  if (!m) return null;
  const sec = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return sec > 0 ? sec : null;
}

// A13: видео частями — шаг показывает кусок общего ролика урока [с какой секунды, по какую].
// Решение Светы 05.12: ролик не режем, плеер начинает с нужной секунды и сам останавливается в конце части.
export const PART_MAX_SEC = 6 * 3600;
/** [from, to] в секундах: 0 ≤ from < to ≤ 6 ч, не больше одного знака после запятой; иначе null. */
export function partOf(raw: unknown): [number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  const [a, b] = raw;
  const ok = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= PART_MAX_SEC && Math.round(x * 10) === x * 10;
  return ok(a) && ok(b) && a < b ? [a, b] : null;
}
/**
 * A13: откуда часть видео берёт ролик. Для каждого шага — индекс шага-источника или -1.
 * «Корень» — часть со своим роликом (own) или самая первая часть урока (ей ролик загрузит автор).
 * Часть без своего ролика после корня играет ролик ближайшего корня выше. Видео без part в цепочку не входят:
 * короткий ролик-вступление не станет источником для частей лекции.
 */
export function partSources(steps: unknown[], own: (v: Record<string, unknown>, i: number) => boolean): number[] {
  let root = -1;
  return steps.map((s, i) => {
    const st = s && typeof s === 'object' ? (s as Record<string, unknown>) : null;
    const v = st && st.answer_type === 'video' && st.video && typeof st.video === 'object' ? (st.video as Record<string, unknown>) : null;
    if (!v || !partOf(v.part)) return -1;
    if (own(v, i) || root < 0) {
      root = i;
      return -1;
    }
    return root;
  });
}

/** YouTube сам играет кусок (start/end); у остальных площадок плеер в iframe — часть подписью «с … до …». */
export function embedPart(e: VideoEmbed, part: [number, number] | null): VideoEmbed {
  if (!part || e.kind !== 'youtube' || !e.src) return e;
  const u = new URL(e.src);
  u.searchParams.set('start', String(Math.floor(part[0])));
  u.searchParams.set('end', String(Math.ceil(part[1])));
  return { ...e, src: u.href };
}

/** https-ссылка без логина и пароля в адресе; иначе null. */
export function videoUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length > VIDEO_URL_MAX || /\s/.test(raw)) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.') ? u : null;
  } catch {
    return null;
  }
}

export function videoEmbed(raw: unknown): VideoEmbed {
  const u = videoUrl(raw);
  if (!u) return { kind: 'link', src: null };
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
  const path = u.pathname.split('/').filter(Boolean);

  if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'youtu.be') {
    const id =
      host === 'youtu.be'
        ? path[0]
        : path[0] === 'watch'
          ? u.searchParams.get('v')
          : ['shorts', 'embed', 'live', 'v'].includes(path[0] ?? '')
            ? path[1]
            : null;
    if (id && YT_ID.test(id) && id !== 'videoseries') {
      const start = startOf(u);
      return { kind: 'youtube', src: `https://www.youtube-nocookie.com/embed/${id}?rel=0${start ? `&start=${start}` : ''}` };
    }
  }
  if (host === 'drive.google.com') {
    // /file/d/ID, /file/u/0/d/ID (несколько аккаунтов), /open?id=ID; resourcekey — у файлов, открытых по ссылке до 2021
    const id =
      path[0] === 'file' && path[1] === 'd' ? path[2] : path[0] === 'file' && path[1] === 'u' && path[3] === 'd' ? path[4] : path[0] === 'open' ? u.searchParams.get('id') : null;
    const key = tok(u.searchParams.get('resourcekey'));
    if (id && DRIVE_ID.test(id)) return { kind: 'drive', src: `https://drive.google.com/file/d/${id}/preview${key ? `?resourcekey=${key}` : ''}` };
  }
  if (host === 'kinescope.io') {
    const id = path[0] === 'embed' ? path[1] : path.length === 1 ? path[0] : null;
    if (id && KINESCOPE_ID.test(id)) return { kind: 'kinescope', src: `https://kinescope.io/embed/${id}` };
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    // закрытая (unlisted) ссылка: vimeo.com/ID/HASH или player.vimeo.com/video/ID?h=HASH — без h плеер пишет «недоступно»
    const id = host === 'vimeo.com' ? path[0] : path[0] === 'video' ? path[1] : null;
    const h = tok(host === 'vimeo.com' ? path[1] : u.searchParams.get('h')) ?? tok(u.searchParams.get('h'));
    if (id && VIMEO_ID.test(id)) return { kind: 'vimeo', src: `https://player.vimeo.com/video/${id}${h ? `?h=${h}` : ''}` };
  }
  // Аксель: адрес плеера v.xlsite.ai/v/ID (Контент → Видео → «Встроить видео»). Открывается без входа только при
  // «Доступно везде», иначе — «Access Denied». Страницы курса и app.xlcrm.ai — кнопкой (ниже, kind link).
  if (host === 'v.xlsite.ai' && path.length === 2 && path[0] === 'v' && XL_ID.test(path[1])) {
    return { kind: 'xl', src: `https://v.xlsite.ai/v/${path[1]}` };
  }
  if (FILE.test(u.pathname)) return { kind: 'file', src: u.href };
  return { kind: 'link', src: null };
}
