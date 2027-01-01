import { GOODNIGHT_MAX_TEXT, type HomeRoutines, MAX_PEOPLE, parseRoutines, type RoutinesView } from '../../contracts/routines.js';
import { parseSpeakers, type Speaker } from '../../contracts/speakers.js';
import { type ActionResult, postGoodnight, postGoodnightSettings, postHomeRoutines } from '../../core/api.js';
import { h } from '../../core/dom.js';
import { getView } from '../../core/http.js';
import type { PageView, RouteContext } from '../../core/router.js';
import { serverText, t } from '../../i18n/index.js';
import { button } from '../../ui/button.js';
import { emptyState } from '../../ui/empty.js';
import { list, type ListRow } from '../../ui/list.js';
import { card, section } from '../../ui/section.js';
import { createSegmented } from '../../ui/segmented.js';
import { createSwitch, type SwitchOutcome } from '../../ui/switch.js';
import { showToast } from '../../ui/toast.js';
import { type LiveControls, livePage } from '../settings/livePage.js';

const REFRESH_MS = 30_000;

function outcome(result: ActionResult, applied: string): SwitchOutcome {
  if (result.outcome === applied) return 'applied';
  showToast('refused', result.message === '' ? t('Could not save.') : serverText(result.message));
  return 'refused';
}

