import assert from 'node:assert/strict';
import test from 'node:test';

import { parseMovies, parseStreamUrl } from '../../.build/web-modules/contracts/storage.js';
import { readProgress, saveProgress, timecode } from '../../.build/web-modules/pages/movies/progress.js';

const movie = (title, year, overrides = {}) => ({
  id: `${title} (${year})`,
  title,
  year,
  posterUrl: `/storage/poster?movie=${encodeURIComponent(`${title} (${year})`)}`,
  videoUrl: `/storage/movie-video?movie=${encodeURIComponent(`${title} (${year})`)}`,
  canPlayInline: true,
  sizeBytes: 1_500_000_000,
  addedAt: 1_800_000_000,
  ...overrides,
});
function moviesView(overrides = {}) {
  return {
    isAvailable: true,
    folder: 'PELICULAS',
    movies: [movie('Coco', 2017), movie('Up', 2009, { posterUrl: null, videoUrl: null, canPlayInline: false, sizeBytes: null, addedAt: null, year: null })],
    review: [{ name: 'coco.final.mkv', reason: 'More than one movie matches this name.', suggestion: 'Coco (2017)' }],
    lastRun: { at: 1_800_000_000, renamed: 2, covers: 3 },
    ...overrides,
  };
}

test('movies accept the server sample and keep unknown values as null', () => {
  const view = parseMovies(moviesView());
  assert.equal(view.movies[0].posterUrl, '/storage/poster?movie=Coco%20(2017)');
  assert.deepEqual(view.movies[1], { id: 'Up (2009)', title: 'Up', year: null, posterUrl: null, videoUrl: null, canPlayInline: false, sizeBytes: null, addedAt: null, subtitlesUrl: null });
  assert.equal(view.review[0].suggestion, 'Coco (2017)');
  assert.deepEqual(parseMovies(moviesView({ isAvailable: false, movies: [], review: [], lastRun: null })).lastRun, null);
});

test('movies reject unsafe links, paths and identifiers', () => {
  for (const posterUrl of ['https://example.test/poster.jpg', '/storage/poster?movie=a&path=b', '/storage/download?path=x', '/storage/poster?movie=']) {
    assert.throws(() => parseMovies(moviesView({ movies: [movie('Coco', 2017, { posterUrl })] })), posterUrl);
  }
  for (const videoUrl of ['/storage/download?path=PELICULAS/Coco.mp4', '/storage/movie-video?movie=a&path=..', 'https://example.test/movie.mp4']) {
    assert.throws(() => parseMovies(moviesView({ movies: [movie('Coco', 2017, { videoUrl })] })), videoUrl);
  }
  assert.throws(() => parseMovies(moviesView({ movies: [movie('Coco', 2017, { id: 'a/b' })] })));
  assert.throws(() => parseMovies(moviesView({ movies: [movie('Coco', 1700)] })));
});

test('movies reject oversized lists and texts', () => {
  assert.throws(() => parseMovies(moviesView({ movies: Array.from({ length: 2001 }, (_, index) => movie(`Film ${index}`, 2000)) })));
  assert.equal(parseMovies(moviesView({ movies: Array.from({ length: 2000 }, (_, index) => movie(`Film ${index}`, 2000)) })).movies.length, 2000);
  assert.throws(() => parseMovies(moviesView({ review: Array.from({ length: 51 }, () => ({ name: 'x', reason: 'y', suggestion: null })) })));
  assert.throws(() => parseMovies(moviesView({ review: [{ name: 'x', reason: 'y'.repeat(201), suggestion: null }] })));
});

test('a prepared movie only ever plays from this panel', () => {
  const job = 'a'.repeat(24);
  assert.equal(parseStreamUrl(`/storage/movie-stream/${job}/master.m3u8`), `/storage/movie-stream/${job}/master.m3u8`);
  for (const url of [`https://example.test/storage/movie-stream/${job}/master.m3u8`, `/storage/movie-stream/${job}/../x.m3u8`, '/storage/movie-stream/a/master.m3u8', null])
    assert.throws(() => parseStreamUrl(url));
  assert.equal(parseMovies(moviesView()).canStream, false, 'an older panel does not offer it');
});

test('the place in a movie is kept, and forgotten at the end or after a few seconds', () => {
  const store = new Map();
  globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  saveProgress('Coco (2017)', 10, 6000);
  assert.deepEqual(readProgress(), []);
  saveProgress('Coco (2017)', 1200.7, 6000);
  saveProgress('Up (2009)', 90, null);
  assert.deepEqual(
    new Map(readProgress().map(({ id, at, duration }) => [id, [at, duration]])),
    new Map([
      ['Up (2009)', [90, null]],
      ['Coco (2017)', [1200, 6000]],
    ])
  );
  saveProgress('Coco (2017)', 5900, 6000);
  assert.deepEqual(
    readProgress().map(({ id }) => id),
    ['Up (2009)']
  );
  store.set('leon-movie-progress', '[{"id":1}]');
  assert.deepEqual(readProgress(), [], 'a damaged store reads as empty');
  assert.equal(timecode(3725), '1:02:05');
  assert.equal(timecode(245), '4:05');
  delete globalThis.localStorage;
});
