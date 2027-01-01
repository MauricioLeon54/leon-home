import type { Movie, MoviesView } from '../../contracts/storage.js';
import { prepareMovie } from '../../core/api.js';
import { h, icon, ICONS } from '../../core/dom.js';
import { bytes } from '../../core/format.js';
import type { PageView, RouteContext } from '../../core/router.js';
import { t } from '../../i18n/index.js';
import { emptyState } from '../../ui/empty.js';
import { skeleton } from '../../ui/skeleton.js';
import { lastLibrary, loadLibrary, movieLabel, poster } from './library.js';
import { readProgress, saveProgress, timecode } from './progress.js';

const SAVE_EVERY_SECONDS = 5;

/** VLC plays every format. This phone is already signed in to Tailscale, so VLC can read the address too. */
function vlcLink(videoUrl: string): string {
  return `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(new URL(videoUrl, location.origin).href)}`;
}

/** The address the player opens: the file itself, or a repackaged copy the Pi prepares first. */
async function playableUrl(movie: Movie, from: number, context: RouteContext): Promise<{ url: string; seconds: number | null } | { problem: string }> {
  if (movie.videoUrl === null) return { problem: t('No video file in this folder yet.') };
  if (movie.canPlayInline) return { url: movie.videoUrl, seconds: null };
  const result = await prepareMovie(movie.id, from, context.session.actionToken, context.signal);
  switch (result.status) {
    case 'ready':
      return { url: result.url, seconds: result.seconds };
    case 'unsupported':
      return { problem: t('This movie uses a video format the iPhone cannot play. Open it in VLC.') };
    case 'full':
      return { problem: t('LEÓN Home does not have enough free space to prepare this movie. Open it in VLC.') };
    case 'failed':
      return { problem: t('LEÓN Home could not prepare this movie. Try again, or open it in VLC.') };
  }
}

function describeToPhone(movie: Movie): void {
  // Title and poster on the lock screen and in Control Center.
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: movie.title,
    artist: movie.year === null ? 'LEÓN Home' : String(movie.year),
    artwork: movie.posterUrl === null ? [] : [{ src: movie.posterUrl, sizes: '342x513', type: 'image/jpeg' }],
  });
}

