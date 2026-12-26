import React, { useState } from 'react';
import { Button } from '../../ui';

interface Props {
  /** The role codes the user holds now. */
  roles: string[];
  /** Takes one role off the user. A refusal (for example the last Sales Manager of a region) rejects with the server's words. */
  onRemove: (roleCode: string) => Promise<void>;
}

/**
 * Administration > Users > Edit: the roles a user holds, each with its own Remove button. The server decides what may be
 * removed; when it refuses, the reason shows here and the role stays on the list.
 */
export const UserRolesList: React.FC<Props> = ({ roles, onRemove }) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const remove = async (code: string) => {
    setBusy(code);
    setError(null);
    try {
      await onRemove(code);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The role could not be removed.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2 text-[14px]" data-testid="user-roles">
      <p className="text-[13px] font-semibold text-ink">Roles</p>
      {roles.length === 0 && <p className="text-muted">No role.</p>}
      <ul className="flex flex-wrap gap-2">
        {roles.map((code) => (
          <li key={code} className="inline-flex max-w-full items-center gap-1 rounded-btn bg-brand-50 py-0.5 pl-3 pr-1 text-[13px] text-ink" data-testid="user-role">
            <span className="break-all">{code}</span>
            <Button size="sm" variant="tertiary" disabled={busy !== null} aria-label={`Remove role ${code}`} onClick={() => void remove(code)} data-testid="user-role-remove">
              Remove
            </Button>
          </li>
        ))}
      </ul>
      {error && (
        <p className="rounded-field bg-error-50 px-3 py-2 text-error-600" role="alert" data-testid="user-role-error">
          {error}
        </p>
      )}
    </div>
  );
};
