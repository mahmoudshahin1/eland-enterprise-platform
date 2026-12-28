import React, { useState } from 'react';
import { Button, ErrorState, Field, Input, FormModal, Select } from '../../ui';

/** Why an opportunity was lost: the same dialog on the pipeline and on the opportunity. */
export function CrmLostDialog({ number, about, reasons, competitors, onClose, onConfirm }: {
  number: string;
  /** Under the title: what was lost and whose it was. */
  about?: string;
  reasons: string[];
  competitors: string[];
  onClose: () => void;
  /** Saves; what it throws is shown here and the dialog stays open. */
  onConfirm: (body: Record<string, unknown>) => Promise<void>;
}) {
  const [lost, setLost] = useState({ reason: reasons[0] || '', competitor: '', gap: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm({ stage: 'LOST', lossReason: lost.reason, lossNote: lost.note || undefined, competitor: lost.competitor || null, priceGapPct: lost.gap || null });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not mark it lost.');
      setBusy(false);
    }
  };

  return (
    <FormModal
      open
      onClose={onClose}
      title={<>{`Mark ${number} lost`}{about ? <span className="block font-normal text-muted">{about}</span> : null}</>}
      widthClassName="max-w-[720px]"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="tertiary" className="!text-error-600 hover:!bg-error-50" disabled={busy} onClick={() => void confirm()}>Confirm lost</Button>
        </>
      }
    >
      {error ? <ErrorState title={error} /> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Lost reason" required htmlFor="lost-reason"><Select id="lost-reason" value={lost.reason} onChange={(e) => setLost({ ...lost, reason: e.target.value })}>{reasons.map((r) => <option key={r}>{r}</option>)}</Select></Field>
        <Field label="Competitor" htmlFor="lost-competitor"><Select id="lost-competitor" value={lost.competitor} onChange={(e) => setLost({ ...lost, competitor: e.target.value })}><option value="">—</option>{competitors.map((c) => <option key={c}>{c}</option>)}</Select></Field>
        <Field label="Price gap %" htmlFor="lost-gap"><Input id="lost-gap" inputMode="decimal" value={lost.gap} onChange={(e) => setLost({ ...lost, gap: e.target.value })} /></Field>
      </div>
      <Field label="Note" htmlFor="lost-note"><Input id="lost-note" value={lost.note} onChange={(e) => setLost({ ...lost, note: e.target.value })} /></Field>
    </FormModal>
  );
}
