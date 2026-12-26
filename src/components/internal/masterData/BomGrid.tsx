import React from 'react';
import type { CableBomRawMaterial } from '../../../types';
import { downloadMasterExcel } from '../../../services/masterDataApiService';
import { TBody, Td, Th, THead, Tr } from '../../ui';
import { GridCard } from './GridCard';
import { figure } from './masterDataWords';

const MAX_ROWS = 800;

/** Master Data > Cable BOM: the lines of the BOM version in force of each cable (R13-17). */
export const BomGrid: React.FC<{ boms: CableBomRawMaterial[]; q: string; setQ: (v: string) => void; jwtToken?: string | null }> = ({ boms, q, setQ, jwtToken }) => {
  const rows = boms.filter((b) => `${b.cableMaterialNumber} ${b.rawMaterial} ${b.customerCode} ${b.itemCode}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <GridCard
      title={`Cable BOM (${rows.length.toLocaleString('en-US')})`}
      note={<span data-testid="bom-grid-version-note">Each cable shows one version of its BOM: the one in force. A cable marked &quot;none in force&quot; shows all its lines.</span>}
      q={q}
      setQ={setQ}
      searchPlaceholder="Search cable / RM / spec"
      onExport={() => void downloadMasterExcel('cable-boms', jwtToken || '', { q })}
      total={rows.length}
      shown={Math.min(rows.length, MAX_ROWS)}
      minWidth={860}
      emptyText={q ? 'No BOM line matches the search.' : 'No BOM lines yet. Import them in the Import Center.'}
    >
      <THead>
        <Tr>
          <Th>Cable</Th>
          <Th numeric>BOM version</Th>
          <Th>Item</Th>
          <Th>Spec</Th>
          <Th>Raw material</Th>
          <Th numeric>Consumption</Th>
          <Th>Unit</Th>
          <Th numeric>Scrap %</Th>
        </Tr>
      </THead>
      <TBody>
        {rows.slice(0, MAX_ROWS).map((b, i) => (
          <Tr key={b.id || i}>
            <Td className="font-semibold">{b.cableMaterialNumber}</Td>
            <Td numeric>{b.bomVersion ?? '—'}{b.noBomVersionInForce ? ' (none in force)' : ''}</Td>
            <Td>{b.itemCode}</Td>
            <Td>{b.customerCode}</Td>
            <Td>{b.rawMaterial}</Td>
            <Td numeric>{figure(b.weight)}</Td>
            <Td>{b.unitKm}</Td>
            <Td numeric>{b.scrapPercent != null ? `${b.scrapPercent}%` : '—'}</Td>
          </Tr>
        ))}
      </TBody>
    </GridCard>
  );
};
