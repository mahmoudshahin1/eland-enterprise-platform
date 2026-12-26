import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatInquiryDrumScheduleExpression,
} from './inquiryDrumLineSummary';

describe('inquiryDrumLineSummary', () => {
  it('formats a drum schedule as drums times length per drum code', () => {
    assert.equal(
      formatInquiryDrumScheduleExpression({
        drumSchedule: {
          cableTolerancePercent: 1,
          rows: [
            { drumCode: 'EWD2600-K26', noOfDrums: 1, cuttingLengthM: 1000, drumTolerancePercent: 5 },
            { drumCode: 'EWD2200-39', noOfDrums: 2, cuttingLengthM: 800, drumTolerancePercent: 5 },
          ],
        },
      }),
      '1 × 1,000m (EWD2600-K26) + 2 × 800m (EWD2200-39)'
    );
  });
});
