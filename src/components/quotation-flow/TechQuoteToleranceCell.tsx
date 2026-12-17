import React from 'react';
import type { TechnicalLine } from '../../services/quotationFlowApiService';
import { LineToleranceCell } from '../inquiry-quotation/LineToleranceCell';
import { lineTolerance } from './TechQuoteHelpers';

/**
 * The line's + / − tolerance, the same cell the Eland Cables & Requirements table uses. A line nobody
 * set shows 1 % (what its drums use); emptying both boxes goes back to that.
 */
export const TechQuoteToleranceCell: React.FC<{
  line: TechnicalLine;
  editable: boolean;
  onSave: (line: TechnicalLine, plusPercent: number | null, minusPercent: number | null) => Promise<void>;
}> = ({ line, editable, onSave }) => {
  const tolerance = lineTolerance(line);
  return (
    <LineToleranceCell
      line={{
        id: line.id,
        lineNumber: line.lineNumber,
        cableTolerancePercent: tolerance.plusPercent,
        configurationPayload: { cableToleranceNegativePercent: tolerance.minusPercent },
      }}
      editable={editable}
      onCommit={(plus, minus) => onSave(line, plus, minus)}
    />
  );
};
