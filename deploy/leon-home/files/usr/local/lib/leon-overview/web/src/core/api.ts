import type { ProtectionKey } from '../contracts/dns.js';
import type { HardwareActions } from '../contracts/hardware.js';
import type { Schedule } from '../contracts/network.js';
import { SPEAKER_MAX_AUDIO_BYTES, type SpeakerVolume } from '../contracts/speakers.js';
import { type AutomationSettingsRequest, parseStreamUrl, type StoragePasswordRequest } from '../contracts/storage.js';
import { t } from '../i18n/index.js';
import { number, record, string } from './decode.js';

/**
 * The address the browser asks for. Tailscale Serve sends /api to Pi-hole on every LEÓN Home, so the
 * panel answers the same API under its own /leon/v1, which needs no Serve route of its own.
 */
export function apiUrl(path: string): string {
  return path.replace(/^\/api\/v1\//, '/leon/v1/');
}
export async function readText(response: Response, maximumBytes = 1_048_576): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing response body');
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) {
        await reader.cancel();
        throw new Error('Response exceeds limit');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
export async function readJson(response: Response, maximumBytes = 1_048_576): Promise<unknown> {
  const result: unknown = JSON.parse(await readText(response, maximumBytes));
  return result;
}
interface PendingRead {
  controller: AbortController;
  result: Promise<string>;
  readers: number;
}
const pendingReads = new Map<string, PendingRead>();

async function fetchText(path: string, signal: AbortSignal, maximumBytes: number): Promise<string> {
  const response = await fetch(apiUrl(path), { cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal });
  if (!response.ok) throw new ReadStatusError(response.status);
  return readText(response, maximumBytes);
}
export class ReadStatusError extends Error {
  constructor(readonly status: number) {
    super(`GET answered ${status}`);
  }
}
/** Share only in-flight GETs, never stored readings/tokens. Each reader keeps its own parser and byte limit. */
export async function readGetJson(path: string, signal?: AbortSignal, maximumBytes = 1_048_576): Promise<unknown> {
  signal?.throwIfAborted();
  const key = apiUrl(path);
  let pending = pendingReads.get(key);
  if (!pending) {
    if (pendingReads.size >= 32) throw new Error('Too many pending reads');
    const controller = new AbortController();
    // The first reader's limit bounds the shared body; each reader re-checks its own below.
    const result = fetchText(path, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]), maximumBytes);
    pending = { controller, result, readers: 0 };
    pendingReads.set(key, pending);
  }
  const current = pending;
  current.readers++;
  let onAbort: (() => void) | undefined;
  try {
    const cancelled = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(new DOMException('Read cancelled', 'AbortError'));
      signal?.addEventListener('abort', onAbort, { once: true });
    });
    const text = await Promise.race([current.result, cancelled]);
    if (new TextEncoder().encode(text).byteLength > maximumBytes) throw new Error('Response exceeds limit');
    const value: unknown = JSON.parse(text);
    return value;
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    current.readers--;
    if (current.readers === 0) {
      current.controller.abort();
      if (pendingReads.get(key) === current) pendingReads.delete(key);
    }
  }
}
/** The /api/v1/network aliases of the router and device actions; bodies and outcomes match the /network-map/* ones. */
export interface NetworkActions {
  '/api/v1/network/name': { address: string; name: string };
  '/api/v1/network/pause': { address: string; paused: boolean };
  '/api/v1/network/schedule': { address: string; schedule: Schedule | null };
  '/api/v1/network/port': { port: number; enabled: boolean };
  '/api/v1/network/unlock': { phrase: string } | { password: string };
  // Answers {status: 'sent'}: a magic packet cannot confirm the device woke; presence shows it later.
  '/api/v1/network/wake': { address: string };
}
interface ActionRequests extends HardwareActions, NetworkActions {
  '/updates/check': Record<string, never>;
  '/updates/apply': { version: string };
  '/api/v1/automation/settings': AutomationSettingsRequest;
  '/api/v1/storage/eject': Record<string, never>;
  '/api/v1/dns/pause': { seconds: 300 | 1800 };
  '/api/v1/dns/resume': Record<string, never>;
  '/api/v1/dns/disable': Record<string, never>;
  '/api/v1/dns/allow': { domain: string };
  '/api/v1/dns/unallow': { domain: string };
  '/api/v1/dns/device-filter': { address: string; paused: boolean };
  '/api/v1/dns/protection': { list: ProtectionKey; enabled: boolean };
  // Records the owner's approval only; the Mac pulls it over its own SSH and applies its own plan.
  '/api/v1/mac/cleanup': { planId: string };
}
/** A request body: JSON, or raw bytes with their own type (a voice message). */
type Payload = { json: unknown } | { bytes: ArrayBuffer; type: string };
async function send(path: string, payload: Payload, token: string, timeoutMs: number): Promise<{ httpStatus: number; ok: boolean; outcome: string; message: string; data: Record<string, unknown> }> {
  const controller = new AbortController(),
    timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(apiUrl(path), {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
      signal: controller.signal,
      headers: { 'Content-Type': 'json' in payload ? 'application/json' : payload.type, 'X-Leon-Token': token },
      body: 'json' in payload ? JSON.stringify(payload.json) : payload.bytes,
    });
    let outcome = 'invalid',
      message = '',
      data: Record<string, unknown> = {};
    try {
      const value = record(await readJson(response, 8192));
      data = value;
      if (typeof value.status === 'string' && value.status.length <= 64) outcome = value.status;
      if (typeof value.message === 'string' && value.message.length <= 200) message = value.message;
    } catch {
      /* status code remains authoritative on malformed error responses */
    }
    return { httpStatus: response.status, ok: response.ok, outcome, message, data };
  } finally {
    clearTimeout(timeout);
  }
}

