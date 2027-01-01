import { parseSpeakers, type Speaker, SPEAKER_MAX_TEXT, type SpeakerMessage, type SpeakersView, type SpeakerVolume } from '../../contracts/speakers.js';
import { type ActionResult, postSpeakerAudio, postSpeakerSay, readSpeakerMessage } from '../../core/api.js';
import { h } from '../../core/dom.js';
import { clock } from '../../core/format.js';
import type { PageView, RouteContext } from '../../core/router.js';
import { serverText, t } from '../../i18n/index.js';
import { button } from '../../ui/button.js';
import { emptyState } from '../../ui/empty.js';
import { list, type ListRow } from '../../ui/list.js';
import { card, section } from '../../ui/section.js';
import { createSegmented } from '../../ui/segmented.js';
import { showToast } from '../../ui/toast.js';
import { type LiveControls, livePage } from '../settings/livePage.js';
import { AudioTooLongError, type Recording, startRecording, toSpeakerWav } from './audio.js';

const REFRESH_MS = 15_000;
const VOLUME_BY_OPTION = { '30': 30, '50': 50, '70': 70 } as const satisfies Record<`${SpeakerVolume}`, SpeakerVolume>;
const VOLUME_OPTIONS: ReadonlyArray<{ value: keyof typeof VOLUME_BY_OPTION; label: string }> = [
  { value: '30', label: t('Low') },
  { value: '50', label: t('Medium') },
  { value: '70', label: t('High') },
];

