/**
 * Where a quotation, an order or a case stands, as one colour of its row (docs/design/SHAPE_A.md).
 * Red is late and nothing else, teal is returned, amber is close to the limit.
 */
export type RowTone = 'late' | 'returned' | 'near' | 'warn' | 'hot' | 'ok' | 'info' | 'bad' | 'none';

export interface RowState {
  late?: boolean;
  returned?: boolean;
  /** Close to the limit, or urgent waiting time. */
  nearLimit?: boolean;
  /** Rejected, failed or blocked. */
  stopped?: boolean;
  /** On hold, or something is missing. */
  waiting?: boolean;
  urgent?: boolean;
  /** Finished, approved, issued. */
  done?: boolean;
  /** With a department and moving. */
  active?: boolean;
}

/** The strongest state decides, in this order. */
export function rowTone(state: RowState): RowTone {
  if (state.late) return 'late';
  if (state.returned) return 'returned';
  if (state.stopped) return 'bad';
  if (state.nearLimit) return 'near';
  if (state.waiting) return 'warn';
  if (state.urgent) return 'hot';
  if (state.done) return 'ok';
  if (state.active) return 'info';
  return 'none';
}
