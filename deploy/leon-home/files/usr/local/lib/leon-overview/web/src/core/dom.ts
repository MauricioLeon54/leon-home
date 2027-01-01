/** Typed element builder. Text is always assigned as text; data never becomes markup. */
export type Child = Node | string | null | undefined | false;
export interface Props {
  className?: string;
  text?: string;
  attrs?: Readonly<Record<string, string>>;
  dataset?: Readonly<Record<string, string>>;
  on?: { readonly [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void };
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, children: ReadonlyArray<Child> = []): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (props.className !== undefined && props.className !== '') element.className = props.className;
  if (props.text !== undefined) element.textContent = props.text;
  for (const [name, value] of Object.entries(props.attrs ?? {})) element.setAttribute(name, value);
  for (const [name, value] of Object.entries(props.dataset ?? {})) element.dataset[name] = value;
  if (props.on) for (const type of eventNames(props.on)) bindEvent(element, props.on, type);
  append(element, children);
  return element;
}

export function append(parent: Element, children: ReadonlyArray<Child>): void {
  for (const child of children) if (child !== null && child !== undefined && child !== false) parent.append(child);
}

const SVG = 'http://www.w3.org/2000/svg';
/** A single-path 24×24 stroke icon; path data comes from code constants only. */
export function icon(path: string, className = 'icon'): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);
  const shape = document.createElementNS(SVG, 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}

export const ICONS = {
  home: 'M3 11 12 4l9 7v9h-6v-6H9v6H3z',
  network: 'M12 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM5 15a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm14 0a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM12 9v3m0 0-5 4m5-4 5 4',
  storage: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  settings:
    'M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm7.4 4.5 1.6 1.2-2 3.4-1.9-.7a7 7 0 0 1-1.6.9L15 20h-4l-.5-1.7a7 7 0 0 1-1.6-.9l-1.9.7-2-3.4 1.6-1.2a7 7 0 0 1 0-1.8L5 10.5l2-3.4 1.9.7a7 7 0 0 1 1.6-.9L11 5h4l.5 1.9a7 7 0 0 1 1.6.9l1.9-.7 2 3.4-1.6 1.2a7 7 0 0 1 0 1.8z',
  back: 'M15 5l-7 7 7 7',
  chevron: 'M9 5l7 7-7 7',
  plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
  moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.500z',
  speaker: 'M7 3h10v18H7zM12 7h.01M12 12a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z',
  film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9.500h4M4 14.500h4M16 9.500h4M16 14.500h4',
  play: 'M8 5.500v13l10.500-6.500z',
  chart: 'M4 19V5M4 19h16M8 15l4-5 3 3 5-6',
  tablet: 'M6 3h12v18H6zM11 18h2',
  laptop: 'M5 5h14v10H5zM2.5 19h19',
  link: 'M4 12h16M14 6l6 6-6 6',
  folder: 'M3 6h6l2 2h10v11H3z',
  board: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3',
  shield: 'M12 3l7 3v5c0 4.6-2.9 8.3-7 10-4.1-1.7-7-5.4-7-10V6z',
  bell: 'M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4',
  backup: 'M4 12a8 8 0 1 0 2.5-5.800L4 8.500M4 4v4.500h4.500M12 8v4l3 2',
  ports: 'M4 5h16v14H4zM8 19v-5h8v5M9 9h.01M12 9h.01M15 9h.01',
  automation: 'M13 3L5 13.500h6L10 21l9-11h-6.500z',
  update: 'M12 4v11M7.5 10.500L12 15l4.5-4.500M5 20h14',
  info: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 11v5M12 8h.01',
  console: 'M4 5h16v14H4zM8 10l3 2.500L8 15M13 15h3',
} as const;

/** Reconcile read-only views. Callers rebuild interactive controls when local state changes. */
export function patchChildren(parent: Element, children: ReadonlyArray<Child>): void {
  const next = children.filter((child): child is Node | string => child !== null && child !== undefined && child !== false);
  for (const [index, child] of next.entries()) {
    const node = typeof child === 'string' ? document.createTextNode(child) : child;
    const current = parent.childNodes[index];
    if (!current) parent.append(node);
    else if (current instanceof Element && node instanceof Element && sameViewNode(current, node)) {
      patchAttributes(current, node);
      patchChildren(current, [...node.childNodes]);
    } else if (current.nodeType === Node.TEXT_NODE && node.nodeType === Node.TEXT_NODE) {
      if (current.textContent !== node.textContent) current.textContent = node.textContent;
    } else current.replaceWith(node);
  }
  while (parent.childNodes.length > next.length) parent.lastChild?.remove();
}
function patchAttributes(current: Element, next: Element): void {
  for (const name of current.getAttributeNames()) if (!next.hasAttribute(name)) current.removeAttribute(name);
  for (const name of next.getAttributeNames()) {
    const value = next.getAttribute(name);
    if (value !== null && current.getAttribute(name) !== value) current.setAttribute(name, value);
  }
}

function eventNames(events: NonNullable<Props['on']>): Array<keyof HTMLElementEventMap> {
  return Object.keys(events).filter((key): key is keyof HTMLElementEventMap => Object.hasOwn(events, key));
}
function bindEvent<K extends keyof HTMLElementEventMap>(element: HTMLElement, events: NonNullable<Props['on']>, type: K): void {
  const listener = events[type];
  if (listener) element.addEventListener(type, listener);
}

function sameViewNode(current: Element, next: Element): boolean {
  return current.tagName === next.tagName && current.getAttribute('data-focus-key') === next.getAttribute('data-focus-key') && current.classList.item(0) === next.classList.item(0);
}
