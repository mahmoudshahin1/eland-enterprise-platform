import React, { useMemo } from 'react';
import A3 from './engine';

/** Number of cores and armouring read from a cable description such as "Cu / XLPE / SWA / PVC 0.6/1 kV 4X70 mm2". */
export function cableShape(description: string | null | undefined): { n: number; armour: boolean } {
  const text = String(description ?? '');
  const cores = text.match(/(?<![\d./])(\d{1,2})\s*[xX×]\s*\d/);
  return { n: Math.min(Math.max(Number(cores?.[1] ?? 1), 1), 5), armour: /\b(SWA|AWA|STA|ATA|armou?red)\b/i.test(text) };
}

/** The design's drawing of a cable cut open: its cores, and the steel wires when it is armoured. */
export const CableArt: React.FC<{ description?: string | null; className?: string; label?: string }> = ({ description, className = '', label }) => {
  const { n, armour } = cableShape(description);
  // The markup is generated here from two numbers; no text of the user goes into it.
  const svg = useMemo(() => A3.svg('cable', { n, armour }) as string, [n, armour]);
  return (
    <span
      className={`inline-block shrink-0 [&>svg]:block [&>svg]:h-full [&>svg]:w-full ${className}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
};
