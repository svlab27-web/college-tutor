// Шаг «видео» (#110): ссылка педагога → встроенный плеер, как в Спринте (obuchalka-miniapps, marathon: videoEmbedUrl).
// Видео лежит там, где его уже хранят (YouTube, Google Диск, Kinescope, Vimeo, Аксель): мы храним только ссылку.
// Узнали площадку — плеер в уроке; файл .mp4 / .webm — тег <video>; любая другая https-ссылка — кнопка
// «Смотреть видео ↗» (откроется в браузере телефона). Кнопка есть и под плеером: Google Диск на части Android
// играет звук без картинки, а не каждая площадка разрешает встраивание.

export type VideoKind = 'youtube' | 'drive' | 'kinescope' | 'vimeo' | 'file' | 'link';
export interface VideoEmbed {
  kind: VideoKind;
  src: string | null; // адрес плеера (iframe) или файла (<video>); у link — null
}

export const VIDEO_URL_MAX = 500;
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const DRIVE_ID = /^[A-Za-z0-9_-]{10,100}$/;
const KINESCOPE_ID = /^[A-Za-z0-9_-]{4,60}$/;
const VIMEO_ID = /^\d{5,12}$/;
const FILE = /\.(mp4|webm|m4v)$/i;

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
    if (id && YT_ID.test(id)) return { kind: 'youtube', src: `https://www.youtube-nocookie.com/embed/${id}?rel=0` };
  }
  if (host === 'drive.google.com') {
    const id = path[0] === 'file' && path[1] === 'd' ? path[2] : path[0] === 'open' ? u.searchParams.get('id') : null;
    if (id && DRIVE_ID.test(id)) return { kind: 'drive', src: `https://drive.google.com/file/d/${id}/preview` };
  }
  if (host === 'kinescope.io') {
    const id = path[0] === 'embed' ? path[1] : path.length === 1 ? path[0] : null;
    if (id && KINESCOPE_ID.test(id)) return { kind: 'kinescope', src: `https://kinescope.io/embed/${id}` };
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const id = host === 'vimeo.com' ? path[0] : path[0] === 'video' ? path[1] : null;
    if (id && VIMEO_ID.test(id)) return { kind: 'vimeo', src: `https://player.vimeo.com/video/${id}` };
  }
  if (FILE.test(u.pathname)) return { kind: 'file', src: u.href };
  return { kind: 'link', src: null };
}
