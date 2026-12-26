import React, { useEffect, useState } from 'react';
import { Badge, Button, Card, EmptyState, LoadingState, Td, TBody, Th, THead, Tr } from '../../ui';
import { getRelations, type RelationsDto } from '../../../services/importCenterApiService';
import { relationLabel } from './importCenterLogic';
import { CardTable } from '../masterData/MasterParts';
import { errorMessage, type StepProps } from './shared';
import { WizardPage } from './WizardPage';

export const RelationshipsStep: React.FC<StepProps> = (props) => {
  const { token, batchId, detail, goTo } = props;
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
    <WizardPage
      step="relationships"
      props={props}
      error={error}
      hint="Links the staged rows imply (cable to put-up, material to drum usage, BOM component to raw-material master). Unresolved ones are held at import."
      actions={<Button onClick={() => goTo('dryrun')}>Continue to Dry Run</Button>}
    >
      {!rel && !error ? <LoadingState text="Loading the relationships…" /> : null}
      {rel && types.length === 0 ? <EmptyState title="No relations were derived for this batch." hint="Run the validation first." /> : null}
      {types.length > 0 ? (
        <Card title="Relationships" flushBody className="overflow-hidden">
          <div className="mt-3.5">
            <CardTable minWidth={680}>
              <THead>
                <Tr>
                  <Th>Relation</Th>
                  <Th numeric>Total</Th>
                  <Th numeric>Resolved</Th>
                  <Th numeric>Unresolved</Th>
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
                        <Td className="font-semibold first-letter:capitalize">{relationLabel(t)}</Td>
                        <Td numeric>{r.total.toLocaleString('en-US')}</Td>
                        <Td numeric>{r.resolved.toLocaleString('en-US')}</Td>
                        <Td numeric>{unresolved > 0 ? <Badge tone="warning">{unresolved.toLocaleString('en-US')}</Badge> : <Badge tone="success">0</Badge>}</Td>
                        <Td>
                          {r.unresolvedSample.length > 0 ? (
                            <Button variant="tertiary" size="sm" aria-expanded={open === t} onClick={() => setOpen(open === t ? null : t)}>
                              {open === t ? 'Hide' : 'Show'} first {r.unresolvedSample.length}
                            </Button>
                          ) : (
                            '-'
                          )}
                        </Td>
                      </Tr>
                      {open === t ? (
                        <Tr>
                          <Td colSpan={5} className="bg-brand-surface">
                            {r.unresolvedSample.map((s, i) => (
                              <div key={i}>
                                {s.fromKey} to {s.toKey}
                              </div>
                            ))}
                          </Td>
                        </Tr>
                      ) : null}
                    </React.Fragment>
                  );
                })}
              </TBody>
            </CardTable>
          </div>
        </Card>
      ) : null}
    </WizardPage>
  );
};
