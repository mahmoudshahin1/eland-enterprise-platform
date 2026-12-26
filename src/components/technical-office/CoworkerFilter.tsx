import React from 'react';

/** Supervisor-only filter: show the requests held by one team member. */
export const CoworkerFilter: React.FC<{
  coworkers: Array<{ userId: string; name: string }>;
  value: string;
  onChange: (userId: string) => void;
}> = ({ coworkers, value, onChange }) => (
  <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
    Co-worker
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-9 rounded-field border border-slate-300 bg-white px-2 text-xs"
      aria-label="Co-worker"
    >
      <option value="">All team members</option>
      {coworkers.map((c) => (
        <option key={c.userId} value={c.userId}>
          {c.name}
        </option>
      ))}
    </select>
  </label>
);
