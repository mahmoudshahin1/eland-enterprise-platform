import React, { useCallback, useEffect, useState } from 'react';
import { FileSpreadsheet, Hourglass, PackageCheck, Plus } from 'lucide-react';
import { createAgreementReleaseApi, formatFulfillmentError, getSalesAgreementApi, type SalesAgreementDto } from '../../services/commercialFulfillmentApiService';
import { buildAgreementTraceability, formatQty, integrationStatusLabel, operationalStatusLabel } from '../../services/commercialFulfillmentWorkflow';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { TechQuoteCableSection } from '../quotation-flow/TechQuoteCableSection';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Field, Input, Select } from '../ui/Form';
import { LoadingState } from '../ui/LoadingState';
import { PageHeader, type Breadcrumb } from '../ui/PageHeader';
import { RowNumber } from '../ui/Row';
import { Table, TBody, Td, Th, THead, Tr } from '../ui/Table';
import {
  ConfirmCreateDialog,
  DisabledActionHint,
  DoneNote,
  DrumCuttingSummary,
  FulfillmentExceptionAlert,
  fulfillmentRowTone,
  IntegrationFutureBadge,
  OperationalStatusBadge,
  QtyCell,
  TraceabilityRail,
} from './FulfillmentUi';

/** One sales agreement: its totals, lines, a new release, and the releases made. */
export function SalesAgreementDetailView({
  token,
  id,
  canRelease,
  crumbs,
  onBack,
  onOpenOrder,
  onUpdated,
}: {
  token: string;
  id: string;
  canRelease: boolean;
  crumbs: Breadcrumb[];
  onBack: () => void;
  onOpenOrder: (id: string) => void;
  onUpdated: () => void;
}) {
  const [agreement, setAgreement] = useState<SalesAgreementDto | null>(null);
  const [error, setError] = useState<{ title: string; message: string; kind?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [releaseLineId, setReleaseLineId] = useState<string>('');
  const [releaseQty, setReleaseQty] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastOk, setLastOk] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const a = await getSalesAgreementApi(token, id);
      setAgreement(a);
      const first = a.lines?.[0];
      if (first) {
        setReleaseLineId(first.id);
        setReleaseQty(String(first.remainingQuantity ?? ''));
      }
    } catch (err) {
      setError(formatFulfillmentError(err));
    } finally {
      setLoading(false);
    }
  }, [token, id]);

  useEffect(() => {
    void load();
  }, [load]);

  const runRelease = async () => {
    if (!agreement || !releaseLineId) return;
    setBusy(true);
    setError(null);
    try {
      const result = await createAgreementReleaseApi(token, agreement.id, [
        { agreementLineId: releaseLineId, quantity: Number(releaseQty) },
      ]);
      setLastOk(
        `Release ${result.release.releaseNumber} → SO ${result.salesOrder.salesOrderNumber} (${integrationStatusLabel(result.salesOrder.integrationStatus)})`
      );
      setConfirmOpen(false);
      await load();
      onUpdated();
    } catch (err) {
      setError(formatFulfillmentError(err));
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <LoadingState text="Loading agreement…" />;
  if (error && !agreement) {
    return (
      <div className="space-y-3">
        <Button variant="secondary" onClick={onBack}>
          ← Back to agreements
        </Button>
        <FulfillmentExceptionAlert title={error.title} message={error.message} />
      </div>
    );
  }
  if (!agreement) return null;

  const selectedLine = agreement.lines?.find((l) => l.id === releaseLineId);
  const steps = buildAgreementTraceability(agreement);

  return (
    <div className="space-y-[18px]">
      <PageHeader
        className="mb-0"
        breadcrumbs={[...crumbs, { label: agreement.agreementNumber }]}
        title={agreement.agreementNumber}
        description={
          <>
            {agreement.customerName}
            <span className="mt-2 flex flex-wrap items-center gap-1.5">
              <OperationalStatusBadge status={agreement.status} />
              <IntegrationFutureBadge status={agreement.integrationStatus} />
            </span>
          </>
        }
        actions={
          <Button variant="secondary" onClick={onBack}>
            ← Back to agreements
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <DashboardStatCard icon={FileSpreadsheet} turn={0} label="Committed" value={formatQty(agreement.totalCommittedQuantity)} subtitle={agreement.quantityUom} />
        <DashboardStatCard icon={PackageCheck} turn={1} label="Released" value={formatQty(agreement.totalReleasedQuantity)} subtitle={agreement.quantityUom} />
        <DashboardStatCard icon={Hourglass} turn={2} label="Remaining" value={formatQty(agreement.remainingQuantity)} subtitle={agreement.quantityUom} />
      </div>

      {error && <FulfillmentExceptionAlert title={error.title} message={error.message} kind={error.kind as never} />}
      {lastOk && <DoneNote>{lastOk}</DoneNote>}

      <div className="grid items-start gap-[18px] xl:grid-cols-[minmax(0,1fr)_330px]">
      <div className="min-w-0 space-y-[18px]">
      <Card flushBody title="Commitment lines">
        <Table minWidth={680} className="mt-3 rounded-t-none border-0 shadow-none">
          <THead>
            <Tr>
              <Th>#</Th>
              <Th>Cable</Th>
              <Th numeric>Committed</Th>
              <Th numeric>Released</Th>
              <Th numeric>Remaining</Th>
              <Th>Drum / cutting</Th>
            </Tr>
          </THead>
          <TBody>
            {(agreement.lines || []).map((l) => (
              <Tr key={l.id}>
                <Td>{l.lineNumber}</Td>
                <Td className="min-w-[200px] wrap-anywhere">
                  <span className="flex items-center gap-3">
                    <TechQuoteCableSection line={{ description: l.itemDescription ?? '', cores: null, conductorMaterial: null, voltage: null }} />
                    <span className="min-w-0">
                      <b className="block font-semibold">{l.materialNumber || '—'}</b>
                      <span className="block text-[13px] text-muted">{l.itemDescription}</span>
                    </span>
                  </span>
                </Td>
                <Td numeric>
                  <QtyCell value={l.committedQuantity} uom={l.quantityUom} />
                </Td>
                <Td numeric>
                  <QtyCell value={l.releasedQuantity} />
                </Td>
                <Td numeric>
                  <QtyCell value={l.remainingQuantity} />
                </Td>
                <Td>
                  <DrumCuttingSummary
                    cuttingLengthMeters={l.cuttingLengthMeters}
                    numberOfCuts={l.numberOfCuts}
                    drumType={l.drumType}
                  />
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </Card>

      {!canRelease && (
        <DisabledActionHint>
          Create release unavailable: internal Sales permissions are required.
        </DisabledActionHint>
      )}

      {canRelease && agreement.status !== 'ACTIVE' && (
        <DisabledActionHint>
          Create release unavailable: this agreement is {operationalStatusLabel(agreement.status).toLowerCase()}. Only a confirmed agreement can be released.
        </DisabledActionHint>
      )}

      {canRelease &&
        agreement.status === 'ACTIVE' &&
        !(Number(agreement.remainingQuantity) > 0) && (
          <DisabledActionHint>
            Create release unavailable: remaining quantity is 0 — commitment is fully released.
          </DisabledActionHint>
        )}

      {canRelease && agreement.status === 'ACTIVE' && Number(agreement.remainingQuantity) > 0 && (
        <Card title="Create release" subtitle="Over-release is blocked by the server">
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <Field label="Line">
              <Select value={releaseLineId} onChange={(e) => setReleaseLineId(e.target.value)}>
                {(agreement.lines || []).map((l) => (
                  <option key={l.id} value={l.id}>
                    L{l.lineNumber} · rem {l.remainingQuantity} · {l.materialNumber || l.itemDescription}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Release qty">
              <Input
                type="number"
                min={0}
                step="any"
                value={releaseQty}
                onChange={(e) => setReleaseQty(e.target.value)}
              />
            </Field>
          </div>
          {!(Number(releaseQty) > 0) && (
            <div className="mt-2">
              <DisabledActionHint>
                Create release unavailable: enter a release quantity greater than zero (max remaining{' '}
                {selectedLine?.remainingQuantity ?? agreement.remainingQuantity}).
              </DisabledActionHint>
            </div>
          )}
          <div className="mt-4 flex justify-end border-t border-line pt-3">
            <Button
              variant="primary"
              leadingIcon={Plus}
              disabled={busy || !(Number(releaseQty) > 0)}
              onClick={() => setConfirmOpen(true)}
            >
              Create release
            </Button>
          </div>
        </Card>
      )}

      <Card flushBody title="Release history">
        {(agreement.releases || []).length === 0 ? (
          <p className="p-4 text-sm text-muted">No releases yet.</p>
        ) : (
          <Table raised minWidth={600} className="mt-3 rounded-t-none border-0 shadow-none">
            <THead>
              <Tr>
                <Th>Release</Th>
                <Th numeric>Qty</Th>
                <Th>Status</Th>
                <Th>Sales order</Th>
                <Th>When</Th>
              </Tr>
            </THead>
            <TBody>
              {(agreement.releases || []).map((r) => (
                <Tr key={r.id} tone={fulfillmentRowTone(r.status)}>
                  <Td><RowNumber>{r.releaseNumber}</RowNumber></Td>
                  <Td numeric>
                    <QtyCell value={r.totalReleasedQuantity} uom={r.quantityUom} />
                  </Td>
                  <Td>
                    <OperationalStatusBadge status={r.status} />
                  </Td>
                  <Td>
                    {r.salesOrder ? (
                      <button
                        type="button"
                        className="eq-link whitespace-nowrap hover:underline"
                        onClick={() => onOpenOrder(r.salesOrder!.id)}
                      >
                        {r.salesOrder.salesOrderNumber}
                      </button>
                    ) : (
                      '—'
                    )}
                  </Td>
                  <Td className="whitespace-nowrap">
                    {r.createdAt ? new Date(r.createdAt).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      </div>
      <aside className="min-w-0">
        <TraceabilityRail steps={steps} title="Inquiry → commitment → releases → SOs" />
      </aside>
      </div>

      <ConfirmCreateDialog
        open={confirmOpen}
        title="Confirm agreement release"
        confirmLabel="Create release → SO"
        busy={busy}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void runRelease()}
        summary={
          <>
            {/* What is released, as a short list of facts. */}
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-panel border border-line px-4 py-3">
              {(
                [
                  ['Release', `${releaseQty} ${agreement.quantityUom}`],
                  ['from', agreement.agreementNumber],
                  ...(selectedLine ? [['line', `L${selectedLine.lineNumber} (remaining ${selectedLine.remainingQuantity})`]] : []),
                  ...(selectedLine?.materialNumber ? [['Cable', selectedLine.materialNumber]] : []),
                ] as Array<[string, string]>
              ).map(([name, value]) => (
                <React.Fragment key={name}>
                  <dt className="text-muted">{name}</dt>
                  <dd className="text-end font-semibold">{value}</dd>
                </React.Fragment>
              ))}
            </dl>
            <p>This creates a sales order with the origin Agreement release.</p>
          </>
        }
      />
    </div>
  );
}

