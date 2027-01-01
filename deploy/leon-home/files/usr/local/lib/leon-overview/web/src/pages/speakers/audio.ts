import { SPEAKER_MAX_SECONDS } from '../../contracts/speakers.js';

/** Speech needs no more; 16 kHz mono keeps a minute under 2 MB for the speaker service. */
export const WAV_SAMPLE_RATE = 16_000;

export class AudioTooLongError extends Error {
  constructor() {
    super('Audio is longer than a minute');
    this.name = 'AudioTooLongError';
  }
}

/** 16-bit PCM mono WAV from samples in [-1, 1]; values outside are clipped. */
export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const bytes = new ArrayBuffer(44 + samples.length * 2),
    view = new DataView(bytes),
    text = (offset: number, value: string) => {
      for (const [index, character] of [...value].entries()) view.setUint8(offset + index, character.charCodeAt(0));
    };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM header size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (const [index, sample] of samples.entries()) {
    const clipped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + index * 2, clipped < 0 ? clipped * 0x8000 : clipped * 0x7fff, true);
  }
  return new Blob([bytes], { type: 'audio/wav' });
}

/** Any audio this browser can decode (a recording or a chosen file) as the WAV the speakers play. */
export async function toSpeakerWav(audio: Blob): Promise<Blob> {
  const decoded = await new OfflineAudioContext(1, 1, WAV_SAMPLE_RATE).decodeAudioData(await audio.arrayBuffer());
  if (decoded.duration > SPEAKER_MAX_SECONDS + 0.5) throw new AudioTooLongError();
  const frames = Math.max(1, Math.ceil(decoded.duration * WAV_SAMPLE_RATE)),
    mixer = new OfflineAudioContext(1, frames, WAV_SAMPLE_RATE),
    source = mixer.createBufferSource();
  source.buffer = decoded;
  source.connect(mixer.destination); // a mono destination mixes stereo down
  source.start();
  return encodeWav((await mixer.startRendering()).getChannelData(0), WAV_SAMPLE_RATE);
}

/** Microphone recording that stops itself after the speakers' one-minute limit. */
export interface Recording {
  stop(): Promise<Blob>;
  cancel(): void;
}
export async function startRecording(onLimit: () => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }),
    recorder = new MediaRecorder(stream),
    chunks: Array<Blob> = [],
    finished = new Promise<Blob>(resolve => {
      recorder.addEventListener('stop', () => {
        for (const track of stream.getTracks()) track.stop();
        resolve(new Blob(chunks, { type: recorder.mimeType }));
      });
    });
  recorder.addEventListener('dataavailable', event => chunks.push(event.data));
  recorder.start();
  const limit = setTimeout(onLimit, SPEAKER_MAX_SECONDS * 1000);
  function end(): void {
    clearTimeout(limit);
    if (recorder.state !== 'inactive') recorder.stop();
  }
  return {
    stop() {
      end();
      return finished;
    },
    cancel() {
      end();
      chunks.length = 0;
    },
  };
}
