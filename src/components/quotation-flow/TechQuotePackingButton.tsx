import React from 'react';
import { Package } from 'lucide-react';
import type { TechnicalLine } from '../../services/quotationFlowApiService';
import { packingIsOn, packingSummary } from './techQuotePackingModel';

/** R13-7A: the Packing button of one cable (in its Actions cell). Off at the start; pressing it turns the packing on or off. */
export const TechQuotePackingButton: React.FC<{ line: TechnicalLine; disabled: boolean; onToggle: () => void }> = ({ line, disabled, onToggle }) => {
  const on = packingIsOn(line.packing);
  return (
    <button
      type="button"
      className={`eq-btn2 ${on ? 'border-brand-500 text-brand-500' : ''}`}
      aria-pressed={on}
      aria-label={`Packing of line ${line.lineNumber}: ${packingSummary(line.packing)}`}
      title={on ? 'Packing is on for this cable. Press to turn it off.' : 'Turn on the packing of this cable (spools, coils and pallets by the packing rules).'}
      disabled={disabled}
      onClick={onToggle}
      data-testid="techquote-packing-toggle"
    >
      <Package className="h-4 w-4" aria-hidden /> Packing: {on ? 'On' : 'Off'}
    </button>
  );
};
