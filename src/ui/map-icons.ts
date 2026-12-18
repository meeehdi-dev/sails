/**
 * City icons: 24x24 outline paths (stroke 2, round caps/joins), vendored inline.
 * Tabler Icons (MIT, © Paweł Kuna) https://tabler.io/icons and Lucide (ISC, © Lucide Contributors) https://lucide.dev
 */
import type { ThemeId } from '../world/themes.ts';

// Record: a new theme fails typecheck until it has an icon.
export const ICON_PATHS: Record<ThemeId, string> = {
  // tabler torii
  sakura: 'M4 4q8 2 16 0M4 8h16m-8-3v3m6-3.5V20M6 4.5V20',
  // tabler beach
  puerto:
    'M17.553 16.75a7.5 7.5 0 0 0-10.606 0M18 3.804A6 6 0 0 0 9.804 6l10.392 6A6 6 0 0 0 18 3.804' +
    'M16.732 10C18.39 7.13 18.957 4.356 18 3.804S14.925 5.13 13.268 8M15 9l-3 5.196M3 19.25A2.4 2.4 0 0 1 4 19a2.4 2.4 0 0 1 2 1a2.4 2.4 0 0 0 2 1a2.4 2.4 0 0 0 2-1a2.4 2.4 0 0 1 2-1a2.4 2.4 0 0 1 2 1a2.4 2.4 0 0 0 2 1a2.4 2.4 0 0 0 2-1a2.4 2.4 0 0 1 2-1a2.4 2.4 0 0 1 1 .25',
  // tabler building-castle
  celtic:
    'M15 19v-2a3 3 0 0 0-6 0v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5h4v3h3V5h4v3h3V5h4v14a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1M3 11h18',
  // tabler building-church
  fjord: 'M3 21h18m-11 0v-4a2 2 0 0 1 4 0v4M10 5h4m-2-2v5M6 21v-7m-2 2l8-8l8 8m-2-2v7',
  // tabler building-mosque
  qasr: 'M3 21h7v-2a2 2 0 1 1 4 0v2h7M4 21V11m16 10V11M4 16h3v-3h10v3h3m-3-3a5 5 0 0 0-10 0m14-2.5c0-.329-.077-.653-.224-.947L20 8l-.776 1.553A2.1 2.1 0 0 0 19 10.5a.5.5 0 0 0 .5.5h1a.5.5 0 0 0 .5-.5m-16 0c0-.329-.077-.653-.224-.947L4 8l-.776 1.553A2.1 2.1 0 0 0 3 10.5a.5.5 0 0 0 .5.5h1a.5.5 0 0 0 .5-.5M12 2a2 2 0 1 0 2 2m-2 2v2',
  // tabler building-skyscraper
  neon: 'M3 21h18M5 21V7l8-4v18m6 0V11l-6-4M9 9v.01M9 12v.01M9 15v.01M9 18v.01',
  // tabler windmill
  kyklades:
    'M12 12c2.76 0 5-2.01 5-4.5S14.76 3 12 3zm0 0c0 2.76 2.01 5 4.5 5s4.5-2.24 4.5-5zm0 0c-2.76 0-5 2.01-5 4.5S9.24 21 12 21zm0 0c0-2.76-2.01-5-4.5-5S3 9.24 3 12z',
  // lucide tree-palm
  motu:
    'M13 8c0-2.76-2.46-5-5.5-5S2 5.24 2 8h2l1-1l1 1h4m3-.86A5.82 5.82 0 0 1 16.5 6c3.04 0 5.5 2.24 5.5 5h-3l-1-1l-1 1h-3' +
    'M5.89 9.71c-2.15 2.15-2.3 5.47-.35 7.43l4.24-4.25l.7-.7l.71-.71l2.12-2.12c-1.95-1.96-5.27-1.8-7.42.35' +
    'M11 15.5c.5 2.5-.17 4.5-1 6.5h4c2-5.5-.5-12-1-14',
  // tabler building-factory-2
  cogworth:
    'M3 21h18M5 21V9l5 4V9l5 4h4' +
    'M19 21v-8l-1.436-9.574A.5.5 0 0 0 17.069 3h-1.145a.5.5 0 0 0-.494.418L14 12m-5 5h1m4 0h1',
  // tabler building-bridge-2
  lagoon:
    'M6 7h12a2 2 0 0 1 2 2v9a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1v-2a4 4 0 0 0-8 0v2a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V9a2 2 0 0 1 2-2',
  // tabler building-fortress
  sahel:
    'M7 21h1a1 1 0 0 0 1-1v-1a3 3 0 0 1 6 0m3 2h1a1 1 0 0 0 1-1V5l-3-2l-3 2v6h-4V5L7 3L4 5v15a1 1 0 0 0 1 1h2m8-2v1a1 1 0 0 0 1 1h2M7 7v.01M7 10v.01M7 13v.01M17 7v.01M17 10v.01M17 13v.01',
  // tabler mushroom
  mossbottom:
    'M20 11.1C20 6.626 16.418 3 12 3s-8 3.626-8 8.1a.9.9 0 0 0 .9.9h14.2a.9.9 0 0 0 .9-.9M10 12v7a2 2 0 1 0 4 0v-7',
};

export const ICONS = Object.fromEntries(Object.entries(ICON_PATHS).map(([k, d]) => [k, new Path2D(d)])) as Record<
  ThemeId,
  Path2D
>;

/** Chart symbols (24x24, same stroke style): the legend draws these as SVG, the canvas as Path2D. */
export const CHART_PATHS = {
  // tabler-style lighthouse: tapered tower, gallery, lamp room
  lighthouse: 'M9 21l1.2-12h3.6L15 21M7 21h10M9.6 9V6.5h4.8V9M12 6.5V4M8.5 6.5h7M10.5 14h3M10 17.5h4',
  // hand-drawn lantern: ring, cap, glass body, base, flame
  lantern:
    'M10 5a2 2 0 0 1 4 0M8.5 8h7l-1-3h-5zM8.5 8L7.5 17h9l-1-9M7 17h10v2.5H7zM12 10.5c1.2 1.2 1.2 3 0 4.2c-1.2-1.2-1.2-3 0-4.2',
  // lucide star
  star: 'M12 3l2.7 5.6l6.1.9l-4.4 4.3l1 6.1L12 17l-5.4 2.9l1-6.1L3.2 9.5l6.1-.9z',
} as const;

export const CHARTS = Object.fromEntries(Object.entries(CHART_PATHS).map(([k, d]) => [k, new Path2D(d)])) as Record<
  keyof typeof CHART_PATHS,
  Path2D
>;
