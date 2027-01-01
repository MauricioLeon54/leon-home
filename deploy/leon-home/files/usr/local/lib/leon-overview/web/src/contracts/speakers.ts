import { boolean, choice, integer, list, nullable, number, record, string } from '../core/decode.js';

export const SPEAKER_VOLUMES = [30, 50, 70] as const;
export type SpeakerVolume = (typeof SPEAKER_VOLUMES)[number];
export const SPEAKER_MAX_TEXT = 300;
export const SPEAKER_MAX_SECONDS = 60;
export const SPEAKER_MAX_AUDIO_BYTES = 2_200_000;

export interface Speaker {
  id: string;
  name: string;
  model: string;
}
/** A message that reached a speaker. unverified: it started but did not finish, so part may have been heard. */
export interface SpeakerMessage {
  id: string;
  at: number; // epoch seconds
  speaker: string;
  kind: 'say' | 'audio';
  text: string | null; // what was said; null for a voice message or audio file
  seconds: number;
  status: 'played' | 'unverified';
}
/**
 * GET /api/v1/speakers — AirPlay speakers on this home's network and the last day's messages (≤ 10).
 * unavailable: the speaker service is not installed or not answering.
 * POST /api/v1/speakers/say {speaker, text, volume} · POST /api/v1/speakers/play?speaker&volume (audio/wav body)
 * GET /api/v1/speakers/message?id → the exact WAV that played.
 */
export interface SpeakersView {
  status: 'ok' | 'unavailable';
  speakers: Array<Speaker>;
  history: Array<SpeakerMessage>;
  busy: boolean;
}

function speakerId(value: unknown): string {
  const id = string(value, 64);
  if (!/^[A-Za-z0-9:._-]+$/.test(id)) throw new Error('Invalid speaker id');
  return id;
}

export function parseSpeakers(value: unknown): SpeakersView {
  const root = record(value);
  return {
    status: choice(root.status, ['ok', 'unavailable'] as const, 'unavailable'),
    speakers: list(root.speakers, 32).map(item => {
      const speaker = record(item);
      return { id: speakerId(speaker.id), name: string(speaker.name, 64), model: string(speaker.model, 64) };
    }),
    history: list(root.history, 10).map(item => {
      const message = record(item),
        id = string(message.id, 16);
      if (!/^[0-9a-f]{16}$/.test(id)) throw new Error('Invalid message id');
      return {
        id,
        at: integer(message.at, 1, 4_102_444_800),
        speaker: string(message.speaker, 64),
        kind: choice(message.kind, ['say', 'audio'] as const, 'audio'),
        text: nullable(message.text, text => string(text, SPEAKER_MAX_TEXT)),
        seconds: number(message.seconds, 0, SPEAKER_MAX_SECONDS + 5),
        status: choice(message.status, ['played', 'unverified'] as const, 'unverified'),
      };
    }),
    busy: boolean(root.busy),
  };
}
