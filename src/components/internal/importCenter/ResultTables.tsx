import React from 'react';
import { Badge, Card, KeyFacts, Td, TBody, Th, THead, Tr } from '../../ui';
import type { EntityCountsDto } from '../../../services/importCenterApiService';
import { DIFFERENCE_KINDS, ENTITY_LABEL, heldReasonLabel, sumDifferences } from './importCenterLogic';
import { CardTable } from '../masterData/MasterParts';
import { Stat } from './shared';

const n = (v: number) => v.toLocaleString('en-US');

const heldOf = (e: EntityCountsDto) => Object.values(e.held).reduce((a, b) => a + b, 0);

/** Per-entity plan/result counts with held reasons; shared by the Dry Run and Import Report steps. */
export const EntityTable: React.FC<{ entities: Record<string, EntityCountsDto>; executed?: boolean }> = ({ entities, executed = false }) => {
  const all = Object.values(entities);
  const sum = (of: (e: EntityCountsDto) => number) => n(all.reduce((total, e) => total + of(e), 0));
  return (
    <Card flushBody className="overflow-hidden">
      <CardTable minWidth={820}>
        <THead>
          <Tr>
            <Th>Entity</Th>
            <Th numeric>Rows</Th>
            <Th numeric>{executed ? 'Inserted' : 'To insert'}</Th>
            <Th numeric>Unchanged</Th>
            <Th numeric>Held</Th>
            <Th>Held reasons</Th>
          </Tr>
        </THead>
        <TBody>
          {Object.entries(entities).map(([name, e]) => {
            const held = heldOf(e);
            return (
              <Tr key={name}>
                <Td className="font-semibold">{ENTITY_LABEL[name] ?? name}</Td>
                <Td numeric>{n(e.rows)}</Td>
                <Td numeric>{n(e.toInsert)}</Td>
                <Td numeric>{n(e.unchanged)}</Td>
                <Td numeric>{held > 0 ? <Badge tone="warning">{n(held)}</Badge> : '0'}</Td>
                <Td>
                  {Object.entries(e.held).map(([code, count]) => (
                    <div key={code}>
                      {n(count)} x {heldReasonLabel(code)}
                    </div>
                  ))}
                </Td>
              </Tr>
            );
          })}
          {all.length > 1 ? (
            <Tr className="bg-brand-50 font-semibold">
              <Td>Total</Td>
              <Td numeric>{sum((e) => e.rows)}</Td>
              <Td numeric>{sum((e) => e.toInsert)}</Td>
              <Td numeric>{sum((e) => e.unchanged)}</Td>
              <Td numeric>{sum(heldOf)}</Td>
              <Td />
            </Tr>
          ) : null}
        </TBody>
      </CardTable>
    </Card>
  );
};

export const DifferenceSummary: React.FC<{ entities: Record<string, EntityCountsDto> }> = ({ entities }) => {
  const sums = sumDifferences(entities);
  return (
    <Card title="Differences against the existing masters" data-testid="difference-summary">
      <KeyFacts label="Differences" className="[&_dl]:lg:grid-cols-5" facts={DIFFERENCE_KINDS.map((k) => ({ label: k.label, value: n(sums[k.kind] ?? 0), hint: k.hint }))} />
    </Card>
  );
};

export const TotalsRow: React.FC<{ totals: { toInsert: number; toUpdate: number; unchanged: number; held: number }; executed?: boolean }> = ({ totals, executed }) => (
  <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="totals">
    <Stat label={executed ? 'Inserted' : 'To insert'} value={totals.toInsert} tone="success" />
    <Stat label="Unchanged" value={totals.unchanged} />
    <Stat label="Held" value={totals.held} tone="warning" />
    <Stat label="Masters modified" value={0} />
  </div>
);
