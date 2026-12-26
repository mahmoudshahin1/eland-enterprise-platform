import React, { useState } from 'react';
import { AlertTriangle, Cable, Coins, Copy, Download, Layers3 } from 'lucide-react';
import type { ImportBatchRecord, MasterDataQualityKpi } from '../../../types';
import type { MasterDataQualityResult } from '../../../services/masterDataQualityService';
import { DashboardStatCard } from '../../common/DashboardStatCard';
import { Badge, Button, Card, KeyFacts, TBody, Td, Th, THead, Tr } from '../../ui';
import { CardTable, ConfirmDialog, Note, RemoveButton } from './MasterParts';
import { batchTone, domainLabel, figure, kindLabel, KPI_LABEL, plainMessage, sentence } from './masterDataWords';

type Kpi = keyof MasterDataQualityKpi;

/** The figures that call for work stand first, as cards; the others follow as facts. */
const FIRST: Array<{ key: Kpi; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'totalCables', icon: Cable },
  { key: 'cablesWithoutBom', icon: AlertTriangle },
  { key: 'rawMaterialsWithoutPrice', icon: Coins },
  { key: 'invalidReferences', icon: AlertTriangle },
  { key: 'duplicateBoms', icon: Copy },
  { key: 'missingCostingConfiguration', icon: Layers3 },
];

const SEVERITY = { ERROR: 'error', WARNING: 'warning', VALID: 'success' } as const;

/** Master Data > Data Quality: the figures, what is wrong in the lists, and the recent imports with their report and rollback. */
export const QualityPanel: React.FC<{
  quality: MasterDataQualityResult;
  batches: ImportBatchRecord[];
  signedIn: boolean;
  rollingBack: string | null;
  onRollback: (batch: ImportBatchRecord) => void;
  onReport: (batch: ImportBatchRecord) => void;
}> = ({ quality, batches, signedIn, rollingBack, onRollback, onReport }) => {
  const [asking, setAsking] = useState<ImportBatchRecord | null>(null);
  const rest = (Object.keys(quality.kpi) as Kpi[]).filter((k) => !FIRST.some((f) => f.key === k));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 2xl:grid-cols-6">
        {FIRST.map(({ key, icon }) => (
          <DashboardStatCard key={key} icon={icon} label={KPI_LABEL[key]} value={quality.kpi[key]} tone={key === 'totalCables' ? 'info' : quality.kpi[key] > 0 ? 'near' : 'done'} />
        ))}
      </div>
      <Card>
        <KeyFacts label="More figures" facts={rest.map((k) => ({ label: KPI_LABEL[k] ?? k, value: figure(quality.kpi[k]) }))} />
      </Card>

      <Card title={`Issues (${quality.issues.length.toLocaleString('en-US')} shown, first 200)`} flushBody className="overflow-hidden">
        <div className="mt-3.5">
          {quality.issues.length === 0 ? (
            <div className="eq-panel-pad pt-0"><Note>No quality issues in the current lists. If the lists are empty, import the official files first.</Note></div>
          ) : (
            <CardTable scroll minWidth={760}>
              <THead>
                <Tr><Th>Severity</Th><Th>Domain</Th><Th>Key</Th><Th>Message</Th></Tr>
              </THead>
              <TBody>
                {quality.issues.slice(0, 200).map((i, idx) => (
                  <Tr key={idx}>
                    <Td><Badge tone={SEVERITY[i.severity]}>{sentence(i.severity)}</Badge></Td>
                    <Td>{domainLabel(i.domain)}</Td>
                    <Td className="font-semibold">{i.key}</Td>
                    <Td>{plainMessage(i.message)}</Td>
                  </Tr>
                ))}
              </TBody>
            </CardTable>
          )}
        </div>
      </Card>

      <Card title="Recent import batches" flushBody className="overflow-hidden">
        <div className="mt-3.5">
          {batches.length === 0 ? (
            <div className="eq-panel-pad pt-0"><Note>No import batches yet. Use the Import Center.</Note></div>
          ) : (
            <CardTable minWidth={860}>
              <THead>
                <Tr><Th>Batch</Th><Th>Type</Th><Th>File</Th><Th numeric>Valid / errors</Th><Th>Status</Th><Th>Report</Th></Tr>
              </THead>
              <TBody>
                {batches.slice(0, 12).map((b) => (
                  <Tr key={b.batchNumber}>
                    <Td className="font-semibold">{b.batchNumber}</Td>
                    <Td>{kindLabel(b.dataType)}</Td>
                    <Td>{b.sourceFile}</Td>
                    <Td numeric>{figure(b.successCount)} / {figure(b.errorCount)}</Td>
                    <Td>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={batchTone(b.status)}>{sentence(b.status)}</Badge>
                        {b.status === 'COMMITTED' && signedIn && (
                          <RemoveButton disabled={rollingBack === b.batchNumber} onClick={() => setAsking(b)}>{rollingBack === b.batchNumber ? 'Rolling back…' : 'Rollback'}</RemoveButton>
                        )}
                      </span>
                    </Td>
                    <Td>{signedIn ? <Button variant="secondary" size="sm" leadingIcon={Download} aria-label={`Excel report of ${b.batchNumber}`} onClick={() => onReport(b)}>XLSX</Button> : '—'}</Td>
                  </Tr>
                ))}
              </TBody>
            </CardTable>
          )}
        </div>
      </Card>

      {asking && (
        <ConfirmDialog
          title="Roll back an import"
          question={`Rollback import ${asking.batchNumber}? Later edits will be preserved as conflicts.`}
          confirmLabel="Rollback"
          onConfirm={() => onRollback(asking)}
          onClose={() => setAsking(null)}
          testId="import-rollback-dialog"
        />
      )}
    </div>
  );
};
