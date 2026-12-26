import React, { useState } from 'react';
import { Card } from '../ui/Card';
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
    <Card title="New design" subtitle="Choose whether the dashboards use the new look. It changes how the pages look, never what you can do." data-testid="new-design-switch">
      {loading && <p className="text-[13px] text-muted">Loading…</p>}
      {!loading && !state && <p className="text-[13px] text-muted">The switch is not available right now.</p>}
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
              className={`min-h-[34px] rounded-btn border px-3 py-1 text-[13px] font-semibold ${current === value ? 'border-brand-500 bg-tint text-brand-500' : 'border-line-strong bg-white text-muted hover:text-brand-500'}`}
              data-testid={`new-design-${value}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {state && <p className="mt-2 text-[13px] text-muted" data-testid="new-design-now">The new design is {state.enabled ? 'on' : 'off'} for you now.</p>}
      {saved && <p className="mt-1 text-[13px] font-semibold text-success-500">Saved.</p>}
      {error && <p className="mt-1 text-[13px] font-semibold text-error-600" role="alert">{error}</p>}
    </Card>
  );
};
