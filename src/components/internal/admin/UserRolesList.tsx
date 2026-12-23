import React, { useState } from 'react';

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
    <div className="space-y-1.5 border border-slate-200 p-2" data-testid="user-roles">
      <p className="font-semibold">Roles</p>
      {roles.length === 0 && <p className="text-slate-500">No role.</p>}
      <ul className="flex flex-wrap gap-1.5">
        {roles.map((code) => (
          <li key={code} className="inline-flex items-center gap-1.5 border border-slate-300 bg-slate-50 px-2 py-1" data-testid="user-role">
            <span>{code}</span>
            <button type="button" className="underline" disabled={busy !== null} aria-label={`Remove role ${code}`} onClick={() => void remove(code)} data-testid="user-role-remove">
              Remove
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p className="text-red-700" role="alert" data-testid="user-role-error">
          {error}
        </p>
      )}
    </div>
  );
};
