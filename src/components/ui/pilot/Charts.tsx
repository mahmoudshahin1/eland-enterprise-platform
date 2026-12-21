import React from 'react';

/** R13-2 (D9): a small inline area/line trend, no chart library — plain SVG, values only (no axes, no legend). */
export const AreaTrend: React.FC<{ values: number[]; width?: number; height?: number }> = ({ values, width = 160, height = 40 }) => {
  if (values.length < 2) return <svg width={width} height={height} aria-hidden="true" />;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const step = width / (values.length - 1);
  const points = values.map((v, i) => [i * step, height - ((v - min) / span) * height] as const);
  const line = points.map(([x, y]) => `${x},${y}`).join(' ');
  const area = `0,${height} ${line} ${width},${height}`;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="trend">
      <polygon points={area} fill="var(--pilot-accent-tint)" />
      <polyline points={line} fill="none" stroke="var(--pilot-accent)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};

/** A ring gauge for one share of a whole (0–100), with the percentage in the middle. */
export const RingGauge: React.FC<{ percent: number; size?: number; label?: string }> = ({ percent, size = 72, label }) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const r = size / 2 - 6;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  return (
    <div className="inline-flex flex-col items-center" style={{ width: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label || `${clamped}%`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--pilot-border)" strokeWidth={6} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--pilot-accent)"
          strokeWidth={6}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
        <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" fontSize={size * 0.22} fontWeight={700} fill="var(--pilot-fg)">
          {Math.round(clamped)}%
        </text>
      </svg>
      {label && (
        <span className="text-[12px] mt-1" style={{ color: 'var(--pilot-fg-subtle)' }}>
          {label}
        </span>
      )}
    </div>
  );
};

export interface DonutSlice {
  label: string;
  value: number;
  /** One of the five status tones; drawn with the matching CSS variable, never a literal color. */
  tone?: 'accent' | 'success' | 'warning' | 'critical' | 'neutral';
}

const TONE_VAR: Record<NonNullable<DonutSlice['tone']>, string> = {
  accent: 'var(--pilot-accent)',
  success: 'var(--pilot-success)',
  warning: 'var(--pilot-warning)',
  critical: 'var(--pilot-critical)',
  neutral: 'var(--pilot-border)',
};

/** A donut split across a few slices (status tones only — never an arbitrary color per slice). */
export const Donut: React.FC<{ slices: DonutSlice[]; size?: number }> = ({ slices, size = 96 }) => {
  const total = slices.reduce((n, s) => n + s.value, 0) || 1;
  const r = size / 2 - 8;
  const c = 2 * Math.PI * r;
  let offsetSoFar = 0;
  return (
    <div className="inline-flex items-center gap-3">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="breakdown">
        {slices.map((s, i) => {
          const frac = s.value / total;
          const dash = frac * c;
          const el = (
            <circle
              key={i}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={TONE_VAR[s.tone || 'accent']}
              strokeWidth={10}
              strokeDasharray={`${dash} ${c - dash}`}
              strokeDashoffset={-offsetSoFar}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            />
          );
          offsetSoFar += dash;
          return el;
        })}
      </svg>
      <ul className="text-[12px] space-y-1">
        {slices.map((s, i) => (
          <li key={i} className="flex items-center gap-1.5">
            <span className="inline-block w-2 h-2 rounded-full" style={{ background: TONE_VAR[s.tone || 'accent'] }} />
            <span style={{ color: 'var(--pilot-fg-subtle)' }}>{s.label}</span>
            <span className="font-semibold">{s.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};
