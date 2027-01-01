import type { Day } from '../../contracts/network.js';
import { isSunEvent, parsePlugs, parsePlugSchedule, type Plug, type PlugSchedule, type PlugTime, type SunEvent, type SunTimes } from '../../contracts/plugs.js';
import { type ActionResult, postPlugSchedule, postPlugSwitch } from '../../core/api.js';
import { h } from '../../core/dom.js';
import { clock } from '../../core/format.js';
import type { PageView, RouteContext } from '../../core/router.js';
import { serverText, t } from '../../i18n/index.js';
import { button } from '../../ui/button.js';
import { emptyState } from '../../ui/empty.js';
import { list } from '../../ui/list.js';
import { card, section } from '../../ui/section.js';
import { createSegmented } from '../../ui/segmented.js';
import { createSwitch, type SwitchOutcome } from '../../ui/switch.js';
import { showToast } from '../../ui/toast.js';
import { DAY_LABELS, DAY_NAMES, daysText } from '../network/deviceControls.js';
import { type LiveControls, livePage } from '../settings/livePage.js';

const REFRESH_MS = 15_000;

/** One end of a window being edited: a time of day, or sunrise/sunset. */
interface DraftEnd {
  kind: 'time' | SunEvent;
  time: string;
}
/** A schedule being edited; it outlives repaints until saved or cancelled. */
interface Draft {
  days: Set<Day>;
  start: DraftEnd;
  end: DraftEnd;
}
const KIND_BY_OPTION = { time: 'time', sunset: 'sunset', sunrise: 'sunrise' } as const satisfies Record<DraftEnd['kind'], DraftEnd['kind']>;

function draftEnd(value: PlugTime | undefined): DraftEnd {
  if (value === undefined) return { kind: 'time', time: '' };
  return isSunEvent(value) ? { kind: value, time: '' } : { kind: 'time', time: value };
}
function draftValue(end: DraftEnd): PlugTime {
  return end.kind === 'time' ? end.time : end.kind;
}
/** The drafted window, or null when it is not a valid schedule. */
function draftSchedule(draft: Draft): PlugSchedule | null {
  try {
    return parsePlugSchedule({ days: [...draft.days], start: draftValue(draft.start), end: draftValue(draft.end) });
  } catch {
    return null;
  }
}
/** 'Every day · sunset (18:03) → 23:30'; the next-day note uses today's sun times. */
function planText(schedule: PlugSchedule, sun: SunTimes | null): string {
  const resolve = (value: PlugTime): string | null => (isSunEvent(value) ? (sun?.[value] ?? null) : value),
    label = (value: PlugTime): string => {
      if (!isSunEvent(value)) return value;
      const name = value === 'sunset' ? t('sunset') : t('sunrise'),
        at = resolve(value);
      return at === null ? name : `${name} (${at})`;
    },
    start = resolve(schedule.start),
    end = resolve(schedule.end),
    nextDay = start !== null && end !== null && end < start ? t(' (next day)') : '';
  return `${daysText(schedule.days)} · ${label(schedule.start)} → ${label(schedule.end)}${nextDay}`;
}

function switchOutcome(result: ActionResult): SwitchOutcome {
  if (result.outcome === 'applied') return 'applied';
  return result.outcome === 'unverified' ? 'unverified' : 'refused';
}
const isDay = (value: number): value is Day => value >= 0 && value <= 6;

