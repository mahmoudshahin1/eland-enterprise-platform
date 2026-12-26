import React, { useCallback, useEffect, useState } from 'react';
import { flowErrorMessage, quotationFlowApi, type AdminRejectReason } from '../../services/quotationFlowApiService';
import { Pencil, Plus } from 'lucide-react';
import { Badge, Button, Card, Input, Table, TBody, Td, Th, THead } from '../ui';
import { CheckField, Failure, InputField, Saved } from './admin/AdminParts';

/**
 * Administration > Workflows: the controlled list of reasons a Technical Office manager picks when rejecting a
 * quotation. Add, rename, change the order, switch "needs a comment", deactivate or reactivate. Never delete: a
 * rejected quotation keeps the reason it was rejected with.
 */
export const WorkflowRejectReasonsAdmin: React.FC<{ token: string | null }> = ({ token }) => {
  const [reasons, setReasons] = useState<AdminRejectReason[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newCode, setNewCode] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newNeedsComment, setNewNeedsComment] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');

  const load = useCallback(async () => {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      setReasons(await quotationFlowApi.allRejectReasons(token));
    } catch (err) {
      setError(flowErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [token]);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async (input: { code: string; label: string; requiresComment?: boolean; sortOrder?: number; isActive?: boolean }, done: string) => {
    if (!token) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await quotationFlowApi.saveRejectReason(token, input);
      setNotice(done);
      await load();
    } catch (err) {
      setError(flowErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const nextOrder = reasons.reduce((max, r) => Math.max(max, r.sortOrder), 0) + 10;

  return (
    <div className="space-y-4" data-testid="reject-reasons-admin">
      <Failure message={error} />
      <Saved message={notice} />
      <Card title="Reject reasons" subtitle="The Technical Office manager picks one of these when rejecting a quotation. Reasons are never deleted: switch one off to stop offering it." flushBody>
        <Table minWidth={720} className="mt-3 border-0 shadow-none">
          <THead>
            <tr>
              <Th>Reason</Th>
              <Th>Needs a comment</Th>
              <Th>Offered</Th>
              <Th aria-label="Actions" />
            </tr>
          </THead>
          <TBody>
            {reasons.map((r) => (
              <tr key={r.code} data-testid={`reject-reason-${r.code}`}>
                <Td>
                  {editing === r.code ? (
                    <Input aria-label={`New name for ${r.label}`} value={editLabel} onChange={(e) => setEditLabel(e.target.value)} />
                  ) : (
                    <span className={`block font-semibold ${r.isActive ? '' : 'text-muted line-through'}`}>{r.label}</span>
                  )}
                  <span className="block text-[12px] text-muted">{r.code}</span>
                </Td>
                <Td>
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    aria-label={`${r.label} needs a comment`}
                    checked={r.requiresComment}
                    disabled={busy}
                    onChange={(e) => void save({ code: r.code, label: r.label, requiresComment: e.target.checked }, `${r.label}: saved.`)}
                  />
                </Td>
                <Td>
                  <Badge tone={r.isActive ? 'success' : 'neutral'}>{r.isActive ? 'Yes' : 'No'}</Badge>
                </Td>
                <Td>
                  <span className="flex justify-end gap-2">
                    {editing === r.code ? (
                      <>
                        <Button size="sm" disabled={busy || !editLabel.trim()} onClick={() => void save({ code: r.code, label: editLabel.trim() }, 'Renamed.').then(() => setEditing(null))}>
                          Save name
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => setEditing(null)}>
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button size="sm" variant="secondary" leadingIcon={Pencil} disabled={busy} onClick={() => { setEditing(r.code); setEditLabel(r.label); }}>
                          Rename
                        </Button>
                        <Button size="sm" variant="secondary" disabled={busy} onClick={() => void save({ code: r.code, label: r.label, isActive: !r.isActive }, r.isActive ? `${r.label} is switched off.` : `${r.label} is offered again.`)}>
                          {r.isActive ? 'Deactivate' : 'Reactivate'}
                        </Button>
                      </>
                    )}
                  </span>
                </Td>
              </tr>
            ))}
            {reasons.length === 0 && (
              <tr>
                <Td colSpan={4} className="text-muted">{busy ? 'Loading…' : 'No reasons yet.'}</Td>
              </tr>
            )}
          </TBody>
        </Table>
      </Card>
      <Card title="Add reason">
        <form
          className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1.4fr_auto_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newCode.trim() || !newLabel.trim()) return;
            void save({ code: newCode, label: newLabel.trim(), requiresComment: newNeedsComment, sortOrder: nextOrder }, `${newLabel.trim()} added.`).then(() => {
              setNewCode('');
              setNewLabel('');
              setNewNeedsComment(false);
            });
          }}
        >
          <InputField label="Code" value={newCode} onChange={(e) => setNewCode(e.target.value)} placeholder="CUSTOMER_WITHDREW" data-testid="reject-reason-new-code" />
          <InputField label="Reason" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Customer withdrew" data-testid="reject-reason-new-label" />
          <CheckField className="min-h-[42px] items-center" checked={newNeedsComment} onChange={(e) => setNewNeedsComment(e.target.checked)}>
            Needs a comment
          </CheckField>
          <Button type="submit" leadingIcon={Plus} className="justify-self-start" disabled={busy || !newCode.trim() || !newLabel.trim()} data-testid="reject-reason-add">
            Add reason
          </Button>
        </form>
      </Card>
    </div>
  );
};
