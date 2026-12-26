import React from 'react';

/**
 * The realistic pictures of the managers' dashboards (public/brand/pictures). They stand beside a key figure or a card
 * title on a dashboard only; everywhere else an icon is a line icon from lucide-react. Decorative: the words beside a
 * picture always say what it means.
 */
export const PICTURES = [
  'back', 'bell', 'block', 'box', 'cable', 'calc', 'chart', 'chat', 'coin', 'data', 'doc', 'done', 'edit', 'folder', 'help',
  'late', 'lock', 'near', 'parcel', 'pie', 'refresh', 'send', 'team', 'user', 'wait', 'warn', 'x',
] as const;
export type PictureName = (typeof PICTURES)[number];

export const Picture: React.FC<{ name: PictureName; size?: number; className?: string }> = ({ name, size = 42, className = '' }) => (
  <img src={`/brand/pictures/icon-${name}.webp`} alt="" width={size} height={size} draggable={false} className={`eq-picture ${className}`.trim()} style={{ width: size }} />
);
