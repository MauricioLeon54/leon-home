import { type Movie, type MoviesView, parseMovies } from '../../contracts/storage.js';
import { readGetJson } from '../../core/api.js';
import { h } from '../../core/dom.js';

// 2000 movies with long names and paths stay well under this; the default 1 MiB does not.
const MAX_RESPONSE_BYTES = 4 * 1_048_576;
let last: MoviesView | null = null;

/** The library as last read, so going back to it or opening a movie is instant. */
export const lastLibrary = (): MoviesView | null => last;
export async function loadLibrary(signal: AbortSignal): Promise<MoviesView> {
  last = parseMovies(await readGetJson('/leon/v1/movies', signal, MAX_RESPONSE_BYTES));
  return last;
}

export const watchPath = (id: string): string => `/movies/watch?movie=${encodeURIComponent(id)}`;
export function movieLabel(movie: Pick<Movie, 'title' | 'year'>): string {
  return movie.year === null ? movie.title : `${movie.title} (${movie.year})`;
}

function placeholder(title: string, year: number | null): HTMLElement {
  return h('div', { className: 'poster-placeholder', attrs: { 'aria-hidden': 'true' } }, [
    h('span', { className: 'poster-placeholder-title', text: title }),
    year === null ? null : h('span', { className: 'poster-placeholder-year', text: String(year) }),
  ]);
}
/** A fixed 2:3 box: the poster when there is one, else (or when it fails to load) a titled placeholder. */
export function poster(movie: Pick<Movie, 'title' | 'year' | 'posterUrl'>, isEager = false): HTMLElement {
  if (movie.posterUrl === null) return h('div', { className: 'poster' }, [placeholder(movie.title, movie.year)]);
  const image = h('img', { attrs: { src: movie.posterUrl, alt: '', loading: isEager ? 'eager' : 'lazy', decoding: 'async', width: '342', height: '513' } });
  image.addEventListener('error', () => image.replaceWith(placeholder(movie.title, movie.year)), { once: true });
  return h('div', { className: 'poster' }, [image]);
}

/** A poster that opens the movie's page; the poster itself travels to its place there (View Transitions). */
export function posterLink(movie: Movie, isEager: boolean, children: ReadonlyArray<HTMLElement | null> = []): HTMLAnchorElement {
  const art = poster(movie, isEager),
    link = h('a', { className: 'movie-button', attrs: { 'href': watchPath(movie.id), 'aria-label': movieLabel(movie) } }, [art, ...children]);
  link.addEventListener('click', () => {
    // Only one element may hold the name; the grid and the rail can both show this movie.
    for (const element of document.querySelectorAll<HTMLElement>('.is-travelling')) element.classList.remove('is-travelling');
    art.classList.add('is-travelling');
  });
  return link;
}
