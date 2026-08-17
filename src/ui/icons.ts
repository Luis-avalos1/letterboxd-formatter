/**
 * Inline SVG icons.
 *
 * Stroke-based on a 16×16 grid, using `currentColor` so they inherit whatever
 * the surrounding button resolves its colour to — which, since the toolbar
 * styles itself from Letterboxd's own design tokens, means they recolour
 * correctly if the site ever reskins.
 *
 * These are built as DOM rather than assigned as `innerHTML`. The extension has
 * a hard rule of never using `innerHTML` anywhere, so that "does this path
 * sanitise?" is a question that simply never arises.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

const PATHS: Readonly<Record<string, readonly string[]>> = {
  // A two-bowl B.
  bold: ['M5.5 3h3.2a2.4 2.4 0 0 1 0 4.8H5.5z', 'M5.5 7.8h3.9a2.6 2.6 0 0 1 0 5.2H5.5z'],
  // Slanted stroke with top and bottom serifs.
  italic: ['M10.5 3h-3', 'M8.5 13h-3', 'M9.5 3l-3 10'],
  // Two interlocking chain links.
  link: [
    'M7.2 8.8a2.9 2.9 0 0 0 4.1 0l1.8-1.8a2.9 2.9 0 0 0-4.1-4.1l-.9.9',
    'M8.8 7.2a2.9 2.9 0 0 0-4.1 0L2.9 9a2.9 2.9 0 0 0 4.1 4.1l.9-.9',
  ],
  // Quote bar plus text lines.
  quote: ['M3.2 3v10', 'M6.4 4.2h6.4', 'M6.4 8h6.4', 'M6.4 11.8h4'],
  // Eye, for the preview toggle.
  preview: ['M1.5 8s2.4-4.2 6.5-4.2S14.5 8 14.5 8s-2.4 4.2-6.5 4.2S1.5 8 1.5 8z', 'M8 9.9A1.9 1.9 0 1 0 8 6.1a1.9 1.9 0 0 0 0 3.8z'],
  // Warning triangle, for the lint badge.
  warning: ['M8 2.5 14.5 13.5h-13z', 'M8 6.8v3', 'M8 11.6v.1'],
};

export type IconName = keyof typeof PATHS;

export function createIcon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  // Decorative: the accessible name lives on the button.
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  for (const d of PATHS[name] ?? []) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
