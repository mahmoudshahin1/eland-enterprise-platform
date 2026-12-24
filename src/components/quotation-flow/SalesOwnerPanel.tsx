import React, { useEffect, useState } from 'react';
import { flowErrorMessage, quotationFlowApi, type QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { listSalesUsersApi } from '../../services/salesWorkbenchApiService';

interface SalesOwnerPanelProps {
  token: string;
  detail: Pick<QuotationFlowDetail, 'inquiryId' | 'salesOwner' | 'canChangeSalesOwner'>;
  /** Called after the owner changed, to reload the quotation. */
  onChanged: () => void;
}

/**
 * The quotation's Sales owner (item 0: only the owner sends it to the Technical Office). A Sales manager changes the
 * owner here, for example while the owner is on leave or when nobody owns a copied customer inquiry.
 */
export const SalesOwnerPanel: React.FC<SalesOwnerPanelProps> = ({ token, detail, onChanged }) => {
  const [editing, setEditing] = useState(false);
  const [users, setUsers] = useState<Array<{ userId: string; name: string }> | null>(null);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setEditing(false);
    setError(null);
  }, [detail.inquiryId]);

  useEffect(() => {
    if (!editing || users) return;
    listSalesUsersApi(token)
      .then(setUsers)
      .catch((e) => setError(flowErrorMessage(e, 'The Sales users could not be loaded.')));
  }, [editing, users, token]);

  const owner = detail.salesOwner;
  if (!owner && !detail.canChangeSalesOwner) return null;

  const save = async () => {
    if (!choice) return;
    setBusy(true);
    setError(null);
    try {
      await quotationFlowApi.changeSalesOwner(token, detail.inquiryId, choice);
      setEditing(false);
      onChanged();
    } catch (e) {
      setError(flowErrorMessage(e, 'The owner was not changed.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="eq-card flex flex-wrap items-center gap-2 p-3 text-[13px]" data-testid="sales-owner-panel">
      <span className="font-semibold text-brand-900">Owner</span>
      <span className="mr-auto text-slate-700" data-testid="sales-owner-name">
        {owner ? owner.name ?? 'Unknown user' : 'Nobody owns this quotation yet'}
        {owner?.changedByManager ? ' (set by a Sales manager)' : ''}
      </span>
      {detail.canChangeSalesOwner && !editing && (
        <button type="button" className="eq-btn2" onClick={() => setEditing(true)}>
          Change owner
        </button>
      )}
      {editing && (
        <>
          <label className="sr-only" htmlFor="sales-owner-choice">New owner</label>
          <select
            id="sales-owner-choice"
            className="h-8 rounded border border-brand-200 bg-white px-2 text-[13px]"
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
            disabled={!users}
          >
            <option value="">{users ? 'Choose a Sales user…' : 'Loading…'}</option>
            {(users ?? []).map((u) => (
              <option key={u.userId} value={u.userId}>{u.name}</option>
            ))}
          </select>
          <button type="button" className="eq-btn" disabled={!choice || busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save owner'}
          </button>
          <button type="button" className="eq-btn2" disabled={busy} onClick={() => setEditing(false)}>
            Cancel
          </button>
        </>
      )}
      {error && <p className="w-full text-red-700" role="alert">{error}</p>}
    </div>
  );
};
