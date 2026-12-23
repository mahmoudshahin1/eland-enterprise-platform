import React from 'react';

/** What the card needs of one proposed cable (the server's candidate; the intake and the Technical Office proposals send the same shape). */
export interface ProposedCableView {
  id: string;
  materialNumber: string | null;
  reference?: string | null;
  description: string;
  exactMaterialNumber: boolean;
  parameterScore: number;
  textSimilarity: number;
  differences: ReadonlyArray<{ label: string; requested: string; candidate: string }>;
  unknown: readonly string[];
  materialNumberConflict: boolean;
}

/**
 * One proposed cable with its three separate figures (R13-9): "Material number match 100%" only when the item names the cable's number,
 * the parameter score (the library weights) and the text similarity (its own figure, not part of the score), what differs and what the
 * cable does not state. Nothing is chosen until the button is pressed: Use this, or Chosen: clear.
 */
export const ProposedCableCard: React.FC<{
  c: ProposedCableView;
  forLabel: string;
  chosen?: boolean;
  disabled?: boolean;
  onUse?: () => void;
  onClear?: () => void;
}> = ({ c, forLabel, chosen = false, disabled = false, onUse, onClear }) => (
  <div className={`border p-2 ${chosen ? 'border-[#0050a2] bg-[#eef4fa]' : 'border-[#ccdcec]'}`} data-testid="proposed-cable" data-material={c.materialNumber ?? ''}>
    <div className="font-semibold">
      {c.materialNumber ?? c.reference ?? c.id}
      <span className="ml-2 font-normal text-slate-700">{c.description}</span>
    </div>
    <div className="mt-1 flex flex-wrap gap-1 text-[11px] tabular-nums">
      {c.exactMaterialNumber && <span className="bg-[#0050a2] px-1.5 py-0.5 font-semibold text-white" data-testid="proposed-exact">Material number match 100%</span>}
      <span className="bg-[#eef4fa] px-1.5 py-0.5" title="The share of the stated parameters this cable meets (the library weights)" data-testid="proposed-parameters">
        Parameters {c.parameterScore}%
      </span>
      <span className="bg-[#eef4fa] px-1.5 py-0.5" title="How alike the two descriptions read; not part of the parameter score" data-testid="proposed-text">
        Text {c.textSimilarity}%
      </span>
    </div>
    {c.materialNumberConflict && <div className="mt-1 text-xs text-[#b3361f]">The material number is named, but the description states something else for the core. Check it.</div>}
    {c.differences.length > 0 && <div className="mt-1 text-xs text-[#b3361f]">Differs: {c.differences.map((d) => `${d.label} ${d.requested} vs ${d.candidate}`).join('; ')}</div>}
    {c.unknown.length > 0 && <div className="mt-0.5 text-xs text-slate-600">Not stated by this cable: {c.unknown.join(', ')}</div>}
    {(onUse || onClear) && (
      <div className="mt-1.5 flex gap-2">
        {chosen ? (
          <button type="button" className="eq-btn3 text-[12px]" aria-pressed="true" aria-label={`Clear the cable for ${forLabel}`} onClick={onClear}>
            Chosen: clear
          </button>
        ) : (
          <button type="button" className="eq-btn3 text-[12px]" disabled={disabled} aria-label={`Use ${c.materialNumber ?? c.id} for ${forLabel}`} onClick={onUse}>
            Use this
          </button>
        )}
      </div>
    )}
  </div>
);
