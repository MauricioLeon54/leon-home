const SVG = 'http://www.w3.org/2000/svg';

/** One column of a strip: from and to are 0 (bottom) to 1 (top); null leaves a gap. */
export interface StripBar {
  from: number;
  to: number;
  tone: 'quiet' | 'busy' | 'away';
}

/** Equal columns over time. Gaps stay empty: a missing reading is never drawn as a value. */
export function dayStrip(bars: ReadonlyArray<StripBar | null>, label: string, size: 'thin' | 'tall' = 'thin'): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [name, value] of Object.entries({ 'viewBox': `0 0 ${Math.max(1, bars.length)} 100`, 'preserveAspectRatio': 'none', 'class': `day-strip is-${size}`, 'role': 'img', 'aria-label': label }))
    svg.setAttribute(name, value);
  for (const [index, bar] of bars.entries()) {
    if (!bar) continue;
    const rect = document.createElementNS(SVG, 'rect'),
      height = Math.max(4, (bar.to - bar.from) * 100);
    for (const [name, value] of Object.entries({ class: `is-${bar.tone}`, x: index, y: Math.min(96, Math.max(0, 100 - bar.from * 100 - height)), width: 0.86, height }))
      rect.setAttribute(name, String(value));
    svg.append(rect);
  }
  return svg;
}
