import React, { useMemo, useState } from 'react';
import { Download, Pencil, Plus } from 'lucide-react';
import type { DrumMasterRecord } from '../../types';
import { resolveDrumDescription } from '../../services/drumMasterService';
import { deleteOrDeactivateDrumViaApi, downloadMasterExcel } from '../../services/masterDataApiService';
import { Badge, Button, Card, Select, TBody, Td, Th, THead, Tr } from '../ui';
import { DrumExcelImport } from './masterData/DrumExcelImport';
import { DrumFormDialog } from './masterData/DrumFormDialog';
import { CardTable, ConfirmDialog, Note, RemoveButton, SearchInput } from './masterData/MasterParts';
import { figure, inUseTone, sentence } from './masterData/masterDataWords';

type StatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';

function formatWhen(value?: string): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

/** Two figures of a drum in one cell: the first, and under it the second with its name. */
const Pair: React.FC<{ first: number | null | undefined; label: string; second: number | null | undefined }> = ({ first, label, second }) => (
  <Td numeric>
    {figure(first)}
    <span className="eq-muted block whitespace-nowrap">{label} {figure(second)}</span>
  </Td>
);

/** Master Data > Drum Master: the list, add and change (DrumFormDialog), delete or deactivate, and the Excel import. */
export function DrumMasterAdminPanel({
  drums,
  jwtToken,
  onReload,
  onError,
}: {
  drums: DrumMasterRecord[];
  jwtToken?: string | null;
  onReload: () => Promise<void>;
  onError: (message: string | null) => void;
}) {
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [form, setForm] = useState<{ drum: DrumMasterRecord | null } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const rows = useMemo(() => {
    const qLower = q.trim().toLowerCase();
    return drums.filter((drum) => {
      if (statusFilter !== 'ALL' && drum.status !== statusFilter) return false;
      if (!qLower) return true;
      return drum.drumCode.toLowerCase().includes(qLower) || resolveDrumDescription(drum).toLowerCase().includes(qLower);
    });
  }, [drums, q, statusFilter]);

  const openForm = (drum: DrumMasterRecord | null) => {
    setDeleteError(null);
    onError(null);
    setForm({ drum });
  };

  const removeDrum = async (drumCode: string) => {
    setDeleting(true);
    setDeleteError(null);
    onError(null);
    const result = await deleteOrDeactivateDrumViaApi(drumCode, jwtToken);
    setDeleting(false);
    if (result.ok === false) {
      if (form) setDeleteError(result.error);
      else onError(result.error);
      return;
    }
    setForm(null);
    await onReload();
  };

  return (
    <div className="space-y-4">
      <Card
        title={`Drum Master (${drums.length.toLocaleString('en-US')})`}
        subtitle="Complete Drum Master list. Suitability for a cable does not hide records."
        flushBody
        className="overflow-hidden"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput value={q} onChange={setQ} placeholder="Search drum code or description" />
            <Select className="!w-auto" aria-label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}>
              <option value="ALL">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </Select>
            <Button variant="secondary" leadingIcon={Download} onClick={() => void downloadMasterExcel('drums', jwtToken || '', { q, status: statusFilter })}>Export Excel</Button>
            <Button leadingIcon={Plus} onClick={() => openForm(null)}>Add Drum</Button>
          </div>
        }
      >
        <div className="mt-3.5">
          {rows.length === 0 ? (
            <div className="eq-panel-pad pt-0"><Note>No drums match the current filter. Change the search or the status.</Note></div>
          ) : (
            <CardTable scroll minWidth={1040}>
              <THead>
                <Tr>
                  <Th>Drum code / Description</Th>
                  <Th numeric>Flange / Barrel</Th>
                  <Th numeric>Inner / Outer width</Th>
                  <Th numeric>Capacity / Clearance</Th>
                  <Th numeric>Max load / Empty weight</Th>
                  <Th numeric title="The drum with its lagging; empty = not entered">Lagged: weight / Ø / width</Th>
                  <Th>Status / Last updated</Th>
                  <Th>Actions</Th>
                </Tr>
              </THead>
              <TBody>
                {rows.map((drum) => (
                  <Tr key={drum.id}>
                    <Td>
                      <b className="font-semibold">{drum.drumCode}</b>
                      <span className="eq-muted block max-w-[240px]">{resolveDrumDescription(drum)}</span>
                    </Td>
                    <Pair first={drum.flange} label="Barrel" second={drum.barrel} />
                    <Pair first={drum.innerWidth} label="Outer" second={drum.outerWidth} />
                    <Pair first={drum.capacity} label="Clearance" second={drum.clearanceMm} />
                    <Pair first={drum.maxWeight} label="Empty" second={drum.emptyDrumNetWeightKg} />
                    <Td numeric className="whitespace-nowrap" data-testid="drum-lagged-values">
                      {drum.laggedEmptyDrumNetWeightKg ?? '—'} / {drum.laggedOuterDiameterMm ?? '—'} / {drum.laggedOuterWidthMm ?? '—'}
                    </Td>
                    <Td>
                      <Badge tone={inUseTone(drum.status)}>{sentence(drum.status)}</Badge>
                      <span className="eq-muted mt-0.5 block">{formatWhen(drum.updatedAt)}</span>
                    </Td>
                    <Td>
                      <span className="flex flex-col items-start gap-0.5">
                        <Button variant="secondary" size="sm" leadingIcon={Pencil} onClick={() => openForm(drum)}>Edit</Button>
                        <RemoveButton className="whitespace-nowrap" disabled={deleting} onClick={() => setAsking(drum.drumCode)}>Delete/Deactivate</RemoveButton>
                      </span>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </CardTable>
          )}
        </div>
      </Card>

      <DrumExcelImport jwtToken={jwtToken} onReload={onReload} onError={onError} />

      {form && (
        <DrumFormDialog
          key={form.drum?.drumCode ?? 'new'}
          drum={form.drum}
          jwtToken={jwtToken}
          onClose={() => setForm(null)}
          onSaved={onReload}
          onDelete={setAsking}
          deleting={deleting}
          deleteError={deleteError}
        />
      )}
      {asking && (
        <ConfirmDialog
          title="Delete or deactivate a drum"
          question={`Delete or deactivate ${asking}? Referenced drums are deactivated. Unused drums may be deleted.`}
          confirmLabel="Delete/Deactivate"
          onConfirm={() => void removeDrum(asking)}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  );
}
