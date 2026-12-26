/** How a cable of a quotation stands beside the Cable Master, in the words every department reads. */
export type CableMarkState = 'NOT_IN_MASTER' | 'NEW_BOM_WAITING' | 'RETURNED' | 'DESIGN_CHANGED';

export interface CableMark {
  lineId: string;
  lineNumber: number;
  materialNumber: string;
  state: CableMarkState;
}

export const CABLE_MARK_TEXT: Readonly<Record<CableMarkState, { tone: 'warning' | 'error'; label: string; about: string }>> = {
  NOT_IN_MASTER: { tone: 'warning', label: 'Not in master yet', about: 'The quotation and the order go on. The Technical Office adds it later.' },
  NEW_BOM_WAITING: { tone: 'warning', label: 'New design, not in master yet', about: 'The quotation and the order go on with the uploaded design.' },
  RETURNED: { tone: 'error', label: 'Returned to the engineer', about: 'It was not taken into the Cable Master. The quotation keeps it.' },
  DESIGN_CHANGED: { tone: 'error', label: 'The cable’s design changed after pricing', about: 'The price did not change. Price it again if needed.' },
};
