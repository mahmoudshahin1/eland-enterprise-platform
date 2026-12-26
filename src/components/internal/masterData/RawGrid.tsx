import React from 'react';
import type { RawMaterialMasterRecord } from '../../../types';
import { downloadMasterExcel } from '../../../services/masterDataApiService';
import { Badge, TBody, Td, Th, THead, Tr } from '../../ui';
import { GridCard } from './GridCard';
import { RemoveButton } from './MasterParts';
import { figure, inUseTone, sentence } from './masterDataWords';

/** Master Data > Raw Materials. */
export const RawGrid: React.FC<{
  rms: RawMaterialMasterRecord[];
  q: string;
  setQ: (v: string) => void;
  jwtToken?: string | null;
  onDeactivate: (code: string) => void;
}> = ({ rms, q, setQ, jwtToken, onDeactivate }) => {
  const rows = rms.filter((r) => `${r.rawMaterialCode} ${r.description}`.toLowerCase().includes(q.toLowerCase()));
  // The server leaves the prices out for everyone but Costing.
  const priced = !rms.some((r) => r.priceHidden);
  return (
    <GridCard
      title={`Raw Materials (${rows.length.toLocaleString('en-US')})`}
      q={q}
      setQ={setQ}
      searchPlaceholder="Search RM code / description"
      onExport={() => void downloadMasterExcel('raw-materials', jwtToken || '', { q })}
      total={rows.length}
      minWidth={820}
      emptyText={q ? 'No raw material matches the search.' : 'No raw materials yet. Import them in the Import Center.'}
    >
      <THead>
        <Tr>
          <Th>Code</Th>
          <Th>Description</Th>
          <Th>Unit</Th>
          <Th>Currency</Th>
          {priced && <Th numeric>Price</Th>}
          <Th>Status</Th>
          <Th>Actions</Th>
        </Tr>
      </THead>
      <TBody>
        {rows.map((r) => (
          <Tr key={r.id}>
            <Td className="font-semibold">{r.rawMaterialCode}</Td>
            <Td>{r.description}</Td>
            <Td>{r.uom}</Td>
            <Td>{r.currency || '—'}</Td>
            {priced && (
              <Td numeric>{r.priceStatus === 'PRICE_NOT_CONFIGURED' ? <Badge tone="warning" className="whitespace-nowrap">No price set</Badge> : figure(r.price)}</Td>
            )}
            <Td><Badge tone={inUseTone(r.status)}>{sentence(r.status)}</Badge></Td>
            <Td>{r.status === 'ACTIVE' && <RemoveButton onClick={() => onDeactivate(r.rawMaterialCode)}>Deactivate</RemoveButton>}</Td>
          </Tr>
        ))}
      </TBody>
    </GridCard>
  );
};
