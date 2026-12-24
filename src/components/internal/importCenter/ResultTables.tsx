import React from 'react';
import { Badge, Table, Td, TBody, Th, THead, Tr } from '../../ui';
import type { EntityCountsDto } from '../../../services/importCenterApiService';
import { DIFFERENCE_KINDS, ENTITY_LABEL, heldReasonLabel, sumDifferences } from './importCenterLogic';
import { Stat } from './shared';

const n = (v: number) => v.toLocaleString('en-US');

/** Per-entity plan/result counts with held reasons; shared by the Dry Run and Import Report steps. */
export const EntityTable: React.FC<{ entities: Record<string, EntityCountsDto>; executed?: boolean }> = ({ entities, executed = false }) => (
  <Table>
    <THead>
      <Tr>
        <Th>Entity</Th>
        <Th>Rows</Th>
        <Th>{executed ? 'Inserted' : 'To insert'}</Th>
        <Th>Unchanged</Th>
        <Th>Held</Th>
        <Th>Held reasons</Th>
      </Tr>
    </THead>
    <TBody>
      {Object.entries(entities).map(([name, e]) => {
        const held = Object.values(e.held).reduce((a, b) => a + b, 0);
        return (
          <Tr key={name}>
            <Td className="font-semibold">{ENTITY_LABEL[name] ?? name}</Td>
            <Td>{n(e.rows)}</Td>
            <Td>{n(e.toInsert)}</Td>
            <Td>{n(e.unchanged)}</Td>
            <Td>{held > 0 ? <Badge tone="warning">{n(held)}</Badge> : '0'}</Td>
            <Td className="text-[12px]">
              {Object.entries(e.held).map(([code, count]) => (
                <div key={code}>
                  {n(count)} x {heldReasonLabel(code)}
                </div>
              ))}
            </Td>
          </Tr>
        );
      })}
    </TBody>
  </Table>
);

export const DifferenceSummary: React.FC<{ entities: Record<string, EntityCountsDto> }> = ({ entities }) => {
  const sums = sumDifferences(entities);
  return (
    <div data-testid="difference-summary">
      <h3 className="mb-2 text-[14px] font-semibold">Differences against the existing masters</h3>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        {DIFFERENCE_KINDS.map((k) => (
          <div key={k.kind} title={k.hint}>
            <Stat label={k.label} value={n(sums[k.kind] ?? 0)} tone={k.kind === 'VALUE' && (sums.VALUE ?? 0) > 0 ? 'warning' : 'neutral'} />
          </div>
        ))}
      </div>
    </div>
  );
};

export const TotalsRow: React.FC<{ totals: { toInsert: number; toUpdate: number; unchanged: number; held: number }; executed?: boolean }> = ({ totals, executed }) => (
  <div className="grid grid-cols-2 gap-2 md:grid-cols-4" data-testid="totals">
    <Stat label={executed ? 'Inserted' : 'To insert'} value={n(totals.toInsert)} tone="success" />
    <Stat label="Unchanged" value={n(totals.unchanged)} />
    <Stat label="Held" value={n(totals.held)} tone={totals.held > 0 ? 'warning' : 'neutral'} />
    <Stat label="Masters modified" value="0" />
  </div>
);
