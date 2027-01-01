import { address, boolean, integer, list, nullable, record, string } from '../core/decode.js';

export const GOODNIGHT_MAX_TEXT = 300;
export const MAX_PEOPLE = 8;

/** A device that may count as someone being home. id is its address; hardware addresses stay on the Pi. */
export interface Person {
  id: string;
  name: string;
  isChosen: boolean;
  isHome: boolean;
}
/** Presence routines and away mode, run by the plug service on the Pi. */
export interface HomeRoutines {
  available: boolean; // false: the plug service is not answering
  arrive: boolean; // someone arrives after dark → plugs on
  leave: boolean; // everyone leaves → plugs off
  away: boolean; // varied evening lighting; ends when someone arrives
  people: Array<Person>;
}
export interface Goodnight {
  speaker: string | null; // announcement after the plugs are off; both null when there is none
  text: string | null;
}
export interface ShortcutKeyState {
  hasKey: boolean;
  createdAt: number | null;
  lastUsedAt: number | null;
}
/**
 * GET /api/v1/routines (lab panel only). POST /api/v1/routines/goodnight runs it;
 * /api/v1/routines/goodnight/settings {speaker, text}; /api/v1/routines/home {people: [id], arrive, leave, away};
 * /api/v1/shortcuts/key → {key} shown once; /api/v1/shortcuts/key/revoke.
 * A Shortcut calls POST /api/v1/shortcuts/run with Authorization: Bearer KEY.
 */
export interface RoutinesView {
  shortcuts: ShortcutKeyState;
  goodnight: Goodnight;
  home: HomeRoutines;
}

const epoch = (value: unknown): number => integer(value, 1, 4_102_444_800);

export function parseRoutines(value: unknown): RoutinesView {
  const root = record(value),
    shortcuts = record(root.shortcuts),
    goodnight = record(root.goodnight),
    home = record(root.home);
  return {
    shortcuts: { hasKey: boolean(shortcuts.hasKey), createdAt: nullable(shortcuts.createdAt, epoch), lastUsedAt: nullable(shortcuts.lastUsedAt, epoch) },
    goodnight: { speaker: nullable(goodnight.speaker, item => string(item, 64)), text: nullable(goodnight.text, item => string(item, GOODNIGHT_MAX_TEXT)) },
    home: {
      available: boolean(home.available),
      arrive: boolean(home.arrive),
      leave: boolean(home.leave),
      away: boolean(home.away),
      people: list(home.people, 40).map(item => {
        const person = record(item);
        return { id: address(person.id), name: string(person.name, 64), isChosen: boolean(person.isChosen), isHome: boolean(person.isHome) };
      }),
    },
  };
}
