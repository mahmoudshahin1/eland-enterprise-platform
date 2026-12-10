/**
 * Technical Data Sheet palette (deep navy / blue bands, orange accents, shaded spec tables).
 * One set of tokens feeds the HTML sheet, the SVG diagrams and the server PDF, so the preview and
 * the downloaded file use identical colours. Values follow the OneFlow datasheet scheme.
 */
export const TDS_PALETTE = {
  navy: '#0d2b63',
  navyDeep: '#13294b',
  blue: '#0c3a8c',
  blueBright: '#1c76c2',
  accent: '#e26a1b',
  accentLight: '#f08a24',
  draftRed: '#c0282d',
  panel: '#d3deea',
  rowShade: '#f4f6fa',
  rule: '#d7dee7',
  text: '#15191d',
  muted: '#4b6079',
  ok: '#2a9d57',
  white: '#ffffff',
} as const;

export type TdsPaletteKey = keyof typeof TDS_PALETTE;

export const TDS_SHEATH_SWATCH: Record<string, string> = {
  Black: '#15181b',
  Red: '#a52a2a',
  Blue: '#1f4e9a',
  Orange: '#d2702c',
  White: '#eeeeea',
  Grey: '#7c838a',
  Yellow: '#d7b72b',
};

/** 24x24 icon outlines shared by the HTML footer icons and the PDF. */
export const TDS_ICON_PATHS = {
  temperature: ['M10 14.5V5a2 2 0 1 1 4 0v9.5a4 4 0 1 1-4 0Z', 'M12 9v7'],
  flame: ['M12 2c1 3.5-1.5 5-1.5 7.5 0 1 .5 1.7 1.2 2.2C10 11.7 8 10 8 7.5 5.5 10 5 13 5 15a7 7 0 0 0 14 0c0-4.5-4-6.5-7-13Z'],
  bend: ['M4 20c0-8 4-12 13-12', 'M13 3l5 5-5 5'],
} as const;