/** Switch this home's Wi-Fi plugs and give each one a weekly on/off window run by the Pi. */
export function renderPlugs(context: RouteContext): PageView {
  const drafts = new Map<string, Draft>(),
    token = () => context.session.actionToken;

  async function saveSchedule(controls: LiveControls, plug: Plug, schedule: PlugSchedule | null): Promise<boolean> {
    try {
      const result = await controls.run(async () => {
        const reply = await postPlugSchedule({ plug: plug.id, schedule }, token());
        if (reply.outcome === 'saved') drafts.delete(plug.id); // before the refresh that run() makes
        return reply;
      });
      if (result.outcome !== 'saved') {
        showToast('refused', result.message === '' ? t('Could not save.') : serverText(result.message));
        return false;
      }
      showToast('applied', schedule === null ? t('Schedule removed. The plug stays as it is now.') : t('Schedule saved. If the window has already started, it applies at the next start or end.'));
      return true;
    } catch {
      showToast('unverified', t('LEÓN Home could not be reached.'));
      return false;
    }
  }

  function endField(label: string, end: DraftEnd, sun: SunTimes | null): HTMLElement {
    const input = h('input', { className: 'time-input', attrs: { 'type': 'time', 'aria-label': label } });
    input.value = end.time;
    input.hidden = end.kind !== 'time';
    input.addEventListener('change', () => (end.time = input.value));
    const choice =
      sun === null
        ? null
        : createSegmented({
            label,
            options: [
              { value: 'time', label: t('Time') },
              { value: 'sunset', label: t('Sunset {0}', sun.sunset) },
              { value: 'sunrise', label: t('Sunrise {0}', sun.sunrise) },
            ],
            value: end.kind,
            onChange(next) {
              end.kind = KIND_BY_OPTION[next];
              input.hidden = end.kind !== 'time';
            },
          }).element;
    return h('div', { className: 'time-field' }, [h('span', { text: label }), choice, input]);
  }

  function editor(plug: Plug, draft: Draft, sun: SunTimes | null, controls: LiveControls): HTMLElement {
    const chips = DAY_NAMES.map((name, index) => {
      const chip = h('button', {
        className: 'day-chip',
        text: DAY_LABELS[index] ?? '',
        attrs: { 'type': 'button', 'aria-label': name, 'aria-pressed': String(isDay(index) && draft.days.has(index)) },
      });
      chip.addEventListener('click', () => {
        if (!isDay(index)) return;
        if (draft.days.has(index)) draft.days.delete(index);
        else draft.days.add(index);
        chip.setAttribute('aria-pressed', String(draft.days.has(index)));
      });
      return chip;
    });
    return card([
      h('div', { className: 'day-chips', attrs: { 'role': 'group', 'aria-label': t('Days') } }, chips),
      h('div', { className: 'time-fields' }, [endField(t('Turn on at'), draft.start, sun), endField(t('Turn off at'), draft.end, sun)]),
      h('div', { className: 'buttons' }, [
        button({
          label: t('Save schedule'),
          variant: 'primary',
          onPress() {
            const schedule = draftSchedule(draft);
            if (schedule === null) showToast('refused', t('Choose at least one day and two different times.'));
            else void saveSchedule(controls, plug, schedule);
          },
        }),
        button({
          label: t('Cancel'),
          onPress() {
            drafts.delete(plug.id);
            controls.repaint();
          },
        }),
      ]),
    ]);
  }

  function plugSection(plug: Plug, sun: SunTimes | null, isStale: boolean, controls: LiveControls): HTMLElement {
    const draft = drafts.get(plug.id),
      power = createSwitch({
        label: plug.name,
        checked: plug.on,
        isDisabled: isStale,
        onChange: requested => controls.run(async () => switchOutcome(await postPlugSwitch({ plug: plug.id, on: requested }, token()))),
      }),
      scheduled = createSwitch({
        label: t('Schedule'),
        checked: plug.schedule !== null || draft !== undefined,
        isDisabled: isStale,
        async onChange(requested) {
          if (requested) {
            drafts.set(plug.id, { days: new Set(), start: draftEnd(undefined), end: draftEnd(undefined) });
            controls.repaint();
            return 'cancelled';
          }
          if (plug.schedule === null) {
            drafts.delete(plug.id);
            controls.repaint();
            return 'cancelled';
          }
          return (await saveSchedule(controls, plug, null)) ? 'applied' : 'refused';
        },
      }),
      powerDetail = plug.on === null ? t('The plug did not answer. Check that it has power and Wi-Fi.') : `${plug.on ? t('On') : t('Off')} · ${t('checked {0}', clock(plug.checkedAt))}`,
      scheduleDetail =
        draft !== undefined
          ? t('Choose days and times in the local time on the Pi. Nothing applies until you save.')
          : plug.schedule !== null
            ? t('Active: {0}. Turns on at the start and off at the end.', planText(plug.schedule, sun))
            : t('Disabled. LEÓN will not switch this plug on a schedule.');
    return section({ title: plug.name }, [
      list([
        { kind: 'switch', title: t('Power'), detail: powerDetail, control: power.element },
        { kind: 'switch', title: t('Schedule'), detail: scheduleDetail, control: scheduled.element },
      ]),
      plug.schedule !== null && draft === undefined
        ? h('div', { className: 'buttons spaced' }, [
            button({
              label: t('Edit schedule'),
              onPress() {
                const saved = plug.schedule;
                drafts.set(plug.id, { days: new Set(saved?.days ?? []), start: draftEnd(saved?.start), end: draftEnd(saved?.end) });
                controls.repaint();
              },
            }),
          ])
        : null,
      draft !== undefined ? editor(plug, draft, sun, controls) : null,
    ]);
  }

  return livePage({
    context,
    path: '/api/v1/plugs',
    parse: parsePlugs,
    intervalMs: REFRESH_MS,
    observedAt: () => null,
    build(current, { isStale }, controls) {
      if (current.status === 'unavailable') return [emptyState({ title: t('Plugs are not set up on this LEÓN Home'), detail: t('Ask the person who set up LEÓN Home to add your plugs.') })];
      if (current.plugs.length === 0) return [emptyState({ title: t('No plugs yet'), detail: t('Plugs paired in Smart Life appear here once they are added to LEÓN Home.') })];
      return [
        ...current.plugs.map(plug => plugSection(plug, current.sun, isStale, controls)),
        context.session.features.routines
          ? section({ title: t('More') }, [
              list([
                { kind: 'navigation', title: t('Routines'), detail: t('Good night, arriving, leaving and away mode'), href: '/plugs/routines' },
                { kind: 'navigation', title: t('Siri & Shortcuts'), detail: t('Switch plugs with your voice or one tap'), href: '/plugs/shortcuts' },
              ]),
            ])
          : null,
        h('p', { className: 'note', text: t('LEÓN switches the plugs on this network without the cloud. Schedules run on the Pi; schedules in Smart Life keep working too.') }),
      ];
    },
  });
}