/** Good night, who lives here, arrival/leaving automations and away mode. Everything runs on the Pi. */
export function renderRoutines(context: RouteContext): PageView {
  const token = () => context.session.actionToken;
  let speakers: Array<Speaker> = [],
    announcement: { speaker: string | null; text: string } | null = null,
    lastControls: LiveControls | null = null;

  if (context.session.features.speakers)
    getView('/api/v1/speakers', parseSpeakers, context.signal)
      .then(view => {
        speakers = view.speakers;
        lastControls?.repaint();
      })
      .catch(() => undefined); // without speakers the announcement is simply not offered

  async function runGoodnight(controls: LiveControls): Promise<void> {
    try {
      const result = await controls.run(() => postGoodnight(token()));
      if (result.outcome === 'applied') showToast('applied', t('Good night. Every plug is off.'));
      else if (result.outcome === 'unverified') showToast('unverified', t('Some plugs did not answer. Check them in Plugs.'));
      else showToast('refused', t('LEÓN Home cannot reach the plugs right now.'));
    } catch {
      showToast('unverified', t('LEÓN Home could not be reached.'));
    }
  }

  function announcementEditor(controls: LiveControls, draft: { speaker: string | null; text: string }): HTMLElement {
    const field = h('textarea', {
      className: 'text-input speaker-text',
      attrs: { 'maxlength': String(GOODNIGHT_MAX_TEXT), 'rows': '2', 'aria-label': t('What to say'), 'placeholder': t('Good night, everything is off.') },
    });
    field.value = draft.text;
    field.addEventListener('input', () => (draft.text = field.value));
    const picker =
      speakers.length > 0
        ? createSegmented({
            label: t('Speaker'),
            options: speakers.map(item => ({ value: item.id, label: item.name })),
            value: draft.speaker ?? speakers[0]?.id ?? null,
            onChange: next => (draft.speaker = next),
          }).element
        : h('p', { className: 'note', text: t('No speakers found') });
    draft.speaker ??= speakers[0]?.id ?? null;
    return card([
      picker,
      field,
      h('div', { className: 'buttons' }, [
        button({
          label: t('Save'),
          variant: 'primary',
          isDisabled: speakers.length === 0,
          onPress() {
            const text = draft.text.split(/\s+/).filter(Boolean).join(' ');
            if (draft.speaker === null || text === '') {
              showToast('refused', t('Choose a speaker and write what to say.'));
              return;
            }
            void controls.run(async () => {
              const result = await postGoodnightSettings({ speaker: draft.speaker, text }, token());
              if (outcome(result, 'saved') === 'applied') announcement = null;
            });
          },
        }),
        button({
          label: t('Cancel'),
          onPress() {
            announcement = null;
            controls.repaint();
          },
        }),
      ]),
    ]);
  }

  function goodnightSection(view: RoutinesView, controls: LiveControls): HTMLElement {
    const night = view.goodnight,
      speakerName = speakers.find(item => item.id === night.speaker)?.name ?? night.speaker,
      rows: Array<ListRow> = [];
    if (context.session.features.speakers) {
      const toggle = createSwitch({
        label: t('Announce on a speaker'),
        checked: night.speaker !== null || announcement !== null,
        async onChange(requested) {
          if (requested) {
            announcement = { speaker: null, text: '' };
            controls.repaint();
            return 'cancelled';
          }
          if (night.speaker === null) {
            announcement = null;
            controls.repaint();
            return 'cancelled';
          }
          return controls.run(async () => outcome(await postGoodnightSettings({ speaker: null, text: null }, token()), 'saved'));
        },
      });
      rows.push({
        kind: 'switch',
        title: t('Announce on a speaker'),
        detail: night.speaker !== null && night.text !== null ? t('Says “{0}” on {1}.', night.text, speakerName ?? '') : t('Off. Good night stays silent.'),
        control: toggle.element,
      });
    }
    return section({ title: t('Good night') }, [
      h('p', { className: 'note', text: t('Turns every plug off at once. Run it here, or say “Hey Siri, good night” after setting up Siri & Shortcuts.') }),
      h('div', { className: 'buttons' }, [button({ label: t('Run good night now'), variant: 'primary', onPress: () => void runGoodnight(controls) })]),
      rows.length > 0 ? list(rows) : null,
      announcement !== null ? announcementEditor(controls, announcement) : null,
    ]);
  }

  function saveHome(controls: LiveControls, home: HomeRoutines, change: Partial<Omit<HomeRoutines, 'available'>>): Promise<SwitchOutcome> {
    const people = (change.people ?? home.people).filter(person => person.isChosen).map(person => person.id);
    if (people.length > MAX_PEOPLE) {
      showToast('refused', t('Choose up to 8 phones.'));
      return Promise.resolve('refused');
    }
    const body = { people, arrive: change.arrive ?? home.arrive, leave: change.leave ?? home.leave, away: change.away ?? home.away };
    return controls.run(async () => outcome(await postHomeRoutines(body, token()), 'saved'));
  }

  function homeSections(home: HomeRoutines, controls: LiveControls): Array<HTMLElement> {
    if (!home.available) return [emptyState({ title: t('Plugs are not answering'), detail: t('Presence and away mode run in the plug service. Check Plugs.') })];
    const chosen = home.people.filter(person => person.isChosen),
      hasPeople = chosen.length > 0,
      peopleRows: Array<ListRow> = home.people.map(person => ({
        kind: 'switch',
        title: person.name,
        detail: person.isChosen ? (person.isHome ? t('Home now') : t('Away')) : t('Not counted'),
        control: createSwitch({
          label: person.name,
          checked: person.isChosen,
          onChange: requested => saveHome(controls, home, { people: home.people.map(item => (item.id === person.id ? { ...item, isChosen: requested } : item)) }),
        }).element,
      })),
      automation = (title: string, detail: string, checked: boolean, key: 'arrive' | 'leave'): ListRow => ({
        kind: 'switch',
        title,
        detail: hasPeople ? detail : t('Choose at least one phone first.'),
        control: createSwitch({ label: title, checked, isDisabled: !hasPeople && !checked, onChange: requested => saveHome(controls, home, { [key]: requested }) }).element,
      }),
      awayToggle = createSwitch({ label: t('Away mode'), checked: home.away, onChange: requested => saveHome(controls, home, { away: requested }) });
    const summary = !hasPeople ? t('Nobody is chosen yet.') : chosen.some(person => person.isHome) ? t('Someone is home.') : t('Everyone is away.');
    return [
      section({ title: t('Who lives here'), meta: summary }, [
        h('p', { className: 'note', text: t('Choose the phones of the people who live here. A phone counts as away after 15 minutes without being seen on the home Wi-Fi.') }),
        home.people.length > 0 ? list(peopleRows) : emptyState({ title: t('No named devices yet'), detail: t('Name your phones in Network first.') }),
      ]),
      section({ title: t('Automations') }, [
        list([
          automation(t('When someone arrives after dark'), t('Turn every plug on.'), home.arrive, 'arrive'),
          automation(t('When everyone leaves'), t('Turn every plug off.'), home.leave, 'leave'),
        ]),
      ]),
      section({ title: t('Away mode') }, [
        list([
          {
            kind: 'switch',
            title: t('Away mode'),
            detail: t('Plugs go on and off at varied times from sunset to about 23:30, so the house looks lived in. Schedules pause meanwhile. It turns off by itself when someone arrives.'),
            control: awayToggle.element,
          },
        ]),
      ]),
    ];
  }

  return livePage({
    context,
    path: '/api/v1/routines',
    parse: parseRoutines,
    intervalMs: REFRESH_MS,
    observedAt: () => null,
    build(view, _state, controls) {
      lastControls = controls;
      return [goodnightSection(view, controls), ...homeSections(view.home, controls)];
    },
  });
}
