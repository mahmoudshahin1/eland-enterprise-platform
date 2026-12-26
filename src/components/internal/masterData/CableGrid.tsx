import React, { useState } from 'react';
import { History, Paperclip } from 'lucide-react';
import type { MasterCableCatalogItem } from '../../../types';
import { downloadMasterExcel } from '../../../services/masterDataApiService';
import { Badge, Button, TBody, Td, Th, THead, Tr } from '../../ui';
import { CableMasterAttachmentsPanel } from '../CableMasterAttachmentsPanel';
import { CableVersionsPanel } from '../CableVersionsPanel';
import { GridCard } from './GridCard';
import { figure } from './masterDataWords';

const MAX_ROWS = 500;

/** Master Data > Cable Master: the cables, with the default files and the versions of each. */
export const CableGrid: React.FC<{
  cables: MasterCableCatalogItem[];
  q: string;
  setQ: (v: string) => void;
  jwtToken?: string | null;
  canEditAttachments: boolean;
}> = ({ cables, q, setQ, jwtToken, canEditAttachments }) => {
  // The dialogs stand beside the list, not inside a row of it.
  const [open, setOpen] = useState<{ what: 'files' | 'versions'; material: string } | null>(null);
  const rows = cables.filter((c) => `${c.cableCode} ${c.itemCode} ${c.customerCode} ${c.family || ''} ${c.description}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <GridCard
        title={`Cable Master (${rows.length.toLocaleString('en-US')})`}
        q={q}
        setQ={setQ}
        searchPlaceholder="Search material / item / spec / description"
        onExport={() => void downloadMasterExcel('cables', jwtToken || '', { q })}
        total={rows.length}
        shown={Math.min(rows.length, MAX_ROWS)}
        minWidth={1040}
        emptyText={q ? 'No cable matches the search.' : 'No cables yet. Import them in the Import Center.'}
      >
        <THead>
          <Tr>
            <Th>Material No / Description</Th>
            <Th>Item code / Spec</Th>
            <Th>Family</Th>
            <Th numeric>Weight (kg/km)</Th>
            <Th numeric>Ø (mm)</Th>
            <Th numeric>Price</Th>
            <Th>Attachments</Th>
            <Th>Versions</Th>
          </Tr>
        </THead>
        <TBody>
          {rows.slice(0, MAX_ROWS).map((c) => (
            <Tr key={c.id}>
              <Td>
                <b className="font-semibold">{c.cableCode}</b>
                <span className="eq-muted block max-w-[360px]">{c.description}</span>
              </Td>
              <Td>
                {c.itemCode}
                <span className="eq-muted block">{c.customerCode}</span>
              </Td>
              <Td>{c.family || '—'}</Td>
              <Td numeric>{figure(c.approxWeightKgKm)}</Td>
              <Td numeric>{figure(c.outerDiameterMm)}</Td>
              <Td numeric>{c.priceConfigured === false ? <Badge tone="warning" className="whitespace-nowrap">No price set</Badge> : figure(c.standardPriceUsdPerM)}</Td>
              <Td>
                <Button variant="secondary" size="sm" leadingIcon={Paperclip} title="Cable master attachments" onClick={() => setOpen({ what: 'files', material: c.cableCode })}>Files</Button>
              </Td>
              <Td>
                <Button variant="secondary" size="sm" leadingIcon={History} title="Cable versions" aria-label={`Versions of ${c.cableCode}`} onClick={() => setOpen({ what: 'versions', material: c.cableCode })}>Versions</Button>
              </Td>
            </Tr>
          ))}
        </TBody>
      </GridCard>
      {open?.what === 'files' && <CableMasterAttachmentsPanel materialNumber={open.material} jwtToken={jwtToken} canEdit={canEditAttachments} onClose={() => setOpen(null)} />}
      {open?.what === 'versions' && <CableVersionsPanel materialNumber={open.material} jwtToken={jwtToken} onClose={() => setOpen(null)} />}
    </>
  );
};