/** A new action token, or null when the panel does not give one. */
async function renewToken(): Promise<string | null> {
  try {
    return string(record(await readGetJson('/api/v1/session', undefined, 8192)).actionToken, 200);
  } catch {
    return null;
  }
}
/**
 * Every action. The panel forgets its tokens when it restarts (an update), so an app left open holds a
 * dead one. 403 means the request was refused before anything ran: one retry with a new token is safe.
 */
async function postJson(path: string, body: unknown, token: string, timeoutMs = 60000): ReturnType<typeof send> {
  return postPayload(path, { json: body }, token, timeoutMs);
}
async function postPayload(path: string, payload: Payload, token: string, timeoutMs: number): ReturnType<typeof send> {
  const first = await send(path, payload, token, timeoutMs);
  if (first.httpStatus !== 403) return first;
  const renewed = await renewToken();
  return renewed === null || renewed === token ? first : send(path, payload, renewed, timeoutMs);
}

export type ActionResult = Awaited<ReturnType<typeof postJson>>;
export function postAction<K extends keyof ActionRequests>(path: K, body: ActionRequests[K], token: string): Promise<ActionResult> {
  return postJson(path, body, token);
}
export function postHardware<K extends keyof HardwareActions>(path: K, body: HardwareActions[K], token: string): Promise<ActionResult> {
  return postJson(path, body, token);
}
export function postNetwork<K extends keyof NetworkActions>(path: K, body: NetworkActions[K], token: string): Promise<ActionResult> {
  return postJson(path, body, token);
}
/** The saved ntfy phone password, or the reason it is not available. Keep it in memory only. */
export async function readNotificationsPassword(token: string): Promise<{ password: string } | { reason: string }> {
  const result = await postJson('/api/v1/notifications/password', {}, token);
  if (result.ok && result.outcome === 'shown') return { password: string(result.data.password, 128) };
  return { reason: result.message || t('The password is not available') };
}
/** One saved drive password, or the reason it is not available. Keep it in memory only. */
export async function readStoragePassword(body: StoragePasswordRequest, token: string): Promise<{ password: string } | { reason: string }> {
  const result = await postJson('/api/v1/storage/password', body, token);
  if (result.ok && result.outcome === 'shown') return { password: string(result.data.password, 128) };
  return { reason: result.message || t('The password is not available') };
}

const PREPARE_ATTEMPTS = 60; // each waits up to 5 s on the Pi; resuming late in a long movie takes minutes
/** Ask the Pi to repackage a movie the phone cannot open; resolves once it is written past `from` (seconds). */
export async function prepareMovie(
  movie: string,
  from: number,
  token: string,
  signal: AbortSignal
): Promise<{ status: 'ready'; url: string; seconds: number } | { status: 'unsupported' | 'full' | 'failed' }> {
  for (let attempt = 0; attempt < PREPARE_ATTEMPTS; attempt++) {
    const result = await postJson('/api/v1/movies/prepare', { movie, from: Math.floor(from) }, token);
    signal.throwIfAborted();
    if (result.outcome === 'ready') return { status: 'ready', url: parseStreamUrl(result.data.url), seconds: number(result.data.seconds, 0, 1_000_000) };
    if (result.outcome === 'unsupported' || result.outcome === 'full') return { status: result.outcome };
    if (result.outcome !== 'preparing') break;
  }
  return { status: 'failed' };
}

