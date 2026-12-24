import React, { useMemo } from 'react';
import { WORDMARK_COLOURS, WORDMARK_LABEL, buildElsewedyHelalWordmark } from '../../domain/tds/elsewedyHelalWordmark';

/** The Elsewedy Helal wordmark as inline SVG; the same geometry the server PDF draws. */
export const ElsewedyHelalWordmark: React.FC<{ tone?: 'onDark' | 'onLight'; className?: string }> = ({ tone = 'onDark', className }) => {
  const mark = useMemo(() => buildElsewedyHelalWordmark(), []);
  const colours = WORDMARK_COLOURS[tone];
  return (
    <svg
      className={className}
      viewBox={`0 0 ${mark.width} ${mark.height}`}
      role="img"
      aria-label={WORDMARK_LABEL}
      data-wordmark="elsewedy-helal"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {mark.shapes.map((shape, index) =>
        shape.kind === 'stroke' ? (
          <path key={index} d={shape.d} stroke={colours[shape.tone]} strokeWidth={shape.width} />
        ) : (
          <circle
            key={index}
            cx={shape.cx}
            cy={shape.cy}
            r={shape.r}
            fill={shape.fill ? colours[shape.tone] : 'none'}
            stroke={shape.fill ? undefined : colours[shape.tone]}
            strokeWidth={shape.fill ? undefined : shape.width}
          />
        )
      )}
    </svg>
  );
};
