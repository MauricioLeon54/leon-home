import { t } from '../../i18n/index.js';
import { section } from '../../ui/section.js';
import { progressRail } from '../movies/index.js';
import { readProgress } from '../movies/progress.js';

const SHOWN = 6;
const NAMED = /^(.+) \((\d{4})\)$/; // "Coco (2017)", the library's folder names

/** Movies left half way on this phone. Needs no request: the place and the name are kept here. */
export function resumeSection(): HTMLElement | null {
  const rows = readProgress()
    .slice(0, SHOWN)
    .map(entry => {
      const name = NAMED.exec(entry.id);
      return { entry, movie: { title: name?.[1] ?? entry.id, year: name?.[2] === undefined ? null : Number(name[2]), posterUrl: `/storage/poster?movie=${encodeURIComponent(entry.id)}` } };
    });
  return rows.length === 0 ? null : section({ title: t('Continue watching'), link: { label: t('Movies'), href: '/movies' } }, [progressRail(rows)]);
}