// The speaker service answers when the message has finished playing: speech, connecting and up to a minute of audio.
const SPEAKER_TIMEOUT_MS = 150_000;
/** Speak text on one speaker (Spanish voice). Outcome: played, unverified, busy, refused, unavailable or invalid. */
export function postSpeakerSay(body: { speaker: string; text: string; volume: SpeakerVolume }, token: string): Promise<ActionResult> {
  return postJson('/api/v1/speakers/say', body, token, SPEAKER_TIMEOUT_MS);
}
/** Play a 16-bit PCM WAV of up to a minute on one speaker. */
export async function postSpeakerAudio(wav: Blob, speaker: string, volume: SpeakerVolume, token: string): Promise<ActionResult> {
  const query = new URLSearchParams({ speaker, volume: String(volume) });
  return postPayload(`/api/v1/speakers/play?${query.toString()}`, { bytes: await wav.arrayBuffer(), type: 'audio/wav' }, token, SPEAKER_TIMEOUT_MS);
}
/** The exact audio a speaker played, kept by the Pi for a day; null when it is no longer kept. */
export async function readSpeakerMessage(id: string, signal: AbortSignal): Promise<Blob | null> {
  const response = await fetch(apiUrl(`/api/v1/speakers/message?id=${encodeURIComponent(id)}`), { cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal });
  if (!response.ok) return null;
  const length = Number(response.headers.get('Content-Length'));
  if (response.headers.get('Content-Type') !== 'audio/wav' || !(length > 0 && length <= SPEAKER_MAX_AUDIO_BYTES)) return null;
  const blob = await response.blob();
  return blob.size === length ? blob : null;
}

// The plug service may wait a few seconds for a plug that does not answer, then confirms with a read.
const PLUG_TIMEOUT_MS = 45_000;
/** Switch one plug. Outcome: applied, unverified (the plug did not confirm), refused, unavailable or invalid. */
export function postPlugSwitch(body: { plug: string; on: boolean }, token: string): Promise<ActionResult> {
  return postJson('/api/v1/plugs/switch', body, token, PLUG_TIMEOUT_MS);
}
/** Save (or remove with null) one plug's weekly window: on at the start, off at the end. Outcome: saved or invalid. */
export function postPlugSchedule(body: { plug: string; schedule: Schedule | null }, token: string): Promise<ActionResult> {
  return postJson('/api/v1/plugs/schedule', body, token);
}

// Good night may wait for every plug and then for the announcement to finish playing.
const ROUTINE_TIMEOUT_MS = 150_000;
/** Every plug off, then the optional announcement. Outcome: applied, unverified (a plug did not confirm) or unavailable. */
export function postGoodnight(token: string): Promise<ActionResult> {
  return postJson('/api/v1/routines/goodnight', {}, token, ROUTINE_TIMEOUT_MS);
}
/** Save the good-night announcement; both null removes it. Outcome: saved or invalid. */
export function postGoodnightSettings(body: { speaker: string | null; text: string | null }, token: string): Promise<ActionResult> {
  return postJson('/api/v1/routines/goodnight/settings', body, token);
}
/** Save presence routines and away mode. people are device addresses. Outcome: saved or invalid. */
export function postHomeRoutines(body: { people: Array<string>; arrive: boolean; leave: boolean; away: boolean }, token: string): Promise<ActionResult> {
  return postJson('/api/v1/routines/home', body, token, PLUG_TIMEOUT_MS);
}
/** Save one measured spot of the Wi-Fi signal map. Outcome: saved, invalid or unavailable. */
export function postSignalPoint(body: { x: number; y: number; dbm: number; low: number; high: number }, token: string): Promise<ActionResult> {
  return postJson('/api/v1/signal-map/point', body, token);
}
/** Remove one measured spot by its time, or every spot with null. Outcome: saved, invalid or unavailable. */
export function removeSignalPoints(at: number | null, token: string): Promise<ActionResult> {
  return postJson('/api/v1/signal-map/remove', { at }, token);
}
/** A new Siri & Shortcuts key, replacing any previous one; null when it was not created. */
export async function createShortcutKey(token: string): Promise<string | null> {
  const result = await postJson('/api/v1/shortcuts/key', {}, token);
  const key = result.data.key;
  return result.ok && typeof key === 'string' && /^[A-Za-z0-9_-]{32}$/.test(key) ? key : null;
}
/** Remove the key: every Shortcut that uses it stops working. */
export function revokeShortcutKey(token: string): Promise<ActionResult> {
  return postJson('/api/v1/shortcuts/key/revoke', {}, token);
}