function movieView(movie: Movie, canStream: boolean, context: RouteContext): { element: HTMLElement; stop: () => void } {
  const saved = readProgress().find(entry => entry.id === movie.id),
    isPlayable = movie.videoUrl !== null && (movie.canPlayInline || canStream),
    facts = [movie.year === null ? null : String(movie.year), movie.sizeBytes === null ? null : bytes(movie.sizeBytes)].filter(Boolean).join(' · '),
    video = h('video', { className: 'player-video', attrs: { 'controls': '', 'playsinline': '', 'preload': 'metadata', 'aria-label': movie.title } }),
    art = poster(movie, true),
    status = h('p', { className: 'watch-status', attrs: { 'role': 'status', 'aria-live': 'polite' } }),
    playLabel = h('span', { text: saved ? t('Continue from {0}', timecode(saved.at)) : t('Play') }),
    play = h('button', { className: 'btn is-primary watch-play', attrs: { type: 'button' } }, [icon(ICONS.play, 'icon is-solid'), playLabel]),
    restart = saved ? h('button', { className: 'btn is-plain', text: t('Start over'), attrs: { type: 'button' } }) : null,
    stage = h('div', { className: 'watch-stage' }, [art]);
  art.classList.add('is-travelling');
  if (movie.subtitlesUrl !== null) video.append(h('track', { attrs: { kind: 'subtitles', src: movie.subtitlesUrl, srclang: 'es', label: t('Subtitles') } }));
  let savedAt = 0,
    length: number | null = null,
    isStarting = false;

  function keepPlace(): void {
    if (video.currentTime > 0) saveProgress(movie.id, video.currentTime, length ?? (Number.isFinite(video.duration) ? video.duration : null));
  }
  function fail(problem: string): void {
    status.textContent = problem;
    status.classList.add('is-warn');
    stage.classList.remove('is-loading');
    play.disabled = false;
  }
  async function start(from: number): Promise<void> {
    if (isStarting) return;
    isStarting = true;
    play.disabled = true;
    status.classList.remove('is-warn');
    status.textContent = movie.canPlayInline ? '' : from > 0 ? t('Preparing the movie up to {0}…', timecode(from)) : t('Preparing the movie…');
    stage.classList.add('is-loading');
    try {
      const source = await playableUrl(movie, from, context);
      if (context.signal.aborted) return;
      if ('problem' in source) {
        fail(source.problem);
        return;
      }
      length = source.seconds;
      video.src = source.url;
      video.addEventListener(
        'loadedmetadata',
        () => {
          video.currentTime = from;
        },
        { once: true }
      );
      stage.replaceChildren(video);
      stage.classList.add('is-playing');
      element.classList.add('is-watching');
      describeToPhone(movie);
      // Preparing can outlast the tap that allowed sound; the player's own button then starts it.
      await video.play().catch((error: unknown) => {
        if (!(error instanceof DOMException) || error.name !== 'NotAllowedError') throw error;
      });
      status.textContent = '';
    } catch {
      if (!context.signal.aborted && video.error === null) fail(t('LEÓN Home did not answer. Check Tailscale and try again.'));
    } finally {
      stage.classList.remove('is-loading');
      isStarting = false;
    }
  }
  video.addEventListener('timeupdate', () => {
    if (Math.abs(video.currentTime - savedAt) < SAVE_EVERY_SECONDS) return;
    savedAt = video.currentTime;
    keepPlace();
  });
  video.addEventListener('pause', keepPlace);
  video.addEventListener('error', () => {
    if (!video.hasAttribute('src')) return;
    stage.classList.remove('is-playing');
    element.classList.remove('is-watching');
    stage.replaceChildren(art);
    fail(t('The movie stopped loading. Try again, or open it in VLC.'));
  });
  play.addEventListener('click', () => void start(saved?.at ?? 0));
  restart?.addEventListener('click', () => void start(0));

  const backdrop = movie.posterUrl === null ? null : h('div', { className: 'watch-backdrop', attrs: { 'aria-hidden': 'true' } }, [h('img', { attrs: { src: movie.posterUrl, alt: '' } })]),
    element = h('article', { className: 'watch' }, [
      backdrop,
      stage,
      h('div', { className: 'watch-body' }, [
        h('h2', { className: 'watch-title', text: movie.title }),
        facts ? h('p', { className: 'watch-facts', text: facts }) : null,
        movie.videoUrl === null ? h('p', { className: 'note', text: t('No video file in this folder yet.') }) : null,
        isPlayable ? h('div', { className: 'watch-actions' }, [play, restart]) : null,
        status,
        movie.videoUrl === null
          ? null
          : h('div', { className: 'watch-more' }, [
              h('a', { className: isPlayable ? 'link-button' : 'btn is-primary', text: t('Open in VLC'), attrs: { href: vlcLink(movie.videoUrl) } }),
              h('a', { className: 'link-button', text: t('Download movie'), attrs: { href: movie.videoUrl, download: movieLabel(movie) } }),
            ]),
        isPlayable || movie.videoUrl === null ? null : h('p', { className: 'note', text: t('This format does not play in the browser. Open it in VLC or download it.') }),
      ]),
    ]);
  return {
    element,
    stop() {
      keepPlace();
      video.pause();
      video.removeAttribute('src');
      video.load(); // stops the download at once
    },
  };
}

/** One movie: its poster, then the player in the same place. */
export function renderWatch(context: RouteContext): PageView {
  const id = context.query.get('movie') ?? '',
    page = h('div', { className: 'page' }, [skeleton(2)]);
  let stop: (() => void) | null = null;
  function show(library: MoviesView): void {
    const movie = library.movies.find(item => item.id === id);
    if (movie === undefined) {
      page.replaceChildren(emptyState({ title: t('This movie is not in the library now'), detail: t('It may have been renamed, or the drive is not connected.') }));
      return;
    }
    const view = movieView(movie, library.canStream, context);
    stop = view.stop;
    page.replaceChildren(view.element);
  }
  const known = lastLibrary();
  if (known?.movies.some(item => item.id === id) === true) show(known);
  else
    loadLibrary(context.signal)
      .then(show)
      .catch(() => {
        if (!context.signal.aborted) page.replaceChildren(emptyState({ title: t('LEÓN Home is not answering'), detail: t('Check that this phone is connected to Tailscale, then tap Refresh.') }));
      });
  return { element: page, dispose: () => stop?.() };
}
