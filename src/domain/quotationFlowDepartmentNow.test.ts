import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { currentDepartmentCounter } from './quotationFlow';

const at = (iso: string) => new Date(iso);

/** The counter of the department the quotation is in now (Sales list column). 13 Dec 2026 is a Sunday. */
describe('department-now counter', () => {
  it('runs from creation while the quotation is with Sales and never sent', () => {
    const c = currentDepartmentCounter({ createdAt: '2026-12-13T06:00:00Z', events: [], now: at('2026-12-15T06:00:00Z') });
    assert.deepEqual(c, { department: 'SALES', workingDays: 2 });
  });

  it('starts again when the quotation reaches the next department, and leaves out hold', () => {
    const events = [
      { action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', createdAt: '2026-12-13T06:00:00Z' },
      { action: 'take', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', createdAt: '2026-12-14T06:00:00Z' },
      { action: 'hold', toStage: 'TECHNICAL_OFFICE', toStatus: 'ON_HOLD', createdAt: '2026-12-15T06:00:00Z' },
      { action: 'resume', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', createdAt: '2026-12-16T06:00:00Z' },
    ];
    const c = currentDepartmentCounter({ createdAt: '2026-12-10T06:00:00Z', events, now: at('2026-12-16T18:00:00Z') });
    // Sun→Tue (2 days) + Wed 06:00→18:00 (0.5); Tue→Wed was on hold.
    assert.deepEqual(c, { department: 'TECHNICAL_OFFICE', workingDays: 2.5 });
  });

  it('counts Costing from release, and Sales again from the return', () => {
    const released = [
      { action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', createdAt: '2026-12-13T06:00:00Z' },
      { action: 'release', toStage: 'COSTING', toStatus: 'RELEASED', createdAt: '2026-12-15T06:00:00Z' },
    ];
    assert.deepEqual(currentDepartmentCounter({ createdAt: '2026-12-13T06:00:00Z', events: released, now: at('2026-12-16T06:00:00Z') }), {
      department: 'COSTING',
      workingDays: 1,
    });
    const returned = [
      { action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', createdAt: '2026-12-13T06:00:00Z' },
      { action: 'return_to_sales', toStage: 'SALES', toStatus: 'RETURNED_TO_SALES', createdAt: '2026-12-16T06:00:00Z' },
      { action: 'new_version', toStage: 'SALES', toStatus: 'NOT_SENT', createdAt: '2026-12-16T12:00:00Z' },
    ];
    // Back with Sales since Wednesday 06:00; the new version keeps the same Sales stay.
    assert.deepEqual(currentDepartmentCounter({ createdAt: '2026-12-10T06:00:00Z', events: returned, now: at('2026-12-16T18:00:00Z') }), {
      department: 'SALES',
      workingDays: 0.5,
    });
  });

  it('has no department once the quotation is closed', () => {
    const events = [
      { action: 'send_to_technical_office', toStage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', createdAt: '2026-12-13T06:00:00Z' },
      { action: 'reject', toStage: 'CLOSED', toStatus: 'REJECTED', createdAt: '2026-12-14T06:00:00Z' },
    ];
    assert.deepEqual(currentDepartmentCounter({ createdAt: '2026-12-13T06:00:00Z', events, now: at('2026-12-16T06:00:00Z') }), {
      department: null,
      workingDays: 0,
    });
  });
});
