import React, { useState } from 'react';
import { Palette } from 'lucide-react';
import { useUiPilotR13 } from '../ui/pilot/useUiPilotR13';

type Choice = 'on' | 'off' | 'default';
const toMine = (c: Choice): boolean | null => (c === 'on' ? true : c === 'off' ? false : null);
const choiceOf = (mine: boolean | null | undefined): Choice => (mine === true ? 'on' : mine === false ? 'off' : 'default');

/** R13-12: every internal user's own "New design" switch: on, off, or follow the Admin default. */
export const NewDesignSwitch: React.FC = () => {
  const { state, loading, setMine } = useUiPilotR13();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const pick = async (choice: Choice) => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await setMine(toMine(choice));
      setSaved(true);
    } catch {
      setError('Your choice could not be saved. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const current = choiceOf(state?.mine);
  const options: Array<[Choice, string]> = [
    ['default', `Follow the default (${state?.default ? 'on' : 'off'})`],
    ['on', 'On'],
    ['off', 'Off'],
  ];
  return (
    <div className="bg-white rounded-none border border-slate-200 shadow-sm p-6 sm:p-8" data-testid="new-design-switch">
      <div className="flex items-center gap-2 mb-2">
        <Palette className="h-4 w-4 text-accent-600" />
        <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-500">New design</h2>
      </div>
      <p className="mb-3 text-xs text-slate-600">Choose whether the dashboards use the new look. It changes how the pages look, never what you can do.</p>
      {loading && <p className="text-xs text-slate-500">Loading…</p>}
      {!loading && !state && <p className="text-xs text-slate-500">The switch is not available right now.</p>}
      {state && (
        <div role="radiogroup" aria-label="New design" className="flex flex-wrap gap-2">
          {options.map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={current === value}
              disabled={busy}
              onClick={() => void pick(value)}
              className={`px-3 py-1.5 text-xs font-bold border ${current === value ? 'bg-[#0050a2] text-white border-[#0050a2]' : 'bg-white text-[#0050a2] border-slate-300'}`}
              data-testid={`new-design-${value}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {state && <p className="mt-2 text-xs text-slate-500" data-testid="new-design-now">The new design is {state.enabled ? 'on' : 'off'} for you now.</p>}
      {saved && <p className="mt-1 text-xs font-semibold text-emerald-700">Saved.</p>}
      {error && <p className="mt-1 text-xs font-semibold text-red-600" role="alert">{error}</p>}
    </div>
  );
};
