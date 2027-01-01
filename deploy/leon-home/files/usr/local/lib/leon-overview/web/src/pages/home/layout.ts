import type { HomeView } from '../../contracts/home.js';
import type { Session } from '../../contracts/session.js';
import { t } from '../../i18n/index.js';
import { emptyState } from '../../ui/empty.js';
import { type HomeContext } from './context.js';
import { piSection, servicesSection } from './hardware.js';
import { type NetworkActions, networkSection, tailscaleSection } from './network.js';
import { backupsSection, dockerSection, linksSection, tabletSection } from './other.js';
import { type PiHoleActions, piholeSection } from './pihole.js';
import { shortcutsSection } from './shortcuts.js';
import { internetSection, statusSection } from './status.js';
import { endpointsSection, macStorageSection, type StorageActions } from './storage.js';
import { tasksSection } from './tasks.js';

export interface HomeActions {
  pihole: PiHoleActions;
  network: NetworkActions;
  storage: StorageActions;
}

/** Order matters: status, then what is happening, what I can do, then the rest of the home. */
export function homeSections(view: HomeView, context: HomeContext, actions: HomeActions, features: Session['features']): Array<HTMLElement> {
  if (view.observedAt === null) {
    return [emptyState({ title: t('Preparing readings…'), detail: t('The first sample takes a few seconds.') }), linksSection(view)];
  }
  const tablet = tabletSection(view),
    docker = dockerSection(view),
    storage = macStorageSection(view, actions.storage),
    endpoints = endpointsSection(view),
    tasks = tasksSection(view),
    shortcuts = shortcutsSection(features);
  return [
    statusSection(view, context),
    ...(shortcuts ? [shortcuts] : []),
    ...(tasks ? [tasks] : []),
    internetSection(view, context),
    piholeSection(view, context, actions.pihole),
    piSection(view, context),
    servicesSection(view),
    networkSection(view, actions.network),
    tailscaleSection(view),
    ...(features.backups ? [backupsSection(view)] : []),
    ...(tablet ? [tablet] : []),
    ...(docker ? [docker] : []),
    ...(storage ? [storage] : []),
    ...(endpoints ? [endpoints] : []),
    linksSection(view),
  ];
}
