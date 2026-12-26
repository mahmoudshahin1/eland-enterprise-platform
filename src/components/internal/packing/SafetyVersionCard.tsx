import React from 'react';
import { Check, Pencil } from 'lucide-react';
import { Badge, Button, Card, KeyFacts } from '../../ui';
import { RemoveButton } from '../masterData/MasterParts';
import { dateOnly } from './PackingFields';

/**
 * R13-7A: one version of the safety data of a drum or a container: its state, its values and its buttons. A draft is edited and
 * verified, a verified version is never edited, any version is retired.
 */
export const SafetyVersionCard: React.FC<{
  /** What the version belongs to, for the names of the buttons ("drum D-16"). */
  label: string;
  versionNo: number;
  status: 'DRAFT' | 'VERIFIED' | 'RETIRED';
  verifiedBy: string | null;
  verifiedAt: string | null;
  facts: Array<[string, React.ReactNode]>;
  canEdit: boolean;
  busy: boolean;
  onEdit: () => void;
  onVerify: () => void;
  onRetire: () => void;
  /** Facts beside each other on a wide screen. */
  columns?: 2 | 3;
  testId: string;
}> = ({ label, versionNo, status, verifiedBy, verifiedAt, facts, canEdit, busy, onEdit, onVerify, onRetire, columns = 3, testId }) => (
  <li data-testid={testId}>
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          Version {versionNo}
          <Badge tone={status === 'VERIFIED' ? 'success' : status === 'DRAFT' ? 'warning' : 'neutral'}>{status === 'VERIFIED' ? 'Verified' : status === 'DRAFT' ? 'Draft' : 'Retired'}</Badge>
        </span>
      }
      subtitle={status === 'VERIFIED' && verifiedBy ? `by ${verifiedBy} on ${dateOnly(verifiedAt)}` : undefined}
      action={
        canEdit && status !== 'RETIRED' ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {status === 'DRAFT' && (
              <>
                <Button variant="secondary" size="sm" leadingIcon={Pencil} disabled={busy} onClick={onEdit} aria-label={`Edit draft version ${versionNo} of ${label}`}>Edit draft</Button>
                <Button size="sm" leadingIcon={Check} disabled={busy} onClick={onVerify} aria-label={`Verify version ${versionNo} of ${label}`}>Verify</Button>
              </>
            )}
            <RemoveButton disabled={busy} onClick={onRetire} aria-label={`Retire version ${versionNo} of ${label}`}>Retire</RemoveButton>
          </div>
        ) : undefined
      }
    >
      {/* The space after each name keeps it apart from its value when the card is read as text. */}
      <KeyFacts label={`Version ${versionNo}`} className={`[&_dt]:first-letter:capitalize ${columns === 2 ? '[&_dl]:lg:grid-cols-2' : '[&_dl]:lg:grid-cols-3'}`} facts={facts.map(([name, value]) => ({ label: `${name} `, value }))} />
    </Card>
  </li>
);

/** How many versions there are and which one the checks use today. */
export const VersionsSummary: React.FC<{ count: number; active: { versionNo: number } | null; checks: string }> = ({ count, active, checks }) => (
  <p className="eq-muted">
    {count === 1 ? '1 version' : `${count} versions`}. {active ? `Version ${active.versionNo} counts in the ${checks} today.` : `None counts in the ${checks} today.`}
  </p>
);