/** Speak text, send a voice message or an audio file to one of the home's AirPlay speakers, and hear back what played. */
export function renderSpeakers(context: RouteContext): PageView {
  let selectedId: string | null = null,
    volume: SpeakerVolume = 50,
    draft = '',
    recording: Recording | null = null,
    isSending = false,
    playing: { audio: HTMLAudioElement; url: string } | null = null;
  const token = () => context.session.actionToken;

  function stopListening(): void {
    if (playing === null) return;
    playing.audio.pause();
    URL.revokeObjectURL(playing.url);
    playing = null;
  }
  async function listen(message: SpeakerMessage): Promise<void> {
    stopListening();
    try {
      const blob = await readSpeakerMessage(message.id, context.signal);
      if (blob === null) {
        showToast('refused', t('That message is no longer kept.'));
        return;
      }
      const url = URL.createObjectURL(blob),
        audio = new Audio(url);
      playing = { audio, url };
      audio.addEventListener('ended', stopListening, { once: true });
      await audio.play();
    } catch {
      if (!context.signal.aborted) showToast('unverified', t('Could not play it on this device'));
    }
  }

  function report(result: ActionResult, speaker: Speaker): void {
    if (result.outcome === 'played') showToast('applied', t('Played on {0}', speaker.name));
    else if (result.outcome === 'unverified') showToast('unverified', t('It started on {0} but did not finish. Part of it may have been heard.', speaker.name));
    else showToast('refused', result.message === '' ? t('Could not play the message') : serverText(result.message));
  }
  async function deliver(controls: LiveControls, speaker: Speaker, work: () => Promise<ActionResult>): Promise<boolean> {
    isSending = true;
    controls.repaint();
    try {
      const result = await controls.run(work);
      if (!context.signal.aborted) report(result, speaker);
      return result.outcome === 'played' || result.outcome === 'unverified';
    } catch {
      if (!context.signal.aborted) showToast('unverified', t('LEÓN Home did not answer. Check Recent before sending again.'));
      return false;
    } finally {
      isSending = false;
      controls.repaint();
    }
  }
  async function sendAudio(controls: LiveControls, speaker: Speaker, audio: Blob): Promise<void> {
    let wav: Blob;
    try {
      wav = await toSpeakerWav(audio);
    } catch (error: unknown) {
      showToast('refused', error instanceof AudioTooLongError ? t('Choose an audio of up to 1 minute.') : t('This audio format cannot be read here'));
      return;
    }
    await deliver(controls, speaker, () => postSpeakerAudio(wav, speaker.id, volume, token()));
  }

  async function toggleRecording(controls: LiveControls, speaker: Speaker): Promise<void> {
    if (recording !== null) {
      const current = recording;
      recording = null;
      await sendAudio(controls, speaker, await current.stop());
      return;
    }
    try {
      recording = await startRecording(() => void toggleRecording(controls, speaker));
      controls.repaint();
    } catch {
      showToast('refused', t('Allow the microphone for this page to record'));
    }
  }

  function speakerControls(view: SpeakersView, speaker: Speaker, controls: LiveControls): HTMLElement {
    const picker =
      view.speakers.length > 1
        ? createSegmented({
            label: t('Speaker'),
            options: view.speakers.map(item => ({ value: item.id, label: item.name })),
            value: speaker.id,
            isDisabled: isSending || recording !== null,
            onChange(next) {
              selectedId = next;
              controls.repaint();
            },
          }).element
        : h('p', { className: 'row-title', text: speaker.name });
    const level = createSegmented({
      label: t('Volume'),
      options: VOLUME_OPTIONS,
      value: `${volume}`,
      isDisabled: isSending,
      onChange(next) {
        volume = VOLUME_BY_OPTION[next];
      },
    });
    return card([
      h('div', { className: 'control' }, [h('p', { className: 'control-label', text: t('Speaker') }), picker]),
      h('div', { className: 'control' }, [h('p', { className: 'control-label', text: t('Volume') }), level.element]),
      h('p', { className: 'note', text: t('It interrupts whatever the speaker is playing. Its own volume comes back afterwards.') }),
    ]);
  }

  function sayCard(speaker: Speaker, controls: LiveControls): HTMLElement {
    const field = h('textarea', {
      className: 'text-input speaker-text',
      attrs: { 'rows': '3', 'maxlength': String(SPEAKER_MAX_TEXT), 'placeholder': t('Write what the speaker should say'), 'aria-label': t('Text to say'), 'data-focus-key': 'speaker-text' },
    });
    field.value = draft;
    const say = button({
      label: isSending ? t('Sending…') : t('Say it'),
      variant: 'primary',
      isDisabled: isSending || recording !== null || draft.trim() === '',
      onPress() {
        const text = draft.trim();
        if (text === '') return;
        void deliver(controls, speaker, () => postSpeakerSay({ speaker: speaker.id, text, volume }, token())).then(isDelivered => {
          if (isDelivered) draft = '';
          controls.repaint();
        });
      },
    });
    field.addEventListener('input', () => {
      draft = field.value;
      say.disabled = isSending || recording !== null || draft.trim() === '';
    });
    return card([field, h('div', { className: 'speaker-actions' }, [say]), h('p', { className: 'note', text: t('Read aloud in Spanish (Mexico) voice. It takes a few seconds to start.') })]);
  }

  function voiceCard(speaker: Speaker, controls: LiveControls): HTMLElement {
    const picker = h('input', { attrs: { 'type': 'file', 'accept': 'audio/*', 'hidden': '', 'aria-label': t('Choose an audio file') } });
    picker.addEventListener('change', () => {
      const file = picker.files?.[0];
      picker.value = '';
      if (file) void sendAudio(controls, speaker, file);
    });
    return card([
      h('div', { className: 'speaker-actions' }, [
        button({
          label: recording !== null ? t('Stop and send') : t('Record'),
          variant: recording !== null ? 'danger' : 'plain',
          isDisabled: isSending,
          onPress: () => void toggleRecording(controls, speaker),
        }),
        button({ label: t('Choose an audio file'), isDisabled: isSending || recording !== null, onPress: () => picker.click() }),
        picker,
      ]),
      h('p', { className: 'note', text: recording !== null ? t('Recording… tap Stop and send when you finish. Up to 1 minute.') : t('Up to 1 minute.') }),
    ]);
  }

  function recentRows(history: ReadonlyArray<SpeakerMessage>): Array<ListRow> {
    return history.map(message => ({
      kind: 'action',
      leading: { kind: 'dot', tone: message.status === 'played' ? 'good' : 'warn' },
      title: message.text ?? t('Voice message'),
      detail: [message.speaker, clock(message.at), `${Math.max(1, Math.round(message.seconds))} s`, message.status === 'unverified' ? t('did not finish') : null]
        .filter(part => part !== null)
        .join(' · '),
      value: t('Listen'),
      onSelect: () => void listen(message),
    }));
  }

  const view = livePage({
    context,
    path: '/api/v1/speakers',
    parse: parseSpeakers,
    intervalMs: REFRESH_MS,
    observedAt: () => null,
    build(current, _state, controls) {
      if (current.status === 'unavailable') return [emptyState({ title: t('Speakers are not set up on this LEÓN Home'), detail: t('Ask the person who set up LEÓN Home to turn on speakers.') })];
      const speaker = current.speakers.find(item => item.id === selectedId) ?? current.speakers[0];
      const recent = current.history.length > 0 ? section({ title: t('Recent'), meta: t('Kept for 1 day') }, [list(recentRows(current.history))]) : null;
      if (speaker === undefined) return [emptyState({ title: t('No speakers found'), detail: t('AirPlay speakers on this home’s network appear here. Check that they are on.') }), recent];
      selectedId = speaker.id;
      return [
        speakerControls(current, speaker, controls),
        section({ title: t('Say something') }, [sayCard(speaker, controls)]),
        section({ title: t('Voice message') }, [voiceCard(speaker, controls)]),
        recent,
      ];
    },
  });
  return {
    element: view.element,
    dispose() {
      recording?.cancel();
      recording = null;
      stopListening();
      view.dispose?.();
    },
  };
}
