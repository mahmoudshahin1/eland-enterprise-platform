import React from 'react';

/** The line icons of the approved design (shape A), path for path. The menus use them, so they look the same as drawn. */
const PATHS = {
  home: 'M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5',
  inbox: 'M4 4h16v16H4zM4 14h5l1 2h4l1-2h5',
  data: 'M12 9c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  cable: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 11a2.6 2.6 0 100-5.2 2.6 2.6 0 000 5.2zM8.3 17a2.6 2.6 0 100-5.2 2.6 2.6 0 000 5.2zM15.7 17a2.6 2.6 0 100-5.2 2.6 2.6 0 000 5.2z',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  folder: 'M3 6h6l2 2h10v11H3z',
  edit: 'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4',
  doc: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  plus: 'M12 5v14M5 12h14',
  team: 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2 20c0-4 3-6 7-6s7 2 7 6M16 4.5a3.5 3.5 0 010 6.5M18 14.5c2.5.7 4 2.5 4 5.5',
  desk: 'M4 14v-2a8 8 0 0116 0v2M4 13h3v6H5.5A1.5 1.5 0 014 17.5zM20 13h-3v6h1.5a1.5 1.5 0 001.5-1.5zM18 19c0 1.5-2 2.5-5 2.5',
  cart: 'M3 4h3l2.5 11h9L20 7H7M9 20a1 1 0 100-.1M17 20a1 1 0 100-.1',
  release: 'M6 5h12v16H6zM9 3h6v4H9zM9 14l2.2 2.2L15.5 12',
  bag: 'M5 8h14l1 13H4zM8.5 11V7a3.5 3.5 0 017 0v4',
  plan: 'M4 6h16v15H4zM4 11h16M8 3v5M16 3v5M8 15.5h5',
  truck: 'M2 6h12v11H2zM14 10h4l4 4v3h-8M6 20a2 2 0 100-4 2 2 0 000 4zM18 20a2 2 0 100-4 2 2 0 000 4z',
  log: 'M5 4h14v16H5zM9 8h6M9 12h6M9 16h3',
  coin: 'M12 21a9 9 0 100-18 9 9 0 000 18zM14.5 9c-1-1.5-5-1.5-5 .7 0 2.6 5 1.5 5 4.3 0 2.2-4 2.2-5.2.5M12 6v12',
  panel: 'M4 5h16v14H4zM9 5v14M13 10l2 2-2 2',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4.5 3.5-7 8-7s8 2.5 8 7',
  out: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  help: 'M12 21a9 9 0 100-18 9 9 0 000 18zM9.5 9.5a2.5 2.5 0 115 0c0 1.7-2.5 2-2.5 4M12 17v.1',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l5 5',
  refresh: 'M20 11a8 8 0 10-2 6M20 5v6h-6',
} as const;

export type NavIconName = keyof typeof PATHS;

export const NavIcon: React.FC<{ name: NavIconName; className?: string }> = ({ name, className }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);
