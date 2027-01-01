import { type InternetReport, parseInternetReport } from '../../contracts/internetReport.js';
import { h } from '../../core/dom.js';
import { date } from '../../core/presentation.js';
import type { PageView, RouteContext } from '../../core/router.js';
import { dateLocale, t } from '../../i18n/index.js';
import { button } from '../../ui/button.js';
import { emptyState } from '../../ui/empty.js';
import { list, type ListRow } from '../../ui/list.js';
import { reading, readingGrid } from '../../ui/reading.js';
import { card, section } from '../../ui/section.js';
import { showToast } from '../../ui/toast.js';
import { livePage } from '../settings/livePage.js';
import { CAUSES, minutes } from './trafficView.js';

const REFRESH_MS = 300_000;

function monthName(month: string): string {
  const [year, number] = month.split('-').map(Number);
  return new Date(year ?? 2000, (number ?? 1) - 1, 1).toLocaleDateString(dateLocale, { month: 'long', year: 'numeric' });
}
// The shared minutes() never shows less than 1 min; no downtime must read as none.
const downtime = (seconds: number): string => (seconds > 0 ? minutes(seconds) : t('None'));
const mbps = (value: number | null): string => (value === null ? '—' : `${Math.round(value)} Mbps`);
const percentText = (value: number | null): string => (value === null ? '—' : `${value.toFixed(2)} %`);

/** Plain text for the provider: what was measured, how, and every outage. */
function reportText(report: InternetReport, month: string): string {
  const lines = [
    t('Internet report for {0} — LEÓN Home', monthName(month)),
    t('Measured every 30 seconds from the Pi over cable: TCP to 1.1.1.1 and 9.9.9.9, and ping to the router.'),
    t('Days watched: {0} ({1} to {2}), {3} h of measurements.', report.daysWatched, report.firstDay ?? '—', report.lastDay ?? '—', Math.round(report.monitoredSeconds / 3600)),
    t('Availability: {0}', percentText(report.availabilityPercent)),
    t(
      'Outages: {0}, {1} in total; longest {2}.',
      report.outageCount,
      downtime(report.downSeconds.provider + report.downSeconds.home),
      report.longestSeconds === null ? '—' : minutes(report.longestSeconds)
    ),
    t('Provider or modem: {0}. Home network: {1}.', downtime(report.downSeconds.provider), downtime(report.downSeconds.home)),
    t('Median latency: {0} ms.', report.medianMs === null ? '—' : Math.round(report.medianMs)),
    t(
      'Daily speed tests: {0}. Median download {1}, lowest {2}. Median upload {3}, lowest {4}.',
      report.speed.tests,
      mbps(report.speed.medianDownMbps),
      mbps(report.speed.minDownMbps),
      mbps(report.speed.medianUpMbps),
      mbps(report.speed.minUpMbps)
    ),
    '',
    ...report.outages.map(outage => `${date(outage.start)} · ${minutes(outage.seconds)} · ${CAUSES[outage.cause]}`),
  ];
  return lines.join('\n');
}

/** One month of internet availability, outages and speed, with a text copy for the provider. */
export function renderInternetReport(context: RouteContext): PageView {
  let selected: string | null = null;
  const view = livePage({
    context,
    path: () => (selected === null ? '/api/v1/internet/report' : `/api/v1/internet/report?month=${selected}`),
    parse: parseInternetReport,
    intervalMs: REFRESH_MS,
    observedAt: () => null,
    build(report, _state, controls) {
      const month = report.month;
      if (month === null) return [emptyState({ title: t('No report yet'), detail: t('The Pi starts the archive today. The first figures appear within minutes.') })];
      const index = report.months.indexOf(month),
        older = report.months[index + 1],
        newer = index > 0 ? report.months[index - 1] : undefined,
        go = (next: string | undefined) => () => {
          if (next === undefined) return;
          selected = next;
          void controls.run(() => Promise.resolve());
        },
        total = report.downSeconds.provider + report.downSeconds.home,
        outageRows: Array<ListRow> = [...report.outages].reverse().map(outage => ({ kind: 'value', title: date(outage.start), detail: CAUSES[outage.cause], value: minutes(outage.seconds) }));
      return [
        h('div', { className: 'buttons' }, [
          button({ label: '‹', isDisabled: older === undefined, onPress: go(older) }),
          h('p', { className: 'row-title', text: monthName(month) }),
          button({ label: '›', isDisabled: newer === undefined, onPress: go(newer) }),
        ]),
        section({ title: t('Summary'), meta: t('{0} days watched', report.daysWatched) }, [
          card([
            readingGrid([
              reading({
                label: t('Availability'),
                value: percentText(report.availabilityPercent),
                state: { kind: 'current', tone: report.availabilityPercent !== null && report.availabilityPercent < 99.5 ? 'warn' : 'good' },
              }),
              reading({ label: t('Outages'), value: String(report.outageCount), state: { kind: 'current' } }),
              reading({ label: t('Downtime'), value: total ? minutes(total) : t('None'), state: { kind: 'current' } }),
              reading({ label: t('Longest'), value: report.longestSeconds === null ? t('None') : minutes(report.longestSeconds), state: { kind: 'current' } }),
            ]),
            h('p', { className: 'note', text: t('Provider or modem: {0}. Home network: {1}.', downtime(report.downSeconds.provider), downtime(report.downSeconds.home)) }),
            h('p', { className: 'note', text: t('Only time with measurements counts. Minutes when the Pi was off or restarting are left out, never counted as outages.') }),
          ]),
        ]),
        section({ title: t('Speed') }, [
          card([
            readingGrid([
              reading({ label: t('Median download'), value: mbps(report.speed.medianDownMbps), state: { kind: 'current' } }),
              reading({ label: t('Lowest download'), value: mbps(report.speed.minDownMbps), state: { kind: 'current' } }),
              reading({ label: t('Median upload'), value: mbps(report.speed.medianUpMbps), state: { kind: 'current' } }),
              reading({ label: t('Median latency'), value: report.medianMs === null ? '—' : `${Math.round(report.medianMs)} ms`, state: { kind: 'current' } }),
            ]),
            h('p', { className: 'note', text: t('{0} daily speed tests this month, over the Pi’s cable.', report.speed.tests) }),
          ]),
        ]),
        section({ title: t('Outages') }, [outageRows.length > 0 ? list(outageRows) : h('p', { className: 'note', text: t('No outages this month.') })]),
        h('div', { className: 'buttons' }, [
          button({
            label: t('Copy report'),
            variant: 'primary',
            onPress() {
              navigator.clipboard.writeText(reportText(report, month)).then(
                () => showToast('applied', t('Report copied. Paste it in a message to your provider.')),
                () => showToast('refused', t('Could not copy'))
              );
            },
          }),
        ]),
      ];
    },
  });
  return view;
}
