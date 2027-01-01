import type { HomeView } from '../../contracts/home.js';
import type { Session } from '../../contracts/session.js';
import { t } from '../../i18n/index.js';
import { emptyState } from '../../ui/empty.js';
import { type HomeContext } from './context.js';
import { glanceSection } from './glance.js';
import { piSection, servicesSection } from './hardware.js';
import { type NetworkActions, networkSection, tailscaleSection } from './network.js';
import { backupsSection, dockerSection, linksSection, tabletSection } from './other.js';
import { type PiHoleActions, piholeSection } from './pihole.js';
import { internetSection, statusSection } from './status.js';
import { endpointsSection, macStorageSection, type StorageActions } from './storage.js';
import { tasksSection } from './tasks.js';

export interface HomeActions {
  pihole: PiHoleActions;
  network: NetworkActions;
  storage: StorageActions;
}

export type HomeSections = (view: HomeView, context: HomeContext, actions: HomeActions, features: Session['features']) => Array<HTMLElement>;
const preparing = (view: HomeView): Array<HTMLElement> => [emptyState({ title: t('Preparing readings…'), detail: t('The first sample takes a few seconds.') }), linksSection(view)];
/** A section another page can link to: /readings?section=tablet. */
function named(name: string, element: HTMLElement | null): Array<HTMLElement> {
  if (element === null) return [];
  element.dataset.section = name;
  return [element];
}

/** Home answers three things: is everything fine, what is left to do, and how is each part. */
export const homeSections: HomeSections = (view, context, _actions, features) => {
  if (view.observedAt === null) return preparing(view);
  const tasks = tasksSection(view);
  return [statusSection(view, context), ...(tasks ? [tasks] : []), glanceSection(view, context, features)];
};

/** Every reading in full, for when a number on Home needs an explanation. */
export const readingSections: HomeSections = (view, context, actions, features) => {
  if (view.observedAt === null) return preparing(view);
  return [
    internetSection(view, context),
    piholeSection(view, context, actions.pihole),
    piSection(view, context),
    servicesSection(view),
    networkSection(view, actions.network),
    ...named('tailscale', tailscaleSection(view)),
    ...(features.backups ? [backupsSection(view)] : []),
    ...named('tablet', tabletSection(view)),
    ...named('mac', macStorageSection(view, actions.storage)),
    ...named('docker', dockerSection(view)),
    ...named('endpoints', endpointsSection(view)),
    linksSection(view),
  ];
};
