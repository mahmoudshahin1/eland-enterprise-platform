import React, { useEffect, useState } from 'react';
import { Badge, Button, Table, Td, TBody, Th, THead, Tr } from '../../ui';
import { getRelations, type RelationsDto } from '../../../services/importCenterApiService';
import { relationLabel } from './importCenterLogic';
import { ErrorBanner, Section, errorMessage, type StepProps } from './shared';

export const RelationshipsStep: React.FC<StepProps> = ({ token, batchId, detail, goTo }) => {
  const [rel, setRel] = useState<RelationsDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    getRelations(token, batchId)
      .then(setRel)
      .catch((e) => setError(errorMessage(e)));
  }, [token, batchId, detail.batch.lifecycleStatus, detail.batch.rowCount]);

  const types = rel ? Object.keys(rel).sort() : [];
  return (
    <Section
      title="Relationships"
      hint="Links the staged rows imply (cable to put-up, material to drum usage, BOM component to raw-material master). Unresolved ones are held at import."
      actions={<Button size="sm" onClick={() => goTo('dryrun')}>Continue to Dry Run</Button>}
    >
      <ErrorBanner message={error} />
      {rel && types.length === 0 ? <p className="text-[13px] text-slate-600">No relations were derived for this batch.</p> : null}
      {types.length > 0 ? (
        <Table>
          <THead>
            <Tr>
              <Th>Relation</Th>
              <Th>Total</Th>
              <Th>Resolved</Th>
              <Th>Unresolved</Th>
              <Th>Sample</Th>
            </Tr>
          </THead>
          <TBody>
            {types.map((t) => {
              const r = rel![t];
              const unresolved = r.total - r.resolved;
              return (
                <React.Fragment key={t}>
                  <Tr>
                    <Td>
                      <div className="font-semibold">{relationLabel(t)}</div>
                      <code className="text-[11px] text-slate-500">{t}</code>
                    </Td>
                    <Td>{r.total.toLocaleString('en-US')}</Td>
                    <Td>{r.resolved.toLocaleString('en-US')}</Td>
                    <Td>{unresolved > 0 ? <Badge tone="warning">{unresolved.toLocaleString('en-US')}</Badge> : <Badge tone="success">0</Badge>}</Td>
                    <Td>
                      {r.unresolvedSample.length > 0 ? (
                        <button type="button" className="text-[12px] text-brand-600 underline" onClick={() => setOpen(open === t ? null : t)}>
                          {open === t ? 'Hide' : 'Show'} first {r.unresolvedSample.length}
                        </button>
                      ) : (
                        '-'
                      )}
                    </Td>
                  </Tr>
                  {open === t ? (
                    <tr>
                      <td colSpan={5} className="bg-slate-50 p-2 text-[12px]">
                        {r.unresolvedSample.map((s, i) => (
                          <div key={i}>
                            {s.fromKey} to {s.toKey}
                          </div>
                        ))}
                      </td>
                    </tr>
                  ) : null}
                </React.Fragment>
              );
            })}
          </TBody>
        </Table>
      ) : null}
    </Section>
  );
};
