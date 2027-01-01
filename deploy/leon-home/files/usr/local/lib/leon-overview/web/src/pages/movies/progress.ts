import { nullableNumber, number, record, string } from '../../core/decode.js';

/** Where each movie was left, on this device only. */
export interface Progress {
  id: string; // movie folder name, "Coco (2017)"
  at: number; // seconds into the movie
  duration: number | null; // null while a converted movie is still being written
  seenAt: number; // epoch ms
}
const KEY = 'leon-movie-progress';
const MAX_ENTRIES = 30;
const MIN_SECONDS = 30;
const FINISHED_SHARE = 0.95;

function parseEntry(value: unknown): Progress {
  const item = record(value);
  return { id: string(item.id, 255), at: number(item.at, 0, 1_000_000), duration: nullableNumber(item.duration, 0, 1_000_000), seenAt: number(item.seenAt, 0, Number.MAX_SAFE_INTEGER) };
}
/** Newest first; a damaged or blocked store reads as empty. */
export function readProgress(): Array<Progress> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value)
      ? value
          .slice(0, MAX_ENTRIES)
          .map(parseEntry)
          .sort((left, right) => right.seenAt - left.seenAt)
      : [];
  } catch {
    return [];
  }
}
/** Keeps the place in a movie; the first seconds and a finished movie are not worth resuming. */
export function saveProgress(id: string, at: number, duration: number | null): void {
  const others = readProgress().filter(entry => entry.id !== id),
    isFinished = duration !== null && at >= duration * FINISHED_SHARE,
    next = at < MIN_SECONDS || isFinished ? others : [{ id, at: Math.floor(at), duration, seenAt: Date.now() }, ...others];
  try {
    localStorage.setItem(KEY, JSON.stringify(next.slice(0, MAX_ENTRIES)));
  } catch {
    // Private browsing or a full store: the movie still plays, it only starts over next time.
  }
}
/** 4 : 05 → "4:05"; 3 725 → "1:02:05". */
export function timecode(seconds: number): string {
  const whole = Math.floor(seconds),
    minutes = Math.floor(whole / 60) % 60,
    hours = Math.floor(whole / 3600),
    tail = String(whole % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${tail}` : `${minutes}:${tail}`;
}
